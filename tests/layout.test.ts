import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutDay } from '../src/renderer/features/calendar/layout';

const M = 60_000;
const day = new Date(2026, 10, 23).getTime();
const at = (h: number, m = 0) => day + (h * 60 + m) * M;
const it = (id: string, a: number, b: number) => ({ id, start: a, end: b });

test('two meetings at the same time sit side by side', () => {
  const segs = layoutDay([it('a', at(9), at(9, 30)), it('b', at(9), at(9, 30))], day, at(12));
  assert.deepEqual(segs.map((s) => [s.item.id, s.col, s.cols]), [['a', 0, 2], ['b', 1, 2]]);
});

test('back-to-back 15-minute items keep the full width; shorter ones are packed as 15 minutes', () => {
  const full = layoutDay([it('a', at(9), at(9, 15)), it('b', at(9, 15), at(9, 30))], day, at(12));
  assert.deepEqual(full.map((s) => [s.item.id, s.col, s.cols]), [['a', 0, 1], ['b', 0, 1]]);
  // A 5-minute item is drawn taller than it lasts: the next one goes beside it.
  const short = layoutDay([it('a', at(9), at(9, 5)), it('b', at(9, 5), at(9, 30))], day, at(12));
  assert.deepEqual(short.map((s) => [s.item.id, s.col, s.cols]), [['a', 0, 2], ['b', 1, 2]]);
});

test('separate items keep the full width', () => {
  const segs = layoutDay([it('a', at(9), at(10)), it('b', at(11), at(12)), it('c', at(11, 30), at(13))], day, at(14));
  assert.deepEqual(segs.map((s) => [s.item.id, s.col, s.cols]), [['a', 0, 1], ['b', 0, 2], ['c', 1, 2]]);
});
