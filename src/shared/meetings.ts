// Meetings from the calendar as time: which events are real meetings, and when a call actually ended.

import type { Activity, CalendarEvent } from './types';
import type { Span } from './attribution';

/** A call is over once its app has been out of sight this long. */
export const SETTLE_MS = 3 * 60_000;
/** Longest overrun Focus will believe. */
export const MAX_OVERRUN = 90 * 60_000;

const MEETING_APPS = /^(Microsoft Teams.*|zoom\.us|Zoom|Webex|Cisco Webex Meetings|FaceTime|Around|Tuple|Pop|Whereby|Discord)$/i;
const MEETING_HOSTS = /(^|\.)(meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|zoom\.us|webex\.com|whereby\.com|around\.co)$/i;
const MEETING_LINK = /(teams\.microsoft|teams\.live|zoom\.us|meet\.google|webex|whereby|around\.co|facetime|microsoft teams meeting|zoom meeting)/i;

export const isCallActivity = (a: Activity) =>
  a.kind === 'app' && (MEETING_APPS.test(a.app) || (!!a.context && MEETING_HOSTS.test(a.context)));

/** A real meeting with people, not a block you put in your own calendar ("Focus time", "Lunch"). */
export const isMeeting = (e: CalendarEvent) => !e.allDay && (e.attendees >= 2 || MEETING_LINK.test(`${e.url} ${e.location}`));

/** When the call actually ended: the end of the call app's activity that runs on past the scheduled end. */
export function actualEnd(ev: CalendarEvent, rows: Activity[]): number {
  // Teams and Slack are also chat apps: only windows that look like a call (or carry the meeting's name) count.
  const title = ev.title.trim().toLowerCase().slice(0, 24);
  const looksLikeCall = (a: Activity) => {
    const d = a.detail.toLowerCase();
    return /meet|call|huddle|zoom|webinar|webex|facetime|sharing|presenting/.test(d) || (!!title && d.includes(title));
  };
  const calls = rows
    .filter((a) => isCallActivity(a) && looksLikeCall(a))
    .map((a): Span => [a.start, a.end])
    .sort((x, y) => x[0] - y[0]);
  let end = ev.end;
  for (const [a, b] of calls) {
    if (b <= ev.start) continue;
    // Contiguous with what we have (a few minutes' gap for a glance at another window).
    if (a > end + SETTLE_MS) break;
    end = Math.max(end, b);
  }
  return Math.min(end, ev.end + MAX_OVERRUN);
}

