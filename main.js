const {
  app,
  BrowserWindow,
  ipcMain,
  protocol,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  nativeTheme,
  shell,
  session,
  systemPreferences,
  dialog,
  desktopCapturer,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');

const ROOT = __dirname;
const IS_WIN = process.platform === 'win32';
const CAM_CLSID = '{F89CBED7-AE4F-4E1D-BAB8-7E6403B4F0B6}';

// ---- self test (CI): fake camera, throwaway profile, report file ----
const SELFTEST = process.env.SCRAWL_SELFTEST || '';
if (process.env.SCRAWL_PROFILE) app.setPath('userData', process.env.SCRAWL_PROFILE);
else if (SELFTEST) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'scrawl-selftest-')));
if (process.env.SCRAWL_FAKE_CAMERA) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-file-for-fake-video-capture', process.env.SCRAWL_FAKE_CAMERA);
}

// keep drawing + streaming at full rate while the window is hidden behind Discord
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// video layers must keep playing while scrawl is hidden in the tray
app.commandLine.appendSwitch('disable-features', 'BackgroundVideoPauseOptimization,BackgroundVideoTrackOptimization,MediaSessionService');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!SELFTEST && !app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let tray = null;
let quitting = false;
let drawingOn = false;
let settingsCache = {};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.task': 'application/octet-stream',
  '.tflite': 'application/octet-stream',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.ogv': 'video/ogg',
};

// ---- media library (imported pictures / videos live in userData/media) ----
const MEDIA_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg', 'ico', 'mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv'];
const mediaDir = () => path.join(app.getPath('userData'), 'media');

async function importFile(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!MEDIA_EXT.includes(ext)) return { error: `unsupported file type .${ext}`, name: path.basename(file) };
  fs.mkdirSync(mediaDir(), { recursive: true });
  const hash = crypto.createHash('sha1');
  await new Promise((resolve, reject) => {
    fs.createReadStream(file).on('data', (d) => hash.update(d)).on('end', resolve).on('error', reject);
  });
  const id = `${hash.digest('hex').slice(0, 16)}.${ext}`;
  const dest = path.join(mediaDir(), id);
  if (!fs.existsSync(dest)) await fs.promises.copyFile(file, dest);
  return { id, name: path.basename(file, path.extname(file)) };
}

async function importBytes(name, bytes) {
  const ext = (path.extname(name).slice(1) || 'png').toLowerCase();
  if (!MEDIA_EXT.includes(ext)) return { error: `unsupported file type .${ext}`, name };
  fs.mkdirSync(mediaDir(), { recursive: true });
  const buf = Buffer.from(bytes);
  const id = `${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16)}.${ext}`;
  const dest = path.join(mediaDir(), id);
  if (!fs.existsSync(dest)) await fs.promises.writeFile(dest, buf);
  return { id, name: path.basename(name, path.extname(name)) || 'pasted' };
}

/** Deletes media files the user removed this session (and no scene uses). */
function deleteMedia(ids) {
  for (const id of ids) {
    const file = path.join(mediaDir(), path.basename(String(id)));
    try {
      fs.rmSync(file, { force: true });
    } catch {}
  }
}

function serveApp(req) {
  const rel = decodeURIComponent(new URL(req.url).pathname);
  let file;
  if (rel.startsWith('/media/')) {
    file = path.normalize(path.join(mediaDir(), path.basename(rel)));
  } else {
    file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT + path.sep)) return new Response('forbidden', { status: 403 });
  }
  return fs.promises.readFile(file).then(
    (body) => new Response(body, { headers: { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' } }),
    () => new Response('not found', { status: 404 }),
  );
}

// ---- settings ----
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  try {
    settingsCache = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    settingsCache = {};
  }
  if (process.env.SCRAWL_SELFTEST_SETTINGS) {
    Object.assign(settingsCache, JSON.parse(process.env.SCRAWL_SELFTEST_SETTINGS));
  }
  return settingsCache;
}
let saveTimer = null;
function saveSettings(s) {
  settingsCache = s;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
      fs.writeFileSync(settingsFile() + '.tmp', JSON.stringify(s, null, 2));
      fs.renameSync(settingsFile() + '.tmp', settingsFile());
    } catch (err) {
      console.error('[settings] save failed', err);
    }
  }, 250);
}

// ---- window ----
function createWindow() {
  nativeTheme.themeSource = 'dark';
  win = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 980,
    minHeight: 620,
    show: false,
    backgroundColor: '#141413',
    title: 'scrawl',
    icon: path.join(ROOT, 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false, // on windows the spell checker downloads its dictionaries
    },
  });
  // the window only ever shows the app: a dropped file or a link must not replace it
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  Menu.setApplicationMenu(null);
  win.loadURL('app://scrawl/src/index.html');
  win.once('ready-to-show', () => {
    if (!SELFTEST) win.show();
  });
  win.on('close', (e) => {
    if (!quitting && !SELFTEST && IS_WIN && settingsCache.keepInTray !== false && tray) {
      e.preventDefault();
      win.hide();
      if (!settingsCache.trayHintShown) {
        tray.displayBalloon({
          title: 'scrawl is still running',
          content: 'the camera stays on. quit from the tray icon.',
          iconType: 'info',
        });
        saveSettings({ ...settingsCache, trayHintShown: true });
        send('settings:patch', { trayHintShown: true });
      }
    }
  });
  win.on('closed', () => {
    win = null;
  });
  win.webContents.on('console-message', (e) => {
    if (SELFTEST || !app.isPackaged) console.log(`[renderer] ${e.message}`);
  });
  win.webContents.on('render-process-gone', (_e, d) => console.error('[renderer] gone', d.reason));
}

function showWindow() {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// ---- tray ----
function createTray() {
  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('scrawl');
  tray.on('click', showWindow);
  updateTray();
}

function updateTray() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'open scrawl', click: showWindow },
      { label: drawingOn ? 'stop drawing' : 'start drawing', click: () => send('shortcut', 'toggle') },
      { label: 'clear', click: () => send('shortcut', 'clear') },
      { type: 'separator' },
      {
        label: 'quit',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

// ---- global hotkeys ----
function setShortcuts(cfg) {
  globalShortcut.unregisterAll();
  const failed = [];
  if (!cfg || !cfg.enabled) return failed;
  const binds = { toggle: cfg.toggle, clear: cfg.clear, undo: cfg.undo };
  if (cfg.scenes) for (let i = 1; i <= 9; i++) binds[`scene:${i}`] = `CommandOrControl+Alt+${i}`;
  for (const [name, accel] of Object.entries(binds)) {
    if (!accel) continue;
    try {
      if (!globalShortcut.register(accel, () => send('shortcut', name))) failed.push(name);
    } catch {
      failed.push(name);
    }
  }
  return failed;
}

// ---- virtual camera (windows) ----
function bundledVcamDir() {
  return app.isPackaged ? path.join(process.resourcesPath, 'vcam') : path.join(ROOT, 'vcam');
}
function installedVcamDir() {
  const base = process.env.LOCALAPPDATA || app.getPath('userData');
  return path.join(base, 'scrawl', 'vcam', app.getVersion());
}

function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

async function registeredPath(view32) {
  const args = ['query', `HKCR\\CLSID\\${CAM_CLSID}\\InprocServer32`, '/ve'];
  if (view32) args.push('/reg:32');
  const r = await run('reg.exe', args);
  if (r.code !== 0) return null;
  const m = r.stdout.match(/REG_SZ\s+(.+)\s*$/m);
  return m ? m[1].trim() : null;
}

async function vcamStatus() {
  if (!IS_WIN) return { supported: false, platform: process.platform };
  const bundled = bundledVcamDir();
  const hasBundle = fs.existsSync(path.join(bundled, 'x64', 'scrawlcam.dll'));
  const [p64, p32] = await Promise.all([registeredPath(false), registeredPath(true)]);
  const want = installedVcamDir();
  const exists = (p) => !!p && fs.existsSync(p);
  const current = (p) => !!p && path.normalize(p).toLowerCase().startsWith(want.toLowerCase());
  const installed = exists(p64) && exists(p32);
  // the sender must speak the same protocol as the registered filter
  const senderDll = exists(p64) ? p64 : hasBundle ? path.join(bundled, 'x64', 'scrawlcam.dll') : null;
  return {
    supported: hasBundle,
    platform: process.platform,
    installed,
    partial: !installed && (exists(p64) || exists(p32)),
    outdated: installed && !(current(p64) && current(p32)),
    senderDll,
  };
}

function copyVcam() {
  const src = bundledVcamDir();
  const dst = installedVcamDir();
  for (const arch of ['x64', 'x86']) {
    fs.mkdirSync(path.join(dst, arch), { recursive: true });
    const to = path.join(dst, arch, 'scrawlcam.dll');
    if (!fs.existsSync(to)) fs.copyFileSync(path.join(src, arch, 'scrawlcam.dll'), to);
  }
  return dst;
}

/** One UAC prompt registers both the 64-bit and the 32-bit filter. */
async function elevate(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrawl-'));
  const script = path.join(dir, 'vcam.cmd');
  fs.writeFileSync(script, ['@echo off', ...lines, 'exit /b %errorlevel%', ''].join('\r\n'));
  const ps = `try { $p = Start-Process -FilePath '${script.replace(/'/g, "''")}' -Verb RunAs -Wait -WindowStyle Hidden -PassThru; exit $p.ExitCode } catch { exit 1223 }`;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  fs.rmSync(dir, { recursive: true, force: true });
  return r.code;
}

async function vcamInstall() {
  if (!IS_WIN) return { ok: false, error: 'windows only' };
  let dir;
  try {
    dir = copyVcam();
  } catch (err) {
    return { ok: false, error: `copy failed: ${err.message}` };
  }
  const sys = process.env.SystemRoot || 'C:\\Windows';
  const code = await elevate([
    `"${sys}\\System32\\regsvr32.exe" /s "${path.join(dir, 'x64', 'scrawlcam.dll')}"`,
    'if errorlevel 1 exit /b %errorlevel%',
    `"${sys}\\SysWOW64\\regsvr32.exe" /s "${path.join(dir, 'x86', 'scrawlcam.dll')}"`,
  ]);
  const status = await vcamStatus();
  if (code === 1223) return { ok: false, cancelled: true, status };
  return { ok: status.installed && !status.outdated, code, status };
}

async function vcamUninstall() {
  if (!IS_WIN) return { ok: false };
  const [p64, p32] = await Promise.all([registeredPath(false), registeredPath(true)]);
  const sys = process.env.SystemRoot || 'C:\\Windows';
  const lines = [];
  if (p64) lines.push(`"${sys}\\System32\\regsvr32.exe" /u /s "${p64}"`);
  if (p32) lines.push(`"${sys}\\SysWOW64\\regsvr32.exe" /u /s "${p32}"`);
  if (!lines.length) return { ok: true, status: await vcamStatus() };
  const code = await elevate(lines);
  return { ok: code === 0, cancelled: code === 1223, status: await vcamStatus() };
}

// ---- ipc ----
ipcMain.handle('settings:load', () => loadSettings());
ipcMain.on('settings:save', (_e, s) => saveSettings(s));
ipcMain.handle('shortcuts:set', (_e, cfg) => setShortcuts(cfg));
ipcMain.on('state:drawing', (_e, on) => {
  drawingOn = !!on;
  updateTray();
});
ipcMain.handle('vcam:status', () => vcamStatus());
ipcMain.handle('vcam:install', () => vcamInstall());
ipcMain.handle('vcam:uninstall', () => vcamUninstall());
ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  selftest: !!SELFTEST,
  selftestInstall: !!SELFTEST && process.env.SCRAWL_SELFTEST_INSTALL === '1',
  selftestReopenMs: SELFTEST ? parseInt(process.env.SCRAWL_SELFTEST_REOPEN_MS || '0', 10) : 0,
  selftestHoldMs: SELFTEST ? parseInt(process.env.SCRAWL_SELFTEST_HOLD_MS || '0', 10) : 0,
}));
ipcMain.handle('snapshot:save', async (_e, bytes) => {
  const dir = path.join(app.getPath('pictures'), 'scrawl');
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const name = `scrawl-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
  const file = path.join(SELFTEST ? path.dirname(SELFTEST) : dir, name);
  fs.writeFileSync(file, Buffer.from(bytes));
  return file;
});
ipcMain.on('shell:show', (_e, p) => shell.showItemInFolder(p));
ipcMain.handle('media:importPaths', async (_e, paths) => Promise.all(paths.map((p) => importFile(p).catch((err) => ({ error: err.message, name: path.basename(p) })))));
ipcMain.handle('media:importBytes', (_e, name, bytes) => importBytes(name, bytes).catch((err) => ({ error: err.message, name })));
ipcMain.handle('media:pick', async (_e, kind) => {
  const filters =
    kind === 'video'
      ? [{ name: 'videos', extensions: ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv'] }]
      : [{ name: 'pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg'] }];
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters });
  if (r.canceled) return [];
  return Promise.all(r.filePaths.map((p) => importFile(p).catch((err) => ({ error: err.message, name: path.basename(p) }))));
});
ipcMain.on('media:prune', (_e, ids) => deleteMedia(ids));
ipcMain.handle('screens:list', async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false });
  return sources
    .filter((src) => !/^scrawl$/i.test(src.name))
    .map((src) => ({ id: src.id, name: src.name, screen: src.id.startsWith('screen:'), thumb: src.thumbnail.isEmpty() ? '' : src.thumbnail.toDataURL() }));
});
ipcMain.on('selftest:report', (_e, report) => {
  if (!SELFTEST) return;
  fs.writeFileSync(SELFTEST, JSON.stringify(report, null, 2));
  console.log('[selftest] report written', SELFTEST);
  if (report.final) setTimeout(() => app.exit(report.ok ? 0 : 2), 200);
});

// ---- dev: screenshots of each tab (SCRAWL_SHOT=dir, SCRAWL_SHOT_JS=setup code) ----
function devScreenshots(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  win.webContents.once('did-finish-load', async () => {
    await wait(parseInt(process.env.SCRAWL_SHOT_DELAY || '4000', 10));
    if (process.env.SCRAWL_SHOT_JS) await win.webContents.executeJavaScript(process.env.SCRAWL_SHOT_JS);
    for (const tab of (process.env.SCRAWL_SHOT_TABS || 'draw,gestures,camera,output,app').split(',')) {
      await win.webContents.executeJavaScript(`document.getElementById('tab-${tab}').click()`);
      await wait(400);
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(dir, `${tab}.png`), img.toPNG());
    }
    app.exit(0);
  });
}

// ---- lifecycle ----
app.on('second-instance', showWindow);

app.whenReady().then(async () => {
  protocol.handle('app', serveApp);
  // cameras are 'media'; since electron 45 a screen or window layer asks for 'display-capture'
  const allowed = new Set(['media', 'display-capture']);
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => allowed.has(perm));
  // scrawl has no business on the network
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  if (process.platform === 'darwin' && !SELFTEST) {
    try {
      await systemPreferences.askForMediaAccess('camera');
    } catch {}
  }
  if ((SELFTEST || process.env.SCRAWL_PROFILE) && process.env.SCRAWL_SELFTEST_MEDIA) {
    fs.mkdirSync(mediaDir(), { recursive: true });
    for (const f of fs.readdirSync(process.env.SCRAWL_SELFTEST_MEDIA)) {
      fs.copyFileSync(path.join(process.env.SCRAWL_SELFTEST_MEDIA, f), path.join(mediaDir(), f));
    }
  }
  loadSettings();
  createWindow();
  if (IS_WIN && !SELFTEST) createTray();
  if (process.env.SCRAWL_SHOT) devScreenshots(process.env.SCRAWL_SHOT);
  if (SELFTEST) {
    const limit = parseInt(process.env.SCRAWL_SELFTEST_TIMEOUT || '90', 10) * 1000;
    setTimeout(() => {
      console.error('[selftest] timed out');
      app.exit(3);
    }, limit);
  }
});

app.on('activate', showWindow);
app.on('before-quit', () => {
  quitting = true;
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || SELFTEST) app.quit();
});
