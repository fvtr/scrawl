// Hand pose classification from MediaPipe hand landmarks.
// Pure functions + a small per-hand state holder so it can be unit tested in node.

const FINGERS = {
  thumb: [1, 2, 3, 4],
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};

// Signs the user can bind to "toggle drawing" / "clear". 1 = up, 0 = down, null = either.
export const SIGNS = {
  rock: { label: 'rock', glyph: '🤘', spec: { thumb: null, index: 1, middle: 0, ring: 0, pinky: 1 } },
  loveyou: { label: 'love you', glyph: '🤟', spec: { thumb: 1, index: 1, middle: 0, ring: 0, pinky: 1 } },
  peace: { label: 'peace', glyph: '✌️', spec: { thumb: null, index: 1, middle: 1, ring: 0, pinky: 0 } },
  three: { label: 'three', glyph: '3', spec: { thumb: null, index: 1, middle: 1, ring: 1, pinky: 0 } },
  shaka: { label: 'shaka', glyph: '🤙', spec: { thumb: 1, index: 0, middle: 0, ring: 0, pinky: 1 } },
  pinky: { label: 'pinky', glyph: '🤙', spec: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 1 } },
  ok: { label: 'ok', glyph: '👌', spec: { thumb: null, index: null, middle: 1, ring: 1, pinky: 1 }, okPinch: true },
  gun: { label: 'finger gun', glyph: '👉', spec: { thumb: 1, index: 1, middle: 0, ring: 0, pinky: 0 } },
  thumbsup: { label: 'thumbs up', glyph: '👍', spec: { thumb: 1, index: 0, middle: 0, ring: 0, pinky: 0 }, dir: 'up' },
  thumbsdown: { label: 'thumbs down', glyph: '👎', spec: { thumb: 1, index: 0, middle: 0, ring: 0, pinky: 0 }, dir: 'down' },
  fist: { label: 'fist', glyph: '✊', spec: { thumb: null, index: 0, middle: 0, ring: 0, pinky: 0 }, notThumbDir: true },
  palm: { label: 'open palm', glyph: '🖐', spec: { thumb: null, index: 1, middle: 1, ring: 1, pinky: 1 } },
};

const POINT = { thumb: null, index: 1, middle: 0, ring: 0, pinky: 0 };

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) });
const len = (v) => Math.hypot(v.x, v.y, v.z);
const dist = (a, b) => len(sub(a, b));
function angle(a, b) {
  const d = (a.x * b.x + a.y * b.y + a.z * b.z) / (len(a) * len(b) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}

/** Total bend (degrees) along a finger, including the knuckle. 0 = dead straight. */
export function fingerBend(lm, chain) {
  const [a, b, c, d] = chain.map((i) => lm[i]);
  const base = chain[0] === 1 ? sub(lm[1], lm[0]) : sub(a, lm[0]);
  return angle(base, sub(b, a)) + angle(sub(b, a), sub(c, b)) + angle(sub(c, b), sub(d, c));
}

/**
 * Raw per-finger extension scores in [0,1] (1 = straight out).
 * Uses world landmarks (metric, rotation independent) when available.
 */
export function fingerScores(lm) {
  const palm = dist(lm[0], lm[9]) || 1e-6;
  const out = {};
  for (const name of ['index', 'middle', 'ring', 'pinky']) {
    const ch = FINGERS[name];
    const bend = fingerBend(lm, ch);
    // tip further from the wrist than the middle joint means the finger is out
    const reach = dist(lm[ch[3]], lm[0]) / (dist(lm[ch[1]], lm[0]) || 1e-6);
    const sBend = clamp01((150 - bend) / 100); // <=50deg -> 1, >=150deg -> 0
    const sReach = clamp01((reach - 0.95) / 0.35); // <=0.95 -> 0, >=1.3 -> 1
    out[name] = 0.55 * sBend + 0.45 * sReach;
  }
  // Thumb: out when its tip is well away from the pinky knuckle. A thumb tucked
  // over the fingers can be perfectly straight, so straightness only helps.
  const tb = angle(sub(lm[2], lm[1]), sub(lm[3], lm[2])) + angle(sub(lm[3], lm[2]), sub(lm[4], lm[3]));
  const sStraight = clamp01((75 - tb) / 45); // <=30deg -> 1, >=75deg -> 0
  const sAway = clamp01((dist(lm[4], lm[17]) / palm - 0.8) / 0.4); // <=0.8 palm -> 0, >=1.2 -> 1
  out.thumb = 0.7 * sAway + 0.3 * sStraight;
  out.pinch = dist(lm[4], lm[8]) / palm;
  return out;
}

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function matchSpec(fingers, spec) {
  for (const k in spec) {
    if (spec[k] === null) continue;
    if (!!fingers[k] !== !!spec[k]) return false;
  }
  return true;
}

/** Does this classified hand show `signId`? */
export function isSign(hand, signId) {
  const sign = SIGNS[signId];
  if (!sign) return false;
  if (!matchSpec(hand.fingers, sign.spec)) return false;
  if (sign.okPinch && hand.pinch > 0.45) return false;
  if (sign.dir && hand.thumbDir !== sign.dir) return false;
  if (sign.notThumbDir && hand.fingers.thumb && hand.thumbDir !== 'side') return false;
  return true;
}

export function isPoint(hand) {
  return matchSpec(hand.fingers, POINT);
}

/** Best-effort name of the current pose, for the hud. */
export function poseName(hand) {
  const order = ['ok', 'palm', 'three', 'peace', 'loveyou', 'rock', 'gun', 'shaka', 'thumbsup', 'thumbsdown', 'pinky', 'fist'];
  for (const id of order) if (isSign(hand, id)) return id;
  if (isPoint(hand)) return 'point';
  return 'none';
}

/**
 * Keeps hysteresis per finger so states don't flicker at the threshold.
 * One instance per tracked hand.
 */
export class HandClassifier {
  constructor() {
    this.fingers = { thumb: false, index: false, middle: false, ring: false, pinky: false };
    this.pinched = false;
  }

  update(world, image) {
    const s = fingerScores(world);
    for (const k of Object.keys(this.fingers)) {
      const v = s[k];
      if (this.fingers[k]) {
        if (v < 0.4) this.fingers[k] = false;
      } else if (v > 0.6) {
        this.fingers[k] = true;
      }
    }
    // pinch has its own hysteresis (ratio of thumb-index gap to palm length)
    if (this.pinched) {
      if (s.pinch > 0.42) this.pinched = false;
    } else if (s.pinch < 0.28) {
      this.pinched = true;
    }
    // thumb direction in the image (y grows downward)
    const palmImg = Math.hypot(image[0].x - image[9].x, image[0].y - image[9].y) || 1e-6;
    const dy = (image[4].y - image[2].y) / palmImg;
    const thumbDir = dy < -0.35 ? 'up' : dy > 0.35 ? 'down' : 'side';
    return {
      fingers: { ...this.fingers },
      scores: s,
      pinch: s.pinch,
      pinched: this.pinched,
      thumbDir,
    };
  }
}

export const LANDMARK_FINGERS = FINGERS;
