// Reelhouse TV — the Electron shell for the television app.
//
// Same embedded Next.js server the desktop app runs, but the window is a
// television surface: frameless, fullscreen, cursor-hidden, and it opens on
// the TV interface (/tv) instead of the desktop home. A television is
// navigated with five keys, so there is no window chrome to aim at and the
// app claims the whole screen from the first frame.
//
// This is a separate application, not a mode of the desktop one: it has its
// own executable, its own window, its own app id, and its own server
// process. The code it serves is shared, deliberately — one media stack, two
// faces.

const { app, BrowserWindow, shell, Menu, ipcMain } = require('electron');
const { spawn } = require('child_process');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { registerSharedStore } = require('./shared-store.cjs');
const { hardenSession, isFrameFromOrigin } = require('./security.cjs');

const ROOT = path.join(__dirname, '..');
const SERVER_SCRIPT = path.join(ROOT, '.next-standalone', 'standalone', 'server.js');
const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');

app.setAppUserModelId('com.reelhouse.tv');
registerSharedStore(ipcMain, app.getPath('appData'), (event) => isFrameFromOrigin(event.senderFrame, appOrigin));

// The provider registry reads this to find the user's providers.json. The TV
// app shares the desktop app's data folder on purpose: one library, one
// progress list, one list of saved titles, whether watched from the couch
// or the desk.
const userData = app.getPath('userData');
process.env.REELHOUSE_DATA_DIR = userData;

const BOOT_DEBUG = process.env.REELHOUSE_TV_BOOT_DEBUG === '1';
function boot(message) {
  if (!BOOT_DEBUG) return;
  try {
    fs.appendFileSync(path.join(process.env.TEMP || '.', 'reelhouse-tv-boot.log'), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Diagnostics must never break the boot.
  }
}

let mainWindow = null;
let splashWindow = null;
let serverProcess = null;
let appOrigin = null;

// Keep the local server endpoint stable where possible, falling back to a
// free port when the desktop app is already using the preferred one.
// Persistence does not depend on this origin: both shells use the shared
// storage bridge.
const PREFERRED_PORT = Number(process.env.REELHOUSE_PORT) || 4318;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** True when nothing else is listening on 127.0.0.1:port right now. */
function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => {
      probe.close(() => resolve(true));
    });
  });
}

/** The preferred port when it is free, an ephemeral one otherwise. */
async function reservePort() {
  if (await portIsFree(PREFERRED_PORT)) return PREFERRED_PORT;
  return freePort();
}

function waitForServer(url, timeoutMs = 30_000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = async () => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
        if (response.ok || response.status === 404) return resolve();
      } catch {
        // not up yet
      }
      if (Date.now() - started > timeoutMs) return reject(new Error('The server did not start in time'));
      setTimeout(attempt, 250);
    };
    attempt();
  });
}

function startServer() {
  return reservePort().then((port) => {
    const child = spawn(
      process.execPath,
      [SERVER_SCRIPT],
      {
        cwd: path.dirname(SERVER_SCRIPT),
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          NODE_ENV: 'production',
          PORT: String(port),
          HOSTNAME: '127.0.0.1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    child.stdout.on('data', (chunk) => process.stdout.write(chunk));
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    child.once('error', (error) => {
      boot(`server: spawn error ${error.code ?? ''} ${error.message}`);
      console.error('[reelhouse-tv] embedded server failed to start:', error.message);
    });
    return { child, port };
  });
}

function stopServer() {
  if (!serverProcess) return;
  try {
    serverProcess.kill();
  } catch {
    // already gone
  }
  serverProcess = null;
}

/**
 * The pointer is a desktop affordance: on a television it is noise.
 *
 * A stylesheet hides the cursor over the app surface, and any real pointer
 * movement — a mouse plugged into the set, a trackpad — brings it back for
 * a few seconds, so the app never feels broken to someone holding one.
 */
const CURSOR_SHEET = `
  html, body { cursor: none !important; }
  html.reelhouse-cursor-on, html.reelhouse-cursor-on body { cursor: auto !important; }
`;
const CURSOR_SCRIPT = `
  (() => {
    let timer = null;
    const show = () => {
      document.documentElement.classList.add('reelhouse-cursor-on');
      clearTimeout(timer);
      timer = setTimeout(() => document.documentElement.classList.remove('reelhouse-cursor-on'), 2500);
    };
    window.addEventListener('mousemove', show, { passive: true });
  })();
`;

function attachCursorHiding(contents) {
  contents.insertCSS(CURSOR_SHEET).catch(() => {});
  contents.on('did-finish-load', () => {
    contents.executeJavaScript(CURSOR_SCRIPT, true).catch(() => {});
  });
}

function createSplash() {
  const splash = new BrowserWindow({
    width: 460,
    height: 280,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    show: true,
    center: true,
    backgroundColor: '#000000',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  splash.webContents.once('did-finish-load', () => boot('splash: painted'));
  splash.loadFile(path.join(__dirname, 'splash.html')).then(
    () => boot('splash: loaded'),
    (error) => boot(`splash: loadFile rejected: ${error.message}`),
  );
  return splash;
}

function closeSplash() {
  const splash = splashWindow;
  splashWindow = null;
  if (!splash) return;
  try {
    if (!splash.isDestroyed()) splash.close();
  } catch {
    try {
      splash.destroy();
    } catch {
      // already gone
    }
  }
}

function revealMainWindow(reason) {
  boot(`reveal: ${reason}`);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) mainWindow.show();
  closeSplash();
}

function createWindow(url) {
  appOrigin = new URL(url).origin;
  mainWindow = new BrowserWindow({
    width: 1920,
    height: 1080,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#000000',
    // The television surface: no frame, no menu bar, fullscreen from the
    // first frame. Esc leaves fullscreen; Alt+F4 closes the app.
    frame: false,
    fullscreen: true,
    fullscreenable: true,
    autoHideMenuBar: true,
    title: 'Reelhouse TV',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: PRELOAD_PATH,
    },
  });
  hardenSession(mainWindow.webContents.session);
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());

  boot('main: window created');
  mainWindow.once('ready-to-show', () => revealMainWindow('ready-to-show'));
  mainWindow.loadURL(`http://127.0.0.1:${new URL(url).port}/tv`).then(
    () => boot('main: loadURL resolved'),
    (error) => boot(`main: loadURL rejected: ${error.message}`),
  );
  mainWindow.webContents.once('did-finish-load', () => {
    setTimeout(() => revealMainWindow('did-finish-load+600ms'), 600);
  });
  mainWindow.webContents.once('did-fail-load', (event, code, desc, target, isMainFrame) => {
    boot(`main: did-fail-load ${code} ${desc} mainFrame=${isMainFrame}`);
    revealMainWindow('did-fail-load');
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => boot(`main: render-process-gone (${details.reason})`));
  mainWindow.webContents.on('unresponsive', () => boot('main: renderer unresponsive'));

  attachCursorHiding(mainWindow.webContents);

  // Popups and off-origin navigations are refused exactly as on the desktop
  // shell: the renderer never leaves the app origin.
  mainWindow.webContents.setWindowOpenHandler(({ url: target, referrer }) => {
    let fromAppUI = false;
    try {
      fromAppUI = new URL((referrer && referrer.url) || '').origin === appOrigin;
    } catch {
      fromAppUI = false;
    }
    if (fromAppUI && /^https?:\/\//.test(target)) void shell.openExternal(target);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, target) => {
    let next;
    try {
      next = new URL(target);
    } catch {
      event.preventDefault();
      return;
    }
    if (next.origin === appOrigin) return;
    event.preventDefault();
    let fromAppUI = false;
    try {
      fromAppUI = Boolean(event.initiator) && new URL(event.initiator.url).origin === appOrigin;
    } catch {
      fromAppUI = false;
    }
    if (fromAppUI && /^https?:$/.test(next.protocol)) void shell.openExternal(target);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.on('reelhouse-window', (event, action) => {
  if (!isFrameFromOrigin(event.senderFrame, appOrigin)) return;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  switch (action) {
    case 'close':
      win.close();
      break;
    case 'fullscreen':
      win.setFullScreen(!win.isFullScreen());
      break;
  }
});

function buildMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: 'Reelhouse TV',
      submenu: [
        {
          label: 'Toggle fullscreen',
          click: () => {
            if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen());
          },
        },
        { role: 'reload' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
  ]);
  Menu.setApplicationMenu(menu);
}

// F11 toggles fullscreen on a television set as it does in every player.
const { globalShortcut } = require('electron');
app.whenReady().then(() => {
  globalShortcut.register('F11', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setFullScreen(!mainWindow.isFullScreen());
  });
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    boot('boot: whenReady');
    splashWindow = createSplash();
    buildMenu();

    try {
      const { child, port } = await startServer();
      serverProcess = child;
      await waitForServer(`http://127.0.0.1:${port}/`);
      boot(`boot: server up on port ${port}`);
      createWindow(`http://127.0.0.1:${port}/`);
    } catch (error) {
      closeSplash();
      const { dialog } = require('electron');
      dialog.showErrorBox('Reelhouse TV', `Failed to start the embedded server:\n\n${error.message}`);
      app.quit();
      return;
    }

    setTimeout(() => revealMainWindow('10s-absolute'), 10_000);
  });

  app.on('window-all-closed', () => {
    boot('quit: window-all-closed');
    stopServer();
    app.quit();
  });

  app.on('before-quit', () => {
    boot('quit: before-quit');
    stopServer();
  });

  process.on('exit', () => {
    boot('quit: process exit');
    stopServer();
  });
}