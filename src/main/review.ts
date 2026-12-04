import { Notification } from 'electron';
import { settings } from './db';
import { unloggedToday } from './suggestions';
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
