// Synthetic hand landmarks for tests. World coords in metres, palm facing the
// camera, fingers pointing up (-y). Bent fingers curl toward the camera (-z).
const MCP = { index: [-0.03, -0.09], middle: [-0.01, -0.095], ring: [0.01, -0.09], pinky: [0.03, -0.08] };
const SEG = [0.04, 0.025, 0.02];
const CURL = [80, 95, 60];

function chain(base, dirDeg, curled) {
  const pts = [];
  let [x, y] = base;
  let z = 0;
  let a = 0; // bend angle in the y-z plane
  for (let i = 0; i < 3; i++) {
    if (curled) a += CURL[i];
    const r = (a * Math.PI) / 180;
    const d = SEG[i];
    y += -Math.cos(r) * d;
    z += -Math.sin(r) * d;
    x += Math.sin((dirDeg * Math.PI) / 180) * d * 0.15;
    pts.push({ x, y, z });
  }
  return pts;
}

/** up: { thumb, index, middle, ring, pinky } booleans; thumbDir 'up' | 'down' | 'side'. */
export function makeHand(up, { thumbDir = 'side', at = [0.5, 0.5], scale = 2.2 } = {}) {
  const w = [{ x: 0, y: 0, z: 0 }];
  // thumb
  const cmc = { x: -0.03, y: -0.02, z: 0 };
  let thumb;
  if (up.thumb) {
    const dir = thumbDir === 'up' ? [-0.6, -1] : thumbDir === 'down' ? [-0.6, 1] : [-1, -0.35];
    const n = Math.hypot(...dir);
    const [dx, dy] = [dir[0] / n, dir[1] / n];
    thumb = [cmc, ...[0.035, 0.065, 0.09].map((d) => ({ x: cmc.x + dx * d, y: cmc.y + dy * d, z: 0 }))];
  } else {
    thumb = [cmc, { x: -0.045, y: -0.045, z: -0.01 }, { x: -0.02, y: -0.065, z: -0.03 }, { x: 0.008, y: -0.068, z: -0.035 }];
  }
  w.push(...thumb);
  for (const f of ['index', 'middle', 'ring', 'pinky']) {
    const [x, y] = MCP[f];
    w.push({ x, y, z: 0 }, ...chain([x, y], 0, !up[f]));
  }
  const image = w.map((p) => ({ x: at[0] + p.x * scale, y: at[1] + (p.y + 0.06) * scale, z: p.z }));
  return { world: w, image, label: 'Right' };
}

export const POSES = {
  point: { thumb: false, index: true, middle: false, ring: false, pinky: false },
  rock: { thumb: false, index: true, middle: false, ring: false, pinky: true },
  loveyou: { thumb: true, index: true, middle: false, ring: false, pinky: true },
  peace: { thumb: false, index: true, middle: true, ring: false, pinky: false },
  palm: { thumb: true, index: true, middle: true, ring: true, pinky: true },
  fist: { thumb: false, index: false, middle: false, ring: false, pinky: false },
  shaka: { thumb: true, index: false, middle: false, ring: false, pinky: true },
  gun: { thumb: true, index: true, middle: false, ring: false, pinky: false },
  thumbsup: { thumb: true, index: false, middle: false, ring: false, pinky: false },
};
