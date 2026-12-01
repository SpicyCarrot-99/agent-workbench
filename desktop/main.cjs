const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const { fork, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

let window;
let backend;
let backendOrigin;
let backendPromise;
let closing = false;
let canQuit = false;

const profile = path.join(app.getPath('appData'), 'Agent Workbench');
fs.mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);

function registerMacMenu() {
  if (process.platform !== 'darwin') return;
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function ensureBackend() {
  if (backendOrigin) return backendOrigin;
  if (backendPromise) return backendPromise;

  backendPromise = (async () => {
    const root = app.isPackaged
      ? path.join(process.resourcesPath, 'backend')
      : path.join(__dirname, '..', '.desktop-stage');
    const dataDir = path.join(app.getPath('userData'), 'workbench');
    const startup = fork(path.join(root, 'server', 'desktop.mjs'), [], {
      cwd: app.getPath('home'),
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', WORKBENCH_BUNDLED_SERVER: '1', WORKBENCH_DESKTOP_DATA_DIR: dataDir }
    });
    backend = startup;
    let diagnostic = '';
    startup.stderr?.setEncoding('utf8').on('data', (chunk) => {
      diagnostic = (diagnostic + chunk).slice(-4000);
    });
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try { startup.kill('SIGKILL'); } catch {}
        reject(new Error('本地服务启动超时'));
      }, 20000);
      startup.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      startup.once('exit', (code) => {
        clearTimeout(timer);
        backendOrigin = undefined;
        backendPromise = undefined;
        const error = new Error(diagnostic || '本地服务已退出（' + code + '）');
        reject(error);
        if (window && !closing) {
          dialog.showErrorBox('Agent Workbench', error.message);
          app.quit();
        }
      });
      startup.on('message', (message) => {
        if (message?.type === 'ready' && Number.isInteger(message.port) && message.port > 0) {
          clearTimeout(timer);
          resolve(message.port);
        }
      });
    });
    backendOrigin = 'http://127.0.0.1:' + port;
    return backendOrigin;
  })();

  return backendPromise.catch((err) => {
    backendPromise = undefined;
    backendOrigin = undefined;
    throw err;
  });
}

async function createWindow(origin) {
  if (closing || window) return;
  window = new BrowserWindow({
    title: 'Agent Workbench',
    width: 1350,
    height: 900,
    minWidth: 820,
    minHeight: 590,
    backgroundColor: '#FCFBF9',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  const session = window.webContents.session;
  session.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => permission === 'notifications' && requestingOrigin === origin);
  session.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    callback(permission === 'notifications' && details.securityOrigin === origin);
  });
  window.webContents.on('will-navigate', (event, url) => {
    try {
      if (new URL(url).origin !== origin) event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if ((target.protocol === 'http:' || target.protocol === 'https:') && target.origin !== origin) {
        void shell.openExternal(url).catch(() => {});
      }
    } catch {
      // ignore invalid URL
    }
    return { action: 'deny' };
  });
  window.once('ready-to-show', () => window?.show());
  window.on('closed', () => {
    window = undefined;
  });
  await window.loadURL(origin);
}

async function start() {
  registerMacMenu();
  const origin = await ensureBackend();
  if (closing) return;
  await createWindow(origin);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.agentworkbench.desktop');
  }
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('activate', () => {
    if (!window && !closing) {
      void ensureBackend()
        .then((origin) => createWindow(origin))
        .catch(() => {});
    }
  });
  app.whenReady().then(start).catch((err) => {
    dialog.showErrorBox('Agent Workbench', String(err.message || err));
    app.quit();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('before-quit', (event) => {
    if (canQuit || !backend || backend.exitCode !== null || backend.signalCode !== null) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    const deadline = setTimeout(() => {
      if (process.platform === 'win32' && backend.pid) {
        const killer = spawn('taskkill.exe', ['/PID', String(backend.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' });
        killer.once('error', () => backend.kill('SIGKILL'));
      } else {
        backend.kill('SIGKILL');
      }
      setTimeout(finish, 800);
    }, 2500);
    function finish() {
      clearTimeout(deadline);
      if (!canQuit) {
        canQuit = true;
        app.quit();
      }
    }
    backend.once('exit', finish);
    if (backend.connected) {
      backend.send('shutdown', (err) => { if (err) backend.kill('SIGKILL'); });
    } else {
      backend.kill('SIGKILL');
    }
  });
}
