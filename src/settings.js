// Defaults + option lists. Saved settings are merged over these on load, so
// new keys added in later versions get their default automatically.
import { makeScene, cleanScenes } from './layers.js';
import { SIGNS } from './gestures.js';
import { BRUSHES } from './ink.js';

export const DEFAULTS = {
  // draw
  color: '#ffe14d',
  size: 14,
  opacity: 1,
  brush: 'pen',
  smoothing: 0.55,
  taper: true,
  outline: false,
  fade: 0, // ms, 0 = ink stays
  eraserSize: 180, // about a palm
  palmErase: true,
  trimMs: 70,
  palette: ['#ffe14d', '#ff4d6d', '#4dd2ff', '#7dff6b', '#c58bff', '#ffffff', '#111111'],

  // gestures
  toggleSign: 'rock',
  holdMs: 500,
  cooldownMs: 900,
  clearSign: 'none',
  clearHoldMs: 1200,
  penTrigger: 'point', // point | pinch
  hand: 'any', // any | left | right
  maxHands: 1,
  downFrames: 2,
  upFrames: 3,
  detectConfidence: 0.5,
  trackConfidence: 0.5,
  delegate: 'GPU',

  pinchGrab: true, // pinch a sticker while drawing to move it
  inkSpace: 'camera', // camera: ink follows the camera layer | frame: finger spans the whole frame

  // camera
  deviceId: '',
  resolution: '1280x720',
  fps: 30,
  mirror: true,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  look: 'none',
  zoom: 1,
  panX: 0,
  panY: 0,

  // scenes
  scenes: null, // filled with a default scene on load
  sceneId: '',
  sceneFade: 250,
  sceneHotkeys: true,

  // overlays
  showSkeleton: true,
  showCursor: true,
  showBadge: true,

  // output
  vcamEnabled: true,
  vcamResolution: '1280x720',
  vcamFps: 30,
  // off: discord and zoom mirror only what you see of yourself, everybody else
  // gets the picture as it is sent. the preview and snapshots never flip.
  flipOutput: false,

  // app
  keepInTray: true,
  hotkeysEnabled: true,
  // ctrl+alt: ctrl+shift+d is discord's deafen, ctrl+shift+z is redo everywhere
  hotkeyToggle: 'CommandOrControl+Alt+D',
  hotkeyClear: 'CommandOrControl+Alt+X',
  hotkeyUndo: 'CommandOrControl+Alt+Z',
  onboarded: false,
  trayHintShown: false,
};

export const LOOKS = {
  none: { label: 'none', filter: '' },
  warm: { label: 'warm', filter: 'sepia(0.18) saturate(1.12) hue-rotate(-6deg)' },
  cool: { label: 'cool', filter: 'saturate(0.95) hue-rotate(8deg) brightness(1.02)' },
  vivid: { label: 'vivid', filter: 'saturate(1.35) contrast(1.08)' },
  mono: { label: 'mono', filter: 'grayscale(1) contrast(1.08)' },
  noir: { label: 'noir', filter: 'grayscale(1) contrast(1.45) brightness(0.92)' },
  faded: { label: 'faded', filter: 'contrast(0.85) saturate(0.75) brightness(1.06)' },
};

export const RESOLUTIONS = ['640x360', '960x540', '1280x720', '1920x1080'];

export function parseRes(r) {
  const [w, h] = String(r).split('x').map((n) => parseInt(n, 10));
  return { w: w || 1280, h: h || 720 };
}

const hex = (v) => /^#[0-9a-f]{6}$/i.test(v);
const within = (lo, hi) => (v) => v >= lo && v <= hi;
const oneOf = (...list) => (v) => list.includes(v);
/** What a saved value has to look like. One that doesn't gets its default back: the file may be damaged or edited by hand. */
const VALID = {
  color: hex,
  size: within(2, 40),
  opacity: within(0.1, 1),
  brush: (v) => Object.hasOwn(BRUSHES, v),
  smoothing: within(0, 1),
  fade: within(0, 600000),
  eraserSize: within(30, 220),
  trimMs: within(0, 200),
  palette: (v) => Array.isArray(v) && v.length > 0 && v.length <= 7 && v.every(hex),
  toggleSign: (v) => Object.hasOwn(SIGNS, v),
  clearSign: (v) => v === 'none' || Object.hasOwn(SIGNS, v),
  holdMs: within(200, 1500),
  cooldownMs: within(0, 5000),
  clearHoldMs: within(500, 3000),
  penTrigger: oneOf('point', 'pinch'),
  hand: oneOf('any', 'left', 'right'),
  maxHands: oneOf(1, 2),
  downFrames: within(1, 10),
  upFrames: within(1, 10),
  detectConfidence: within(0.3, 0.9),
  trackConfidence: within(0.3, 0.9),
  delegate: oneOf('GPU', 'CPU'),
  inkSpace: oneOf('camera', 'frame'),
  resolution: oneOf('640x480', '1280x720', '1920x1080'),
  fps: oneOf(15, 24, 30, 60),
  brightness: within(50, 150),
  contrast: within(50, 150),
  saturation: within(0, 200),
  look: (v) => Object.hasOwn(LOOKS, v),
  zoom: within(1, 3),
  panX: within(-1, 1),
  panY: within(-1, 1),
  sceneFade: within(0, 5000),
  vcamResolution: (v) => RESOLUTIONS.includes(v),
  vcamFps: oneOf(15, 24, 30, 60),
};

export function merge(saved) {
  const out = { ...DEFAULTS };
  if (saved && typeof saved === 'object') {
    for (const k of Object.keys(DEFAULTS)) {
      if (k in saved && (typeof saved[k] === typeof DEFAULTS[k] || DEFAULTS[k] === null) && (!VALID[k] || VALID[k](saved[k]))) out[k] = saved[k];
    }
    // 0.1: separate preview / output mirroring became one switch
    if (typeof saved.mirrorOutput === 'boolean' && !('mirror' in saved)) out.mirror = saved.mirrorOutput;
  }
  out.scenes = cleanScenes(out.scenes);
  if (!out.scenes.length) out.scenes = [makeScene('main')];
  if (!out.scenes.some((sc) => sc.id === out.sceneId)) out.sceneId = out.scenes[0].id;
  return out;
}
