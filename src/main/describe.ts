import { activityDigest, attribute, GENERIC_HOSTS, heuristicDescription, NOISE_APPS } from '../shared/attribution';
import type { Activity, AiStatus, DescribeResult, Range, SuggestResult } from '../shared/types';
import { activity, db, rules, settings } from './db';
import { calendarEvents } from './calendar';
import { helperAvailable, helperCall } from './helper';

/**
 * Entry descriptions from what you did: the on-device model (Apple Intelligence, via focus-helper) reads the
 * window, file, tab and agent-session titles of a stretch of time and names the task. Without the model, the
 * longest agent session or window title stands in. Nothing leaves the Mac either way.
 */

let statusCache: { at: number; value: AiStatus } | null = null;

export async function aiStatus(): Promise<AiStatus> {
  if (statusCache && Date.now() - statusCache.at < 60_000) return statusCache.value;
  let value: AiStatus = { available: false, reason: 'The native helper isn’t running.' };
  if (helperAvailable()) value = await helperCall<AiStatus>('ai.status').catch(() => value);
  statusCache = { at: Date.now(), value };
  return value;
}

const INSTRUCTIONS = [
  'You turn a log of computer activity into one short timesheet entry describing the task.',
  'Infer the task from file names, window titles, browser tabs and coding-session titles.',
  'Answer with a single line of 3 to 8 words, starting with a past-tense verb, sentence case, no period.',
  'Never list apps, durations, people, or project and client names.',
  '',
  'Example log:\n- Figma: Onboarding — Prototype\n- Linear: HAL-212 Onboarding copy',
  'Example answer: Designed onboarding prototype and copy',
  '',
  'Example log:\n- Xcode: NotificationService.swift\n- Claude Code: Debug silent push on iOS\n- Safari: Apple Developer — APNs',
  'Example answer: Debugged silent push notifications on iOS',
].join('\n');

/** The model sometimes echoes the log or wraps the answer; keep only a plausible one-liner. */
function tidy(text: string): string | null {
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return null;
  const s = line
    .replace(/^(answer|entry|description)\s*:\s*/i, '')
    .replace(/^["'“”‘’-]+|["'“”‘’]+$/g, '')
    .replace(/\.$/, '')
    .trim();
  // An echoed log line ("Cursor: file.ts, 42m") is not a description.
  if (!s || s.length > 90 || /^[\w .]+:\s/.test(s) || /\b\d+\s?m\b/.test(s)) return null;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const cache = new Map<string, { at: number; value: DescribeResult }>();

export async function describeRange({ from, to }: Range): Promise<DescribeResult> {
  const key = `${from}-${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;

  const rows = activity.list({ from, to });
  // A meeting that fills most of the stretch names it best.
  const meeting = (await calendarEvents({ from, to })).find(
    (e) => !e.allDay && Math.min(e.end, to) - Math.max(e.start, from) >= (to - from) / 2,
  );
  const fallback: DescribeResult = { text: heuristicDescription(rows, from, to, meeting), via: 'heuristic' };
  if (meeting || !rows.length || !settings.get().aiDescriptions) return fallback;

  const digest = activityDigest(rows, from, to, 10).filter((d) => d.ms >= 30_000 && d.detail);
  if (!digest.length) return fallback;
  const status = await aiStatus();
  if (!status.available) return fallback;

  const prompt = `Log:\n${digest.map((d) => `- ${d.app}: ${d.detail.slice(0, 120)}`).join('\n')}\nAnswer:`;
  try {
    // A typed answer (guided generation) when the helper has it; the free-text call otherwise.
    const text = await helperCall<{ description: string }>('ai.entry', { instructions: INSTRUCTIONS, prompt }, 30_000)
      .then((r) => tidy(r.description))
      .catch(() => helperCall<{ text: string }>('ai.respond', { instructions: INSTRUCTIONS, prompt }, 30_000).then((r) => tidy(r.text)));
    const value: DescribeResult = text ? { text, via: 'ai' } : fallback;
    cache.set(key, { at: Date.now(), value });
    return value;
  } catch {
    return fallback;
  }
}

// ── Projects from history ──────────────────────────────────────────────

/** How far back past entries are consulted. */
const HISTORY_MS = 120 * 86_400_000;

/**
 * What identifies a piece of activity across days: the folder (editors, agents), the website (browsers), or the
 * app and window title. Chat and mail say nothing about the project, so they don't count.
 */
function signalOf(a: Activity): { where: string; args: (string | number)[] } | null {
  if (NOISE_APPS.has(a.app)) return null;
  if (a.context) {
    if (GENERIC_HOSTS.has(a.context.toLowerCase())) return null;
    return { where: 'a.app = ? AND a.context = ?', args: [a.app, a.context] };
  }
  if (a.detail) return { where: 'a.app = ? AND a.detail = ?', args: [a.app, a.detail] };
  return null;
}

/**
 * The project you usually log while doing this: for the main folders, sites and windows of the range, which project's
 * entries covered the same ones before. Weighted by how much of the range each signal makes up.
 */
export function projectFromHistory({ from, to }: Range): string | null {
  const rows = activity.list({ from, to });
  const weight = new Map<string, { sig: NonNullable<ReturnType<typeof signalOf>>; ms: number }>();
  for (const a of rows) {
    const sig = signalOf(a);
    if (!sig) continue;
    const k = sig.args.join('\u0000');
    const ms = Math.min(a.end, to) - Math.max(a.start, from);
    const w = weight.get(k) ?? { sig, ms: 0 };
    w.ms += ms;
    weight.set(k, w);
  }
  const top = [...weight.values()].sort((x, y) => y.ms - x.ms).slice(0, 6);
  if (!top.length) return null;
  const score = new Map<string, number>();
  let total = 0;
  for (const { sig, ms } of top) {
    const hits = db()
      .prepare(
        `SELECT e.project_id AS pid, SUM(MIN(a.end, e.end) - MAX(a.start, e.start)) AS overlap
         FROM activity a JOIN entries e ON e.start < a.end AND e.end > a.start AND e.project_id IS NOT NULL
         WHERE a.start >= ? AND a.end <= ? AND ${sig.where}
         GROUP BY e.project_id`,
      )
      .all(from - HISTORY_MS, from, ...sig.args) as { pid: string; overlap: number }[];
    const sum = hits.reduce((s, h) => s + h.overlap, 0);
    if (!sum) continue;
    // Each signal votes with its share of the range, split by how its past time was logged.
    for (const h of hits) score.set(h.pid, (score.get(h.pid) ?? 0) + (ms * h.overlap) / sum);
    total += ms;
  }
  let best: string | null = null;
  let bestScore = 0;
  for (const [pid, sc] of score) if (sc > bestScore) [best, bestScore] = [pid, sc];
  const all = top.reduce((s, t) => s + t.ms, 0);
  // Only a clear majority of the evidence, and enough of the range seen before to judge.
  return best && total >= all * 0.3 && bestScore / total > 0.5 ? best : null;
}

export async function suggestRange(range: Range): Promise<SuggestResult> {
  const d = await describeRange(range);
  const rows = activity.list(range);
  const byRule = attribute(rows, rules.list(), range.from, range.to).projectId;
  if (byRule) return { ...d, projectId: byRule, projectFrom: 'rule' };
  let byHistory: string | null = null;
  try {
    byHistory = projectFromHistory(range);
  } catch {
    /* a guess is optional */
  }
  return { ...d, projectId: byHistory, projectFrom: byHistory ? 'history' : null };
}
