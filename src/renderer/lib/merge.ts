import type { Activity } from '@/shared/types';

/** Merges pushed rows into a cached activity list for [from, to): replaced by id, added when new, kept in order. */
export function mergeActivity(list: Activity[], rows: Activity[], from: number, to: number): Activity[] {
  const byId = new Map(list.map((a) => [a.id, a]));
  let changed = false;
  for (const r of rows) {
    if (!(r.start < to && r.end > from)) continue;
    const old = byId.get(r.id);
    if (old && old.end === r.end && old.start === r.start) continue;
    byId.set(r.id, r);
    changed = true;
  }
  return changed ? [...byId.values()].sort((a, b) => a.start - b.start) : list;
}
