import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeActivity } from '../src/renderer/lib/merge';
import type { Activity } from '../src/shared/types';

const row = (id: number, start: number, end: number): Activity => ({ id, kind: 'app', app: 'X', bundleId: '', detail: '', context: '', url: '', start, end });

test('pushed rows replace by id, add new ones in order, and skip ranges they do not touch', () => {
  const list = [row(1, 0, 10), row(2, 10, 20)];
  const next = mergeActivity(list, [row(2, 10, 30), row(3, 30, 40), row(4, 500, 600)], 0, 100);
  assert.deepEqual(next.map((a) => [a.id, a.end]), [[1, 10], [2, 30], [3, 40]]);
});

test('nothing new: the same array comes back, so nothing re-renders', () => {
  const list = [row(1, 0, 10)];
  assert.equal(mergeActivity(list, [row(1, 0, 10), row(9, 200, 300)], 0, 100), list);
});
