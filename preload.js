// Bridge between the page and the main process. The virtual camera sender is
// called in-process through koffi so frames never cross IPC.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

let lib = null;
let fn = null;
let cam = null;
let camSize = null;
let loadError = null;
let opening = Promise.resolve();

async function openNow(width, height, fps) {
  vcam.close();
  const st = await ipcRenderer.invoke('vcam:status');
  if (!st.supported || !st.senderDll) return { ok: false, error: 'unsupported' };
  if (!loadSender(st.senderDll)) return { ok: false, error: loadError };
  vcam.close();
  const created = fn.create(width, height, fps);
  if (!created) return { ok: false, error: 'busy' };
  cam = created;
  camSize = { width, height };
  return { ok: true };
}

function loadSender(dllPath) {
  if (fn) return true;
  try {
    const koffi = require('koffi');
    lib = koffi.load(dllPath);
    fn = {
      create: lib.func('void *scCreateCamera(int width, int height, float framerate)'),
      destroy: lib.func('void scDeleteCamera(void *camera)'),
      sendRGBA: lib.func('void scSendFrameRGBA(void *camera, const void *rgba, int stride)'),
      connected: lib.func('bool scIsConnected(void *camera)'),
    };
    return true;
  } catch (err) {
    loadError = String(err && err.message ? err.message : err);
    fn = null;
    return false;
  }
}

const vcam = {
  status: () => ipcRenderer.invoke('vcam:status'),
  install: () => ipcRenderer.invoke('vcam:install'),
  uninstall: () => ipcRenderer.invoke('vcam:uninstall'),

  /**
   * Creates the sender. Returns { ok, error }. Calls are serialised: softcam
   * allows one camera per process, so overlapping opens would fail as "busy"
   * and lose the handle of the camera that did get created.
   */
  open(width, height, fps) {
    opening = opening.then(() => openNow(width, height, fps), () => openNow(width, height, fps));
    return opening;
  },

  send(rgba) {
    if (!cam || !rgba) return false;
    const view = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
    if (view.byteLength < camSize.width * camSize.height * 4) return false;
    fn.sendRGBA(cam, view, camSize.width * 4);
    return true;
  },

  connected() {
    return !!cam && fn.connected(cam);
  },

  close() {
    if (cam && fn) fn.destroy(cam);
    cam = null;
    camSize = null;
  },
};

window.addEventListener('beforeunload', () => vcam.close());

contextBridge.exposeInMainWorld('scrawl', {
  platform: process.platform,
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (s) => ipcRenderer.send('settings:save', s),
  setShortcuts: (cfg) => ipcRenderer.invoke('shortcuts:set', cfg),
  onShortcut: (cb) => ipcRenderer.on('shortcut', (_e, name) => cb(name)),
  onSettingsPatch: (cb) => ipcRenderer.on('settings:patch', (_e, patch) => cb(patch)),
  setDrawingState: (on) => ipcRenderer.send('state:drawing', on),
  saveSnapshot: (bytes) => ipcRenderer.invoke('snapshot:save', bytes),
  showItem: (p) => ipcRenderer.send('shell:show', p),
  info: () => ipcRenderer.invoke('app:info'),
  report: (r) => ipcRenderer.send('selftest:report', r),
  media: {
    pick: (kind) => ipcRenderer.invoke('media:pick', kind),
    importFiles: (files) => ipcRenderer.invoke('media:importPaths', files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
    importBytes: (name, bytes) => ipcRenderer.invoke('media:importBytes', name, bytes),
    prune: (keep) => ipcRenderer.send('media:prune', keep),
  },
  screens: () => ipcRenderer.invoke('screens:list'),
  vcam,
});
