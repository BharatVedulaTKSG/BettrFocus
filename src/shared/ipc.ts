import type { Suggestion } from './attribution';
import type {
  Activity,
  AiStatus,
  CalendarAccess,
  CalendarEvent,
  CalendarInfo,
  DescribeResult,
  SuggestResult,
  ProjectRule,
  RuleInput,
  EntryInput,
  EntryPatch,
  MonitorStatus,
  Project,
  ProjectInput,
  ProjectPatch,
  Range,
  Settings,
  TimeEntry,
} from './types';

export const Channels = {
  projectList: 'project:list',
  projectCreate: 'project:create',
  projectUpdate: 'project:update',
  projectDelete: 'project:delete',
  entryList: 'entry:list',
  entryCreate: 'entry:create',
  entryUpdate: 'entry:update',
  entryDelete: 'entry:delete',
  entryRunning: 'entry:running',
  timerStart: 'timer:start',
  timerStop: 'timer:stop',
  activityList: 'activity:list',
  activityClear: 'activity:clear',
  appIcons: 'apps:icons',
  monitorStatus: 'monitor:status',
  monitorRequestAccess: 'monitor:request-access',
  settingsGet: 'settings:get',
  settingsSave: 'settings:save',
  ruleList: 'rule:list',
  ruleCreate: 'rule:create',
  ruleRemove: 'rule:remove',
  calendarStatus: 'calendar:status',
  calendarRequest: 'calendar:request',
  calendarList: 'calendar:list',
  calendarEvents: 'calendar:events',
  aiStatus: 'ai:status',
  aiDescribe: 'ai:describe',
  aiSuggest: 'ai:suggest',
  reviewSkipped: 'review:skipped',
  reviewSkip: 'review:skip',
  suggestionsList: 'suggestions:list',
  quickHide: 'quick:hide',
  quickOpenMain: 'quick:open-main',
  /** main → renderer: entries / activity changed outside the renderer (tray, monitor). */
  changed: 'data:changed',
  /** main → renderer: activity rows added or changed (the monitor), to merge in place of a refetch. */
  activityDelta: 'activity:delta',
  /** main → renderer: open a screen (a notification or the menu bar asked for it). */
  navigate: 'app:navigate',
  /** main → quick-add window: it was just shown; reset and focus. */
  quickShow: 'quick:show',
} as const;

export type ChangeScope = 'entries' | 'activity' | 'projects' | 'rules' | 'calendar' | 'review' | 'suggestions';

export interface TimerStartInput {
  projectId: string | null;
  description: string;
  billable: boolean;
}

export interface FocusApi {
  projects: {
    list: () => Promise<Project[]>;
    create: (input: ProjectInput) => Promise<Project>;
    update: (id: string, patch: ProjectPatch) => Promise<Project>;
    remove: (id: string) => Promise<void>;
  };
  entries: {
    list: (range: Range) => Promise<TimeEntry[]>;
    create: (input: EntryInput) => Promise<TimeEntry>;
    update: (id: string, patch: EntryPatch) => Promise<TimeEntry>;
    remove: (id: string) => Promise<void>;
    running: () => Promise<TimeEntry | null>;
  };
  timer: {
    start: (input: TimerStartInput) => Promise<TimeEntry>;
    stop: () => Promise<TimeEntry | null>;
  };
  activity: {
    list: (range: Range) => Promise<Activity[]>;
    clear: () => Promise<void>;
  };
  apps: {
    /** App name → PNG data URL of its icon, or null when there is none worth showing. */
    icons: (names: string[]) => Promise<Record<string, string | null>>;
  };
  monitor: {
    status: () => Promise<MonitorStatus>;
    requestAccess: () => Promise<boolean>;
  };
  settings: {
    get: () => Promise<Settings>;
    save: (patch: Partial<Settings>) => Promise<Settings>;
  };
  rules: {
    list: () => Promise<ProjectRule[]>;
    /** One rule per type and pattern: an existing one moves to the new project. */
    create: (input: RuleInput) => Promise<ProjectRule>;
    remove: (id: string) => Promise<void>;
  };
  calendar: {
    status: () => Promise<CalendarAccess>;
    request: () => Promise<CalendarAccess>;
    list: () => Promise<CalendarInfo[]>;
    events: (range: Range) => Promise<CalendarEvent[]>;
  };
  ai: {
    status: () => Promise<AiStatus>;
    /** A description for what happened in a stretch of time. */
    describe: (range: Range) => Promise<DescribeResult>;
    /** Description and project for a stretch of time: rules first, then what you logged before during the same work. */
    suggest: (range: Range) => Promise<SuggestResult>;
  };
  suggestions: {
    /** Unlogged blocks to approve, computed and cached in the main process, described in the background. */
    list: (range: Range) => Promise<Suggestion[]>;
  };
  review: {
    skipped: () => Promise<string[]>;
    skip: (keys: string[]) => Promise<void>;
  };
  quick: {
    hide: () => Promise<void>;
    openMain: (section?: string) => Promise<void>;
    onShow: (cb: () => void) => () => void;
  };
  onChanged: (cb: (scope: ChangeScope) => void) => () => void;
  onNavigate: (cb: (section: string) => void) => () => void;
  /** New or changed activity rows, pushed as they happen. */
  onActivity: (cb: (rows: Activity[]) => void) => () => void;
}
