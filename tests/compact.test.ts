import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactRuns } from '../src/shared/compact';
import type { Activity } from '../src/shared/types';

const r = (id: number, start: number, end: number, detail = 'a.ts', kind: Activity['kind'] = 'app'): Activity => ({ id, kind, app: 'Cursor', bundleId: 'x', detail, context: 'repo', url: '', start, end });

test('identical touching rows merge into the first; the time covered is unchanged', () => {
  const { ends, remove } = compactRuns([r(1, 0, 1000), r(2, 1500, 3000), r(3, 3000, 5000)]);
  assert.deepEqual([...ends], [[1, 5000]]);
  assert.deepEqual(remove, [2, 3]);
});

test('different windows, gaps and agent sessions are left alone', () => {
  const { ends, remove } = compactRuns([r(1, 0, 1000), r(2, 1000, 2000, 'b.ts'), r(3, 10_000, 11_000, 'b.ts'), r(4, 11_000, 12_000, 'b.ts', 'claude')]);
  assert.equal(ends.size, 0);
  assert.deepEqual(remove, []);
});
