import { compactRuns } from '../shared/compact';
import type { Activity } from '../shared/types';
import { db, settings } from './db';

/**
 * Daily upkeep, in the background: merges identical touching activity rows (lossless), and, only if you chose a
 * limit in Settings, removes window titles and addresses older than that limit (app, folder or site, and time stay).
 */

const DAY_MS = 86_400_000;

/** Merges identical touching rows before `before`, one day at a time. Returns how many rows went. */
export function compactActivity(before: number): number {
  const first = (db().prepare("SELECT MIN(start) AS t FROM activity WHERE kind = 'app'").get() as { t: number | null }).t;
  if (first === null) return 0;
  const select = db().prepare(
    "SELECT id, kind, app, bundle_id AS bundleId, detail, context, url, start, end FROM activity WHERE kind = 'app' AND start >= ? AND start < ? ORDER BY start",
  );
  const setEnd = db().prepare('UPDATE activity SET end = ? WHERE id = ?');
  const del = db().prepare('DELETE FROM activity WHERE id = ?');
  let removed = 0;
  for (let day = new Date(first).setHours(0, 0, 0, 0); day < before; day += DAY_MS) {
    const { ends, remove } = compactRuns(select.all(day, Math.min(day + DAY_MS, before)) as Activity[]);
    if (!remove.length) continue;
    db().transaction(() => {
      for (const [id, end] of ends) setEnd.run(end, id);
      for (const id of remove) del.run(id);
    })();
    removed += remove.length;
  }
  return removed;
}

/** Only when chosen in Settings: window titles and addresses older than the limit are cleared. */
export function forgetOldTitles(days: number): number {
  if (!days) return 0;
  const cutoff = Date.now() - days * DAY_MS;
  return db().prepare("UPDATE activity SET detail = '', url = '' WHERE kind = 'app' AND end < ? AND (detail != '' OR url != '')").run(cutoff).changes;
}

export function runMaintenance() {
  try {
    const today = new Date().setHours(0, 0, 0, 0);
    const cleared = forgetOldTitles(settings.get().titleRetentionDays);
    const merged = compactActivity(today);
    db().pragma('optimize');
    if (merged || cleared) console.log(`[maintenance] merged ${merged} activity rows, cleared ${cleared} old titles`);
  } catch (e) {
    console.error('[maintenance] failed', e);
  }
}

let timer: NodeJS.Timeout | undefined;

export function startMaintenance() {
  // After startup has settled, then once a day.
  setTimeout(runMaintenance, 2 * 60_000);
  timer = setInterval(runMaintenance, DAY_MS);
}

export function stopMaintenance() {
  if (timer) clearInterval(timer);
}
