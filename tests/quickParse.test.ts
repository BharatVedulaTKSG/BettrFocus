import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuick } from '../src/shared/quickParse';
import type { Project } from '../src/shared/types';

const P = (id: string, name: string, client = ''): Project => ({ id, name, client, color: '#000', rate: 0, currency: 'USD', billableByDefault: true, archived: false, createdAt: 0 });
const projects = [P('p1', 'Northwind', 'Northwind Traders'), P('p2', 'Halcyon app', 'Halcyon Health'), P('p3', 'Atlas UI kit')];
const now = new Date(2026, 10, 23, 15, 7, 30).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();

test('length ending now, project and billable', () => {
  const r = parseQuick('Fixed the login bug 45m @northwind $', projects, now);
  assert.equal(r.description, 'Fixed the login bug');
  assert.equal(r.projectId, 'p1');
  assert.equal(r.billable, true);
  assert.equal(r.durationMs, 45 * 60_000);
  assert.equal(r.end, at(23, 15, 7));
  assert.equal(r.start, at(23, 14, 22));
});

test('hours and minutes forms', () => {
  assert.equal(parseQuick('x 1h30', [], now).durationMs, 90 * 60_000);
  assert.equal(parseQuick('x 1h30m', [], now).durationMs, 90 * 60_000);
  assert.equal(parseQuick('x 1.5h', [], now).durationMs, 90 * 60_000);
  assert.equal(parseQuick('x 2 hrs', [], now).durationMs, 120 * 60_000);
  assert.equal(parseQuick('x 90min', [], now).durationMs, 90 * 60_000);
});

test('a time range, yesterday', () => {
  const r = parseQuick('standup 9:30-9:45 yesterday', projects, now);
  assert.equal(r.description, 'standup');
  assert.equal(r.start, at(22, 9, 30));
  assert.equal(r.end, at(22, 9, 45));
});

test('am/pm on the end applies to both', () => {
  const r = parseQuick('review 2-3:30pm', [], now);
  assert.equal(r.start, at(23, 14));
  assert.equal(r.end, at(23, 15, 30));
});

test('no time starts the timer', () => {
  const r = parseQuick('Design review @halcyon', projects, now);
  assert.equal(r.start, null);
  assert.equal(r.projectId, 'p2');
  assert.equal(r.description, 'Design review');
});

test('project by client word, and an unknown project', () => {
  assert.equal(parseQuick('x @traders', projects, now).projectId, 'p1');
  assert.equal(parseQuick('x @atlasuikit', projects, now).projectId, 'p3');
  const r = parseQuick('x @nope', projects, now);
  assert.equal(r.projectId, null);
  assert.equal(r.projectQuery, 'nope');
});

test('numbers inside words stay in the description', () => {
  const r = parseQuick('Fix HAL-212 onboarding v2', [], now);
  assert.equal(r.description, 'Fix HAL-212 onboarding v2');
  assert.equal(r.start, null);
});

test('!$ is not billable', () => {
  assert.equal(parseQuick('x 10m !$', [], now).billable, false);
});
