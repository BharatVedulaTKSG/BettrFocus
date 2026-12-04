import { app, BrowserWindow, globalShortcut, nativeTheme, shell } from 'electron';
import path from 'node:path';
import { initDb, settings } from './main/db';
import { broadcast, broadcastActivity, registerHandlers } from './main/ipc';
import { startMonitor, stopMonitor } from './main/monitor';
import { startClaudeWatcher, stopClaudeWatcher } from './main/claudeSessions';
import { startCodexWatcher, stopCodexWatcher } from './main/codexSessions';
import { createTray, destroyTray, refreshTray } from './main/tray';
import { startHelper, stopHelper } from './main/helper';
import { watchCalendar } from './main/calendar';
import { startReviewReminder, stopReviewReminder } from './main/review';
import { logFinishedMeetings, startMeetingLogger, stopMeetingLogger } from './main/meetings';
import { mainWindow, setQuickShortcut } from './main/windows';
import { suggestionsChanged, watchSuggestions } from './main/suggestions';
import { startMaintenance, stopMaintenance } from './main/maintenance';

/** `npm run demo`: sample data in the renderer and a fixed 1440×1100 window, for screenshots. The real database is untouched. */
const DEMO = process.env.FOCUS_DEMO === '1';

const createWindow = () => {
  // Light-only interface, so the window material must be light too.
  nativeTheme.themeSource = 'light';
  const win = new BrowserWindow({
    show: false,
    width: 1440,
    height: DEMO ? 1100 : 920,
    ...(DEMO ? { enableLargerThanScreen: true, center: true } : {}),
    minWidth: 1040,
    minHeight: 680,
    titleBarStyle: 'hiddenInset',
    ...(process.platform === 'darwin' ? { vibrancy: 'sidebar' as const, backgroundColor: '#00000000' } : { backgroundColor: '#ffffff' }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: DEMO ? ['--focus-demo'] : [],
    },
  });
  win.once('ready-to-show', () => win.show());
  setTimeout(() => !win.isDestroyed() && !win.isVisible() && win.show(), 5000);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const appUrl = win.webContents.getURL();
    const same = MAIN_WINDOW_VITE_DEV_SERVER_URL ? url.startsWith(MAIN_WINDOW_VITE_DEV_SERVER_URL) : url.split('#')[0] === appUrl.split('#')[0];
    if (!same) event.preventDefault();
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) void win.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  else void win.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
};

// Never touch the Keychain: Chromium otherwise creates "Focus Safe Storage" there, and every new build (a new
// ad-hoc signature) makes macOS ask for the user's password to read it. Focus stores nothing secret.
app.commandLine.appendSwitch('use-mock-keychain');

app.on('ready', () => {
  // A packaged build takes its icon from the bundle; when run from source the Dock would show Electron's.
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(path.join(app.getAppPath(), 'assets', 'icon.png'));
  initDb();
  startHelper();
  watchSuggestions(() => broadcast('suggestions'));
  // Anything that changes what's unlogged: the calendar, meetings logged by themselves, agent sessions found.
  const entriesChanged = () => {
    broadcast('entries');
    suggestionsChanged();
  };
  const agentActivity = () => {
    broadcast('activity');
    suggestionsChanged();
  };
  watchCalendar(() => {
    broadcast('calendar');
    suggestionsChanged();
    void logFinishedMeetings(entriesChanged);
  });
  registerHandlers(refreshTray);
  createWindow();
  createTray();
  if (settings.get().monitorEnabled) startMonitor(broadcastActivity);
  startClaudeWatcher(agentActivity);
  startCodexWatcher(agentActivity);
  startReviewReminder();
  startMeetingLogger(entriesChanged);
  startMaintenance();
  const shortcut = settings.get().quickAddShortcut;
  if (shortcut && !setQuickShortcut(shortcut)) console.warn(`[quick] shortcut ${shortcut} is taken`);
});

app.on('will-quit', () => {
  stopMonitor();
  stopClaudeWatcher();
  stopCodexWatcher();
  stopReviewReminder();
  stopMeetingLogger();
  stopMaintenance();
  stopHelper();
  globalShortcut.unregisterAll();
  destroyTray();
});

// The menu-bar timer keeps running with the window closed; Quit ends it.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  // The quick-add panel doesn't count: closing the main window and clicking the Dock icon brings it back.
  if (!mainWindow()) createWindow();
});
