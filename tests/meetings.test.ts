import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actualEnd, isMeeting } from '../src/shared/meetings';
import type { Activity, CalendarEvent } from '../src/shared/types';

const M = 60_000;
const T0 = new Date(2026, 10, 23, 9).getTime();
const ev: CalendarEvent = { id: 'e', title: 'Daily Dev Sync', start: T0, end: T0 + 30 * M, allDay: false, calendarId: 'c', calendarTitle: 'Calendar', color: '#000', location: 'Microsoft Teams Meeting', url: '', attendees: 6 };
let n = 0;
const act = (s: number, len: number, app: string, detail: string): Activity => ({ id: ++n, kind: 'app', app, bundleId: '', detail, context: '', url: '', start: T0 + s * M, end: T0 + (s + len) * M });

test('a call that runs over stretches to when it ended', () => {
  const rows = [act(0, 25, 'Microsoft Teams', 'Daily Dev Sync | Microsoft Teams'), act(25, 17, 'Microsoft Teams', 'Meeting compact view')];
  assert.equal((actualEnd(ev, rows) - T0) / M, 42);
});

test('Teams chat after the meeting does not count', () => {
  const rows = [act(0, 30, 'Microsoft Teams', 'Daily Dev Sync | Microsoft Teams'), act(30, 40, 'Microsoft Teams', 'Chat | Alex | Microsoft Teams')];
  assert.equal((actualEnd(ev, rows) - T0) / M, 30);
});

test('a call that ended early keeps the scheduled end; an unrelated later call is ignored', () => {
  assert.equal((actualEnd(ev, [act(0, 10, 'zoom.us', 'Zoom Meeting')]) - T0) / M, 30);
  assert.equal((actualEnd(ev, [act(50, 20, 'zoom.us', 'Zoom Meeting')]) - T0) / M, 30);
});

test('real meetings vs personal calendar blocks', () => {
  assert.equal(isMeeting(ev), true);
  assert.equal(isMeeting({ ...ev, attendees: 0, location: '', title: 'Focus time' }), false);
  assert.equal(isMeeting({ ...ev, attendees: 0, url: 'https://zoom.us/j/123', location: '' }), true);
  assert.equal(isMeeting({ ...ev, allDay: true }), false);
});
