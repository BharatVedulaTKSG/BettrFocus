import { Notification } from 'electron';
import { unloggedBlocks } from '../shared/attribution';
import { activity, entries, reviewSkipped, rules, settings } from './db';
import { calendarEvents } from './calendar';
import { showMain } from './windows';

/**
 * The end-of-day nudge: once a day, at the review hour, if a real amount of today's work isn't logged yet,
 * a notification offers the day review. Clicking it opens Focus on the Review screen.
 */

const CHECK_MS = 5 * 60_000;
/** Below this much unlogged time, there's nothing worth interrupting for. */
const MIN_UNLOGGED = 15 * 60_000;

let timer: NodeJS.Timeout | undefined;
let notifiedDay = '';

const dayKey = (t: number) => new Date(t).toDateString();

export async function unloggedToday(now = Date.now()) {
  const from = new Date(now).setHours(0, 0, 0, 0);
  const range = { from, to: now };
  const skipped = new Set(reviewSkipped.list());
  const blocks = unloggedBlocks({
    activity: activity.list(range),
    entries: entries.list(range),
    events: await calendarEvents(range),
    rules: rules.list(),
    from,
    to: now,
    now,
  }).filter((b) => !skipped.has(b.key));
  return { count: blocks.length, ms: blocks.reduce((s, b) => s + b.activeMs, 0) };
}

const fmt = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
};

async function check() {
  const cfg = settings.get();
  const now = Date.now();
  if (!cfg.onboarded || cfg.reviewHour < 0 || new Date(now).getHours() < cfg.reviewHour) return;
  if (notifiedDay === dayKey(now)) return;
  const { count, ms } = await unloggedToday(now);
  if (ms < MIN_UNLOGGED) return;
  notifiedDay = dayKey(now);
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: `${fmt(ms)} of today isn’t logged`,
    body: `${count} ${count === 1 ? 'suggestion' : 'suggestions'} on your calendar, with projects and descriptions filled in. Approve or dismiss each.`,
    silent: true,
  });
  n.on('click', () => showMain('calendar'));
  n.show();
}

export function startReviewReminder() {
  stopReviewReminder();
  timer = setInterval(() => void check(), CHECK_MS);
  setTimeout(() => void check(), 30_000);
}

export function stopReviewReminder() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
