import { BrowserWindow, ipcMain } from 'electron';
import { Channels, type ChangeScope, type TimerStartInput } from '../shared/ipc';
import type { Activity, EntryInput, EntryPatch, ProjectInput, ProjectPatch, Range, RuleInput, Settings } from '../shared/types';
import { activity, entries, projects, reviewSkipped, rules, settings } from './db';
import { calendarEvents, calendarList, calendarStatus, requestCalendar } from './calendar';
import { aiStatus, describeRange, suggestRange } from './describe';
import { hideQuick, setQuickShortcut, showMain } from './windows';
import { activityChanged, suggestionsChanged, suggestionsFor } from './suggestions';
import { monitorStatus, requestAccessibility, startMonitor, stopMonitor } from './monitor';
import { claudeLastScan, scanClaude } from './claudeSessions';
import { scanCodex } from './codexSessions';
import { appIcons } from './appIcons';

export function broadcast(scope: ChangeScope) {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(Channels.changed, scope);
}

/** The monitor's rows, sent as they are: the renderer merges them instead of reloading the week. */
export function broadcastActivity(rows: Activity[]) {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(Channels.activityDelta, rows);
  activityChanged(rows);
}

export function startTimer(input: TimerStartInput) {
  suggestionsChanged();
  const now = Date.now();
  entries.stopAll(now);
  const e = entries.create({ ...input, start: now, end: null, source: 'timer' });
  broadcast('entries');
  return e;
}

export function stopTimer() {
  suggestionsChanged();
  const e = entries.stopAll(Date.now());
  broadcast('entries');
  return e;
}

export function registerHandlers(onTimerChange: () => void) {
  const h = <A extends unknown[], R>(ch: string, fn: (...a: A) => R) =>
    ipcMain.handle(ch, (_e, ...a) => fn(...(a as A)));

  h(Channels.projectList, () => projects.list());
  h(Channels.projectCreate, (i: ProjectInput) => projects.create(i));
  h(Channels.projectUpdate, (id: string, p: ProjectPatch) => projects.update(id, p));
  h(Channels.projectDelete, (id: string) => projects.remove(id));

  h(Channels.entryList, (r: Range) => entries.list(r));
  h(Channels.entryCreate, (i: EntryInput) => {
    const e = entries.create(i);
    suggestionsChanged();
    if (e.end === null) onTimerChange();
    return e;
  });
  h(Channels.entryUpdate, (id: string, p: EntryPatch) => {
    const e = entries.update(id, p);
    suggestionsChanged();
    onTimerChange();
    return e;
  });
  h(Channels.entryDelete, (id: string) => {
    entries.remove(id);
    suggestionsChanged();
    onTimerChange();
  });
  h(Channels.entryRunning, () => entries.running());
  h(Channels.timerStart, (i: TimerStartInput) => {
    const e = startTimer(i);
    onTimerChange();
    return e;
  });
  h(Channels.timerStop, () => {
    const e = stopTimer();
    onTimerChange();
    return e;
  });

  h(Channels.activityList, (r: Range) => activity.list(r));
  h(Channels.activityClear, () => activity.clear());
  h(Channels.appIcons, (names: string[]) => appIcons(names));
  h(Channels.monitorStatus, () => ({ ...monitorStatus(), claudeLastScan: claudeLastScan() }));
  h(Channels.monitorRequestAccess, () => requestAccessibility());

  h(Channels.ruleList, () => rules.list());
  h(Channels.ruleCreate, (i: RuleInput) => {
    const r = rules.create(i);
    broadcast('rules');
    suggestionsChanged();
    return r;
  });
  h(Channels.ruleRemove, (id: string) => {
    rules.remove(id);
    broadcast('rules');
    suggestionsChanged();
  });

  h(Channels.calendarStatus, () => calendarStatus());
  h(Channels.calendarRequest, async () => {
    const s = await requestCalendar();
    if (s === 'granted') {
      settings.save({ calendarEnabled: true });
      broadcast('calendar');
    }
    return s;
  });
  h(Channels.calendarList, () => calendarList());
  h(Channels.calendarEvents, (r: Range) => calendarEvents(r));

  h(Channels.aiStatus, () => aiStatus());
  h(Channels.aiDescribe, (r: Range) => describeRange(r));
  h(Channels.aiSuggest, (r: Range) => suggestRange(r));

  h(Channels.reviewSkipped, () => reviewSkipped.list());
  h(Channels.suggestionsList, (r: Range) => suggestionsFor(r));
  h(Channels.reviewSkip, (keys: string[]) => {
    reviewSkipped.add(keys);
    broadcast('review');
    suggestionsChanged();
  });

  h(Channels.quickHide, () => hideQuick());
  h(Channels.quickOpenMain, (section?: string) => {
    hideQuick();
    showMain(section);
  });

  h(Channels.settingsGet, () => settings.get());
  h(Channels.settingsSave, (p: Partial<Settings>) => {
    const before = settings.get();
    // A taken or malformed shortcut is refused before anything is saved.
    if (p.quickAddShortcut !== undefined && p.quickAddShortcut !== before.quickAddShortcut && !setQuickShortcut(p.quickAddShortcut))
      throw new Error('That shortcut is taken by another app or isn’t valid. Try another.');
    const next = settings.save(p);
    if (before.monitorEnabled !== next.monitorEnabled) {
      if (next.monitorEnabled) startMonitor(broadcastActivity);
      else stopMonitor();
    }
    if ((!before.claudeSessions || !before.onboarded) && next.claudeSessions && next.onboarded) void scanClaude().then((c) => c && broadcast('activity'));
    if ((!before.codexSessions || !before.onboarded) && next.codexSessions && next.onboarded) void scanCodex().then((c) => c && broadcast('activity'));
    if (before.calendarEnabled !== next.calendarEnabled || before.calendarIds.join() !== next.calendarIds.join()) broadcast('calendar');
    return next;
  });
}
