import { execFile } from 'node:child_process';
import { app, powerMonitor, systemPreferences } from 'electron';
import { activity, settings, SYSTEM_UI } from './db';
import type { Activity, MonitorStatus } from '../shared/types';
import { helperAvailable, helperCall, onHelperEvent } from './helper';

/**
 * Samples the frontmost app + window every few seconds and writes contiguous runs as activity rows.
 * One JXA call per sample: System Events gives the app and its front window title (needs Accessibility);
 * Chromium browsers and Safari give the active tab's URL and title (needs Automation, asked once per browser).
 * Nothing leaves the machine.
 */

const POLL_MS = 5000;
/** A gap longer than this between samples (sleep, a hung call) closes the current run instead of bridging it. */
const MAX_BRIDGE_MS = 30_000;

const CHROMIUM = new Set([
  'com.google.Chrome',
  'com.google.Chrome.canary',
  'company.thebrowser.Browser',
  'com.brave.Browser',
  'com.microsoft.edgemac',
  'com.vivaldi.Vivaldi',
  'com.operasoftware.Opera',
]);
const SAFARI = new Set(['com.apple.Safari', 'com.apple.SafariTechnologyPreview']);

const script = (tabs: boolean) => `
function run() {
  var se = Application('System Events');
  var p = se.processes.whose({ frontmost: true })[0];
  var out = { app: '', bid: '', title: '', url: '', tab: '', ax: true };
  try { out.app = p.displayedName(); } catch (e) { try { out.app = p.name(); } catch (e2) {} }
  try { out.bid = p.bundleIdentifier() || ''; } catch (e) {}
  try {
    var w = p.windows();
    if (w.length) out.title = w[0].name() || '';
  } catch (e) { if (String(e).indexOf('assistive') >= 0 || String(e).indexOf('-1719') >= 0 || String(e).indexOf('-25211') >= 0) out.ax = false; }
  ${
    tabs
      ? `try {
    var chromium = ${JSON.stringify([...CHROMIUM])};
    var safari = ${JSON.stringify([...SAFARI])};
    if (chromium.indexOf(out.bid) >= 0) {
      var b = Application(out.bid);
      if (b.windows.length) { var t = b.windows[0].activeTab; out.url = t.url() || ''; out.tab = t.title() || ''; }
    } else if (safari.indexOf(out.bid) >= 0) {
      var s = Application(out.bid);
      if (s.documents.length) { out.url = s.documents[0].url() || ''; out.tab = s.documents[0].name() || ''; }
    }
  } catch (e) {}`
      : ''
  }
  return JSON.stringify(out);
}`;

interface Sample {
  app: string;
  bundleId: string;
  detail: string;
  context: string;
  url: string;
}

type Raw = { app: string; bid: string; title: string; url: string; tab: string; ax: boolean };

/** One look at the frontmost window: through the native helper when it runs, else one osascript call. */
async function sample(tabs: boolean): Promise<(Sample & { ax: boolean }) | null> {
  if (helperAvailable()) {
    try {
      const r = await helperCall<Raw>('sample', { tabs }, 4000);
      if (!r.app) return null;
      return { ...describe(r.app, r.bid, r.title, r.url, r.tab), ax: r.ax };
    } catch {
      /* helper busy or restarting: this sample uses osascript */
    }
  }
  return sampleOsascript(tabs);
}

function sampleOsascript(tabs: boolean): Promise<(Sample & { ax: boolean }) | null> {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script(tabs)], { timeout: 4000 }, (err, stdout) => {
      if (err) return resolve(null);
      try {
        const r = JSON.parse(String(stdout).trim()) as Raw;
        if (!r.app) return resolve(null);
        resolve({ ...describe(r.app, r.bid, r.title, r.url, r.tab), ax: r.ax });
      } catch {
        resolve(null);
      }
    });
  });
}

/** Turns a raw window title into the part worth reading: the file, the tab, the project. */
export function describe(rawApp: string, bundleId: string, title: string, url: string, tab: string): Sample {
  let app = rawApp;
  // Apps run from source (`electron .`) all report as "Electron"; their window title is the real app name.
  if (rawApp === 'Electron' && title.trim()) {
    const parts = title.trim().split(/\s[—–-]\s/);
    app = parts[parts.length - 1].slice(0, 60);
    title = parts.slice(0, -1).join(' — ');
  }
  let detail = (tab || title || '').trim();
  let context = '';
  if (url) {
    try {
      context = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      /* not a URL: leave the host empty */
    }
  }
  // Drop the "— App Name" suffix most Mac apps append to their window titles.
  const suffix = new RegExp(`\\s[—–-]\\s${app.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  detail = detail.replace(suffix, '');
  // Editors: "file.ts — project" → detail "file.ts", context "project".
  if (/^(Code|Cursor|Visual Studio Code|Windsurf|Zed)$/i.test(app)) {
    const parts = detail.split(/\s[—–]\s/);
    if (parts.length >= 2) {
      context = parts[parts.length - 1];
      detail = parts.slice(0, -1).join(' — ');
    }
  }
  if (detail === app) detail = '';
  return { app, bundleId, detail: detail.slice(0, 300), context: context.slice(0, 120), url: url.slice(0, 1000) };
}

// ── Run tracking ─────────────────────────────────────────────────────────
//
// Event-driven: the helper reports the frontmost window only when it changes. Between changes nothing happens except a
// light heartbeat (idle and lock checks, no IPC, no sampling). The running row's end lives in memory and is written
// once a minute or when the run closes. Without the helper, an osascript poll every five seconds stands in.

/** Idle check and in-memory extension of the current run. */
const HEARTBEAT_MS = 15_000;
/** How often the current run's end is written to the database. */
const FLUSH_MS = 60_000;

type Current = { row: Activity; key: string; last: number; flushedEnd: number; flushedAt: number };

let heartbeat: NodeJS.Timeout | undefined;
let fallbackPoll: NodeJS.Timeout | undefined;
let current: Current | null = null;
let idle = false;
let accessibility = true;
let watchingTabs: boolean | null = null;
let onChange: (rows: Activity[]) => void = () => undefined;
let offHelper: (() => void) | undefined;
let pollBusy = false;
const stats = { since: Date.now(), samples: 0, writes: 0, pushes: 0 };

/** This app, whether packaged ("Focus") or run from source (reported as Electron, named by its window title). */
export const isSelf = (s: { app: string }) => s.app === app.getName() || s.app === 'Focus';
/** Permission prompts and system agents in front: a pause, like Focus's own window. */
const isSystemUi = (s: { app: string }) => SYSTEM_UI.includes(s.app);

const keyOf = (s: Sample) => `${s.app}\u0000${s.detail}\u0000${s.context}`;

/** Ends the current run at `at` (written now) and reports it. */
function close(at: number) {
  if (!current) return;
  const end = Math.max(current.row.start + 1000, at);
  activity.setEnd(current.row.id, end);
  stats.writes++;
  stats.pushes++;
  const row = { ...current.row, end };
  current = null;
  onChange([row]);
}

/** Writes the current run's end if it moved, at most once a minute unless forced. */
function flush(now: number, force = false) {
  if (!current) return;
  const end = current.last + 1000;
  if (end === current.flushedEnd || (!force && now - current.flushedAt < FLUSH_MS)) return;
  activity.setEnd(current.row.id, end);
  stats.writes++;
  stats.pushes++;
  current.row = { ...current.row, end };
  current.flushedEnd = end;
  current.flushedAt = now;
  onChange([current.row]);
}

function recording() {
  const cfg = settings.get();
  return cfg.monitorEnabled && cfg.onboarded ? cfg : null;
}

function idleNow(idleMinutes: number) {
  return powerMonitor.getSystemIdleTime() >= idleMinutes * 60;
}

/** A sample of the frontmost window, from the helper's events or the fallback poll. */
function handle(s: (Sample & { ax: boolean }) | null) {
  stats.samples++;
  const cfg = recording();
  if (!cfg) return close(Date.now());
  if (!s) return;
  // A change while idle (a notification, a window that updates itself) isn't you at the computer.
  if (idleNow(cfg.idleMinutes)) return;
  idle = false;
  accessibility = s.ax;
  const at = Date.now();
  // Focus never tracks itself: time spent in this window is a break in the stream, like being idle.
  if (isSelf(s) || isSystemUi(s)) return close(at);
  const key = keyOf(s);
  if (current && current.key === key && at - current.last <= MAX_BRIDGE_MS + HEARTBEAT_MS) {
    current.last = at;
    return;
  }
  // You were in the previous window until this moment: it ends where the new one starts, so the stream has no gaps.
  close(at);
  const row: Omit<Activity, 'id'> = { kind: 'app', ...s, start: at, end: at + 1000 };
  const id = activity.insert(row);
  stats.writes++;
  stats.pushes++;
  current = { row: { ...row, id }, key, last: at, flushedEnd: at + 1000, flushedAt: at };
  onChange([current.row]);
}

function startWatching(tabs: boolean) {
  watchingTabs = tabs;
  void helperCall('watch', { tabs }).catch(() => undefined);
}

/** Every 15 s: stop the run when idle or switched off, extend it in memory otherwise, write it once a minute. */
function beat() {
  const now = Date.now();
  const cfg = recording();
  if (!cfg) return close(now);
  const idleSec = powerMonitor.getSystemIdleTime();
  if (idleSec >= cfg.idleMinutes * 60) {
    if (!idle) {
      idle = true;
      close(now - idleSec * 1000);
    }
    return;
  }
  if (idle) {
    // Back at the computer, possibly in the same window as before: ask for it, changed or not.
    idle = false;
    if (helperAvailable()) void helperCall('resample').catch(() => undefined);
    return;
  }
  if (helperAvailable() && watchingTabs !== cfg.browserTabs) startWatching(cfg.browserTabs);
  if (current) current.last = now;
  flush(now);
}

async function poll() {
  if (pollBusy || helperAvailable()) return;
  const cfg = recording();
  if (!cfg) return close(Date.now());
  pollBusy = true;
  try {
    handle(await sample(cfg.browserTabs));
  } finally {
    pollBusy = false;
  }
}

const onLock = () => close(Date.now());

export function startMonitor(changed: (rows: Activity[]) => void) {
  onChange = changed;
  stopMonitor();
  heartbeat = setInterval(beat, HEARTBEAT_MS);
  fallbackPoll = setInterval(() => void poll(), POLL_MS);
  offHelper = onHelperEvent((e, data) => {
    if (e === 'sample') {
      const r = data as Raw;
      handle(r?.app ? { ...describe(r.app, r.bid, r.title, r.url, r.tab), ax: r.ax } : null);
    }
    // A restarted helper has forgotten it was watching.
    if (e === 'ready') startWatching(settings.get().browserTabs);
  });
  if (helperAvailable()) startWatching(settings.get().browserTabs);
  else void poll();
  powerMonitor.on('lock-screen', onLock);
  powerMonitor.on('suspend', onLock);
}

export function stopMonitor() {
  offHelper?.();
  offHelper = undefined;
  if (heartbeat) clearInterval(heartbeat);
  if (fallbackPoll) clearInterval(fallbackPoll);
  heartbeat = fallbackPoll = undefined;
  powerMonitor.removeListener('lock-screen', onLock);
  powerMonitor.removeListener('suspend', onLock);
  if (helperAvailable()) void helperCall('unwatch').catch(() => undefined);
  watchingTabs = null;
  if (current) flush(Date.now(), true);
  close(Date.now());
}

export function monitorStatus(): MonitorStatus {
  const ax = process.platform === 'darwin' ? systemPreferences.isTrustedAccessibilityClient(false) : true;
  return {
    enabled: settings.get().monitorEnabled,
    accessibility: ax && accessibility,
    idle,
    current: current ? { app: current.row.app, detail: current.row.detail, since: current.row.start } : null,
    claudeLastScan: null,
    stats: { ...stats },
    native: true,
  };
}

/** Shows the macOS prompt that leads to Privacy & Security → Accessibility. Returns the current grant. */
export function requestAccessibility(): boolean {
  if (process.platform !== 'darwin') return true;
  return systemPreferences.isTrustedAccessibilityClient(true);
}
