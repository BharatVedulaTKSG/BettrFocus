import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attribute, heuristicDescription, projectForActivity, projectForEvent, ruleCandidates, subtract, union, unloggedBlocks } from '../src/shared/attribution';
import type { Activity, CalendarEvent, ProjectRule, TimeEntry } from '../src/shared/types';

const M = 60_000;
const T0 = new Date(2026, 10, 23, 9).getTime();
let n = 0;
const act = (startMin: number, lenMin: number, app: string, detail = '', context = '', url = '', kind: Activity['kind'] = 'app'): Activity => ({
  id: ++n, kind, app, bundleId: '', detail, context, url, start: T0 + startMin * M, end: T0 + (startMin + lenMin) * M,
});
const rule = (projectId: string, field: ProjectRule['field'], pattern: string): ProjectRule => ({ id: `${field}:${pattern}`, projectId, field, pattern, source: 'manual', createdAt: 0 });
const rules = [rule('acme', 'folder', 'acme-api'), rule('acme', 'host', 'acme.atlassian.net'), rule('beta', 'keyword', 'Beta'), rule('beta', 'app', 'Figma')];

test('union and subtract', () => {
  assert.deepEqual(union([[5, 8], [1, 3], [2, 4]]), [[1, 4], [5, 8]]);
  assert.deepEqual(union([[1, 3], [4, 6]], 1), [[1, 6]]);
  assert.deepEqual(subtract([[0, 10]], [[2, 3], [5, 7]]), [[0, 2], [3, 5], [7, 10]]);
  assert.deepEqual(subtract([[0, 10]], [[0, 10]]), []);
});

test('rules: folder, subdomain host, keyword beats app', () => {
  assert.equal(projectForActivity(act(0, 5, 'Cursor', 'server.ts', 'acme-api'), rules), 'acme');
  assert.equal(projectForActivity(act(0, 5, 'Claude Code', 'Fix auth', '/Users/me/code/acme-api', '', 'claude'), rules), 'acme');
  assert.equal(projectForActivity(act(0, 5, 'Arc', 'ACME-12', 'eu.acme.atlassian.net', 'https://eu.acme.atlassian.net/x'), rules), 'acme');
  assert.equal(projectForActivity(act(0, 5, 'Arc', 'Not it', 'notacme.atlassian.net', 'https://notacme.atlassian.net/x'), rules), null);
  // Figma alone says Beta, but the more specific keyword wins.
  assert.equal(projectForActivity(act(0, 5, 'Figma', 'Acme — Beta onboarding'), [rule('gamma', 'app', 'Figma'), rule('beta', 'keyword', 'beta')]), 'beta');
});

test('attribute picks the dominant project, or nothing when split', () => {
  const rows = [act(0, 40, 'Cursor', 'a.ts', 'acme-api'), act(40, 10, 'Slack', 'general'), act(50, 5, 'Figma', 'x')];
  assert.equal(attribute(rows, rules).projectId, 'acme');
  const split = [act(0, 20, 'Cursor', 'a.ts', 'acme-api'), act(20, 20, 'Figma', 'y')];
  assert.equal(attribute(split, rules).projectId, null);
  assert.equal(attribute(rows, []).projectId, null);
});

test('rule candidates skip known and generic signals', () => {
  const rows = [act(0, 20, 'Cursor', 'a.ts', 'new-repo'), act(20, 10, 'Arc', 'Docs', 'github.com', 'https://github.com/x'), act(30, 10, 'Cursor', 'b.ts', 'acme-api')];
  assert.deepEqual(ruleCandidates(rows, rules).map((c) => `${c.field}:${c.pattern}`), ['folder:new-repo']);
});

test('heuristic description prefers the agent session, then the main window', () => {
  assert.equal(heuristicDescription([act(0, 30, 'Cursor', 'a.ts — acme-api'), act(0, 20, 'Claude Code', 'Add rate limiting', 'acme-api', '', 'claude')], T0, T0 + 60 * M), 'Add rate limiting');
  assert.equal(heuristicDescription([act(0, 30, 'Slack', 'general'), act(30, 20, 'Figma', 'Beta — Onboarding')], T0, T0 + 60 * M), 'Beta — Onboarding');
});

test('unlogged blocks: minus entries, meetings first, short noise dropped', () => {
  const activity = [act(0, 50, 'Cursor', 'a.ts', 'acme-api'), act(50, 40, 'Figma', 'Beta flows'), act(200, 4, 'Mail', 'Inbox')];
  const entries: TimeEntry[] = [{ id: 'e', projectId: 'acme', description: '', start: T0, end: T0 + 30 * M, billable: true, source: 'timer', notes: '' }];
  const ev: CalendarEvent = { id: 'm1', title: 'Beta sync', start: T0 + 60 * M, end: T0 + 90 * M, allDay: false, calendarId: 'c', calendarTitle: 'Work', color: '#000', location: '', url: '', attendees: 3 };
  const blocks = unloggedBlocks({ activity, entries, events: [ev], rules, from: T0, to: T0 + 300 * M, now: T0 + 300 * M });
  assert.deepEqual(blocks.map((b) => [b.kind, (b.start - T0) / M, (b.end - T0) / M]), [['activity', 30, 60], ['meeting', 60, 90]]);
  assert.equal(blocks[0].projectId, 'acme');
  assert.equal(blocks[1].projectId, 'beta'); // "Beta" keyword matches the meeting title
  assert.equal(projectForEvent(ev, [rule('w', 'calendar', 'work')]), 'w');
});

test('a meeting mostly covered by an entry is done', () => {
  const ev: CalendarEvent = { id: 'm1', title: 'Sync', start: T0, end: T0 + 30 * M, allDay: false, calendarId: 'c', calendarTitle: 'Work', color: '#000', location: '', url: '', attendees: 3 };
  const entries: TimeEntry[] = [{ id: 'e', projectId: null, description: '', start: T0, end: T0 + 25 * M, billable: false, source: 'calendar', notes: '' }];
  assert.equal(unloggedBlocks({ activity: [], entries, events: [ev], rules: [], from: T0, to: T0 + 60 * M, now: T0 + 60 * M }).length, 0);
});

test('duplicate blocks of the same work merge, and one next to its entry extends it', () => {
  const rows = [act(0, 18, 'Claude Code', 'UI directions', 'proto', '', 'claude'), act(35, 39, 'Claude Code', 'UI directions', 'proto', '', 'claude')];
  const blocks = unloggedBlocks({ activity: rows, entries: [], events: [], rules: [], from: T0, to: T0 + 200 * M, now: T0 + 200 * M });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].merged, 2);
  assert.deepEqual([(blocks[0].start - T0) / M, (blocks[0].end - T0) / M, blocks[0].activeMs / M], [0, 74, 57]);
  const entries: TimeEntry[] = [{ id: 'e1', projectId: null, description: 'UI directions', start: T0, end: T0 + 18 * M, billable: false, source: 'timer', notes: '' }];
  const after = unloggedBlocks({ activity: rows, entries, events: [], rules: [], from: T0, to: T0 + 200 * M, now: T0 + 200 * M });
  assert.equal(after.length, 1);
  assert.equal(after[0].extendsEntryId, 'e1');
});

test('blocks of different work or far apart stay separate', () => {
  const rows = [act(0, 20, 'Cursor', 'a.ts', 'one'), act(25, 20, 'Figma', 'Other — design'), act(120, 20, 'Cursor', 'a.ts', 'one')];
  const blocks = unloggedBlocks({ activity: rows, entries: [], events: [], rules: [], from: T0, to: T0 + 300 * M, now: T0 + 300 * M, gapMs: 1 * M });
  assert.equal(blocks.length, 3);
});

test('short stretches of only chat, mail or generic sites are not suggested; real work is', () => {
  const chatter = [act(0, 12, 'Slack', 'general'), act(12, 8, 'Arc', 'Home / X', 'x.com', 'https://x.com/home')];
  assert.equal(unloggedBlocks({ activity: chatter, entries: [], events: [], rules: [], from: T0, to: T0 + 100 * M, now: T0 + 100 * M }).length, 0);
  const work = [act(0, 12, 'Linear', 'My issues'), act(12, 8, 'Slack', 'general')];
  assert.equal(unloggedBlocks({ activity: work, entries: [], events: [], rules: [], from: T0, to: T0 + 100 * M, now: T0 + 100 * M }).length, 1);
});
