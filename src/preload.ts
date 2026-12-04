import { contextBridge, ipcRenderer } from 'electron';
import { Channels, type ChangeScope, type FocusApi } from './shared/ipc';
import type { Activity } from './shared/types';

const call =
  <A extends unknown[], R>(ch: string) =>
  (...a: A) =>
    ipcRenderer.invoke(ch, ...a) as Promise<R>;

const api: FocusApi = {
  projects: {
    list: call(Channels.projectList),
    create: call(Channels.projectCreate),
    update: call(Channels.projectUpdate),
    remove: call(Channels.projectDelete),
  },
  entries: {
    list: call(Channels.entryList),
    create: call(Channels.entryCreate),
    update: call(Channels.entryUpdate),
    remove: call(Channels.entryDelete),
    running: call(Channels.entryRunning),
  },
  timer: {
    start: call(Channels.timerStart),
    stop: call(Channels.timerStop),
  },
  activity: {
    list: call(Channels.activityList),
    clear: call(Channels.activityClear),
  },
  apps: {
    icons: call(Channels.appIcons),
  },
  monitor: {
    status: call(Channels.monitorStatus),
    requestAccess: call(Channels.monitorRequestAccess),
  },
  settings: {
    get: call(Channels.settingsGet),
    save: call(Channels.settingsSave),
  },
  rules: {
    list: call(Channels.ruleList),
    create: call(Channels.ruleCreate),
    remove: call(Channels.ruleRemove),
  },
  calendar: {
    status: call(Channels.calendarStatus),
    request: call(Channels.calendarRequest),
    list: call(Channels.calendarList),
    events: call(Channels.calendarEvents),
  },
  ai: {
    status: call(Channels.aiStatus),
    describe: call(Channels.aiDescribe),
    suggest: call(Channels.aiSuggest),
  },
  suggestions: {
    list: call(Channels.suggestionsList),
  },
  review: {
    skipped: call(Channels.reviewSkipped),
    skip: call(Channels.reviewSkip),
  },
  quick: {
    hide: call(Channels.quickHide),
    openMain: call(Channels.quickOpenMain),
    onShow: (cb) => {
      const l = () => cb();
      ipcRenderer.on(Channels.quickShow, l);
      return () => ipcRenderer.removeListener(Channels.quickShow, l);
    },
  },
  onActivity: (cb) => {
    const l = (_e: unknown, rows: Activity[]) => cb(rows);
    ipcRenderer.on(Channels.activityDelta, l);
    return () => ipcRenderer.removeListener(Channels.activityDelta, l);
  },
  onNavigate: (cb) => {
    const l = (_e: unknown, section: string) => cb(section);
    ipcRenderer.on(Channels.navigate, l);
    return () => ipcRenderer.removeListener(Channels.navigate, l);
  },
  onChanged: (cb) => {
    const l = (_e: unknown, scope: ChangeScope) => cb(scope);
    ipcRenderer.on(Channels.changed, l);
    return () => ipcRenderer.removeListener(Channels.changed, l);
  },
};

contextBridge.exposeInMainWorld('focusApp', api);
// Demo mode (`npm run demo`): the renderer swaps in sample data and a fixed clock.
contextBridge.exposeInMainWorld('focusDemo', process.argv.includes('--focus-demo'));
