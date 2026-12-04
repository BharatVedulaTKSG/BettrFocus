// Lossless compaction of the activity stream: neighbouring app rows that say exactly the same thing become one.

import type { Activity } from './types';

/** Rows this close together (ms) with identical content are one run that was split (a restart, a bridge). */
export const TOUCH_MS = 1000;

const same = (a: Activity, b: Activity) =>
  a.kind === 'app' && b.kind === 'app' && a.app === b.app && a.bundleId === b.bundleId && a.detail === b.detail && a.context === b.context && a.url === b.url;

/**
 * For rows sorted by start: which rows to stretch and which to delete so that each run of identical, touching rows is a
 * single row. Nothing is lost: the merged row covers exactly the time the pieces covered.
 */
export function compactRuns(rows: Activity[]): { ends: Map<number, number>; remove: number[] } {
  const ends = new Map<number, number>();
  const remove: number[] = [];
  let head: Activity | null = null;
  let headEnd = 0;
  for (const r of rows) {
    if (head && same(head, r) && r.start - headEnd <= TOUCH_MS && r.start >= head.start) {
      headEnd = Math.max(headEnd, r.end);
      ends.set(head.id, headEnd);
      remove.push(r.id);
      continue;
    }
    head = r;
    headEnd = r.end;
  }
  return { ends, remove };
}
