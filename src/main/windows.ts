import path from 'node:path';
import { app, BrowserWindow, globalShortcut, screen } from 'electron';
import { Channels } from '../shared/ipc';

/** The quick-add panel and the hotkey that summons it, plus finding the main window from the menu bar or a notification. */

let quick: BrowserWindow | null = null;
let shortcut = '';

export const isQuickWindow = (w: BrowserWindow) => w === quick;

export function mainWindow(): BrowserWindow | undefined {
  return BrowserWindow.getAllWindows().find((w) => w !== quick && !w.isDestroyed());
}

/** Brings the main window up (creating it if it was closed), optionally on a given screen. */
export function showMain(section?: string) {
  const w = mainWindow();
  if (!w) {
    app.emit('activate');
    if (section) {
      // The new window loads first; tell it where to go once it can listen.
      const later = mainWindow();
      later?.webContents.once('did-finish-load', () => later.webContents.send(Channels.navigate, section));
    }
    return;
  }
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  app.focus({ steal: true });
  if (section) w.webContents.send(Channels.navigate, section);
}

function createQuick() {
  const win = new BrowserWindow({
    width: 640,
    height: 360,
    show: false,
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    // A non-activating panel, like Spotlight: it takes the keyboard without bringing Focus's main window forward.
    type: 'panel',
    transparent: true,
    hasShadow: true,
    vibrancy: 'popover',
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.on('blur', () => hideQuick());
  win.on('closed', () => (quick = null));
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) void win.loadURL(`${MAIN_WINDOW_VITE_DEV_SERVER_URL}#quick`);
  else void win.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`), { hash: 'quick' });
  return win;
}

export function showQuick() {
  if (!quick || quick.isDestroyed()) quick = createQuick();
  const win = quick;
  // On the screen with the pointer, a third of the way down, like Spotlight.
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const [w] = win.getSize();
  win.setPosition(Math.round(workArea.x + (workArea.width - w) / 2), Math.round(workArea.y + workArea.height * 0.22));
  const reveal = () => {
    win.show();
    win.focus();
    win.webContents.send(Channels.quickShow);
  };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', reveal);
  else reveal();
}

export function hideQuick() {
  if (quick && !quick.isDestroyed() && quick.isVisible()) quick.hide();
}

export function toggleQuick() {
  if (quick?.isVisible()) hideQuick();
  else showQuick();
}

/**
 * Registers the quick-add hotkey. Returns false when the accelerator is invalid or another app holds it; the
 * previous shortcut is then kept.
 */
export function setQuickShortcut(accelerator: string): boolean {
  if (accelerator === shortcut && (!accelerator || globalShortcut.isRegistered(accelerator))) return true;
  const previous = shortcut;
  if (previous) globalShortcut.unregister(previous);
  if (!accelerator) {
    shortcut = '';
    return true;
  }
  let ok = false;
  try {
    ok = globalShortcut.register(accelerator, toggleQuick);
  } catch {
    ok = false;
  }
  if (ok) {
    shortcut = accelerator;
    return true;
  }
  if (previous) {
    try {
      globalShortcut.register(previous, toggleQuick);
    } catch {
      /* the old one is gone too; nothing to restore */
    }
  }
  return false;
}

export const quickShortcut = () => shortcut;
