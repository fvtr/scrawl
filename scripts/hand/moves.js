// What the wooden hand does, as functions of time. Each returns where the index
// fingertip is (0 to 1 across the camera picture) and how the hand is held.
import { POSES, blend } from './hand.js';

const clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (v) => { const t = clamp(v); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

/** A line through the points, smooth, walked at an even speed. */
function stroke(points, closed = false) {
  const n = points.length, at = (i) => (closed ? points[(i + n) % n] : points[Math.min(n - 1, Math.max(0, i))]);
  const path = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < 16; k++) {
      const t = k / 16;
      path.push([0, 1].map((j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3)));
    }
  }
  path.push(at(closed ? 0 : n - 1));
  const far = [0];
  for (let i = 1; i < path.length; i++) far.push(far[i - 1] + Math.hypot((path[i][0] - path[i - 1][0]) * 16, (path[i][1] - path[i - 1][1]) * 9));
  return (t) => {
    const want = clamp(t) * far.at(-1);
    let i = far.findIndex((f) => f >= want);
    if (i < 1) i = 1;
    const k = (want - far[i - 1]) / (far[i] - far[i - 1] || 1);
    return [mix(path[i - 1][0], path[i][0], k), mix(path[i - 1][1], path[i][1], k)];
  };
}

/** Plays [seconds, pose, place] entries one after the other. place is a point or a stroke. */
function timeline(entries) {
  const list = [];
  let t0 = 0, from = null, pose = null;
  for (const [length, name, to, turn = 0.25] of entries) {
    const path = typeof to === 'function' ? to : null, start = from ?? (path ? path(0) : to);
    list.push({ t0, length, turn, was: pose ?? POSES[name], pose: POSES[name], place: path ?? ((k) => [mix(start[0], to[0], ease(k)), mix(start[1], to[1], ease(k))]) });
    t0 += length;
    pose = POSES[name];
    from = path ? path(1) : to;
  }
  const length = t0;
  const at = (t) => {
    const e = list.findLast((x) => t >= x.t0) ?? list[0], into = t - e.t0;
    const place = e.place(clamp(into / e.length));
    return { place, pose: blend(e.was, e.pose, ease(into / e.turn)) };
  };
  return { length, at };
}

/** A hand in motion leans into it, and never holds perfectly still. */
function alive(line, { size, yaw, pitch }) {
  return (t) => {
    const { place, pose } = line.at(t);
    let vx = 0, vy = 0;
    for (let k = 1; k <= 6; k++) {
      const a = line.at(Math.max(0, t - k * 0.035)).place, b = line.at(Math.max(0, t - (k - 1) * 0.035)).place;
      vx += (b[0] - a[0]) / 0.21;
      vy += (b[1] - a[1]) / 0.21;
    }
    return {
      pose, size,
      x: place[0] + 0.0012 * Math.sin(t * 5.1), y: place[1] + 0.0016 * Math.sin(t * 4.3 + 1),
      roll: 0.05 - vx * 0.16 - (place[0] - 0.5) * 0.5 + 0.012 * Math.sin(t * 2.3),
      yaw: yaw + vx * 0.10, pitch: pitch + vy * 0.10,
    };
  };
}

/** The self test: a peace sign, then a pointing finger that draws one line. */
export const TEST = (() => {
  const line = timeline([
    [0.5, 'palm', [0.42, 0.30]],
    [1.6, 'peace', [0.42, 0.30], 0.15],
    [0.7, 'palm', [0.24, 0.30], 0.2],
    [2.6, 'point', [0.74, 0.34], 0.15],
    [0.6, 'fist', [0.74, 0.34], 0.15],
  ]);
  return { length: line.length, at: alive(line, { size: 0.95, yaw: -0.1, pitch: -0.2 }) };
})();

/** Writes "hi" in the air, looks at it, wipes it away. The app mirrors the camera, so this is written backwards. */
export const HI = (() => {
  const P = (x, y) => [1 - (0.315 + x * 0.33), 0.14 + y * 0.52]; // the word sits in a box one letter high
  const h = stroke([P(0.03, 0), P(0.01, 0.5), P(0, 1), P(0.03, 0.70), P(0.17, 0.48), P(0.35, 0.50), P(0.43, 0.70), P(0.43, 0.94), P(0.53, 0.99)]);
  const i = stroke([P(0.80, 0.50), P(0.78, 0.75), P(0.81, 0.98), P(0.94, 0.95)]);
  const heart = stroke([P(0.81, 0.34), P(0.68, 0.18), P(0.70, 0.05), P(0.80, 0.115), P(0.90, 0.04), P(0.945, 0.16), P(0.815, 0.35)]);
  const line = timeline([
    [0.1, 'palm', [0.58, 1.25]],
    [0.7, 'palm', [0.58, 0.36]],
    [0.90, 'rock', [0.62, 0.30], 0.22],
    [0.38, 'fist', h(0), 0.14],
    [0.26, 'point', h(0), 0.14],
    [1.60, 'point', h],
    [0.46, 'fist', [i(0)[0] + 0.035, i(0)[1] - 0.01], 0.12],
    [0.24, 'point', i(0), 0.14],
    [0.60, 'point', i],
    [0.46, 'fist', heart(0), 0.12],
    [0.26, 'point', heart(0), 0.14],
    [0.95, 'point', heart],
    [0.70, 'peace', [0.17, 0.40], 0.2],
    [1.15, 'peace', [0.16, 0.38]],
    [0.50, 'palm', [0.28, -0.04], 0.2],
    [0.60, 'palm', [0.72, -0.06]],
    [0.55, 'palm', [0.70, 0.17]],
    [0.60, 'palm', [0.28, 0.16]],
    [0.40, 'palm', [0.30, 0.36]],
    [0.60, 'palm', [0.74, 0.34]],
    [0.45, 'rock', [0.62, 0.30], 0.22],
    [0.75, 'rock', [0.62, 0.30]],
    [0.55, 'palm', [0.60, 1.30], 0.2],
    [0.25, 'palm', [0.58, 1.30]],
  ]);
  return { length: line.length, at: alive(line, { size: 0.92, yaw: -0.08, pitch: -0.2 }) };
})();
