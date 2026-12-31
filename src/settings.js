// Defaults + option lists. Saved settings are merged over these on load, so
// new keys added in later versions get their default automatically.
import { makeScene } from './layers.js';

export const DEFAULTS = {
  // draw
  color: '#ffe14d',
  size: 8,
  opacity: 1,
  brush: 'pen',
  smoothing: 0.55,
  taper: true,
  outline: false,
  fade: 0, // ms, 0 = ink stays
  eraserSize: 70,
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
  // discord mirrors the camera, so the whole frame is pre-flipped on its way
  // to Scrawl Camera. the preview and snapshots stay unflipped.
  flipOutput: true,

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

export function merge(saved) {
  const out = { ...DEFAULTS };
  if (saved && typeof saved === 'object') {
    for (const k of Object.keys(DEFAULTS)) {
      if (k in saved && (typeof saved[k] === typeof DEFAULTS[k] || DEFAULTS[k] === null)) out[k] = saved[k];
    }
    // 0.1: separate preview / output mirroring became one switch
    if (typeof saved.mirrorOutput === 'boolean' && !('mirror' in saved)) out.mirror = saved.mirrorOutput;
  }
  if (!Array.isArray(out.scenes) || !out.scenes.length) out.scenes = [makeScene('main')];
  if (!out.scenes.some((sc) => sc.id === out.sceneId)) out.sceneId = out.scenes[0].id;
  return out;
}
