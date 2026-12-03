import type { CalendarAccess, CalendarEvent, CalendarInfo, Range } from '../shared/types';
import { settings } from './db';
import { helperAvailable, helperCall, onHelperEvent } from './helper';

/** The Mac's calendars through EventKit (focus-helper). Read only: Focus never writes to your calendar. */

export async function calendarStatus(): Promise<CalendarAccess> {
  if (!helperAvailable()) return 'unavailable';
  try {
    return await helperCall<CalendarAccess>('calendar.status');
  } catch {
    return 'unavailable';
  }
}

/** Shows the macOS Calendar access prompt (once; afterwards it's System Settings → Privacy & Security → Calendars). */
export async function requestCalendar(): Promise<CalendarAccess> {
  if (!helperAvailable()) return 'unavailable';
  // The prompt waits for the person, so no short timeout.
  return helperCall<CalendarAccess>('calendar.request', {}, 10 * 60_000).catch(() => 'unavailable' as const);
}

export async function calendarList(): Promise<CalendarInfo[]> {
  if (!helperAvailable()) return [];
  return helperCall<CalendarInfo[]>('calendar.list').catch(() => []);
}

export async function calendarEvents({ from, to }: Range): Promise<CalendarEvent[]> {
  const cfg = settings.get();
  if (!cfg.calendarEnabled || !helperAvailable()) return [];
  try {
    const events = await helperCall<CalendarEvent[]>('calendar.events', { from, to, ids: cfg.calendarIds }, 8000);
    return events.sort((a, b) => a.start - b.start);
  } catch {
    return [];
  }
}

/** Calls `changed` when anything in the calendar database changes (an edit here, a sync from the server). */
export function watchCalendar(changed: () => void) {
  let t: NodeJS.Timeout | undefined;
  return onHelperEvent((e) => {
    if (e !== 'calendarChanged') return;
    // A sync fires a burst of notifications.
    clearTimeout(t);
    t = setTimeout(changed, 500);
  });
}
