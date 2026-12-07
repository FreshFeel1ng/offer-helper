'use strict';

/**
 * offer-helper 桌面外壳。
 *
 * 流程：启动画面 → 拉起 Python 后端（boss.app）→ 就绪后 loadURL 到 FastAPI
 * 服务的控制台页面。前端零改动：页面、静态资源、WebSocket 全由后端自己提供。
 */

const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const { Backend } = require('./backend');

if (!app) {
  // ELECTRON_RUN_AS_NODE=1 会让 electron.exe 退化成普通 Node：
  // 此时 require('electron') 只返回可执行文件路径，整个 app 对象都不存在。
  console.error(
    '[offer-helper] 当前是以 Node 模式运行的（ELECTRON_RUN_AS_NODE 存在），不是真正的 Electron。\n' +
      '请用 `npm start` 启动；手动排查时可先 `Remove-Item Env:ELECTRON_RUN_AS_NODE`。'
  );
  process.exit(1);
}

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SPLASH_FILE = path.join(__dirname, 'splash.html');
const DEFAULT_SIZE = { width: 1440, height: 920 };

// userData 目录名用友好名（%APPDATA%\offer-helper），必须在 ready 之前设置
app.setName('offer-helper');

let mainWindow = null;
let backend = null;
let shuttingDown = false;

/* ── 窗口尺寸记忆 ── */

const windowStateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  try {
    const raw = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
    if (Number.isFinite(raw.width) && Number.isFinite(raw.height)) return raw;
  } catch {
    /* 首次运行 */
  }
  return { ...DEFAULT_SIZE, maximized: false };
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.getNormalBounds();
    fs.mkdirSync(path.dirname(windowStateFile()), { recursive: true });
    fs.writeFileSync(
      windowStateFile(),
      JSON.stringify({ ...bounds, maximized: win.isMaximized() }, null, 2)
    );
  } catch {
    /* 记不住尺寸不影响使用 */
  }
}

/* ── 启动画面 ── */

function setSplashStatus(text) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents
    .executeJavaScript(`(() => {
      const el = document.getElementById('status');
      if (el) el.textContent = ${JSON.stringify(text)};
    })()`)
    .catch(() => {});
}

/* ── 菜单 ── */

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        {
          label: '打开数据目录',
          click: () => shell.openPath(app.getPath('userData')),
        },
        {
          label: '打开项目目录',
          click: () => shell.openPath(PROJECT_ROOT),
        },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载控制台' },
        { role: 'forceReload', label: '强制重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '查看后端日志',
          click: () => shell.openPath(path.join(app.getPath('userData'), 'logs')),
        },
        {
          label: '在浏览器中打开控制台',
          enabled: Boolean(backend && backend.port),
          click: () => {
            if (backend && backend.port) shell.openExternal(`http://127.0.0.1:${backend.port}/`);
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ── 主窗口 ── */

function createWindow() {
  const state = loadWindowState();
  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 1080,
    minHeight: 720,
    show: false,
    backgroundColor: '#f6f7f9',
    title: 'offer-helper',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (state.maximized) mainWindow.maximize();
    mainWindow.show();
  });

  // 只允许停留在后端页面上；外部链接交给系统浏览器
  const allowedPrefix = () => (backend && backend.port ? `http://127.0.0.1:${backend.port}` : null);
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const prefix = allowedPrefix();
    if (url.startsWith('file://') || (prefix && url.startsWith(prefix))) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', () => saveWindowState(mainWindow));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadFile(SPLASH_FILE);
}

/* ── 后端生命周期 ── */

async function startBackend() {
  backend = new Backend({
    projectRoot: PROJECT_ROOT,
    logDir: path.join(app.getPath('userData'), 'logs'),
    onStatus: setSplashStatus,
    onLog: (line) => process.stdout.write(`[backend] ${line}\n`),
    onExit: handleBackendExit,
  });
  const { port } = await backend.start();
  buildMenu(); // 端口已确定，启用「在浏览器中打开」
  await mainWindow.loadURL(`http://127.0.0.1:${port}/`);
}

async function handleBackendExit(info) {
  if (shuttingDown) return;
  const { response } = await dialog.showMessageBox({
    type: 'error',
    title: '后端服务已退出',
    message: 'Python 后端意外停止，控制台已不可用。',
    detail: (info.tail || '').slice(-1500) || `退出码：${info.code}`,
    buttons: ['重启后端', '退出'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) {
    await restartBackend();
  } else {
    app.quit();
  }
}

async function restartBackend() {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadFile(SPLASH_FILE);
      setSplashStatus('正在重启后端…');
    }
    await backend.stop();
    await startBackend();
  } catch (err) {
    await dialog.showMessageBox({
      type: 'error',
      title: '重启失败',
      message: String(err && err.message ? err.message : err),
    });
  }
}

/* ── app 生命周期 ── */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    buildMenu();
    createWindow();
    try {
      await startBackend();
    } catch (err) {
      await dialog.showMessageBox({
        type: 'error',
        title: '启动失败',
        message: '无法启动 offer-helper 后端。',
        detail: String(err && err.message ? err.message : err),
        buttons: ['退出'],
      });
      app.quit();
    }
  });

  app.on('window-all-closed', () => app.quit());

  let cleanedUp = false;
  app.on('before-quit', (event) => {
    shuttingDown = true;
    if (cleanedUp || !backend) return;
    cleanedUp = true;
    event.preventDefault();
    backend
      .stop()
      .catch(() => {})
      .finally(() => app.quit());
  });
}
