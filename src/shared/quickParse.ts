// The quick-add line: "Fixed the login bug 45m @northwind $", "standup 9:30-9:45 yesterday", "1h30 design review".
// Pure: the window shows what it understood before anything is saved.

import type { Project } from './types';

export interface QuickParse {
  description: string;
  /** Matched project, or null. `projectQuery` is what was typed after @. */
  projectId: string | null;
  projectQuery: string | null;
  /** True / false when $ or !$ was typed; null: the project's default. */
  billable: boolean | null;
  /** A finished entry when a length or a time range was given; otherwise the line starts the timer. */
  start: number | null;
  end: number | null;
  /** Length typed ("45m"), when the range came from it. */
  durationMs: number | null;
}

const MIN = 60_000;

/** "45m", "1h", "1h30", "1h30m", "1.5h", "90min", "2 hrs". */
const DURATION = /(?:^|\s)(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hours?)(?:\s*(\d{1,2})\s*(?:m|min|mins)?)?(?=\s|$)|(?:^|\s)(\d+)\s*(m|min|mins|minutes?)(?=\s|$)/i;
/** "9-10", "9:30-10:15", "14.00–15.30", "9am-11am". */
const RANGE = /(?:^|\s)(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*[-–]\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?(?=\s|$)/i;
const DAY_WORD = /(?:^|\s)(today|yesterday)(?=\s|$)/i;
const PROJECT = /(?:^|\s)@([^\s@$]+)/;
const BILLABLE = /(?:^|\s)(!?\$)(?=\s|$)/;

const to24 = (h: number, ampm: string | undefined) => {
  if (!ampm) return h;
  const pm = ampm.toLowerCase() === 'pm';
  return (h % 12) + (pm ? 12 : 0);
};

function startOfDay(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function at(day: number, h: number, m: number) {
  const d = new Date(day);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

/** Best project for a typed fragment: exact name, then prefix of a word in name or client, then substring. */
export function matchProject(q: string, projects: Project[]): Project | null {
  const s = q.toLowerCase().replace(/[-_]/g, ' ');
  const live = projects.filter((p) => !p.archived);
  const key = (p: Project) => p.name.toLowerCase();
  return (
    live.find((p) => key(p) === s) ??
    live.find((p) => key(p).replace(/\s+/g, '') === s.replace(/\s+/g, '')) ??
    live.find((p) => [...key(p).split(/\s+/), ...p.client.toLowerCase().split(/\s+/)].some((w) => w.startsWith(s))) ??
    live.find((p) => key(p).includes(s) || p.client.toLowerCase().includes(s)) ??
    null
  );
}

export function parseQuick(input: string, projects: Project[], now = Date.now()): QuickParse {
  let rest = ` ${input} `;
  const take = (m: RegExpMatchArray | null) => {
    if (m) rest = rest.replace(m[0], ' ');
    return m;
  };

  const p = take(rest.match(PROJECT));
  const projectQuery = p ? p[1] : null;
  const project = projectQuery ? matchProject(projectQuery, projects) : null;

  const b = take(rest.match(BILLABLE));
  const billable = b ? b[1] === '$' : null;

  const dw = take(rest.match(DAY_WORD));
  const yesterday = dw?.[1].toLowerCase() === 'yesterday';
  const day = startOfDay(now) - (yesterday ? 24 * 3_600_000 : 0);
  // "yesterday" moves the day; "now" for a length means the end of that day's work… or now, today.
  const anchor = yesterday ? Math.min(now - 24 * 3_600_000, at(day, 18, 0)) : now;

  let start: number | null = null;
  let end: number | null = null;
  let durationMs: number | null = null;

  const r = take(rest.match(RANGE));
  if (r) {
    const ampmEnd = r[6];
    // "9-11am": the am/pm on the end applies to the start too.
    const h1 = to24(Number(r[1]), r[3] ?? ampmEnd);
    const h2 = to24(Number(r[4]), ampmEnd ?? r[3]);
    const m1 = Number(r[2] ?? 0);
    const m2 = Number(r[5] ?? 0);
    if (h1 < 24 && h2 <= 24 && m1 < 60 && m2 < 60) {
      start = at(day, h1, m1);
      end = at(day, h2, m2);
      if (end <= start) end += 24 * 3_600_000;
    }
  } else {
    const d = take(rest.match(DURATION));
    if (d) {
      const ms = d[1]
        ? Number(d[1].replace(',', '.')) * 60 * MIN + Number(d[3] ?? 0) * MIN
        : Number(d[4]) * MIN;
      if (ms > 0 && ms <= 24 * 60 * MIN) {
        durationMs = Math.round(ms / MIN) * MIN;
        end = Math.floor(anchor / MIN) * MIN;
        start = end - durationMs;
      }
    }
  }

  return {
    description: rest.replace(/\s+/g, ' ').trim(),
    projectId: project?.id ?? null,
    projectQuery,
    billable,
    start,
    end,
    durationMs,
  };
}
