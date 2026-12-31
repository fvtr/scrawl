// Runs inside the page: the wooden hand becomes the webcam, and time only
// moves when the film asks for the next frame. Everything after the camera is
// the app itself.
(() => {
  let now = 1000;
  performance.now = () => now;
  let wants = null, waiting = null;
  const reader = {
    read: () => new Promise((give) => { wants = give; waiting?.(); }),
    cancel: async () => {},
  };
  window.MediaStreamTrackProcessor = class { readable = { getReader: () => reader }; };
  const track = { label: 'Wooden webcam', getSettings: () => ({ width: 1280, height: 720, frameRate: 30, deviceId: 'wood' }), addEventListener() {}, stop() {} };
  Object.defineProperty(navigator, 'mediaDevices', { value: {
    enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'wood', label: track.label }],
    getUserMedia: async () => ({ getVideoTracks: () => [track], getTracks: () => [track] }),
    addEventListener() {},
  } });
  const settings = window.__settings ?? {};
  window.scrawl = {
    platform: 'win32',
    info: async () => ({ version: settings.__version ?? '', platform: 'win32', selftest: false }),
    loadSettings: async () => ({ onboarded: true, deviceId: 'wood', ...settings }),
    saveSettings() {}, setShortcuts: async () => [], onShortcut() {}, onSettingsPatch() {}, setDrawingState() {}, saveSnapshot: async () => null, showItem() {}, report() {},
    media: { pick: async () => [], importFiles: async () => [], importBytes: async () => null, prune() {} },
    screens: async () => [],
    vcam: { status: async () => ({ supported: true, installed: true, current: true, senderDll: 'x' }), install: async () => ({ ok: true }), uninstall: async () => ({ ok: true }), open: async () => ({ ok: true }), send: () => true, connected: () => true, close() {} },
  };
  /** Shows the app one camera picture taken `ms` after the last one. */
  window.nextFrame = async (canvas, ms) => {
    now += ms;
    if (!wants) await new Promise((ok) => (waiting = ok));
    waiting = null;
    const give = wants, frame = new VideoFrame(canvas, { timestamp: Math.round(now * 1000) });
    wants = null;
    const done = new Promise((ok) => (waiting = ok)); // the app asks again when it has drawn this one
    give({ done: false, value: frame });
    await done;
    waiting = null;
  };
})();
