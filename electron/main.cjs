// Reelhouse — the Electron shell.
//
// The Next.js server is the app's backend: it owns the TMDB key, the provider
// registry and every media proxy. The shell starts it on a free port as a
// child process (ELECTRON_RUN_AS_NODE=1, so no separate Node install is
// needed), waits for it to answer, and only then shows the window.
//
// The renderer never leaves the app origin: a popup or a navigation started by
// anything other than the app's own UI is refused, and an external link is
// handed to the system browser instead.

const { app, BrowserWindow, shell, dialog, Menu, ipcMain } = require('electron');
const { spawn } = require('child_process');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { registerSharedStore } = require('./shared-store.cjs');
const { hardenSession, isFrameFromOrigin } = require('./security.cjs');

const ROOT = path.join(__dirname, '..');
const SERVER_SCRIPT = path.join(ROOT, '.next-standalone', 'standalone', 'server.js');
const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');

app.setAppUserModelId('com.reelhouse.app');
registerSharedStore(ipcMain, app.getPath('appData'), (event) => isFrameFromOrigin(event.senderFrame, appOrigin));

// The provider registry reads this to find the user's providers.json.
const userData = app.getPath('userData');
process.env.REELHOUSE_DATA_DIR = userData;

const BOOT_DEBUG = process.env.REELHOUSE_BOOT_DEBUG === '1';
function boot(message) {
  if (!BOOT_DEBUG) return;
  try {
    fs.appendFileSync(path.join(process.env.TEMP || '.', 'reelhouse-boot.log'), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Diagnostics must never break the boot.
  }
}

let mainWindow = null;
let splashWindow = null;
let serverProcess = null;
let appOrigin = null;

// Keep the local server endpoint stable where possible, falling back to a
// free port when another app is already using the preferred one. Persistence
// does not depend on this origin: both shells use the shared storage bridge.
const PREFERRED_PORT = Number(process.env.REELHOUSE_PORT) || 4317;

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
      console.error('[reelhouse] embedded server failed to start:', error.message);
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

function sendWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('reelhouse-window-state', { maximized: mainWindow.isMaximized() });
}

ipcMain.on('reelhouse-window', (event, action) => {
  if (!isFrameFromOrigin(event.senderFrame, appOrigin)) return;
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  switch (action) {
    case 'minimize':
      win.minimize();
      break;
    case 'maximize':
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
      break;
    case 'close':
      win.close();
      break;
  }
});

// A themed placeholder for the seconds the server needs. Plain frameless,
// skipTaskbar; the splash is closed the moment the main window shows.
function createSplash() {
  const splash = new BrowserWindow({
    width: 460,
    height: 280,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    show: true,
    center: true,
    backgroundColor: '#08080C',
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

// Multi-signal on purpose: ready-to-show is the fast path, but it is a
// compositor promise rather than a guarantee, so a late fallback and an
// absolute timer still surface the window. The window shows first; the splash
// closes second — a closed splash with a hidden window behind it is an
// invisible app.
function revealMainWindow(reason) {
  boot(`reveal: ${reason}`);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) mainWindow.show();
  closeSplash();
}

function createWindow(url) {
  appOrigin = new URL(url).origin;
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 980,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#08080C',
    titleBarStyle: 'hidden',
    autoHideMenuBar: true,
    title: 'Reelhouse',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Expose the file's real audio tracks to the player before autoplay.
      enableBlinkFeatures: 'AudioVideoTracks',
      preload: PRELOAD_PATH,
    },
  });
  hardenSession(mainWindow.webContents.session, appOrigin);
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());

  boot('main: window created');
  mainWindow.once('ready-to-show', () => revealMainWindow('ready-to-show'));
  mainWindow.loadURL(url).then(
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
  mainWindow.on('maximize', sendWindowState);
  mainWindow.on('unmaximize', sendWindowState);

  // Popups: something the app's own UI opened is a real link and goes to the
  // system browser. Anything else — an ad script, an embed — is denied.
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

  // The window never navigates away from the app origin on its own.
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

function buildMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: 'Reelhouse',
      submenu: [
        {
          label: 'Open providers folder',
          click: () => {
            const folder = path.join(userData, 'providers');
            fs.mkdirSync(folder, { recursive: true });
            void shell.openPath(folder);
          },
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
  ]);
  Menu.setApplicationMenu(menu);
}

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
      dialog.showErrorBox('Reelhouse', `Failed to start the embedded server:\n\n${error.message}`);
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
