// Turns per-frame hand landmarks into drawing: toggle sign, pen up/down,
// eraser, clear sign. DOM free so it can run under node tests.
import { HandClassifier, isSign, isPoint, matchSpec, poseName, SIGNS } from './gestures.js';
import { PointFilter } from './filters.js';

const PALM_SPEC = { index: 1, middle: 1, ring: 1, pinky: 1 };
const REF_W = 1280;
const REF_H = 720;
const LOST_MS = 160;
const SIGN_GRACE_MS = 140;
const WIPE_MS = 100; // a hand that opens for a moment on its way to another pose wipes nothing
const SAME_HAND = 0.4; // of the picture's width: further apart, it is another hand

export class Engine {
  constructor(settings, ink, { onToggle, onClear, grab } = {}) {
    this.s = settings;
    this.ink = ink;
    this.onToggle = onToggle || (() => {});
    this.onClear = onClear || (() => {});
    // grab: { begin(key, x, y) -> bool, move(key, x, y), end(key) } for pinch-to-move
    this.grab = grab || null;
    this.drawing = false;
    this.hands = new Map(); // key -> state
    this.lastToggle = -Infinity;
    this.lastClear = -Infinity;
    this.hue = 0;
    this.nextHand = 1;
  }

  setSettings(s) {
    this.s = s;
    for (const h of this.hands.values()) h.filter.setSmoothing(s.smoothing);
  }

  setDrawing(on, t = performance.now()) {
    if (this.drawing === on) return;
    this.drawing = on;
    this.lastToggle = t;
    if (!on) {
      for (const [key, h] of this.hands) {
        this.ink.end(key);
        if (h.mode === 'grab' && h.grabbing) this.grab.end(key);
        h.grabbing = false;
        h.mode = 'none';
        h.pendingMode = 'none';
      }
    }
    this.onToggle(on);
  }

  /**
   * hands: [{ image: lm[21], world: lm[21], label: 'Left'|'Right' }]
   * map(x, y) -> scene-normalised point for an image-normalised landmark.
   */
  update(detected, t, map) {
    const s = this.s;
    const seen = new Set();
    const view = { cursors: [], holds: [], pose: 'none', hands: detected.length };

    const keys = this.follow(detected);
    detected.forEach((d, i) => {
      const key = keys[i];
      seen.add(key);
      let h = this.hands.get(key);
      if (!h) {
        h = newHand(s);
        this.hands.set(key, h);
      }
      h.lostSince = null;
      const c = h.cls.update(d.world, d.image);
      h.last = c;
      // MediaPipe labels assume a mirrored (selfie) image; ours is raw.
      const userHand = d.label === 'Left' ? 'right' : 'left';
      const allowed = s.hand === 'any' || s.hand === userHand;
      if (i === 0 || allowed) view.pose = poseName(c);

      const tip = map(d.image[8].x, d.image[8].y);
      const palmImg = avg(d.image, [0, 5, 9, 13, 17]);
      const palm = map(palmImg.x, palmImg.y);
      h.at = palmImg;

      // --- toggle sign (works whether drawing is on or off)
      const toggleNow = allowed && isSign(c, s.toggleSign);
      const tp = this.signHold(h, 'toggle', toggleNow, t, s.holdMs);
      if (tp !== null) view.holds.push({ x: palm.x, y: palm.y, progress: tp, kind: 'toggle', on: !this.drawing });
      if (tp >= 1 && !h.toggle.fired && t - this.lastToggle > s.cooldownMs) {
        h.toggle.fired = true;
        this.setDrawing(!this.drawing, t);
      }

      // --- clear sign (only while drawing)
      const clearNow = this.drawing && allowed && s.clearSign !== 'none' && s.clearSign !== s.toggleSign && isSign(c, s.clearSign);
      const cp = this.signHold(h, 'clear', clearNow, t, s.clearHoldMs);
      if (cp !== null) view.holds.push({ x: palm.x, y: palm.y, progress: cp, kind: 'clear' });
      if (cp >= 1 && !h.clear.fired && t - this.lastClear > s.cooldownMs) {
        h.clear.fired = true;
        this.lastClear = t;
        if (this.ink.clear()) this.onClear();
      }

      // --- pen / eraser / grab
      let mode = 'none';
      if (this.drawing && allowed && !toggleNow && !clearNow) {
        const palmOpen = matchSpec(c.fingers, PALM_SPEC);
        const canGrab = this.grab && s.pinchGrab && s.penTrigger !== 'pinch';
        if (canGrab && c.pinched && !palmOpen) mode = 'grab';
        else if (s.palmErase && palmOpen && !(s.penTrigger === 'pinch' && c.pinched)) mode = 'erase';
        else if (s.penTrigger === 'pinch') mode = c.pinched ? 'pen' : 'hover';
        else mode = isPoint(c) ? 'pen' : 'hover';
      }

      // debounce mode changes
      if (mode === h.pendingMode) h.pendingCount++;
      else {
        h.pendingMode = mode;
        h.pendingCount = 1;
        h.pendingSince = t;
      }
      const need = mode === 'pen' || mode === 'erase' || mode === 'grab' ? s.downFrames : s.upFrames;
      const early = mode === 'erase' && t - h.pendingSince < WIPE_MS;
      if (h.pendingMode !== h.mode && h.pendingCount >= need && !early) {
        this.transition(key, h, h.pendingMode, h.pendingSince);
      }

      // pen point (pinch draws / grabs from between the two fingertips)
      let target = tip;
      if (s.penTrigger === 'pinch' || h.mode === 'grab' || mode === 'grab') {
        const a = map(d.image[4].x, d.image[4].y);
        target = { x: (a.x + tip.x) / 2, y: (a.y + tip.y) / 2 };
      }
      const src = h.mode === 'erase' || (h.mode !== 'pen' && mode === 'erase') ? palm : target;
      const f = h.filter.filter(src.x * REF_W, src.y * REF_H, t);
      const fx = f.x / REF_W;
      const fy = f.y / REF_H;

      if (h.mode === 'grab' && h.grabbing && mode === 'grab') this.grab.move(key, fx, fy);
      if (h.mode === 'grab' && !h.grabbing && mode === 'grab' && !h.grabTried) {
        h.grabTried = true;
        h.grabbing = !!this.grab.begin(key, fx, fy);
      }

      if ((h.mode === 'pen' || h.mode === 'erase') && mode === h.mode) {
        let wf = 1;
        if (h.mode === 'pen' && h.prev) {
          const dt = Math.max(1, t - h.prev.t) / 1000;
          const speed = Math.hypot((fx - h.prev.x) * REF_W, (fy - h.prev.y) * REF_H) / dt;
          const goal = Math.min(1.25, Math.max(0.4, 1.3 - speed / 1800));
          h.w = h.w * 0.7 + goal * 0.3;
          wf = h.w;
        }
        this.ink.add(key, fx, fy, t, wf);
      }
      h.prev = { x: fx, y: fy, t };

      if (this.drawing && allowed) {
        const shown = h.mode === 'none' ? mode : h.mode;
        view.cursors.push({
          x: fx,
          y: fy,
          mode: shown === 'none' ? 'hover' : shown,
          size: shown === 'erase' ? s.eraserSize : s.size,
          color: s.color,
          holding: h.mode === 'grab' && h.grabbing,
        });
      }
    });

    // hands that disappeared
    for (const [key, h] of this.hands) {
      if (seen.has(key)) continue;
      if (h.lostSince === null) h.lostSince = t;
      if (t - h.lostSince > LOST_MS) {
        if (h.mode !== 'none' && h.mode !== 'hover') this.transition(key, h, 'none', h.lostSince);
        this.hands.delete(key);
      }
    }
    return view;
  }

  /**
   * Which known hand is which, by where it was last. MediaPipe's own left /
   * right label jumps between frames, so it can't carry a line.
   */
  follow(detected) {
    const at = detected.map((d) => avg(d.image, [0, 5, 9, 13, 17]));
    const pairs = [];
    at.forEach((p, i) => {
      for (const [key, h] of this.hands) {
        const far = Math.hypot(h.at.x - p.x, h.at.y - p.y);
        if (far < SAME_HAND) pairs.push({ i, key, far });
      }
    });
    pairs.sort((a, b) => a.far - b.far);
    const keys = new Array(detected.length).fill(null);
    for (const { i, key } of pairs) if (keys[i] === null && !keys.includes(key)) keys[i] = key;
    return keys.map((key) => key ?? `hand-${this.nextHand++}`);
  }

  signHold(h, name, active, t, holdMs) {
    const st = h[name];
    if (active) {
      st.lastSeen = t;
      if (st.start === null) st.start = t;
    } else if (st.start !== null && t - st.lastSeen > SIGN_GRACE_MS) {
      st.start = null;
      st.fired = false;
    }
    if (st.start === null || st.fired) return null;
    return Math.min(1, (t - st.start) / Math.max(1, holdMs));
  }

  transition(key, h, to, since) {
    const from = h.mode;
    if (from === 'pen') {
      this.ink.trim(key, since - this.s.trimMs);
      this.ink.end(key);
    } else if (from === 'erase') {
      this.ink.end(key);
    } else if (from === 'grab') {
      if (h.grabbing) this.grab.end(key);
      h.grabbing = false;
    }
    h.mode = to;
    h.grabTried = false;
    // pen follows the fingertip, eraser the palm: don't glide between them
    if ((from === 'erase') !== (to === 'erase')) h.filter.reset();
    if (to === 'pen' || to === 'erase') {
      this.hue = (this.hue + 47) % 360;
      this.ink.begin(key, { ...this.s, hue0: this.hue }, to === 'erase' ? 'erase' : 'pen');
      h.w = 1;
      h.prev = null;
    }
  }

  /** For the hud: glyph + label of the configured toggle sign. */
  static signInfo(id) {
    return SIGNS[id] || null;
  }
}

function newHand(s) {
  return {
    cls: new HandClassifier(),
    filter: new PointFilter(s.smoothing),
    mode: 'none',
    pendingMode: 'none',
    pendingCount: 0,
    pendingSince: 0,
    toggle: { start: null, lastSeen: 0, fired: false },
    clear: { start: null, lastSeen: 0, fired: false },
    lostSince: null,
    prev: null,
    w: 1,
    last: null,
    at: null, // the palm, in the camera picture
    grabbing: false,
    grabTried: false,
  };
}

function avg(lm, idx) {
  let x = 0;
  let y = 0;
  for (const i of idx) {
    x += lm[i].x;
    y += lm[i].y;
  }
  return { x: x / idx.length, y: y / idx.length };
}
