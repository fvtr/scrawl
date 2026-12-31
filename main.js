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
  screen,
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

// a second copy brings the first one to the front and goes
const FIRST = !!SELFTEST || app.requestSingleInstanceLock();
if (!FIRST) app.quit();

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
const MAX_MEDIA = 2 ** 31 - 1; // what readFile and a blob take in one piece
let copies = 0;
const mediaDir = () => path.join(app.getPath('userData'), 'media');

async function importFile(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!MEDIA_EXT.includes(ext)) return { error: `unsupported file type .${ext}`, name: path.basename(file) };
  const { size } = await fs.promises.stat(file);
  if (!size) return { error: 'the file is empty', name: path.basename(file) };
  if (size > MAX_MEDIA) return { error: 'the file is over 2 gb', name: path.basename(file) };
  fs.mkdirSync(mediaDir(), { recursive: true });
  const hash = crypto.createHash('sha1');
  await new Promise((resolve, reject) => {
    fs.createReadStream(file).on('data', (d) => hash.update(d)).on('end', resolve).on('error', reject);
  });
  const id = `${hash.digest('hex').slice(0, 16)}.${ext}`;
  const dest = path.join(mediaDir(), id);
  if (!fs.existsSync(dest)) {
    // under another name until it is whole, so a full disk can't leave half a file behind
    const part = `${dest}.${process.pid}-${++copies}.part`;
    try {
      await fs.promises.copyFile(file, part);
      await fs.promises.rename(part, dest);
    } finally {
      fs.rmSync(part, { force: true });
    }
  }
  return { id, name: path.basename(file, path.extname(file)) };
}

async function importBytes(name, bytes) {
  const ext = (path.extname(name).slice(1) || 'png').toLowerCase();
  if (!MEDIA_EXT.includes(ext)) return { error: `unsupported file type .${ext}`, name };
  fs.mkdirSync(mediaDir(), { recursive: true });
  const buf = Buffer.from(bytes);
  if (!buf.length) return { error: 'the file is empty', name };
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
  let rel;
  try {
    rel = decodeURIComponent(new URL(req.url).pathname);
  } catch {
    return new Response('bad address', { status: 400 });
  }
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
  settingsCache = {};
  let text = null;
  try {
    text = fs.readFileSync(settingsFile(), 'utf8');
  } catch {} // first start
  if (text !== null) {
    try {
      const got = JSON.parse(text);
      if (!got || typeof got !== 'object' || Array.isArray(got)) throw new Error('not a settings file');
      settingsCache = got;
    } catch (err) {
      // start fresh, but keep the damaged file: somebody's scenes may still be in it
      console.error('[settings] unreadable, starting fresh', err.message);
      try {
        fs.copyFileSync(settingsFile(), path.join(app.getPath('userData'), 'settings.broken.json'));
      } catch {}
    }
  }
  if (process.env.SCRAWL_SELFTEST_SETTINGS) {
    Object.assign(settingsCache, JSON.parse(process.env.SCRAWL_SELFTEST_SETTINGS));
  }
  return settingsCache;
}
let saveTimer = null;
function saveSettings(s) {
  if (!s || typeof s !== 'object') return;
  settingsCache = s;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeSettings, 250);
}
function writeSettings() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile() + '.tmp', JSON.stringify(settingsCache, null, 2), { flush: true });
    fs.renameSync(settingsFile() + '.tmp', settingsFile());
  } catch (err) {
    console.error('[settings] save failed', err);
  }
}

// ---- window ----
function createWindow() {
  nativeTheme.themeSource = 'dark';
  // a 1080p laptop at 150 % has about 1280 x 680 to give, and windows lets a window be larger than that
  const room = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1360, room.width),
    height: Math.min(840, room.height),
    minWidth: Math.min(980, room.width),
    minHeight: Math.min(620, room.height),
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
  // without its page the window is empty and the camera stands still: load it again
  let lastCrash = 0;
  win.webContents.on('render-process-gone', (_e, d) => {
    console.error('[renderer] gone', d.reason);
    if (d.reason === 'clean-exit' || quitting || Date.now() - lastCrash < 10000) return;
    lastCrash = Date.now();
    setTimeout(() => win?.webContents.reload(), 500);
  });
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
const SYSTEM32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const REG = path.join(SYSTEM32, 'reg.exe');
const POWERSHELL = path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const ARCHS = { x64: 'System32', x86: 'SysWOW64' };

function bundledDll(arch) {
  return path.join(app.isPackaged ? process.resourcesPath : ROOT, 'vcam', arch, 'scrawlcam.dll');
}

function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

function sha256(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

/** Where the camera is registered for everybody on this PC. HKLM: a program without admin rights can't write there. */
async function registeredPath(view32) {
  const r = await run(REG, ['query', `HKLM\\SOFTWARE\\Classes\\CLSID\\${CAM_CLSID}\\InprocServer32`, '/ve', view32 ? '/reg:32' : '/reg:64']);
  if (r.code !== 0) return null;
  const m = r.stdout.match(/REG_SZ\s+(.+)\s*$/m);
  return m ? m[1].trim() : null;
}

async function vcamStatus() {
  if (!IS_WIN) return { supported: false, platform: process.platform };
  const bundled = { x64: sha256(bundledDll('x64')), x86: sha256(bundledDll('x86')) };
  const [p64, p32] = await Promise.all([registeredPath(false), registeredPath(true)]);
  const found = { x64: p64 && sha256(p64), x86: p32 && sha256(p32) };
  const installed = !!found.x64 && !!found.x86;
  const safe = (p) => path.normalize(p).toLowerCase().startsWith(`${process.env.ProgramFiles || 'C:\\Program Files'}\\`.toLowerCase());
  const outdated = installed && !(found.x64 === bundled.x64 && found.x86 === bundled.x86 && safe(p64) && safe(p32));
  // the sender must speak the same protocol as the registered filter. our own
  // copy will do when it is the same file: then "remove" can delete the other
  const same = found.x64 === bundled.x64 || !found.x64;
  return {
    supported: !!bundled.x64 && !!bundled.x86,
    platform: process.platform,
    installed,
    partial: !installed && (!!found.x64 || !!found.x86),
    outdated,
    senderDll: same ? bundled.x64 && bundledDll('x64') : p64,
  };
}

/** A string for PowerShell. It takes the curly quotes for quotes too. */
const quote = (s) => `'${String(s).replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;

/**
 * Registers or removes both filters behind one admin prompt. The files lie in
 * the user's own folder, where any program can change them, so the part with
 * admin rights reads each one once, checks it against the hash taken here,
 * and writes those same bytes into Program Files. Only that copy gets
 * registered. It calls .NET directly: PowerShell looks for commands in
 * folders the user can write to.
 */
function vcamScript(remove, files) {
  const list = files.map((f) => `@(${[f.arch, f.src, f.sha, ARCHS[f.arch]].map(quote).join(',')})`).join(',');
  return [
    `$ErrorActionPreference='Stop'`,
    `try{$q=[string][char]34`,
    `$base=[IO.Path]::Combine([Environment]::GetFolderPath('ProgramFiles'),'Scrawl Camera')`,
    `$bad=0`,
    `foreach($f in @(${list})){$b=[IO.File]::ReadAllBytes($f[1])`,
    `if([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)).Replace('-','') -ne $f[2]){exit 3}`,
    `$d=[IO.Path]::Combine($base,$f[2].Substring(0,12),$f[0])`,
    `[void][IO.Directory]::CreateDirectory($d)`,
    `$t=[IO.Path]::Combine($d,'scrawlcam.dll')`,
    // the folder carries the hash, so a file that is in use there is the same file
    `try{[IO.File]::WriteAllBytes($t,$b)}catch{if(-not [IO.File]::Exists($t)){throw}}`,
    `$p=[Diagnostics.Process]::Start([IO.Path]::Combine([Environment]::GetFolderPath('Windows'),$f[3],'regsvr32.exe'),'${remove ? '/u ' : ''}/s '+$q+$t+$q)`,
    `$p.WaitForExit()`,
    `if($p.ExitCode -ne 0){$bad=4}}`,
    // a file an app still has open stays behind, unregistered
    remove ? `try{[IO.Directory]::Delete($base,$true)}catch{}` : '',
    `exit $bad}catch{exit 5}`,
  ].filter(Boolean).join(';');
}

async function elevate(script) {
  const args = `-NoProfile -NonInteractive -WindowStyle Hidden -Command "${script}"`;
  const ps = `try { $p = Start-Process -FilePath ${quote(POWERSHELL)} -ArgumentList ${quote(args)} -Verb RunAs -Wait -WindowStyle Hidden -PassThru; exit $p.ExitCode } catch { exit 1223 }`;
  return (await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', ps])).code;
}

let vcamBusy = null;
/** One admin prompt at a time, however often the button is pressed. */
function vcamChange(remove) {
  vcamBusy ??= vcamChangeNow(remove).finally(() => (vcamBusy = null));
  return vcamBusy;
}

async function vcamChangeNow(remove) {
  if (!IS_WIN) return { ok: false, error: 'windows only', status: await vcamStatus() };
  const files = Object.keys(ARCHS).map((arch) => ({ arch, src: bundledDll(arch), sha: sha256(bundledDll(arch)) }));
  if (files.some((f) => !f.sha)) return { ok: false, error: 'the camera files are missing', status: await vcamStatus() };
  const code = await elevate(vcamScript(remove, files));
  const status = await vcamStatus();
  if (code === 1223) return { ok: false, cancelled: true, status };
  if (code === 0 && process.env.LOCALAPPDATA) {
    // versions up to 0.2.1 kept the camera here
    fs.rm(path.join(process.env.LOCALAPPDATA, 'scrawl', 'vcam'), { recursive: true, force: true }, () => {});
  }
  return { ok: code === 0 && (remove ? !status.installed && !status.partial : status.installed && !status.outdated), code, status };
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
ipcMain.handle('vcam:install', () => vcamChange(false));
ipcMain.handle('vcam:uninstall', () => vcamChange(true));
ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  selftest: !!SELFTEST,
  selftestInstall: !!SELFTEST && process.env.SCRAWL_SELFTEST_INSTALL === '1',
  selftestRemove: !!SELFTEST && process.env.SCRAWL_SELFTEST_REMOVE === '1',
  selftestReopenMs: SELFTEST ? parseInt(process.env.SCRAWL_SELFTEST_REOPEN_MS || '0', 10) : 0,
  selftestHoldMs: SELFTEST ? parseInt(process.env.SCRAWL_SELFTEST_HOLD_MS || '0', 10) : 0,
}));
let lastSnapshot = '';
ipcMain.handle('snapshot:save', async (_e, bytes) => {
  const dir = path.join(app.getPath('pictures'), 'scrawl');
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const name = `scrawl-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
  const file = path.join(SELFTEST ? path.dirname(SELFTEST) : dir, name);
  fs.writeFileSync(file, Buffer.from(bytes));
  lastSnapshot = file;
  return file;
});
ipcMain.on('shell:show', (_e, p) => {
  if (p === lastSnapshot) shell.showItemInFolder(p);
});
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
  if (!FIRST) return;
  protocol.handle('app', serveApp);
  // cameras are 'media'; since electron 45 a screen or window layer asks for 'display-capture'
  const allowed = new Set(['media', 'display-capture']);
  // pictures only: nothing in scrawl listens to a microphone
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb, d) => cb(allowed.has(perm) && !d?.mediaTypes?.includes('audio')));
  session.defaultSession.setPermissionCheckHandler((_wc, perm, _origin, d) => allowed.has(perm) && d?.mediaType !== 'audio');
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
  if (process.env.SCRAWL_SHOT && !app.isPackaged) devScreenshots(process.env.SCRAWL_SHOT);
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
app.on('will-quit', () => {
  writeSettings(); // a change made right before quitting
  globalShortcut.unregisterAll();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || SELFTEST) app.quit();
});
