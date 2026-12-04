import path from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { app } from 'electron';
import type {
  Activity,
  ActivityKind,
  EntryInput,
  EntryPatch,
  Project,
  ProjectInput,
  ProjectRule,
  RuleInput,
  ProjectPatch,
  Range,
  Settings,
  TimeEntry,
} from '../shared/types';

let sqlite: Database.Database | undefined;

/** Ordered schema steps. Append only; never edit a shipped step. */
const MIGRATIONS: string[] = [
  `CREATE TABLE projects (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     client TEXT NOT NULL DEFAULT '',
     color TEXT NOT NULL,
     rate REAL NOT NULL DEFAULT 0,
     currency TEXT NOT NULL,
     billable_default INTEGER NOT NULL DEFAULT 1,
     archived INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE entries (
     id TEXT PRIMARY KEY,
     project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
     description TEXT NOT NULL DEFAULT '',
     start INTEGER NOT NULL,
     end INTEGER,
     billable INTEGER NOT NULL DEFAULT 1,
     source TEXT NOT NULL DEFAULT 'manual'
   );
   CREATE INDEX entries_start ON entries(start);
   CREATE TABLE activity (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     kind TEXT NOT NULL,
     app TEXT NOT NULL,
     bundle_id TEXT NOT NULL DEFAULT '',
     detail TEXT NOT NULL DEFAULT '',
     context TEXT NOT NULL DEFAULT '',
     url TEXT NOT NULL DEFAULT '',
     start INTEGER NOT NULL,
     end INTEGER NOT NULL
   );
   CREATE INDEX activity_range ON activity(start, end);
   CREATE TABLE claude_files (
     path TEXT PRIMARY KEY,
     offset INTEGER NOT NULL,
     mtime INTEGER NOT NULL
   );
   CREATE TABLE claude_sessions (
     session_id TEXT PRIMARY KEY,
     project TEXT NOT NULL,
     title TEXT NOT NULL DEFAULT '',
     last_ts INTEGER NOT NULL,
     activity_id INTEGER
   );
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  // Sessions started by other programs through the Agent SDK (e.g. LeaderOS's own Claude calls) are not your work:
  // remember which sessions are automated and re-read the logs so the existing ones drop out.
  `ALTER TABLE claude_sessions ADD COLUMN automated INTEGER NOT NULL DEFAULT 0;
   DELETE FROM activity WHERE kind = 'claude';
   DELETE FROM claude_files;
   DELETE FROM claude_sessions;`,
  // The first-run welcome: an install that already has data has seen the app, so it skips it.
  `INSERT OR IGNORE INTO settings (key, value)
     SELECT 'onboarded', 'true'
     WHERE EXISTS (SELECT 1 FROM projects) OR EXISTS (SELECT 1 FROM entries) OR EXISTS (SELECT 1 FROM activity);`,
  // Auto-attribution: rules that tie folders, websites, apps, titles and calendars to a project.
  // The day review remembers blocks you chose not to log.
  `CREATE TABLE project_rules (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     field TEXT NOT NULL,
     pattern TEXT NOT NULL,
     source TEXT NOT NULL DEFAULT 'manual',
     created_at INTEGER NOT NULL
   );
   CREATE UNIQUE INDEX project_rules_unique ON project_rules(field, pattern COLLATE NOCASE);
   CREATE TABLE review_skipped (key TEXT PRIMARY KEY, at INTEGER NOT NULL);`,
  // Notes on entries. Meetings logged automatically remember their event, so a deleted one isn't logged again.
  `ALTER TABLE entries ADD COLUMN notes TEXT NOT NULL DEFAULT '';
   CREATE TABLE calendar_logged (event_key TEXT PRIMARY KEY, entry_id TEXT, at INTEGER NOT NULL);`,
  // Descriptions are written once per set of windows and kept; history lookups by app and folder/site get an index.
  `CREATE TABLE descriptions (digest TEXT PRIMARY KEY, text TEXT NOT NULL, via TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE INDEX activity_app_context ON activity(app, context, start);
   CREATE INDEX entries_end ON entries(end);`,
];

export function initDb() {
  if (sqlite) return sqlite;
  sqlite = new Database(path.join(app.getPath('userData'), 'focus.db'));
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const version = sqlite.pragma('user_version', { simple: true }) as number;
  for (let i = version; i < MIGRATIONS.length; i++) {
    sqlite.transaction(() => {
      sqlite!.exec(MIGRATIONS[i]);
      sqlite!.pragma(`user_version = ${i + 1}`);
    })();
  }
  return sqlite;
}

export function db() {
  if (!sqlite) throw new Error('Database not initialised');
  return sqlite;
}

// ── Projects ─────────────────────────────────────────────────────────────

interface ProjectRow {
  id: string;
  name: string;
  client: string;
  color: string;
  rate: number;
  currency: string;
  billable_default: number;
  archived: number;
  created_at: number;
}
const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  client: r.client,
  color: r.color,
  rate: r.rate,
  currency: r.currency,
  billableByDefault: !!r.billable_default,
  archived: !!r.archived,
  createdAt: r.created_at,
});

export const projects = {
  list(): Project[] {
    return (db().prepare('SELECT * FROM projects ORDER BY archived, created_at').all() as ProjectRow[]).map(toProject);
  },
  get(id: string): Project {
    const row = db().prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined;
    if (!row) throw new Error('Project not found');
    return toProject(row);
  },
  create(input: ProjectInput): Project {
    const id = randomUUID();
    db()
      .prepare(
        `INSERT INTO projects (id, name, client, color, rate, currency, billable_default, archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name.trim(),
        input.client.trim(),
        input.color,
        Math.max(0, input.rate),
        input.currency,
        input.billableByDefault ? 1 : 0,
        input.archived ? 1 : 0,
        Date.now(),
      );
    return projects.get(id);
  },
  update(id: string, patch: ProjectPatch): Project {
    const p = { ...projects.get(id), ...patch };
    db()
      .prepare(
        `UPDATE projects SET name = ?, client = ?, color = ?, rate = ?, currency = ?, billable_default = ?, archived = ?
         WHERE id = ?`,
      )
      .run(p.name.trim(), p.client.trim(), p.color, Math.max(0, p.rate), p.currency, p.billableByDefault ? 1 : 0, p.archived ? 1 : 0, id);
    return projects.get(id);
  },
  remove(id: string) {
    db().prepare('DELETE FROM projects WHERE id = ?').run(id);
  },
};

// ── Time entries ─────────────────────────────────────────────────────────

interface EntryRow {
  id: string;
  project_id: string | null;
  description: string;
  start: number;
  end: number | null;
  billable: number;
  source: TimeEntry['source'];
  notes: string;
}
const toEntry = (r: EntryRow): TimeEntry => ({
  id: r.id,
  projectId: r.project_id,
  description: r.description,
  start: r.start,
  end: r.end,
  billable: !!r.billable,
  source: r.source,
  notes: r.notes ?? '',
});

function checkTimes(start: number, end: number | null) {
  if (!Number.isFinite(start)) throw new Error('Start time is missing');
  if (end !== null && end <= start) throw new Error('End must be after start');
}

export const entries = {
  list({ from, to }: Range): TimeEntry[] {
    return (
      db()
        .prepare('SELECT * FROM entries WHERE start < ? AND (end IS NULL OR end > ?) ORDER BY start')
        .all(to, from) as EntryRow[]
    ).map(toEntry);
  },
  get(id: string): TimeEntry {
    const row = db().prepare('SELECT * FROM entries WHERE id = ?').get(id) as EntryRow | undefined;
    if (!row) throw new Error('Entry not found');
    return toEntry(row);
  },
  create(input: EntryInput): TimeEntry {
    checkTimes(input.start, input.end);
    const id = randomUUID();
    db()
      .prepare('INSERT INTO entries (id, project_id, description, start, end, billable, source, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.projectId, input.description.trim(), input.start, input.end, input.billable ? 1 : 0, input.source, (input.notes ?? '').trim());
    return entries.get(id);
  },
  update(id: string, patch: EntryPatch): TimeEntry {
    const e = { ...entries.get(id), ...patch };
    checkTimes(e.start, e.end);
    db()
      .prepare('UPDATE entries SET project_id = ?, description = ?, start = ?, end = ?, billable = ?, source = ?, notes = ? WHERE id = ?')
      .run(e.projectId, e.description.trim(), e.start, e.end, e.billable ? 1 : 0, e.source, (e.notes ?? '').trim(), id);
    return entries.get(id);
  },
  remove(id: string) {
    db().prepare('DELETE FROM entries WHERE id = ?').run(id);
  },
  running(): TimeEntry | null {
    const row = db().prepare('SELECT * FROM entries WHERE end IS NULL ORDER BY start DESC LIMIT 1').get() as
      | EntryRow
      | undefined;
    return row ? toEntry(row) : null;
  },
  /** Ends every running entry at `at`; entries shorter than a minute are dropped as accidental. */
  stopAll(at: number): TimeEntry | null {
    const running = entries.running();
    if (!running) return null;
    db().prepare('UPDATE entries SET end = ? WHERE end IS NULL').run(Math.max(at, running.start + 1000));
    db().prepare('DELETE FROM entries WHERE end IS NOT NULL AND end - start < 60000 AND source = ?').run('timer');
    try {
      return entries.get(running.id);
    } catch {
      return null;
    }
  },
};

/** macOS dialogs and agents that pop up in front for a moment: not work, never shown. */
export const SYSTEM_UI = [
  'UserNotificationCenter',
  'universalAccessAuthWarn',
  'CoreServicesUIAgent',
  'SecurityAgent',
  'loginwindow',
  'ScreenSaverEngine',
  'coreautha',
  'Control Center',
  'Notification Center',
  'SystemUIServer',
  'talagent',
  'AirPlayUIAgent',
  'Software Update',
  'TCC',
  'tccd',
];
const SYSTEM_UI_SQL = SYSTEM_UI.map((s) => `'${s}'`).join(', ');

// ── Activity ─────────────────────────────────────────────────────────────

interface ActivityRow {
  id: number;
  kind: ActivityKind;
  app: string;
  bundle_id: string;
  detail: string;
  context: string;
  url: string;
  start: number;
  end: number;
}
const toActivity = (r: ActivityRow): Activity => ({
  id: r.id,
  kind: r.kind,
  app: r.app,
  bundleId: r.bundle_id,
  detail: r.detail,
  context: r.context,
  url: r.url,
  start: r.start,
  end: r.end,
});

export const activity = {
  list({ from, to }: Range): Activity[] {
    return (
      db().prepare(`SELECT * FROM activity WHERE start < ? AND end > ? AND app != 'Focus' AND app NOT IN (${SYSTEM_UI_SQL}) ORDER BY start`).all(to, from) as ActivityRow[]
    ).map(toActivity);
  },
  insert(a: Omit<Activity, 'id'>): number {
    const r = db()
      .prepare(
        'INSERT INTO activity (kind, app, bundle_id, detail, context, url, start, end) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(a.kind, a.app, a.bundleId, a.detail, a.context, a.url, a.start, a.end);
    return Number(r.lastInsertRowid);
  },
  setEnd(id: number, end: number) {
    db().prepare('UPDATE activity SET end = ? WHERE id = ?').run(end, id);
  },
  setDetail(id: number, detail: string) {
    db().prepare('UPDATE activity SET detail = ? WHERE id = ?').run(detail, id);
  },
  clear() {
    db().exec('DELETE FROM activity; DELETE FROM claude_files; DELETE FROM claude_sessions;');
  },
};

// ── Settings ─────────────────────────────────────────────────────────────

function defaultCurrency() {
  const cc = app.getLocaleCountryCode?.() || '';
  if (cc === 'PL') return 'PLN';
  if (cc === 'GB') return 'GBP';
  if (cc === 'CH') return 'CHF';
  if (['DE', 'FR', 'ES', 'IT', 'NL', 'BE', 'AT', 'IE', 'PT', 'FI', 'GR', 'SK', 'SI', 'LT', 'LV', 'EE', 'HR'].includes(cc))
    return 'EUR';
  return 'USD';
}

const DEFAULTS = (): Settings => ({
  currency: defaultCurrency(),
  monitorEnabled: true,
  idleMinutes: 3,
  browserTabs: true,
  claudeSessions: true,
  codexSessions: true,
  dayStartHour: 8,
  onboarded: false,
  calendarEnabled: false,
  calendarIds: [],
  calendarAutoLog: true,
  reviewHour: 18,
  aiDescriptions: true,
  quickAddShortcut: 'Control+Alt+Space',
  titleRetentionDays: 0,
});

/** Settings are read on every activity event: kept in memory, refreshed on save. */
let settingsCache: Settings | null = null;

export const settings = {
  get(): Settings {
    if (settingsCache) return { ...settingsCache, calendarIds: [...settingsCache.calendarIds] };
    const rows = db().prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    const out = DEFAULTS() as unknown as Record<string, unknown>;
    for (const r of rows) {
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {
        /* ignore a corrupt value; the default stands */
      }
    }
    settingsCache = out as unknown as Settings;
    return { ...settingsCache, calendarIds: [...settingsCache.calendarIds] };
  },
  save(patch: Partial<Settings>): Settings {
    const stmt = db().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    db().transaction(() => {
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) stmt.run(k, JSON.stringify(v));
    })();
    settingsCache = null;
    return settings.get();
  },
};

// ── Project rules ────────────────────────────────────────────────────────

interface RuleRow {
  id: string;
  project_id: string;
  field: ProjectRule['field'];
  pattern: string;
  source: ProjectRule['source'];
  created_at: number;
}
const toRule = (r: RuleRow): ProjectRule => ({
  id: r.id,
  projectId: r.project_id,
  field: r.field,
  pattern: r.pattern,
  source: r.source,
  createdAt: r.created_at,
});

const RULE_FIELDS = new Set(['folder', 'host', 'app', 'keyword', 'calendar']);

export const rules = {
  list(): ProjectRule[] {
    return (db().prepare('SELECT * FROM project_rules ORDER BY created_at').all() as RuleRow[]).map(toRule);
  },
  /** One rule per field and pattern: adding an existing one moves it to the new project. */
  create(input: RuleInput): ProjectRule {
    const pattern = input.pattern.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
    if (!pattern) throw new Error('The rule needs something to match');
    if (!RULE_FIELDS.has(input.field)) throw new Error('Unknown rule type');
    const id = randomUUID();
    db()
      .prepare(
        `INSERT INTO project_rules (id, project_id, field, pattern, source, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(field, pattern COLLATE NOCASE) DO UPDATE SET project_id = excluded.project_id, source = excluded.source`,
      )
      .run(id, input.projectId, input.field, pattern, input.source, Date.now());
    const row = db().prepare('SELECT * FROM project_rules WHERE field = ? AND pattern = ? COLLATE NOCASE').get(input.field, pattern) as RuleRow;
    return toRule(row);
  },
  remove(id: string) {
    db().prepare('DELETE FROM project_rules WHERE id = ?').run(id);
  },
};

// ── Day review ───────────────────────────────────────────────────────────

export const reviewSkipped = {
  list(): string[] {
    return (db().prepare('SELECT key FROM review_skipped').all() as { key: string }[]).map((r) => r.key);
  },
  add(keys: string[]) {
    const stmt = db().prepare('INSERT OR IGNORE INTO review_skipped (key, at) VALUES (?, ?)');
    db().transaction(() => keys.forEach((k) => stmt.run(k, Date.now())))();
  },
};

// ── Stored descriptions ──────────────────────────────────────────────────

/** A description per set of windows: the same work is never described twice, across restarts too. */
export const descriptions = {
  get(digest: string): { text: string; via: 'ai' | 'heuristic' } | null {
    return (db().prepare('SELECT text, via FROM descriptions WHERE digest = ?').get(digest) as { text: string; via: 'ai' | 'heuristic' } | undefined) ?? null;
  },
  set(digest: string, text: string, via: 'ai' | 'heuristic') {
    db().prepare('INSERT INTO descriptions (digest, text, via, at) VALUES (?, ?, ?, ?) ON CONFLICT(digest) DO UPDATE SET text = excluded.text, via = excluded.via, at = excluded.at').run(digest, text, via, Date.now());
  },
};
