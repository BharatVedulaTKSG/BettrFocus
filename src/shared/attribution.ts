// Auto-attribution and the day review: which project activity belongs to, and what time is still unlogged.
// Pure functions shared by the main process (reminders, descriptions) and the renderer (calendar, review).

import { isAgent, type Activity, type CalendarEvent, type ProjectRule, type RuleField, type TimeEntry } from './types';

const MIN = 60_000;

// ── Rules ──────────────────────────────────────────────────────────────

/** More specific evidence wins when several rules match one activity row. */
const SPECIFICITY: Record<RuleField, number> = { keyword: 5, folder: 4, calendar: 4, host: 3, app: 1 };

export const RULE_LABELS: Record<RuleField, string> = {
  folder: 'Folder',
  host: 'Website',
  app: 'App',
  keyword: 'Title contains',
  calendar: 'Calendar',
};

const norm = (s: string) => s.trim().toLowerCase();

/** The host of an activity row: the browser's address, or nothing. */
export function hostOf(a: Pick<Activity, 'url' | 'context' | 'kind'>): string {
  if (a.url) {
    try {
      return new URL(a.url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      /* fall through */
    }
  }
  return '';
}

/** The project folder of an activity row: an editor workspace or an agent session's project. */
export function folderOf(a: Pick<Activity, 'url' | 'context' | 'kind'>): string {
  if (isAgent(a)) return a.context;
  // Browsers put the web host in `context` (and have a URL); editors put their workspace folder there.
  return a.url ? '' : a.context;
}

function ruleMatchesActivity(r: ProjectRule, a: Activity): boolean {
  const p = norm(r.pattern);
  if (!p) return false;
  switch (r.field) {
    case 'app':
      return norm(a.app) === p;
    case 'host': {
      const h = hostOf(a);
      return !!h && (h === p || h.endsWith(`.${p}`));
    }
    case 'folder': {
      const f = norm(folderOf(a));
      // Agent folders can be full paths; editors give the folder name.
      return !!f && (f === p || f.endsWith(`/${p}`) || f.split('/').pop() === p.split('/').pop());
    }
    case 'keyword':
      return norm(a.detail).includes(p) || norm(a.url).includes(p);
    case 'calendar':
      return false;
  }
}

function ruleMatchesEvent(r: ProjectRule, e: CalendarEvent): boolean {
  const p = norm(r.pattern);
  if (!p) return false;
  if (r.field === 'calendar') return norm(e.calendarTitle) === p;
  if (r.field === 'keyword') return norm(e.title).includes(p);
  if (r.field === 'host') return !!e.url && norm(e.url).includes(p);
  return false;
}

/** The project a single activity row belongs to, by the most specific matching rule. */
export function projectForActivity(a: Activity, rules: ProjectRule[]): string | null {
  let best: ProjectRule | null = null;
  for (const r of rules) if (ruleMatchesActivity(r, a) && (!best || SPECIFICITY[r.field] > SPECIFICITY[best.field])) best = r;
  return best?.projectId ?? null;
}

export function projectForEvent(e: CalendarEvent, rules: ProjectRule[]): string | null {
  let best: ProjectRule | null = null;
  for (const r of rules) if (ruleMatchesEvent(r, e) && (!best || SPECIFICITY[r.field] > SPECIFICITY[best.field])) best = r;
  return best?.projectId ?? null;
}

export interface Attribution {
  projectId: string | null;
  /** Share of the matched time that went to `projectId` (0–1). */
  share: number;
  /** Share of all the time that matched any rule (0–1). */
  coverage: number;
}

/**
 * The project a stretch of activity belongs to: the one with the most matched time, if it holds most of what matched.
 * Agent sessions overlap the app in front; both count, which is right: an agent working on a folder is strong evidence.
 */
export function attribute(rows: Activity[], rules: ProjectRule[], from = -Infinity, to = Infinity): Attribution {
  if (!rules.length || !rows.length) return { projectId: null, share: 0, coverage: 0 };
  const per = new Map<string, number>();
  let total = 0;
  let matched = 0;
  for (const a of rows) {
    const ms = Math.max(0, Math.min(a.end, to) - Math.max(a.start, from));
    if (!ms) continue;
    total += ms;
    const pid = projectForActivity(a, rules);
    if (!pid) continue;
    matched += ms;
    per.set(pid, (per.get(pid) ?? 0) + ms);
  }
  let best: string | null = null;
  let bestMs = 0;
  for (const [pid, ms] of per) if (ms > bestMs) [best, bestMs] = [pid, ms];
  const share = matched ? bestMs / matched : 0;
  // A weak or split signal is no suggestion at all: better empty than wrong.
  if (!best || share <= 0.5 || bestMs < Math.min(2 * MIN, total * 0.25)) return { projectId: null, share, coverage: total ? matched / total : 0 };
  return { projectId: best, share, coverage: total ? matched / total : 0 };
}

export interface RuleCandidate {
  field: RuleField;
  pattern: string;
  ms: number;
}

/** Signals in a stretch of activity worth remembering as rules: its main folders and websites. */
export function ruleCandidates(rows: Activity[], existing: ProjectRule[], from = -Infinity, to = Infinity, limit = 2): RuleCandidate[] {
  const per = new Map<string, RuleCandidate>();
  const add = (field: RuleField, pattern: string, ms: number) => {
    if (!pattern) return;
    const k = `${field}\u0000${norm(pattern)}`;
    const c = per.get(k) ?? { field, pattern, ms: 0 };
    c.ms += ms;
    per.set(k, c);
  };
  for (const a of rows) {
    const ms = Math.max(0, Math.min(a.end, to) - Math.max(a.start, from));
    if (!ms) continue;
    const folder = folderOf(a);
    if (folder) add('folder', folder.split('/').pop() || folder, ms);
    const host = hostOf(a);
    // Hosts everyone uses for everything say nothing about the project.
    if (host && !GENERIC_HOSTS.has(host)) add('host', host, ms);
  }
  const known = new Set(existing.map((r) => `${r.field}\u0000${norm(r.pattern)}`));
  return [...per.entries()]
    .filter(([k, c]) => !known.has(k) && c.ms >= 3 * MIN)
    .map(([, c]) => c)
    .sort((a, b) => b.ms - a.ms)
    .slice(0, limit);
}

export const GENERIC_HOSTS = new Set([
  'google.com',
  'mail.google.com',
  'calendar.google.com',
  'docs.google.com',
  'drive.google.com',
  'youtube.com',
  'github.com',
  'stackoverflow.com',
  'chatgpt.com',
  'claude.ai',
  'slack.com',
  'app.slack.com',
  'localhost',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'reddit.com',
  'news.ycombinator.com',
]);

// ── Intervals ──────────────────────────────────────────────────────────

export type Span = [number, number];

export function union(spans: Span[], gap = 0): Span[] {
  const s = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Span[] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a - last[1] <= gap) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** `spans` minus `holes`. */
export function subtract(spans: Span[], holes: Span[]): Span[] {
  const h = union(holes);
  const out: Span[] = [];
  for (const [a0, b] of spans) {
    let a = a0;
    for (const [ha, hb] of h) {
      if (hb <= a || ha >= b) continue;
      if (ha > a) out.push([a, ha]);
      a = Math.max(a, hb);
      if (a >= b) break;
    }
    if (a < b) out.push([a, b]);
  }
  return out;
}

export const spanMs = (spans: Span[]) => spans.reduce((s, [a, b]) => s + b - a, 0);

// ── Descriptions ───────────────────────────────────────────────────────

/** What a stretch of activity looked like, longest first: the input for describing it. */
export function activityDigest(rows: Activity[], from: number, to: number, limit = 12) {
  const per = new Map<string, { app: string; detail: string; context: string; ms: number; agent: boolean }>();
  for (const a of rows) {
    const ms = Math.max(0, Math.min(a.end, to) - Math.max(a.start, from));
    if (!ms) continue;
    const k = `${a.app}\u0000${a.detail}\u0000${a.context}`;
    const d = per.get(k) ?? { app: a.app, detail: a.detail, context: a.context, ms: 0, agent: isAgent(a) };
    d.ms += ms;
    per.set(k, d);
  }
  return [...per.values()].sort((a, b) => b.ms - a.ms).slice(0, limit);
}

/** Apps that say nothing about the work by their window titles. */
export const NOISE_APPS = new Set(['Finder', 'Mail', 'Messages', 'Slack', 'Spotify', 'Music', 'System Settings', 'Calendar', 'Notification Center', 'loginwindow']);

/** A description without the model: the main agent session, else the main window or tab, with its folder. */
export function heuristicDescription(rows: Activity[], from: number, to: number, event?: CalendarEvent | null): string {
  if (event) return event.title;
  const digest = activityDigest(rows, from, to, 40);
  const agent = digest.find((d) => d.agent && d.detail);
  if (agent) return clean(agent.detail);
  const top = digest.find((d) => d.detail && !NOISE_APPS.has(d.app));
  // The whole title: "Northwind — Logo v4" says more than either half ("Northwind" is often just the project).
  if (top) return clean(top.detail.replace(/\s[|]\s.*$/, ''));
  // Only chat and mail: say where ("Slack · halcyon-dev") rather than just the app.
  const any = digest.find((d) => d.detail);
  if (any) return clean(`${any.app} · ${any.detail}`);
  return digest[0]?.app ?? 'Work';
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 80);

// ── The day review ─────────────────────────────────────────────────────

export interface ReviewBlock {
  /** Stable for a given stretch of time, so a skipped block stays skipped. */
  key: string;
  kind: 'activity' | 'meeting';
  start: number;
  end: number;
  /** Time actually recorded inside the block. */
  activeMs: number;
  apps: { name: string; ms: number }[];
  /** Suggested project by the rules. */
  projectId: string | null;
  description: string;
  event: CalendarEvent | null;
  /** Blocks of the same work joined into this one (1 when nothing was merged). */
  merged: number;
  /** The same work continues an entry right next to it: approving stretches that entry instead of adding another. */
  extendsEntryId: string | null;
}

/** A block as the calendar shows it: with where its description came from (`pending`: the model is on it). */
export type Suggestion = ReviewBlock & { via: 'ai' | 'heuristic' | 'pending' };

/** Same work, by description and project. */
const sameWork = (a: { description: string; projectId: string | null }, b: { description: string; projectId: string | null }) =>
  a.description.trim().toLowerCase() === b.description.trim().toLowerCase() && a.projectId === b.projectId;

/** Below this length, a block that is mostly chat, mail or generic browsing is not suggested. */
const MIN_CHATTER_BLOCK = 30 * MIN;

/** Share of a stretch spent on something that says what the work was (not chat, mail or generic sites). */
export function workShare(rows: Activity[], from: number, to: number): number {
  let all = 0;
  let work = 0;
  for (const r of rows) {
    const ms = Math.max(0, Math.min(r.end, to) - Math.max(r.start, from));
    all += ms;
    const host = hostOf(r);
    if (!NOISE_APPS.has(r.app) && !(host && GENERIC_HOSTS.has(host))) work += ms;
  }
  return all ? work / all : 0;
}

/** Two blocks of the same work this close together are one stretch with a break. */
const MERGE_GAP = 30 * MIN;

export interface ReviewInput {
  activity: Activity[];
  entries: TimeEntry[];
  events: CalendarEvent[];
  rules: ProjectRule[];
  from: number;
  to: number;
  now: number;
  /** Activity closer than this is one block. */
  gapMs?: number;
  /** Blocks with less recorded time than this are noise. */
  minMs?: number;
}

/**
 * Joins consecutive blocks of the same work (same description and project, nothing logged between, a short break)
 * and links blocks that continue an adjacent entry of the same work. Duplicates become one thing to approve.
 */
export function mergeBlocks(blocks: ReviewBlock[], entries: TimeEntry[], now: number): ReviewBlock[] {
  const logged: Span[] = entries.map((e) => [e.start, e.end ?? now]);
  const out: ReviewBlock[] = [];
  for (const b of [...blocks].sort((x, y) => x.start - y.start)) {
    const prev = out[out.length - 1];
    const between: Span = prev ? [prev.end, b.start] : [0, 0];
    const clear = prev && spanMs(subtract([between], logged)) === between[1] - between[0];
    if (prev && prev.kind === 'activity' && b.kind === 'activity' && sameWork(prev, b) && b.start - prev.end <= MERGE_GAP && clear) {
      const apps = new Map(prev.apps.map((a) => [a.name, a.ms]));
      for (const a of b.apps) apps.set(a.name, (apps.get(a.name) ?? 0) + a.ms);
      out[out.length - 1] = {
        ...prev,
        key: `${prev.key}+${b.key}`,
        end: b.end,
        activeMs: prev.activeMs + b.activeMs,
        apps: [...apps.entries()].map(([name, ms]) => ({ name, ms })).sort((x, y) => y.ms - x.ms),
        merged: prev.merged + b.merged,
      };
    } else out.push({ ...b });
  }
  for (const b of out) {
    if (b.kind !== 'activity') continue;
    const near = entries.find(
      (e) => e.end !== null && sameWork(e, b) && ((b.start >= e.end && b.start - e.end <= MERGE_GAP) || (e.start >= b.end && e.start - b.end <= MERGE_GAP)),
    );
    b.extendsEntryId = near?.id ?? null;
  }
  return out;
}

/**
 * Time you were at the computer (or in a meeting) that no entry covers yet, as blocks you can log in one step.
 * Meetings come first: activity during a meeting belongs to it.
 */
export function unloggedBlocks({ activity, entries, events, rules, from, to, now, gapMs = 10 * MIN, minMs = 10 * MIN }: ReviewInput): ReviewBlock[] {
  const logged: Span[] = entries.map((e) => [Math.max(e.start, from), Math.min(e.end ?? now, to)]);
  const blocks: ReviewBlock[] = [];

  const meetings = events.filter((e) => !e.allDay && e.end > from && e.start < to && e.start < now);
  const meetingSpans: Span[] = [];
  for (const ev of meetings) {
    const span: Span = [Math.max(ev.start, from), Math.min(ev.end, to, now)];
    const free = subtract([span], logged);
    meetingSpans.push(span);
    // Still going: it's offered (or logged by itself) once it's over.
    if (ev.end > now) continue;
    // A meeting half covered by entries has been dealt with.
    if (spanMs(free) < Math.max(minMs / 2, (span[1] - span[0]) / 2)) continue;
    blocks.push({
      key: `m:${ev.id}:${ev.start}`,
      kind: 'meeting',
      start: span[0],
      end: span[1],
      activeMs: span[1] - span[0],
      apps: [],
      projectId: projectForEvent(ev, rules),
      description: ev.title,
      event: ev,
      merged: 1,
      extendsEntryId: null,
    });
  }

  const rows = activity.filter((a) => a.end > from && a.start < to);
  const active = union(rows.map((a) => [Math.max(a.start, from), Math.min(a.end, to)] as Span));
  const free = subtract(active, [...logged, ...meetingSpans]);
  // Group what's left into blocks across short breaks, then keep the ones with enough recorded time.
  for (const [a, b] of union(free, gapMs)) {
    const inside = subtract([[a, b]], subtract([[a, b]], free));
    const ms = spanMs(inside);
    if (ms < minMs) continue;
    const within = rows.filter((r) => r.end > a && r.start < b);
    // Chat, mail and generic sites alone say nothing about the work: a short stretch of only that isn't worth asking.
    if (ms < MIN_CHATTER_BLOCK && workShare(within, a, b) < 0.3) continue;
    const apps = new Map<string, number>();
    for (const r of within) {
      // Only the time not already logged counts toward an app.
      const part = spanMs(subtract([[Math.max(r.start, a), Math.min(r.end, b)]], [...logged, ...meetingSpans]));
      if (part > 0) apps.set(r.app, (apps.get(r.app) ?? 0) + part);
    }
    blocks.push({
      key: `a:${Math.round(a / MIN)}`,
      kind: 'activity',
      start: a,
      end: b,
      activeMs: ms,
      apps: [...apps.entries()].map(([name, v]) => ({ name, ms: v })).sort((x, y) => y.ms - x.ms),
      projectId: attribute(within, rules, a, b).projectId,
      description: heuristicDescription(within, a, b),
      event: null,
      merged: 1,
      extendsEntryId: null,
    });
  }
  return mergeBlocks(blocks, entries, now);
}
