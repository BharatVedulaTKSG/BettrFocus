import { Notification } from 'electron';
import { projectForEvent, spanMs, subtract, type Span } from '../shared/attribution';
import { actualEnd, isCallActivity, isMeeting, MAX_OVERRUN, SETTLE_MS } from '../shared/meetings';
import { activity, db, entries, projects, rules, settings } from './db';
import { calendarEvents } from './calendar';

/**
 * Meetings log themselves. When a meeting from the calendar is over, it becomes a time entry: its title, the project
 * from your rules, the project's billable default. If the call ran over (Teams, Zoom, Meet… still in front after the
 * scheduled end), the entry ends when the call did. Each meeting is logged once: delete the entry and it stays deleted.
 */

const CHECK_MS = 60_000;

const logged = {
  has(key: string) {
    return !!db().prepare('SELECT 1 FROM calendar_logged WHERE event_key = ?').get(key);
  },
  add(key: string, entryId: string | null) {
    db().prepare('INSERT OR IGNORE INTO calendar_logged (event_key, entry_id, at) VALUES (?, ?, ?)').run(key, entryId, Date.now());
  },
};

let timer: NodeJS.Timeout | undefined;
let running = false;

export async function logFinishedMeetings(changed: () => void, now = Date.now()) {
  const cfg = settings.get();
  if (running || !cfg.calendarEnabled || !cfg.calendarAutoLog || !cfg.onboarded) return;
  running = true;
  try {
    const from = new Date(now).setHours(0, 0, 0, 0);
    const events = (await calendarEvents({ from, to: now })).filter((e) => isMeeting(e) && e.start >= from && e.end <= now);
    if (!events.length) return;
    const rs = rules.list();
    const byId = new Map(projects.list().map((p) => [p.id, p]));
    let added = 0;
    for (const ev of events) {
      if (logged.has(ev.id)) continue;
      const rows = activity.list({ from: ev.start, to: Math.min(now, ev.end + MAX_OVERRUN) });
      const end = actualEnd(ev, rows);
      // Still on the call: wait until it has been over for a moment.
      if (now - end < SETTLE_MS && rows.some((a) => isCallActivity(a) && a.end > now - SETTLE_MS)) continue;
      const existing = entries.list({ from: ev.start, to: end });
      const span: Span = [ev.start, end];
      const free = subtract([span], existing.map((e): Span => [e.start, e.end ?? now]));
      // You logged it yourself already.
      if (spanMs(free) < (end - ev.start) / 2) {
        logged.add(ev.id, null);
        continue;
      }
      const projectId = projectForEvent(ev, rs);
      const p = projectId ? byId.get(projectId) : undefined;
      const e = entries.create({
        projectId,
        description: ev.title || 'Meeting',
        start: ev.start,
        end,
        billable: p?.billableByDefault ?? false,
        source: 'calendar',
      });
      logged.add(ev.id, e.id);
      added++;
      if (Notification.isSupported()) {
        const over = Math.round((end - ev.end) / 60_000);
        new Notification({
          title: `Logged “${ev.title || 'Meeting'}”`,
          body: `${fmtTime(ev.start)}–${fmtTime(end)}${over >= 2 ? `, ran ${over} min over` : ''}${p ? ` · ${p.name}` : ''}. Click the entry to change it.`,
          silent: true,
        }).show();
      }
    }
    if (added) changed();
  } finally {
    running = false;
  }
}

const fmtTime = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export function startMeetingLogger(changed: () => void) {
  stopMeetingLogger();
  timer = setInterval(() => void logFinishedMeetings(changed), CHECK_MS);
  setTimeout(() => void logFinishedMeetings(changed), 10_000);
}

export function stopMeetingLogger() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
