import { createHash } from 'node:crypto';
import { activityDigest, unloggedBlocks, type ReviewBlock, type Suggestion } from '../shared/attribution';
import type { Activity, Range } from '../shared/types';
import { activity, descriptions, entries, reviewSkipped, rules, settings } from './db';
import { calendarEvents } from './calendar';
import { describeRange, projectFromHistory } from './describe';

/**
 * Suggestions, computed once per day in the main process and cached until that day's data changes, instead of
 * recomputed for the whole week in the renderer every minute. Finished blocks are described once, in the background,
 * one at a time; the description is stored by the set of windows it came from, so it survives restarts and is never
 * asked for twice.
 */

/** A block is finished (worth describing) once nothing has happened in it for this long. */
const SETTLED_MS = 10 * 60_000;
/** Today's cache follows the clock: blocks grow while you work. */
const TODAY_TTL = 60_000;

/** A block and the identity of its work (computed once, with the day). */
type Entry = { block: ReviewBlock; digest: string | null };
type Cached = { blocks: Entry[]; at: number };
const cache = new Map<number, Cached>();
/** Project guesses from history, per block (a few SQL queries each). */
const historyGuess = new Map<string, string | null>();

let notify: () => void = () => undefined;
let throttled: NodeJS.Timeout | undefined;

const dayStart = (t: number) => new Date(t).setHours(0, 0, 0, 0);
const nextDay = (d: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + 1);
  return x.getTime();
};

/** Data changed on these days (or everywhere): their suggestions are recomputed on the next request. */
export function invalidate(range?: Range) {
  if (!range) {
    cache.clear();
    historyGuess.clear();
  } else for (let d = dayStart(range.from); d < range.to; d = nextDay(d)) cache.delete(d);
}

/** Entries, rules, skips or meetings changed: recompute and tell the renderer now. */
export function suggestionsChanged() {
  invalidate();
  notify();
}

/** New activity: today's blocks change, but the renderer only needs to hear about it once a minute. */
export function activityChanged(rows: Activity[]) {
  for (const r of rows) invalidate({ from: r.start, to: r.end });
  if (throttled) return;
  throttled = setTimeout(() => {
    throttled = undefined;
    notify();
  }, TODAY_TTL);
}

/** Identifies a block's work: the windows and sessions in it, most time first. */
function digestOf(rows: Activity[], b: ReviewBlock) {
  const d = activityDigest(rows, b.start, b.end, 10)
    .filter((x) => x.ms >= 30_000)
    .map((x) => `${x.app}|${x.detail}|${x.context}`);
  return createHash('sha1').update(d.join('\n')).digest('hex');
}

async function computeDay(day: number, now: number): Promise<Entry[]> {
  const to = Math.min(nextDay(day), now);
  const range = { from: day, to };
  const skipped = new Set(reviewSkipped.list());
  const rows = activity.list(range);
  return unloggedBlocks({ activity: rows, entries: entries.list(range), events: await calendarEvents(range), rules: rules.list(), from: day, to, now })
    .filter((b) => !skipped.has(b.key))
    .map((block) => ({ block, digest: block.kind === 'activity' ? digestOf(rows, block) : null }));
}

async function blocksFor(day: number, now: number) {
  const hit = cache.get(day);
  const isToday = day === dayStart(now);
  if (hit && (!isToday || now - hit.at < TODAY_TTL)) return hit.blocks;
  const blocks = await computeDay(day, now);
  cache.set(day, { blocks, at: now });
  return blocks;
}

// ── Describing, in the background ────────────────────────────────────────

const queue: { block: ReviewBlock; digest: string }[] = [];
const queued = new Set<string>();
let working = false;

async function work() {
  if (working) return;
  working = true;
  try {
    while (queue.length) {
      const { block, digest } = queue.shift()!;
      try {
        const r = await describeRange({ from: block.start, to: block.end });
        descriptions.set(digest, r.text, r.via);
        invalidate({ from: block.start, to: block.end });
        notify();
      } catch {
        /* left to the window-title description */
      } finally {
        queued.delete(digest);
      }
    }
  } finally {
    working = false;
  }
}

/** The calendar's suggestions for a range: cached blocks plus stored descriptions and project guesses. */
export async function suggestionsFor(range: Range, now = Date.now()): Promise<Suggestion[]> {
  const useModel = settings.get().aiDescriptions;
  const out: Suggestion[] = [];
  for (let day = dayStart(range.from); day < range.to && day <= now; day = nextDay(day)) {
    for (const { block: b, digest } of await blocksFor(day, now)) {
      if (!digest) {
        out.push({ ...b, via: 'heuristic' });
        continue;
      }
      const stored = descriptions.get(digest);
      let projectId = b.projectId;
      if (!projectId) {
        if (!historyGuess.has(b.key)) historyGuess.set(b.key, safeHistory({ from: b.start, to: b.end }));
        projectId = historyGuess.get(b.key) ?? null;
      }
      const settled = now - b.end >= SETTLED_MS;
      if (!stored && useModel && settled && !queued.has(digest)) {
        queued.add(digest);
        queue.push({ block: b, digest });
      }
      out.push({
        ...b,
        projectId,
        description: stored?.text ?? b.description,
        via: stored ? stored.via : useModel && settled ? 'pending' : 'heuristic',
      });
    }
  }
  if (queue.length) void work();
  return out;
}

function safeHistory(r: Range) {
  try {
    return projectFromHistory(r);
  } catch {
    return null;
  }
}

/** How much of today is unlogged, for the end-of-day reminder. */
export async function unloggedToday(now = Date.now()) {
  const blocks = await suggestionsFor({ from: dayStart(now), to: now + 1 }, now);
  return { count: blocks.length, ms: blocks.reduce((s, b) => s + b.activeMs, 0) };
}

export function watchSuggestions(changed: () => void) {
  notify = changed;
}
