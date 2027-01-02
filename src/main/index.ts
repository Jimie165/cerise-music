import { setupLocalBackend } from '@main/local-backend.js';
import { setupOnlineBackend } from '@main/online-backend.js';
import type { OnlineAccounts } from '@main/online/accounts.js';
import type { LocalBackend } from '@main/local-backend.js';
import { rememberMessages, setupCrashLog } from '@main/crash-log.js';
import { checkForUpdate, downloadUpdate, installUpdate } from '@main/updater.js';
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  screen,
  shell,
  systemPreferences,
} from 'electron';
import type { IpcMainInvokeEvent, Rectangle } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RELEASES_URL, REPOSITORY_URL } from '@shared/desktop-api.js';
import type { AppMenuItem } from '@shared/desktop-api.js';
import lightIconPath from '@resources/icon.png?asset';
import darkIconPath from '@resources/icon-dark.png?asset';

if (!app.requestSingleInstanceLock()) app.exit(0);
setupCrashLog();

const isMac = process.platform === 'darwin';
const directory = fileURLToPath(new URL('.', import.meta.url));

// AppKit does not recognise Electron's full screen item and would add its own next to it.
if (isMac) systemPreferences.registerDefaults({ NSFullScreenMenuItemEverywhere: false });

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow {
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('Untrusted frame');
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window) throw new Error('No window for IPC sender');
  return window;
}

let localCore: LocalBackend | null = null;
let onlineAccounts: OnlineAccounts | null = null;
let quitting = false;
/** Brings the window to the front, also after it was closed on macOS; null until it first shows. */
let showWindow: (() => void) | null = null;
app.on('before-quit', (event) => {
  const closed = quitting || !localCore;
  quitting = true;
  if (closed) return;
  event.preventDefault();
  void Promise.all([localCore?.close(), onlineAccounts?.close()])
    .catch(console.error)
    .finally(() => app.quit());
});

const lightIcon = nativeImage.createFromPath(lightIconPath);
const darkIcon = nativeImage.createFromPath(darkIconPath);
const systemIcon = (): Electron.NativeImage =>
  nativeTheme.shouldUseDarkColors ? darkIcon : lightIcon;

const windowStatePath = join(app.getPath('userData'), 'window-state.json');
const minWindowSize = 480;

function readWindowState() {
  const defaults = { width: 1200, height: 800, maximized: false };
  try {
    const { x, y, width, height, maximized } = JSON.parse(
      readFileSync(windowStatePath, 'utf8'),
    ) as Rectangle & { maximized: boolean };
    if (
      Number.isInteger(width) &&
      Number.isInteger(height) &&
      width >= minWindowSize &&
      height >= minWindowSize
    ) {
      const bounds =
        Number.isInteger(x) && Number.isInteger(y) ? { x, y, width, height } : undefined;
      return { width, height, maximized: maximized === true, bounds };
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('Unable to read window state:', error);
    }
  }
  return { ...defaults, bounds: undefined };
}

/** Puts the macOS window buttons in line with the app's toolbar row; macOS 26 draws them larger. */
const windowButtonPosition = (): Electron.Point =>
  parseInt(process.getSystemVersion()) >= 26 ? { x: 19, y: 19 } : { x: 15, y: 18 };

async function createWindow(): Promise<void> {
  const state = readWindowState();
  const { workArea } = state.bounds
    ? screen.getDisplayMatching(state.bounds)
    : screen.getPrimaryDisplay();
  let width = Math.min(state.width, workArea.width);
  let height = Math.min(state.height, workArea.height);
  let maximized = state.maximized;
  const position = state.bounds && {
    x: Math.max(workArea.x, Math.min(state.bounds.x, workArea.x + workArea.width - width)),
    y: Math.max(workArea.y, Math.min(state.bounds.y, workArea.y + workArea.height - height)),
  };
  const window = new BrowserWindow({
    ...position,
    width,
    height,
    minWidth: minWindowSize,
    minHeight: minWindowSize,
    title: 'Cerise Music',
    icon: systemIcon(),
    // macOS keeps its own window buttons, which the sidebar leaves room for.
    ...(isMac
      ? { titleBarStyle: 'hidden' as const, trafficLightPosition: windowButtonPosition() }
      : { frame: false }),
    backgroundColor: '#fafafa',
    show: false,
    webPreferences: {
      preload: join(directory, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  rememberMessages(window.webContents);
  window.setMenu(null);
  // Fractional display scaling can round the outer bounds up on every launch.
  window.setContentSize(width, height);
  window.on('resize', () => {
    if (window.isNormal()) [width, height] = window.getContentSize() as [number, number];
  });
  window.on('close', (event) => {
    const { x, y } = window.getNormalBounds();
    try {
      writeFileSync(windowStatePath, JSON.stringify({ x, y, width, height, maximized }));
    } catch (error) {
      console.warn('Unable to save window state:', error);
    }
    if (!isMac || quitting) return;
    // Closing the window on macOS leaves the app running, so playback and the page stay as they are.
    event.preventDefault();
    if (window.isFullScreen()) {
      window.once('leave-full-screen', () => window.hide());
      window.setFullScreen(false);
    } else {
      window.hide();
    }
  });
  // The window and taskbar icon follows the system's light/dark appearance.
  if (!isMac) {
    const updateIcon = (): void => window.setIcon(systemIcon());
    nativeTheme.on('updated', updateIcon);
    window.once('closed', () => nativeTheme.off('updated', updateIcon));
  }
  const notifyMaximized = (value: boolean): void => {
    maximized = value;
    window.webContents.send('window:maximized-changed', maximized);
  };
  window.on('maximize', () => notifyMaximized(true));
  window.on('unmaximize', () => notifyMaximized(false));
  window.on('enter-full-screen', () => window.webContents.send('window:fullscreen-changed', true));
  window.on('leave-full-screen', () => window.webContents.send('window:fullscreen-changed', false));

  const focusWindow = (): void => {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
  window.once('ready-to-show', () => {
    if (state.maximized) window.maximize();
    window.show();
    showWindow = focusWindow;
  });
  window.once('closed', () => {
    showWindow = null;
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url === REPOSITORY_URL || url === RELEASES_URL)
      shell.openExternal(url).catch(console.error);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());

  if (!app.isPackaged) {
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const isF12 = input.key === 'F12';
      const isInspect =
        input.key.toLowerCase() === 'i' &&
        (isMac ? input.meta && input.alt : input.control && input.shift);
      if (!isF12 && !isInspect) return;
      event.preventDefault();
      window.webContents.toggleDevTools();
    });
  }

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    await window.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    await window.loadFile(join(directory, '../renderer/index.html'));
  }
}

function menuTemplate(
  items: AppMenuItem[],
  webContents: Electron.WebContents,
): Electron.MenuItemConstructorOptions[] {
  return items.map((item) => {
    if ('submenu' in item) return { ...item, submenu: menuTemplate(item.submenu, webContents) };
    if (!('command' in item)) return item;
    const { command, showsWindow, ...options } = item;
    return {
      ...options,
      click: () => {
        if (showsWindow) showWindow?.();
        webContents.send('menu:command', command);
      },
    };
  });
}

// SMTC takes the app name and icon from the Start menu shortcut matching this ID (same as electron-builder's appId).
app.setAppUserModelId('io.github.jimie165.cerise-music');

app
  .whenReady()
  .then(async () => {
    if (isMac)
      // Until the renderer sends the full menu; editing shortcuts only work through one on macOS.
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]),
      );
    ipcMain.handle('window:background-playback-sync', (event, enabled: unknown) => {
      if (typeof enabled !== 'boolean') throw new Error('Invalid background playback setting');
      senderWindow(event).webContents.setBackgroundThrottling(!enabled);
    });
    ipcMain.handle('window:minimize', (event) => senderWindow(event).minimize());
    ipcMain.handle('window:toggle-maximize', (event) => {
      const window = senderWindow(event);
      if (window.isMaximized()) window.unmaximize();
      else window.maximize();
    });
    ipcMain.handle('window:close', (event) => senderWindow(event).close());
    ipcMain.handle('window:is-maximized', (event) => senderWindow(event).isMaximized());
    ipcMain.handle('window:is-fullscreen', (event) => senderWindow(event).isFullScreen());
    ipcMain.handle('window:set-fullscreen', (event, fullscreen: unknown) => {
      if (typeof fullscreen !== 'boolean') throw new Error('Invalid fullscreen state');
      senderWindow(event).setFullScreen(fullscreen);
    });
    if (isMac) {
      ipcMain.handle('window:set-buttons-visible', (event, visible: unknown) => {
        if (typeof visible !== 'boolean') throw new Error('Invalid window button state');
        const window = senderWindow(event);
        window.setWindowButtonVisibility(visible);
        // Buttons shown again are back at the system's position.
        if (visible) window.setWindowButtonPosition(windowButtonPosition());
      });
      // The page gets no pointer events over the native buttons.
      ipcMain.handle('window:is-pointer-over-buttons', (event) => {
        const { x, y } = senderWindow(event).getContentBounds();
        const pointer = screen.getCursorScreenPoint();
        return pointer.x >= x && pointer.x < x + 101 && pointer.y >= y && pointer.y < y + 52;
      });
    }
    ipcMain.handle('menu:set', (event, items: AppMenuItem[]) => {
      const { webContents } = senderWindow(event);
      Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(items, webContents)));
    });
    ipcMain.handle('update:check', (event) => {
      senderWindow(event);
      return checkForUpdate();
    });
    ipcMain.handle('update:download', (event) => {
      senderWindow(event);
      return downloadUpdate();
    });
    ipcMain.handle('update:install', (event) => {
      senderWindow(event);
      installUpdate();
    });
    ipcMain.handle('window:sample-luminance', async (event, rects: Rectangle[]) => {
      // Average relative luminance of small window regions, for adaptive glass surfaces.
      const { webContents } = senderWindow(event);
      let sum = 0;
      let count = 0;
      for (const rect of rects) {
        const image = await webContents.capturePage(rect);
        const pixels = image.resize({ width: 8, height: 2 }).toBitmap();
        for (let i = 0; i < pixels.length; i += 4) {
          // BGRA
          sum += 0.0722 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.2126 * pixels[i + 2]!;
          count++;
        }
      }
      return count === 0 ? null : sum / count / 255;
    });
    onlineAccounts = await setupOnlineBackend();
    localCore = await setupLocalBackend(onlineAccounts);
    await createWindow();
  })
  .catch((error: unknown) => {
    console.error('Unable to start Cerise Music:', error);
    app.exit(1);
  });

app.on('second-instance', () => showWindow?.());

app.on('activate', (_event, hasVisibleWindows) => {
  if (!hasVisibleWindows) showWindow?.();
});

app.on('window-all-closed', () => app.quit());
