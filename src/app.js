import { DEFAULTS, LOOKS, RESOLUTIONS, merge, parseRes } from './settings.js';
import { SIGNS } from './gestures.js';
import { BRUSHES, Ink } from './ink.js';
import { Engine } from './engine.js';
import { Tracker } from './tracker.js';
import { Segmenter } from './segmenter.js';
import { Camera, listCameras, sourceSize } from './camera.js';
import { Compositor } from './compositor.js';
import { Editor } from './editor.js';
import { MediaStore, mediaKind } from './media.js';
import { makeLayer, cloneScene, fitAspect, fillFrame, hitTest, uid } from './layers.js';
import { scenePanel } from './scenepanel.js';
import { el, group, labelBlock, switchRow, rangeRow, rangeFill, segRow, selectRow, selectEl, button } from './ui.js';

const api = window.scrawl;
const $ = (id) => document.getElementById(id);
const isMac = api.platform === 'darwin';

let s = { ...DEFAULTS };
let info = { version: '', platform: api.platform, selftest: false };
const ink = new Ink();
const grabs = new Map();
const engine = new Engine(s, ink, {
  onToggle: onDrawingChanged,
  onClear: () => toast('cleared', 'undo', () => doUndo()),
  grab: { begin: grabBegin, move: grabMove, end: grabEnd },
});
const tracker = new Tracker();
const segmenter = new Segmenter();
const camera = new Camera();
const media = new MediaStore();
const comp = new Compositor($('scene'), $('overlay'));
let editor = null;

const state = {
  trackerReady: false,
  trackerError: null,
  cameraError: null,
  cameras: [],
  frames: 0,
  fps: 0,
  fpsT: performance.now(),
  vcam: { status: null, open: false, opening: null, error: null, connected: false, sent: 0, lastSend: 0, retry: 0 },
  lastHudPose: '',
  shortcutFailures: [],
  tab: 'scene',
  selectedId: null,
  removedMedia: new Set(),
  liveErrors: new Map(),
  liveStarting: new Set(),
  lastFrame: 0,
  lastSeen: 0,
  silent: 0,
  lastTry: 0,
  panelDirty: false,
};

// ======================================================================
// boot
// ======================================================================

async function boot() {
  info = await api.info();
  s = merge(await api.loadSettings());
  engine.setSettings(s);
  applyOutputSize();
  buildTabs();
  renderPanel();
  syncToolbar();
  syncMode();
  layoutFrame();
  new ResizeObserver(layoutFrame).observe($('stage'));
  bindToolbar();
  bindKeys();
  bindPaste();
  editor = new Editor($('frame'), comp, {
    scene: currentScene,
    selected: selectedLayer,
    select: (l) => select(l),
    changed: (l, final) => layerChanged(l, final),
    drop: (files, at) => importFiles(files, at),
    remove: (l) => removeLayer(l),
    duplicate: (l) => duplicateLayer(l),
    reorder: (l, dir) => reorderLayer(l, dir),
    edit: (l) => {
      select(l);
      if (l.type === 'text') requestAnimationFrame(() => $('layer-text')?.focus());
    },
  });
  api.onShortcut(runShortcut);
  api.onSettingsPatch((patch) => {
    s = { ...s, ...patch };
  });
  refreshShortcuts();
  if (!s.onboarded && !info.selftest) showOnboarding();
  window.addEventListener('beforeunload', () => {
    if (saveTimer) api.saveSettings(s); // a change made right before closing
    pruneRemovedMedia();
  });

  camera.onFrame = (src, t) => {
    state.lastFrame = t;
    onFrame(src, t);
  };
  camera.onLost = cameraLost;
  navigator.mediaDevices.addEventListener('devicechange', devicesChanged);
  setEmpty('starting camera', '');
  syncLive();
  await Promise.all([startTracker(), startCamera()]);
  refreshVcam();
  setInterval(pollVcam, 1000);
  setInterval(maintain, 1000);
  setInterval(drawWithoutCamera, 100);
  if (info.selftest) selftest();
}

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = 0;
    api.saveSettings(s);
  }, 250);
}

function set(key, value) {
  if (s[key] === value) return;
  s = { ...s, [key]: value };
  engine.setSettings(s);
  save();
  apply(key);
}

function apply(key) {
  switch (key) {
    case 'deviceId':
    case 'resolution':
    case 'fps':
      startCamera();
      break;
    case 'maxHands':
    case 'detectConfidence':
    case 'trackConfidence':
    case 'delegate':
      configureTracker();
      break;
    case 'vcamResolution':
      applyOutputSize();
      layoutFrame();
      reopenVcam();
      break;
    case 'vcamFps':
    case 'vcamEnabled':
      reopenVcam();
      break;
    case 'fade':
      ink.dirty = true;
      break;
    case 'color':
    case 'size':
    case 'palette':
      syncToolbar();
      break;
    case 'toggleSign':
      syncMode();
      break;
    case 'hotkeysEnabled':
    case 'hotkeyToggle':
    case 'hotkeyClear':
    case 'hotkeyUndo':
    case 'sceneHotkeys':
      refreshShortcuts();
      syncMode();
      break;
  }
}

// ======================================================================
// camera + tracker
// ======================================================================

let startingCamera = null;
let startAgain = false;
/** One start at a time: two at once would leave the first camera running for good. */
function startCamera() {
  if (startingCamera) {
    startAgain = true;
    return startingCamera;
  }
  startingCamera = (async () => {
    do {
      startAgain = false;
      await startCameraNow();
    } while (startAgain);
  })().finally(() => (startingCamera = null));
  return startingCamera;
}

function cameraLost() {
  console.warn('[camera] lost');
  camera.stop();
  state.cameraError = new DOMException('the camera went away', 'LostError');
  state.lastTry = performance.now();
  updateEmpty();
}

async function devicesChanged() {
  const before = state.cameras.map((c) => c.id).join();
  state.cameras = await listCameras();
  if (state.cameras.map((c) => c.id).join() === before) return;
  // the one you picked is back, or there is finally one at all
  const back = camera.info.deviceId !== s.deviceId && state.cameras.some((c) => c.id === s.deviceId);
  if (state.cameraError || back) startCamera();
  for (const [id] of state.liveErrors) if (findLayer(id)?.type === 'webcam') state.liveErrors.delete(id);
  if ((state.tab === 'camera' || state.tab === 'scene') && !panelFocused()) renderPanel();
}

/** Once a second: notices a camera that fell silent (sleep does that) and fetches one that went away. */
function watchCamera(now) {
  if (startingCamera) return;
  // counted in calls, not in time: while the hand model loads nothing runs at
  // all, and that isn't the camera's fault
  state.silent = state.lastFrame === state.lastSeen ? state.silent + 1 : 0;
  state.lastSeen = state.lastFrame;
  if (camera.running && state.silent >= 5) {
    state.silent = 0;
    state.lastTry = now;
    cameraLost();
  } else if (state.cameraError && state.cameraError.name !== 'NotAllowedError' && now - state.lastTry > 4000) {
    state.lastTry = now;
    startCamera();
  }
}

async function startCameraNow() {
  const again = !!state.cameraError;
  try {
    const got = await camera.start({ deviceId: s.deviceId, resolution: s.resolution, fps: s.fps });
    state.cameraError = null;
    state.lastFrame = state.lastTry = performance.now();
    state.cameras = await listCameras();
    if (!s.deviceId && got.deviceId) {
      s = { ...s, deviceId: got.deviceId };
      save();
    }
    if (state.tab === 'camera' || state.tab === 'scene') renderPanel();
    updateEmpty();
  } catch (err) {
    if (!again) console.error('[camera]', err);
    state.cameras = await listCameras();
    // keep saying "went away" while it stays away
    if (!(state.cameraError?.name === 'LostError' && err.name === 'NotFoundError')) state.cameraError = err;
    state.lastTry = performance.now();
    updateEmpty();
    if (state.tab === 'camera' && !again) renderPanel();
  }
}

async function startTracker() {
  setEmpty('loading hand tracking', '');
  try {
    await tracker.init(trackerOpts());
    state.trackerReady = true;
  } catch (err) {
    console.error('[tracker]', err);
    state.trackerError = err;
  }
  updateEmpty();
}

function trackerOpts() {
  return {
    maxHands: s.maxHands,
    detectConfidence: s.detectConfidence,
    trackConfidence: s.trackConfidence,
    delegate: s.delegate,
  };
}

let configuring = null;
function configureTracker() {
  const run = async () => {
    try {
      await tracker.configure(trackerOpts());
    } catch (err) {
      console.error('[tracker] configure', err);
    }
  };
  configuring = (configuring || Promise.resolve()).then(run);
}

function updateEmpty() {
  $('emptyRetry').hidden = true;
  if (state.cameraError) {
    const name = state.cameraError.name;
    if (name === 'LostError') {
      setEmpty('the camera went away', 'unplugged, or taken by another app. scrawl picks it up again when it is back.');
    } else if (!state.cameras.length || name === 'NotFoundError' || name === 'OverconstrainedError') {
      setEmpty('no camera found', 'plug in a webcam. scrawl starts by itself when it finds one.');
    } else if (name === 'NotAllowedError') {
      setEmpty('camera access is blocked', isMac ? 'allow scrawl under system settings, privacy, camera.' : 'in windows settings, under privacy & security, camera, turn on "let desktop apps access your camera". then try again.');
    } else {
      setEmpty('camera is busy', 'another app may be using it. close it, or pick a different camera in the camera tab.');
    }
    $('emptyRetry').hidden = false;
    return;
  }
  if (state.trackerError) {
    setEmpty('hand tracking failed to load', String(state.trackerError?.message || state.trackerError));
    return;
  }
  if (!state.trackerReady) {
    setEmpty('loading hand tracking', '');
    return;
  }
  if (!camera.running) {
    setEmpty('starting camera', '');
    return;
  }
  $('empty').hidden = true;
}

function setEmpty(title, sub) {
  $('empty').hidden = false;
  $('emptyTitle').textContent = title;
  $('emptySub').textContent = sub;
}

// ======================================================================
// per-frame pipeline
// ======================================================================

function onFrame(src, t) {
  const { w: vw, h: vh } = sourceSize(src);
  if (!vw || !vh) return;
  pipeline(src, vw, vh, t);
}

/** Pictures, text and screens go on when there is no webcam, or none any more. */
function drawWithoutCamera() {
  const t = performance.now();
  if (camera.running && t - state.lastFrame < 1500) return;
  pipeline(null, comp.w, comp.h, t);
}

function pipeline(src, vw, vh, t) {
  const scene = currentScene();
  comp.updateCamera(scene, vw, vh, s);

  const detected = src && state.trackerReady ? tracker.detect(src, t) : [];
  if (src && needsSegmentation(scene)) {
    segmenter.ensure(s.delegate);
    if (segmenter.ready) segmenter.run(src, vw, vh, t);
  }
  const view = engine.update(detected, t, comp.map);
  comp.render(src && { source: src, w: vw, h: vh }, s, scene, ink, view, t, media, segmenter, engine.drawing);

  if (document.visibilityState === 'visible') {
    comp.drawOverlay(s, view, detected, { selected: selectedLayer(), guides: editor?.guides, missing: missingLayers(scene, t), px: editor?.px || 1 });
    updateHud(view);
  }

  if (state.vcam.open && t - state.vcam.lastSend >= 1000 / s.vcamFps - 4) {
    state.vcam.lastSend = t;
    const out = comp.composeOutput(s.flipOutput);
    const img = comp.outCtx.getImageData(0, 0, out.width, out.height);
    if (api.vcam.send(img.data)) state.vcam.sent++;
  }

  state.frames++;
  if (t - state.fpsT >= 1000) {
    state.fps = (state.frames * 1000) / (t - state.fpsT);
    state.frames = 0;
    state.fpsT = t;
    $('statFps').textContent = `${Math.round(state.fps)} fps`;
  }
  if (selftestHook) selftestHook(view, t);
}

function needsSegmentation(scene) {
  return scene.layers.some((l) => l.type === 'camera' && l.visible && (l.bg === 'blur' || l.bg === 'remove'));
}

function missingLayers(scene, now) {
  const out = [];
  for (const l of scene.layers) {
    if (!l.visible) continue;
    if (l.type === 'screen' && !l.sourceId) out.push({ ...l, missingLabel: 'pick a screen or window' });
    else if (l.type === 'screen' || l.type === 'webcam') {
      const err = state.liveErrors.get(l.id);
      if (err) out.push({ ...l, missingLabel: err });
      else if (!media.frame(l, now)) out.push({ ...l, missingLabel: 'starting...' });
    } else if ((l.type === 'image' || l.type === 'video') && media.failed.has(l.media)) {
      out.push({ ...l, missingLabel: 'file is missing' });
    }
  }
  return out;
}

function updateHud(view) {
  const hold = view.holds.find((h) => h.kind === 'toggle');
  $('modeFill').style.transform = `scaleX(${hold ? hold.progress : 0})`;
  const key = view.hands ? view.pose : '';
  if (key === state.lastHudPose) return;
  state.lastHudPose = key;
  const pose = $('pose');
  if (!view.hands) {
    pose.hidden = true;
    return;
  }
  pose.hidden = false;
  const sign = SIGNS[view.pose];
  const glyph = sign ? sign.glyph : view.pose === 'point' ? '☝️' : '✋';
  const name = sign ? sign.label : view.pose === 'point' ? 'point' : 'hand';
  $('poseGlyph').textContent = glyph;
  $('poseName').textContent = name;
}

function applyOutputSize() {
  const { w, h } = parseRes(s.vcamResolution);
  comp.resize(w, h);
  ink.dirty = true;
}

function layoutFrame() {
  const stage = $('stage');
  const frame = $('frame');
  const cs = getComputedStyle(stage);
  const aw = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const ah = stage.clientHeight;
  const ratio = comp.w / comp.h;
  let w = aw;
  let h = w / ratio;
  if (h > ah) {
    h = ah;
    w = h * ratio;
  }
  frame.style.width = `${Math.floor(w)}px`;
  frame.style.height = `${Math.floor(h)}px`;
  frame.style.aspectRatio = 'auto';
}

/** Once a second: live sources for the current scene, panel refresh after drags. */
function maintain() {
  const now = performance.now();
  watchCamera(now);
  media.rest(now);
  syncLive();
  if (state.panelDirty && !editor?.drag && state.tab === 'scene' && !panelFocused()) {
    state.panelDirty = false;
    renderPanel();
  }
}

function panelFocused() {
  const a = document.activeElement;
  return !!a && $('panel').contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
}

// ======================================================================
// scenes + layers
// ======================================================================

function currentScene() {
  return s.scenes.find((sc) => sc.id === s.sceneId) || s.scenes[0];
}

function allLayers() {
  return s.scenes.flatMap((sc) => sc.layers);
}

function selectedLayer() {
  return state.selectedId ? currentScene().layers.find((l) => l.id === state.selectedId) || null : null;
}

function findLayer(id) {
  return currentScene().layers.find((l) => l.id === id) || null;
}

function select(layer) {
  const id = layer ? layer.id : null;
  if (id === state.selectedId) return;
  state.selectedId = id;
  if (layer && state.tab !== 'scene') setTab('scene');
  else renderPanel();
}

function scenesChanged() {
  s = { ...s, scenes: [...s.scenes] };
  save();
}

function layerChanged(layer, final) {
  save();
  if (final) {
    if (state.tab === 'scene') renderPanel();
  } else state.panelDirty = true;
}

function updateLayer(layer, patch, rerender) {
  Object.assign(layer, patch);
  if ('deviceId' in patch || 'sourceId' in patch) startLive(layer);
  save();
  if (rerender) renderPanel();
}

function syncLive() {
  const scene = currentScene();
  const want = new Set(scene.layers.filter((l) => (l.type === 'screen' && l.sourceId) || l.type === 'webcam').map((l) => l.id));
  for (const id of [...media.live.keys()]) if (!want.has(id)) media.stopLive(id);
  for (const l of scene.layers) {
    if (!want.has(l.id) || media.live.has(l.id) || state.liveErrors.has(l.id)) continue;
    startLive(l);
  }
  for (const [id, src] of media.live) {
    if (src.ended) {
      media.stopLive(id);
      const l = findLayer(id);
      if (l) state.liveErrors.set(id, l.type === 'screen' ? 'capture ended. pick it again' : 'camera stopped');
    }
  }
}

async function startLive(layer) {
  if (state.liveStarting.has(layer.id)) return; // a slow camera takes longer than the next look
  state.liveStarting.add(layer.id);
  state.liveErrors.delete(layer.id);
  const picked = layer.sourceId || layer.deviceId;
  try {
    if (layer.type === 'screen' && layer.sourceId === 'auto') {
      const first = (await api.screens()).find((src) => src.screen);
      if (!first) throw new Error('no screens');
      Object.assign(layer, { sourceId: first.id, sourceName: first.name });
    }
    let source = layer;
    if (layer.type === 'webcam' && !layer.deviceId) {
      const first = (await listCameras())[0];
      if (!first) throw new Error('no camera');
      source = { ...layer, deviceId: first.id };
    }
    await media.startLive(source);
  } catch (err) {
    console.error('[live]', err);
    state.liveErrors.set(layer.id, layer.type === 'screen' ? 'capture failed. pick it again' : 'camera unavailable');
  } finally {
    state.liveStarting.delete(layer.id);
  }
  // another one was picked while this one was starting
  if (picked && picked !== 'auto' && picked !== (layer.sourceId || layer.deviceId)) startLive(layer);
}

function switchScene(id, fromHotkey) {
  if (id === s.sceneId) return;
  if (!s.scenes.some((sc) => sc.id === id)) return;
  comp.startFade(s.sceneFade);
  s = { ...s, sceneId: id };
  state.selectedId = null;
  save();
  syncLive();
  media.prune(allLayers());
  if (state.tab === 'scene') renderPanel();
  if (fromHotkey) toast(currentScene().name);
}

function addScene() {
  const n = s.scenes.length + 1;
  const scene = cloneScene(currentScene(), `scene ${n}`);
  s = { ...s, scenes: [...s.scenes, scene] };
  switchScene(scene.id);
  save();
}

function duplicateScene() {
  const cur = currentScene();
  const scene = cloneScene(cur, `${cur.name} copy`.slice(0, 24));
  const i = s.scenes.indexOf(cur);
  const scenes = [...s.scenes];
  scenes.splice(i + 1, 0, scene);
  s = { ...s, scenes };
  switchScene(scene.id);
}

function renameScene(name) {
  currentScene().name = name;
  scenesChanged();
  renderPanel();
}

function deleteScene() {
  if (s.scenes.length < 2) return;
  const cur = currentScene();
  const i = s.scenes.indexOf(cur);
  const scenes = s.scenes.filter((sc) => sc !== cur);
  for (const l of cur.layers) if (l.media) state.removedMedia.add(l.media);
  s = { ...s, scenes };
  switchScene(scenes[Math.max(0, i - 1)].id);
  toast(`deleted ${cur.name}`, 'undo', () => {
    if (s.scenes.includes(cur)) return;
    const back = [...s.scenes];
    back.splice(i, 0, cur);
    s = { ...s, scenes: back };
    switchScene(cur.id);
  });
}

function insertLayer(layer, index) {
  const layers = currentScene().layers;
  if (index === undefined) {
    // new things go on top, but under the ink so drawings stay visible
    const inkIndex = layers.findIndex((l) => l.type === 'ink');
    index = inkIndex >= 0 && layer.type !== 'ink' ? inkIndex : layers.length;
  }
  layers.splice(index, 0, layer);
  scenesChanged();
  state.selectedId = layer.id;
  if (layer.type === 'screen' || layer.type === 'webcam') syncLive();
  if (state.tab !== 'scene') setTab('scene');
  else renderPanel();
  return layer;
}

async function addLayer(type) {
  const out = comp.size;
  if (type === 'image' || type === 'video') {
    const files = await api.media.pick(type);
    await addMedia(files);
    return;
  }
  if (type === 'text') {
    insertLayer(makeLayer('text', {}, out));
    requestAnimationFrame(() => {
      const ta = $('layer-text');
      ta?.focus();
      ta?.select();
    });
    return;
  }
  if (type === 'camera') {
    // at the back, or it would cover everything
    insertLayer(makeLayer('camera', { locked: true }, out), 0);
    return;
  }
  if (type === 'ink') {
    insertLayer(makeLayer('ink', {}, out));
    return;
  }
  if (type === 'shape') {
    insertLayer(makeLayer('shape', { w: 0.3, h: 0.2, color: '#dcec5c' }, out));
    return;
  }
  if (type === 'webcam') {
    const cams = state.cameras.filter((c) => c.id !== camera.info.deviceId);
    insertLayer(makeLayer('webcam', { deviceId: (cams[0] || state.cameras[0] || {}).id || '' }, out));
    return;
  }
  if (type === 'screen') {
    const src = await pickScreen();
    if (!src) return;
    insertLayer(makeLayer('screen', { sourceId: src.id, sourceName: src.name, name: src.screen ? 'screen' : src.name.slice(0, 24) }, out));
  }
}

/** Creates layers for imported media ids. */
async function addMedia(files, at) {
  const out = comp.size;
  let added = null;
  for (const f of files) {
    if (f.error) {
      toast(`${f.name.slice(0, 40)}: ${f.error}`);
      continue;
    }
    const kind = mediaKind(f.id);
    const res = await media.load(f.id);
    if (!res) {
      toast(`couldn't open ${f.name.slice(0, 40)}. ${kind === 'video' ? 'windows can\'t play this kind of video, or it is damaged' : 'the file may be damaged'}`);
      state.removedMedia.add(f.id); // the copy goes when scrawl closes
      continue;
    }
    const aspect = res.kind === 'video' ? res.el.videoWidth / res.el.videoHeight : res.w / res.h;
    const layer = makeLayer(kind === 'video' ? 'video' : 'image', { media: f.id, name: f.name.slice(0, 32), w: 0.35, aspect }, out);
    if (at) {
      layer.x = at.x;
      layer.y = at.y;
    }
    added = insertLayer(layer);
  }
  return added;
}

async function importFiles(fileList, at) {
  const files = await api.media.importFiles(fileList);
  await addMedia(files, at);
}

function bindPaste() {
  window.addEventListener('paste', async (e) => {
    const a = document.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;
    const items = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file');
    if (!items.length) return;
    e.preventDefault();
    for (const item of items) {
      const file = item.getAsFile();
      if (!file) continue;
      const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      const r = await api.media.importBytes(file.name && file.name.includes('.') ? file.name : `pasted.${ext}`, new Uint8Array(await file.arrayBuffer()));
      await addMedia([r]);
    }
  });
}

function removeLayer(layer) {
  const { layers } = currentScene();
  const i = layers.indexOf(layer);
  if (i < 0) return;
  if (editor?.drag?.layer === layer) editor.drag = null;
  layers.splice(i, 1);
  if (layer.media) state.removedMedia.add(layer.media);
  media.stopLive(layer.id);
  if (state.selectedId === layer.id) state.selectedId = null;
  scenesChanged();
  renderPanel();
  toast(`deleted ${layer.name}`, 'undo', () => {
    if (layers.includes(layer)) return;
    layers.splice(Math.min(i, layers.length), 0, layer); // back where it was, whatever scene is on now
    if (currentScene().layers === layers) state.selectedId = layer.id;
    scenesChanged();
    syncLive();
    renderPanel();
  });
}

function duplicateLayer(layer) {
  if (layer.type === 'ink') return;
  const copy = { ...JSON.parse(JSON.stringify(layer)), id: uid(), name: `${layer.name} copy`.slice(0, 32), x: Math.min(0.95, layer.x + 0.03), y: Math.min(0.95, layer.y + 0.03) };
  const i = currentScene().layers.indexOf(layer);
  insertLayer(copy, i + 1);
}

function reorderLayer(layer, dir) {
  const layers = currentScene().layers;
  const i = layers.indexOf(layer);
  const j = Math.max(0, Math.min(layers.length - 1, i + dir));
  if (i === j) return;
  layers.splice(i, 1);
  layers.splice(j, 0, layer);
  scenesChanged();
  renderPanel();
}

function moveLayer(id, index) {
  const layers = currentScene().layers;
  const i = layers.findIndex((l) => l.id === id);
  if (i < 0) return;
  const [layer] = layers.splice(i, 1);
  layers.splice(index > i ? index - 1 : index, 0, layer);
  scenesChanged();
  renderPanel();
}

function contentAspect(layer) {
  if (layer.type === 'image' || layer.type === 'video') {
    const i = media.info(layer.media);
    return i && i.w ? i.w / i.h : null;
  }
  if (layer.type === 'camera') return camera.info.width ? camera.info.width / camera.info.height : null;
  if (layer.type === 'screen' || layer.type === 'webcam') {
    const src = media.live.get(layer.id);
    return src && src.w ? src.w / src.h : null;
  }
  return null;
}

function fillLayer(layer) {
  fillFrame(layer, contentAspect(layer), comp.size);
  layerChanged(layer, true);
}

function fitLayer(layer) {
  const aspect = contentAspect(layer);
  layer.rot = 0;
  if (aspect) {
    layer.w = 1;
    fitAspect(layer, aspect, comp.size, 1);
  } else {
    layer.w = 1;
    layer.h = 1;
  }
  layer.x = 0.5;
  layer.y = 0.5;
  layerChanged(layer, true);
}

async function virtualBackground() {
  const files = await api.media.pick('image');
  const f = files.find((x) => !x.error);
  if (!f) {
    if (files[0]) toast(`${files[0].name.slice(0, 40)}: ${files[0].error}`);
    return;
  }
  const res = await media.load(f.id);
  if (!res) {
    toast(`couldn't open ${f.name.slice(0, 40)}`);
    return;
  }
  const scene = currentScene();
  const cam = scene.layers.find((l) => l.type === 'camera');
  const layer = makeLayer(mediaKind(f.id) === 'video' ? 'video' : 'image', { media: f.id, name: 'background', locked: true }, comp.size);
  fillFrame(layer, res.w / res.h, comp.size);
  const camIndex = cam ? scene.layers.indexOf(cam) : 0;
  scene.layers.splice(camIndex, 0, layer);
  if (cam) cam.bg = 'remove';
  scenesChanged();
  state.selectedId = cam ? cam.id : layer.id;
  renderPanel();
  toast('background set');
}

function pruneRemovedMedia() {
  const used = new Set(allLayers().map((l) => l.media).filter(Boolean));
  const gone = [...state.removedMedia].filter((m) => !used.has(m));
  if (gone.length) api.media.prune(gone);
}

// ---------- pinch to grab ----------

function grabBegin(key, x, y) {
  const out = comp.size;
  const layers = currentScene().layers.filter((l) => l.type !== 'camera');
  const l = hitTest(layers, out, x * out.w, y * out.h);
  if (!l) return false;
  grabs.set(key, { id: l.id, dx: l.x - x, dy: l.y - y });
  state.selectedId = l.id;
  state.panelDirty = true;
  return true;
}

function grabMove(key, x, y) {
  const g = grabs.get(key);
  const l = g && findLayer(g.id);
  if (!l) return;
  l.x = x + g.dx;
  l.y = y + g.dy;
}

function grabEnd(key) {
  grabs.delete(key);
  save();
  state.panelDirty = true;
}

// ---------- screen picker ----------

async function pickScreen() {
  const modal = $('picker');
  if (!modal.hidden) return null;
  const grid = $('pickerGrid');
  const before = document.activeElement;
  grid.replaceChildren(el('div', { class: 'row-note' }, 'looking for screens and windows...'));
  modal.hidden = false;
  $('pickerClose').focus();
  return new Promise((resolve) => {
    let open = true;
    const done = (v) => {
      open = false;
      modal.hidden = true;
      modal.onkeydown = null;
      before?.focus?.();
      $('pickerClose').onclick = null;
      modal.onclick = null;
      resolve(v);
    };
    $('pickerClose').onclick = () => done(null);
    modal.onclick = (e) => {
      if (e.target === modal) done(null);
    };
    modal.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') done(null);
      if (e.key !== 'Tab') return;
      // the focus stays in the dialog
      const all = [...modal.querySelectorAll('button')];
      const at = all.indexOf(document.activeElement);
      e.preventDefault();
      all[(at + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
    };
    const note = (text) => grid.replaceChildren(el('div', { class: 'row-note' }, text));
    api.screens().then(
      (sources) => {
        if (!open) return;
        if (!sources.length) return note('no screens or windows found.');
        grid.replaceChildren(
          ...sources.map((src) => {
            const b = el('button', { class: 'source', type: 'button' }, src.thumb ? el('img', { src: src.thumb, alt: '' }) : el('span', { class: 'source-blank' }), el('span', { class: 'source-name' }, src.name));
            b.addEventListener('click', () => done(src));
            return b;
          }),
        );
      },
      (err) => open && note(`couldn't list screens: ${err.message}`),
    );
  });
}

async function changeScreen(layer) {
  const src = await pickScreen();
  if (!src) return;
  updateLayer(layer, { sourceId: src.id, sourceName: src.name }, true);
}

// ======================================================================
// drawing mode
// ======================================================================

function onDrawingChanged(on) {
  api.setDrawingState(on);
  syncMode();
}

function syncMode() {
  const on = engine.drawing;
  $('mode').setAttribute('aria-pressed', String(on));
  $('modeLabel').textContent = on ? 'drawing' : 'paused';
  $('drawBtn').setAttribute('aria-pressed', String(on));
  $('drawBtnLabel').textContent = on ? 'stop drawing' : 'start drawing';
  $('drawBtnKey').textContent = s.hotkeysEnabled ? prettyAccel(s.hotkeyToggle) : '';
  const sign = SIGNS[s.toggleSign];
  $('signHint').textContent = sign ? `hold ${sign.glyph} ${sign.label} to ${on ? 'stop' : 'draw'}` : '';
  $('obSign').textContent = sign ? sign.glyph : '';
  $('obSignName').textContent = sign ? sign.label : '';
}

function toggleDrawing() {
  engine.setDrawing(!engine.drawing);
}

function doUndo() {
  if (ink.undo()) toast('undone');
}
function doRedo() {
  if (ink.redo()) toast('redone');
}
function doClear() {
  if (ink.clear()) toast('cleared', 'undo', () => doUndo());
}

function runShortcut(name) {
  if (name === 'toggle') toggleDrawing();
  else if (name === 'clear') doClear();
  else if (name === 'undo') doUndo();
  else if (name.startsWith('scene:')) {
    const sc = s.scenes[Number(name.slice(6)) - 1];
    if (sc) switchScene(sc.id, true);
  }
}

async function snapshot() {
  const out = comp.composeOutput();
  const blob = await new Promise((r) => out.toBlob(r, 'image/png'));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let file;
  try {
    file = await api.saveSnapshot(bytes);
  } catch (err) {
    toast(`couldn't save the snapshot: ${err.message}`);
    return null;
  }
  toast('snapshot saved', 'show', () => api.showItem(file));
  return file;
}

// ======================================================================
// virtual camera
// ======================================================================

async function refreshVcam() {
  state.vcam.status = await api.vcam.status();
  if (s.vcamEnabled && state.vcam.status.supported && !state.vcam.open) await openVcam();
  syncVcamStat();
  if (state.tab === 'output') renderPanel();
}

function openVcam() {
  // one open at a time; the poll retry must not race a reopen
  if (!state.vcam.opening) state.vcam.opening = openVcamNow().finally(() => (state.vcam.opening = null));
  return state.vcam.opening;
}

async function openVcamNow() {
  if (!state.vcam.status?.supported || !s.vcamEnabled) return;
  const r = await api.vcam.open(comp.w, comp.h, s.vcamFps);
  state.vcam.open = r.ok;
  state.vcam.error = r.ok ? null : r.error;
  console.log(`[vcam] open ${comp.w}x${comp.h}@${s.vcamFps}: ${r.ok ? 'ok' : r.error}`);
  syncVcamStat();
}

async function reopenVcam() {
  console.log('[vcam] reopen');
  if (state.vcam.opening) await state.vcam.opening;
  api.vcam.close();
  state.vcam.open = false;
  state.vcam.connected = false;
  if (s.vcamEnabled) await openVcam();
  syncVcamStat();
  if (state.tab === 'output') renderPanel();
}

function pollVcam() {
  if (state.vcam.open) {
    const c = api.vcam.connected();
    if (c !== state.vcam.connected) {
      state.vcam.connected = c;
      if (c) state.vcam.everConnected = true;
      syncVcamStat();
      if (state.tab === 'output') renderPanel();
    }
  } else if (s.vcamEnabled && state.vcam.status?.supported && !state.vcam.opening && ++state.vcam.retry % 3 === 0) {
    openVcam();
  }
}

function syncVcamStat() {
  const node = $('statVcam');
  const st = state.vcam.status;
  $('obCam').hidden = !(st && st.supported && !st.installed);
  if (!st || !st.supported) {
    node.hidden = true;
    return;
  }
  node.hidden = false;
  let text = 'camera off';
  if (s.vcamEnabled) {
    if (!st.installed) text = 'camera not installed';
    else if (state.vcam.connected) text = 'on air';
    else if (state.vcam.open) text = 'camera ready';
    else text = 'camera busy';
  }
  node.classList.toggle('live', !!(st.installed && state.vcam.connected));
  $('statVcamText').textContent = text;
}

// ======================================================================
// toolbar
// ======================================================================

function bindToolbar() {
  $('mode').addEventListener('click', toggleDrawing);
  $('drawBtn').addEventListener('click', toggleDrawing);
  $('undo').addEventListener('click', doUndo);
  $('redo').addEventListener('click', doRedo);
  $('clear').addEventListener('click', doClear);
  $('snap').addEventListener('click', snapshot);
  $('emptyRetry').addEventListener('click', startCamera);
  $('colorPick').addEventListener('input', (e) => set('color', e.target.value));
  $('colorPick').addEventListener('change', (e) => {
    const c = e.target.value;
    if (!s.palette.includes(c)) set('palette', [c, ...s.palette.slice(0, 6)]);
    set('color', c);
  });
  const size = $('sizeQuick');
  size.addEventListener('input', () => {
    set('size', Number(size.value));
    if (state.tab === 'draw') renderPanel();
  });
  $('obInstall').addEventListener('click', (e) => vcamInstall(e));
  $('obClose').addEventListener('click', () => {
    $('onboard').hidden = true;
    set('onboarded', true);
  });
}

function syncToolbar() {
  const sw = $('swatches');
  sw.replaceChildren(
    ...s.palette.map((c) => {
      const b = el('button', { class: 'swatch', type: 'button', role: 'radio', 'aria-checked': String(c.toLowerCase() === s.color.toLowerCase()), 'aria-label': c, title: c });
      b.style.setProperty('--c', c);
      b.addEventListener('click', () => set('color', c));
      return b;
    }),
  );
  $('colorPick').value = s.color;
  const size = $('sizeQuick');
  size.value = s.size;
  rangeFill(size);
  const dot = $('sizeDot');
  dot.style.setProperty('--d', `${Math.max(3, Math.min(22, s.size * 0.55 + 2))}px`);
  dot.style.setProperty('--c', s.color);
}

function showOnboarding() {
  $('onboard').hidden = false;
}

// ======================================================================
// keyboard
// ======================================================================

let recordingKey = null;
function bindKeys() {
  window.addEventListener('keydown', (e) => {
    if (recordingKey) {
      e.preventDefault();
      recordingKey(e);
      return;
    }
    const a = document.activeElement;
    // a slider or a switch keeps its own keys, but ctrl+z after moving one still undoes
    const own = a && ['range', 'checkbox', 'radio', 'color'].includes(a.type);
    if (own ? !(e.ctrlKey || e.metaKey) : a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT')) return;
    if (editor && editor.key(e)) {
      e.preventDefault();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.code === 'KeyZ' && !e.shiftKey) {
      e.preventDefault();
      doUndo();
    } else if (mod && ((e.code === 'KeyZ' && e.shiftKey) || e.code === 'KeyY')) {
      e.preventDefault();
      doRedo();
    }
  });
}

async function refreshShortcuts() {
  state.shortcutFailures = await api.setShortcuts({
    enabled: s.hotkeysEnabled,
    toggle: s.hotkeyToggle,
    clear: s.hotkeyClear,
    undo: s.hotkeyUndo,
    scenes: s.sceneHotkeys,
  });
  if (state.tab === 'app') renderPanel();
}

function prettyAccel(a) {
  if (!a) return '';
  return a
    .split('+')
    .map((p) => (p === 'CommandOrControl' ? (isMac ? 'cmd' : 'ctrl') : p === 'Alt' ? (isMac ? 'opt' : 'alt') : p.toLowerCase()))
    .join(' ');
}

function accelFromEvent(e) {
  const code = e.code;
  let key = null;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (/^F\d{1,2}$/.test(code)) key = code;
  else if (code === 'Space') key = 'Space';
  else if (/^Arrow/.test(code)) key = code.slice(5);
  if (!key) return null;
  const parts = [];
  if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (!parts.length && !/^F\d/.test(key)) return null;
  parts.push(key);
  return parts.join('+');
}

// ======================================================================
// toast
// ======================================================================

let toastTimer = 0;
function toast(text, action, onAction) {
  const t = $('toast');
  const children = [el('span', {}, text)];
  if (action) {
    const b = el('button', { class: 'btn btn-quiet', type: 'button' }, action);
    b.addEventListener('click', () => {
      t.classList.remove('show');
      onAction();
    });
    children.push(b);
  }
  t.replaceChildren(...children);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 4200 : 1600);
}

// ======================================================================
// panels
// ======================================================================

const TABS = [
  ['scene', 'scene'],
  ['draw', 'draw'],
  ['gestures', 'gestures'],
  ['camera', 'camera'],
  ['output', 'output'],
  ['app', 'app'],
];

function buildTabs() {
  const tabs = $('tabs');
  tabs.replaceChildren(
    ...TABS.map(([id, label]) => {
      const b = el('button', { class: 'tab', type: 'button', role: 'tab', 'aria-selected': String(id === state.tab), id: `tab-${id}` }, label);
      b.addEventListener('click', () => setTab(id));
      return b;
    }),
  );
}

function setTab(id) {
  state.tab = id;
  for (const x of $('tabs').children) x.setAttribute('aria-selected', String(x.id === `tab-${id}`));
  renderPanel();
  $('panel').scrollTop = 0;
}

function renderPanel() {
  const panel = $('panel');
  const top = panel.scrollTop;
  const build = { scene: scenePanelNodes, draw: drawPanel, gestures: gesturesPanel, camera: cameraPanel, output: outputPanel, app: appPanel }[state.tab];
  const focus = focusMark(panel);
  panel.replaceChildren(...build());
  panel.scrollTop = top;
  focus?.();
}

/** The panel is built anew on every change. This puts the keyboard focus back where it was. */
function focusMark(panel) {
  const a = document.activeElement;
  if (!a || a === panel || !panel.contains(a)) return null;
  const all = () => [...panel.querySelectorAll('button, input, select, textarea, [tabindex]')];
  const name = (n) => [n.tagName, n.type, n.value, n.dataset.id, n.getAttribute('aria-label') || n.textContent].join('|');
  const list = all();
  const at = list.indexOf(a);
  const key = name(a);
  return () => {
    const now = all();
    const same = now.filter((n) => name(n) === key);
    (same.length === 1 ? same[0] : now[at]?.tagName === a.tagName ? now[at] : null)?.focus({ preventScroll: true });
  };
}

function scenePanelNodes() {
  return scenePanel({
    s,
    scenes: s.scenes,
    scene: currentScene(),
    selected: selectedLayer(),
    media,
    cameras: state.cameras,
    out: comp.size,
    segError: segmenter.error ? String(segmenter.error.message || segmenter.error) : '',
    act: {
      switchScene: (id) => switchScene(id),
      addScene,
      duplicateScene,
      renameScene,
      deleteScene,
      add: (type) => addLayer(type),
      select: (l) => select(l),
      update: (l, patch, rerender) => updateLayer(l, patch, rerender),
      moveLayer,
      remove: removeLayer,
      duplicate: duplicateLayer,
      fill: fillLayer,
      fit: fitLayer,
      virtualBackground,
      pickScreen: changeScreen,
      setWebcam: (l, id) => updateLayer(l, { deviceId: id }, true),
      restartVideo: (l) => {
        const res = media.get(l.media);
        if (res?.el) res.el.currentTime = 0;
      },
      clearInk: doClear,
    },
  });
}

// settings-bound wrappers around the generic rows
const sSwitch = (key, label, note, after) =>
  switchRow(
    label,
    s[key],
    (v) => {
      set(key, v);
      after?.();
    },
    note,
  );
const sRange = (key, label, opts, after) =>
  rangeRow(label, s[key], opts, (v) => {
    set(key, v);
    after?.();
  });
const sSeg = (key, label, options, after) =>
  segRow(label, options, s[key], (v) => {
    set(key, v);
    after?.();
  });
const sSelect = (key, label, options, after, note) =>
  selectRow(
    label,
    options,
    s[key],
    (v) => {
      set(key, v);
      after?.();
    },
    note,
  );

function drawPanel() {
  return [
    group('brush', [
      sSeg('brush', 'style', Object.entries(BRUSHES).map(([v, b]) => [v, b.label])),
      sRange('size', 'size', { min: 2, max: 40, step: 1, fmt: (v) => `${v}px` }, syncToolbar),
      sRange('opacity', 'opacity', { min: 0.1, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` }),
      sRange('smoothing', 'smoothing', { min: 0, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%`, note: 'more smoothing = steadier lines, a little more lag' }),
      sSwitch('taper', 'speed thinning', 'fast strokes get thinner, like a real pen'),
      sSwitch('outline', 'dark outline', 'keeps ink readable on any background'),
    ]),
    group('ink', [
      sSeg('fade', 'fade out', [
        [0, 'never'],
        [3000, '3s'],
        [6000, '6s'],
        [12000, '12s'],
        [30000, '30s'],
      ]),
      sSwitch('palmErase', 'open palm erases', '', renderPanel),
      sRange('eraserSize', 'eraser size', { min: 30, max: 220, step: 5, fmt: (v) => `${v}px` }),
      sSeg('inkSpace', 'ink follows', [
        ['camera', 'the camera layer'],
        ['frame', 'the whole frame'],
      ]),
      el('div', { class: 'row-note' }, 'whole frame: when the camera is a small box, your finger still reaches every corner'),
    ]),
  ];
}

function gesturesPanel() {
  const signIds = ['rock', 'loveyou', 'peace', 'shaka', 'gun', 'ok', 'thumbsup', 'thumbsdown'];
  const pick = el('div', { class: 'signs', role: 'radiogroup', 'aria-label': 'toggle sign' });
  for (const id of signIds) {
    const sign = SIGNS[id];
    const input = el('input', { type: 'radio', name: 'toggleSign', value: id });
    input.checked = s.toggleSign === id;
    input.addEventListener('change', () => {
      set('toggleSign', id);
      renderPanel();
    });
    pick.append(el('label', { class: 'sign' }, input, el('span', {}, el('b', {}, sign.glyph), sign.label)));
  }
  const clearOptions = [['none', 'off'], ...['fist', 'thumbsdown', 'thumbsup', 'shaka'].filter((id) => id !== s.toggleSign).map((id) => [id, `${SIGNS[id].glyph} ${SIGNS[id].label}`])];
  return [
    group('toggle drawing', [el('div', { class: 'row stack' }, pick), sRange('holdMs', 'hold for', { min: 200, max: 1500, step: 50, fmt: (v) => `${(v / 1000).toFixed(2)}s` })]),
    group('pen', [
      sSeg(
        'penTrigger',
        'pen down when',
        [
          ['point', '☝️ pointing'],
          ['pinch', '🤏 pinching'],
        ],
        renderPanel,
      ),
      legend(),
      s.penTrigger === 'point' ? sSwitch('pinchGrab', 'pinch to grab stickers', 'while drawing, pinch over a picture or text to move it', renderPanel) : '',
      sRange('trimMs', 'lift trim', { min: 0, max: 200, step: 10, fmt: (v) => `${v}ms`, note: 'drops the hook you get while curling your finger to lift' }),
    ]),
    group('clear canvas', [
      sSelect('clearSign', 'clear with', clearOptions, renderPanel),
      ...(s.clearSign !== 'none' ? [sRange('clearHoldMs', 'hold for', { min: 500, max: 3000, step: 100, fmt: (v) => `${(v / 1000).toFixed(1)}s` })] : []),
    ]),
    group('tracking', [
      sSeg('hand', 'drawing hand', [
        ['any', 'any'],
        ['left', 'left'],
        ['right', 'right'],
      ]),
      sSeg('maxHands', 'hands tracked', [
        [1, 'one'],
        [2, 'two'],
      ]),
      sRange('detectConfidence', 'detection confidence', { min: 0.3, max: 0.9, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%`, note: 'raise it if random objects get picked up as hands' }),
      sSeg('delegate', 'run tracking on', [
        ['GPU', 'gpu'],
        ['CPU', 'cpu'],
      ]),
      el('div', { class: 'row-note' }, `currently ${tracker.delegate ? tracker.delegate.toLowerCase() : 'loading'}`),
    ]),
  ];
}

function legend() {
  const sign = SIGNS[s.toggleSign];
  const pen = s.penTrigger === 'pinch' ? ['🤏', 'pinch thumb and index to draw'] : ['☝️', 'point with one finger to draw'];
  const rows = [[sign.glyph, `hold ${sign.label} to start or stop`], pen, ['✊', 'any other pose lifts the pen']];
  if (s.palmErase) rows.push(['🖐', 'open palm erases']);
  if (s.penTrigger === 'point' && s.pinchGrab) rows.push(['🤏', 'pinch to grab a sticker']);
  return el('div', { class: 'row stack' }, el('div', { class: 'legend' }, ...rows.flatMap(([g, t]) => [el('b', {}, g), el('span', {}, t)])));
}

function cameraPanel() {
  const cams = state.cameras.length ? state.cameras.map((c) => [c.id, c.label]) : [['', 'no cameras found']];
  const looks = Object.entries(LOOKS).map(([v, l]) => [v, l.label]);
  return [
    group('input', [
      el(
        'div',
        { class: 'row stack' },
        el('div', { class: 'row-head' }, el('span', {}, 'camera'), el('span', { class: 'row-value' }, camera.info.width ? `${camera.info.width}x${camera.info.height} @ ${Math.round(camera.info.fps || s.fps)}` : '')),
        selectEl(cams, s.deviceId, (v) => set('deviceId', v), { wide: true, label: 'camera' }),
      ),
      sSelect('resolution', 'capture size', [
        ['640x480', '640 x 480'],
        ['1280x720', '1280 x 720'],
        ['1920x1080', '1920 x 1080'],
      ]),
      sSeg('fps', 'capture fps', [
        [15, '15'],
        [24, '24'],
        [30, '30'],
        [60, '60'],
      ]),
    ]),
    group('view', [
      sSwitch('mirror', 'mirror camera', 'like a mirror, so writing in the air reads correctly. text and pictures are never flipped'),
      el('div', { class: 'row-note' }, 'background blur and removal are on the camera layer in the scene tab.'),
    ]),
    group('picture', [
      sSelect('look', 'look', looks),
      sRange('brightness', 'brightness', { min: 50, max: 150, step: 1, fmt: (v) => `${v}%` }),
      sRange('contrast', 'contrast', { min: 50, max: 150, step: 1, fmt: (v) => `${v}%` }),
      sRange('saturation', 'saturation', { min: 0, max: 200, step: 1, fmt: (v) => `${v}%` }),
    ]),
    group('framing', [
      sRange('zoom', 'zoom', { min: 1, max: 3, step: 0.05, fmt: (v) => `${v.toFixed(2)}x` }),
      sRange('panX', 'pan sideways', { min: -1, max: 1, step: 0.02, fmt: (v) => v.toFixed(2) }),
      sRange('panY', 'pan up / down', { min: -1, max: 1, step: 0.02, fmt: (v) => v.toFixed(2) }),
      el(
        'div',
        { class: 'row' },
        el('span', {}, ''),
        button('reset picture', 'btn btn-quiet', () => {
          for (const k of ['brightness', 'contrast', 'saturation', 'look', 'zoom', 'panX', 'panY']) set(k, DEFAULTS[k]);
          renderPanel();
        }),
      ),
    ]),
  ];
}

function outputPanel() {
  return [
    group('virtual camera', [vcamCard()]),
    group('stream', [
      sSwitch('vcamEnabled', 'send to virtual camera'),
      sSwitch('flipOutput', 'flip sideways', 'discord and zoom mirror only your own view of yourself. switch this on if other people see your writing backwards'),
      sSelect(
        'vcamResolution',
        'output size',
        RESOLUTIONS.map((r) => [r, r.replace('x', ' x ')]),
      ),
      sSeg('vcamFps', 'output fps', [
        [15, '15'],
        [24, '24'],
        [30, '30'],
        [60, '60'],
      ]),
      el('div', { class: 'row-note' }, 'apps that already opened the camera keep their size until they reopen it'),
    ]),
    group('on camera', [
      sSwitch('showCursor', 'show cursor and hold ring', 'viewers see where your finger is'),
      sSwitch('showBadge', 'show drawing badge', 'small pill in the corner while drawing'),
      sSwitch('showSkeleton', 'hand skeleton in preview', 'only you see this'),
    ]),
  ];
}

function vcamCard() {
  const st = state.vcam.status;
  if (!st) return el('div', { class: 'card' }, el('div', { class: 'card-body' }, 'checking...'));
  if (!st.supported) {
    return el(
      'div',
      { class: 'card' },
      el('div', { class: 'card-head' }, el('span', { class: 'status-dot' }), el('span', { class: 'card-title' }, 'windows only')),
      el(
        'div',
        { class: 'card-body' },
        info.platform === 'win32' ? 'the camera driver is missing from this build. reinstall scrawl.' : 'the built-in virtual camera is a windows driver. on this computer, add scrawl as a window capture in obs and press ',
        info.platform === 'win32' ? '' : el('b', {}, 'start virtual camera'),
        info.platform === 'win32' ? '' : '.',
      ),
    );
  }
  const card = el('div', { class: 'card' });
  let dot = 'status-dot';
  let title;
  let body;
  const actions = [];
  if (!st.installed) {
    title = st.partial ? 'camera half installed' : 'camera not installed';
    body = ['install once so discord, obs, zoom and browsers can see ', el('b', {}, 'Scrawl Camera'), '. windows will ask for admin permission.'];
    actions.push(button('install camera', 'btn btn-accent', vcamInstall));
  } else {
    if (state.vcam.connected) {
      dot += ' ok';
      title = 'on air';
      body = ['an app is showing ', el('b', {}, 'Scrawl Camera'), ' right now.'];
    } else if (state.vcam.open) {
      dot += ' ok';
      title = 'ready';
      body = ['in discord, open settings, voice & video, and pick ', el('b', {}, 'Scrawl Camera'), '. not in the list? restart discord.'];
    } else if (!s.vcamEnabled) {
      title = 'paused';
      body = ['sending is turned off below.'];
    } else {
      dot += ' warn';
      title = 'waiting';
      body = [state.vcam.error === 'busy' ? 'another copy of scrawl is still sending. retrying.' : `could not start the camera${state.vcam.error ? ` (${state.vcam.error})` : ''}. retrying.`];
    }
    if (st.outdated) {
      body.push(' a newer camera driver came with this update.');
      actions.push(button('update driver', 'btn btn-accent', vcamInstall));
    }
    actions.push(button('remove', 'btn btn-danger', vcamUninstall));
  }
  card.append(
    el('div', { class: 'card-head' }, el('span', { class: dot }), el('span', { class: 'card-title' }, title)),
    el('div', { class: 'card-body' }, ...body),
    el('div', { class: 'card-actions' }, ...actions),
  );
  return card;
}

async function vcamInstall(e) {
  const b = e?.currentTarget;
  if (b) {
    b.disabled = true;
    b.textContent = 'waiting for windows...';
  }
  const r = await api.vcam.install();
  state.vcam.status = r.status;
  if (r.ok) toast('camera installed. pick Scrawl Camera in discord');
  else if (r.cancelled) toast('install cancelled');
  else toast(`install failed (${r.error || r.code})`);
  await reopenVcam();
  renderPanel();
  if (b && b.isConnected) {
    b.disabled = false;
    b.textContent = 'install camera';
  }
}

async function vcamUninstall() {
  const r = await api.vcam.uninstall();
  state.vcam.status = r.status;
  toast(r.ok ? 'camera removed' : r.cancelled ? 'cancelled' : 'remove failed');
  syncVcamStat();
  renderPanel();
}

function appPanel() {
  const failed = state.shortcutFailures || [];
  return [
    group('hotkeys', [
      sSwitch('hotkeysEnabled', 'global hotkeys', 'work even while discord or a game is focused'),
      keyRow('hotkeyToggle', 'start / stop drawing', failed.includes('toggle')),
      keyRow('hotkeyClear', 'clear', failed.includes('clear')),
      keyRow('hotkeyUndo', 'undo', failed.includes('undo')),
      sSwitch('sceneHotkeys', 'scene hotkeys', `${isMac ? 'cmd opt' : 'ctrl alt'} 1 to 9 switch scenes`),
      el('div', { class: 'row-note' }, 'click a key, then press a new combo. backspace turns it off.'),
    ]),
    group('scenes', [
      sSeg('sceneFade', 'switching fades over', [
        [0, 'cut'],
        [250, '0.25s'],
        [500, '0.5s'],
        [1000, '1s'],
      ]),
    ]),
    group('app', [
      ...(info.platform === 'win32' ? [sSwitch('keepInTray', 'keep running when closed', 'closing hides scrawl to the tray so the camera stays on')] : []),
      el('div', { class: 'row' }, el('span', {}, 'gesture guide'), button('show again', 'btn btn-quiet', showOnboarding)),
      el('div', { class: 'row' }, el('span', { class: 'row-note' }, `scrawl ${info.version}`), el('span', {}, '')),
    ]),
  ];
}

function keyRow(key, label, failed) {
  const b = el('button', { class: 'key', type: 'button', 'aria-label': `${label}: ${s[key] ? prettyAccel(s[key]) : 'off'}` }, s[key] ? prettyAccel(s[key]) : 'off');
  b.addEventListener('click', () => {
    if (recordingKey) return;
    b.classList.add('recording');
    b.textContent = 'press keys...';
    // or the old combo would fire instead of arriving here
    api.setShortcuts({ enabled: false });
    const stop = () => {
      recordingKey = null;
      b.removeEventListener('blur', cancel);
      refreshShortcuts();
    };
    const cancel = () => {
      stop();
      renderPanel();
    };
    b.addEventListener('blur', cancel);
    recordingKey = (e) => {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      stop();
      if (e.key === 'Escape' || e.key === 'Tab') {
        renderPanel();
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        set(key, '');
        renderPanel();
        return;
      }
      const a = accelFromEvent(e);
      if (a) set(key, a);
      renderPanel();
    };
  });
  return el('div', { class: 'row' }, labelBlock(label, failed ? 'already taken, by another app or another row here' : ''), b);
}

// ======================================================================
// self test (CI): fake camera plays a peace sign, then a pointing hand
// sweeping across. Expect a toggle, then a stroke, streamed to the camera.
// ======================================================================

let selftestHook = null;
function selftest() {
  const started = performance.now();
  const report = { ok: false, ready: false, final: false, toggles: [], poses: {}, strokes: 0, points: 0, frames: 0, vcam: null, delegate: null, errors: [] };
  window.addEventListener('error', (e) => report.errors.push(String(e.message)));
  window.addEventListener('unhandledrejection', (e) => report.errors.push(String(e.reason?.message || e.reason)));
  let readyAt = 0;
  // CI: run the real install flow (copy + elevated regsvr32), then stream through it
  let installDone = Promise.resolve();
  if (info.selftestInstall) {
    const t0 = performance.now();
    installDone = api.vcam.install().then(async (r) => {
      report.install = { ok: r.ok, code: r.code, cancelled: r.cancelled, error: r.error, status: r.status, ms: Math.round(performance.now() - t0) };
      await reopenVcam();
    });
  }
  if (info.selftestReopenMs) {
    setTimeout(async () => {
      await reopenVcam();
      report.reopened = true;
    }, info.selftestReopenMs);
  }
  const layersReady = () => {
    const sc = currentScene();
    const needSeg = needsSegmentation(sc);
    const mediaOk = sc.layers.every((l) => !l.media || media.get(l.media));
    const liveOk = sc.layers.every((l) => (l.type !== 'screen' && l.type !== 'webcam') || media.live.get(l.id)?.frame || state.liveErrors.has(l.id));
    return (!needSeg || segmenter.ready || segmenter.error) && mediaOk && liveOk;
  };
  // what a frame costs, step by step
  const cost = {};
  const time = (owner, method) => {
    const real = owner[method];
    const ms = (cost[method] = []);
    owner[method] = function (...args) {
      const t0 = performance.now();
      const out = real.apply(this, args);
      ms.push(performance.now() - t0);
      return out;
    };
  };
  time(tracker, 'detect');
  time(comp, 'render');
  time(comp, 'composeOutput');
  const median = (l) => Math.round((l.slice().sort((a, b) => a - b)[l.length >> 1] || 0) * 10) / 10;
  selftestHook = (view, t) => {
    report.frames++;
    report.poses[view.pose] = (report.poses[view.pose] || 0) + (view.hands ? 1 : 0);
    const pens = ink.strokes.filter((x) => x.kind === 'pen');
    report.strokes = pens.length;
    report.points = pens.reduce((n, x) => n + x.points.length, 0);
    if (!readyAt && pens.some((x) => x.points.length >= 8) && layersReady()) {
      readyAt = t;
      setTimeout(async () => {
        report.snapshot = await snapshot();
        report.ready = true;
        report.vcam = { ...state.vcam, opening: undefined, status: state.vcam.status };
        report.delegate = tracker.delegate;
        report.segmenter = { ready: segmenter.ready, error: segmenter.error ? String(segmenter.error) : null };
        report.layers = currentScene().layers.map((l) => ({
          type: l.type,
          media: l.media || '',
          loaded: l.media ? !!media.get(l.media) : null,
          info: l.media ? media.info(l.media) : null,
          live: l.type === 'screen' || l.type === 'webcam' ? { frame: !!media.live.get(l.id)?.frame, error: state.liveErrors.get(l.id) || null, source: l.sourceName || l.deviceId || '' } : undefined,
        }));
        report.elapsed = Math.round(performance.now() - started);
        api.report(report);
        // keep streaming so the harness can capture from the virtual camera
        setTimeout(async () => {
          // elevation can be slow on a cold machine; wait for it (max 90s)
          await Promise.race([installDone, new Promise((r) => setTimeout(r, 90000))]);
          if (info.selftestRemove) {
            const r = await api.vcam.uninstall();
            report.remove = { ok: r.ok, code: r.code, error: r.error, status: r.status };
          }
          report.final = true;
          report.ok = report.errors.length === 0 && (!info.selftestInstall || !!report.install?.ok);
          report.vcam = { ...state.vcam, opening: undefined, status: state.vcam.status };
          report.vcamConnectedEver = !!state.vcam.everConnected;
          api.report(report);
        }, info.selftestHoldMs || 9000);
      }, 600);
    }
  };
  // progress snapshots so a failing run still says what it saw
  const tick = setInterval(() => {
    if (report.final) return clearInterval(tick);
    report.elapsed = Math.round(performance.now() - started);
    report.delegate = tracker.delegate;
    report.trackerReady = state.trackerReady;
    report.camera = { ...camera.info, running: camera.running, error: state.cameraError ? String(state.cameraError) : null };
    report.fps = Math.round(state.fps);
    report.cost = Object.fromEntries(Object.entries(cost).map(([k, l]) => [k, median(l)]));
    report.vcam = { ...state.vcam, opening: undefined };
    report.segmenter = { ready: segmenter.ready, error: segmenter.error ? String(segmenter.error) : null };
    api.report(report);
  }, 2000);
  const origToggle = engine.onToggle;
  engine.onToggle = (on) => {
    report.toggles.push({ on, t: Math.round(performance.now() - started) });
    origToggle(on);
  };
}

boot().catch((err) => {
  console.error('[boot]', err);
  setEmpty('something went wrong', String(err?.message || err));
});
