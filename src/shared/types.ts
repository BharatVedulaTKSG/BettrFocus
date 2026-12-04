// Shared between the main process and the renderer. All times are epoch milliseconds.

export interface Project {
  id: string;
  name: string;
  client: string;
  color: string;
  /** Hourly rate in `currency`. 0 = internal / not billed. */
  rate: number;
  currency: string;
  /** New entries on this project start as billable. */
  billableByDefault: boolean;
  archived: boolean;
  createdAt: number;
}
export type ProjectInput = Omit<Project, 'id' | 'createdAt' | 'archived'> & { archived?: boolean };
export type ProjectPatch = Partial<ProjectInput>;

export type EntrySource = 'manual' | 'calendar' | 'timer' | 'activity';

export interface TimeEntry {
  id: string;
  projectId: string | null;
  description: string;
  start: number;
  /** null while the timer is running. */
  end: number | null;
  billable: boolean;
  source: EntrySource;
  /** Free text: what happened during this time. */
  notes: string;
}
export type EntryInput = Omit<TimeEntry, 'id' | 'notes'> & { notes?: string };
export type EntryPatch = Partial<EntryInput>;

/**
 * `app`: the frontmost window, sampled. `claude`: a Claude Code session, read from ~/.claude/projects.
 * `codex`: a Codex session, read from ~/.codex/sessions.
 */
export type ActivityKind = 'app' | 'claude' | 'codex';

/** Coding-agent sessions run alongside whatever app is in front; their `app` is the agent's name. */
export const AGENT_APPS = { claude: 'Claude Code', codex: 'Codex' } as const;
export const isAgent = (a: { kind: ActivityKind }) => a.kind !== 'app';
export const isAgentApp = (name: string | null | undefined) => name === AGENT_APPS.claude || name === AGENT_APPS.codex;

export interface Activity {
  id: number;
  kind: ActivityKind;
  /** App name ("Figma", "Google Chrome"), or the agent ("Claude Code", "Codex"). */
  app: string;
  bundleId: string;
  /** What inside the app: window title / file / tab title / session title. */
  detail: string;
  /** Secondary context: web host for browsers, project folder for agent sessions. */
  context: string;
  url: string;
  start: number;
  end: number;
}

export interface Settings {
  currency: string;
  monitorEnabled: boolean;
  /** Stop counting after this many minutes without keyboard or mouse input. */
  idleMinutes: number;
  browserTabs: boolean;
  claudeSessions: boolean;
  codexSessions: boolean;
  /** Hour the week view scrolls to when it opens. */
  dayStartHour: number;
  /** Set when the first-run welcome is finished. Nothing is recorded before that. */
  onboarded: boolean;
  /** Show events from the Mac's Calendar app (EventKit) in the week view and the day review. */
  calendarEnabled: boolean;
  /** Calendar identifiers to show. Empty: every calendar. */
  calendarIds: string[];
  /** Log meetings as time entries when they end (stretched when the call runs over). */
  calendarAutoLog: boolean;
  /** Hour (0–23) the day review reminder appears when time is left unlogged. -1: never. */
  reviewHour: number;
  /** Write entry descriptions with the on-device model (Apple Intelligence) when it is available. */
  aiDescriptions: boolean;
  /** Window titles and addresses older than this many days are cleared (app, folder/site and time stay). 0: keep forever. */
  titleRetentionDays: number;
  /** Electron accelerator for the quick-add window. Empty: no shortcut. */
  quickAddShortcut: string;
}

// ── Auto-attribution ───────────────────────────────────────────────────

/**
 * What a rule looks at:
 * `folder` the editor workspace or agent project folder · `host` a website (and its subdomains) ·
 * `app` an app by name · `keyword` text in a window, tab or meeting title · `calendar` a calendar by name.
 */
export type RuleField = 'folder' | 'host' | 'app' | 'keyword' | 'calendar';

export interface ProjectRule {
  id: string;
  projectId: string;
  field: RuleField;
  pattern: string;
  /** `learned`: offered after logging activity to the project and accepted. */
  source: 'manual' | 'learned';
  createdAt: number;
}
export type RuleInput = Omit<ProjectRule, 'id' | 'createdAt'>;

// ── Calendar ───────────────────────────────────────────────────────────

export type CalendarAccess = 'granted' | 'denied' | 'notDetermined' | 'unavailable';

export interface CalendarInfo {
  id: string;
  title: string;
  color: string;
  /** The account it belongs to: iCloud, Google, Exchange… */
  source: string;
}

export interface CalendarEvent {
  /** Unique per occurrence (recurring events repeat their identifier). */
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  calendarId: string;
  calendarTitle: string;
  color: string;
  location: string;
  url: string;
  attendees: number;
}

// ── On-device descriptions ─────────────────────────────────────────────

export interface AiStatus {
  /** The on-device model can be used right now. */
  available: boolean;
  /** Why not, in a few words, when it can't. */
  reason: string;
}

/** A proposed entry for a stretch of time: what it was, and which project it belongs to. */
export interface SuggestResult {
  text: string;
  via: 'ai' | 'heuristic';
  projectId: string | null;
  /** `rule`: one of your auto-assign rules. `history`: past entries during the same folders, sites or windows. */
  projectFrom: 'rule' | 'history' | null;
}

export interface DescribeResult {
  text: string;
  /** `ai`: written by the on-device model. `heuristic`: the longest window, session or meeting title. */
  via: 'ai' | 'heuristic';
}

export interface MonitorStatus {
  enabled: boolean;
  /** Accessibility access lets Focus read window titles (otherwise only the app name is known). */
  accessibility: boolean;
  idle: boolean;
  current: { app: string; detail: string; since: number } | null;
  claudeLastScan: number | null;
  /** Work done since launch, for measuring efficiency: samples received, database writes, rows pushed to windows. */
  stats?: { since: number; samples: number; writes: number; pushes: number };
  /** Available only inside the Mac app. */
  native: boolean;
}

export interface Range {
  from: number;
  to: number;
}
