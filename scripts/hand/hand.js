// A wooden artist's hand, drawn with a ray marcher, for when no real hand is
// around: the self test needs one to track, and so do the pictures in the
// README. Poses are finger curls from 0 (straight) to 1 (folded).
const VERT = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec3 uJ[21];      // joints, in world space
uniform float uR[21];     // joint radii
uniform mat3 uPalm;       // palm axes: across, up, out of the palm
uniform vec3 uElbow;
uniform float uGrain;
out vec4 outColor;

const float FOV = 1.18;

float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }

// distance to a tapered capsule; h is how far along it the nearest point sits
float bone(vec3 p, vec3 a, vec3 b, float ra, float rb, out float h) {
  vec3 pa = p - a, ba = b - a;
  h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}

// Returns distance; m = material (1 wood, 2 joint ball, 3 sleeve, 4 cuff), q = grain space
float hand(vec3 p, out float m, out vec3 q) {
  float d = 1e3, h;
  m = 1.0; q = p;

  // palm: a rounded block that narrows toward the wrist
  vec3 lp = (p - uJ[0]) * uPalm;
  vec3 c = lp - vec3(-0.015, 0.50, 0.0);
  float t = clamp(lp.y / 0.95, 0.0, 1.0);
  float halfW = mix(0.225, 0.375, smoothstep(0.0, 0.85, t));
  float halfD = mix(0.135, 0.115, t);
  // the top edge follows the knuckles down toward the little finger
  float top = 0.40 - 0.16 * smoothstep(0.05, -0.42, c.x);
  vec3 b = vec3(halfW, 0.42, halfD);
  vec3 e = vec3(abs(c.x) - b.x, max(c.y - top, -c.y - 0.46), abs(c.z + 0.05 * c.x * c.x) - b.z) + 0.10;
  float palm = (length(max(e, 0.0)) + min(max(e.x, max(e.y, e.z)), 0.0) - 0.10) * 0.9;
  // the ball of the thumb
  float th = length((lp - vec3(0.20, 0.34, 0.085)) * vec3(1.0, 0.72, 1.25)) - 0.175;
  palm = smin(palm, th * 0.8, 0.12);
  d = palm; q = lp * vec3(1.0, 0.35, 1.0) + 3.0;

  // fingers: three turned pieces each, with a ball between them
  for (int f = 0; f < 5; f++) {
    int i = 1 + f * 4;
    for (int k = 0; k < 3; k++) {
      int j = i + k;
      vec3 a = uJ[j], e2 = uJ[j + 1];
      float l = length(e2 - a);
      vec3 u = (e2 - a) / l;
      float ra = uR[j], rb = uR[j + 1];
      // the wood starts a little past the joint and swells in the middle
      float x = bone(p, a + u * ra * 0.62, e2 - u * (k == 2 ? 0.0 : rb * 0.62), ra * 0.93, rb * (k == 2 ? 0.98 : 0.95), h);
      x -= 0.008 * sin(h * 3.14159);
      if (x < d) {
        d = x; m = 1.0;
        q = vec3(dot(p - a, u) * 0.35, length(p - a - u * dot(p - a, u)) * 1.1, float(j)) + vec3(p.x * 0.6, 0.0, p.z * 0.6);
      }
      float s = length(p - a) - ra * 0.86;
      if (s < d) { d = s; m = 2.0; q = p * 0.8 + float(j); }
    }
  }

  // wrist ball and sleeve
  float w = length(p - uJ[0] - uPalm[1] * -0.02) - 0.185;
  if (w < d) { d = w; m = 2.0; q = p; }
  vec3 arm = normalize(uElbow - uJ[0]);
  vec3 s0 = uJ[0] + arm * 0.13;
  float along = dot(p - s0, arm);
  vec3 radial = p - s0 - arm * along;
  float ang = atan(dot(radial, uPalm[2]), dot(radial, uPalm[0]));
  float cuffR = 0.255 + 0.010 * cos(ang * 34.0);
  vec2 cq = vec2(length(radial) - cuffR, abs(along - 0.13) - 0.13) + 0.035;
  float cuff = (length(max(cq, 0.0)) + min(max(cq.x, cq.y), 0.0) - 0.035) * 0.85;
  // hollow, so the wrist goes into it
  cuff = max(cuff, -(length(radial) - 0.205));
  if (cuff < d) { d = cuff; m = 4.0; q = vec3(ang * 3.0, along * 8.0, 0.0); }
  float folds = 0.022 * sin(along * 13.0 + 2.2 * sin(ang * 2.0)) * smoothstep(0.0, 0.5, along - 0.26);
  float sl = bone(p, s0 + arm * 0.36, uElbow, 0.285, 0.42, h) - folds;
  if (sl * 0.75 < d) { d = sl * 0.75; m = 3.0; q = vec3(ang * 3.0, along * 3.0, 0.0); }
  return d;
}
float handD(vec3 p) { float m; vec3 q; return hand(p, m, q); }

vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.0016, -0.0016);
  return normalize(e.xyy * handD(p + e.xyy) + e.yyx * handD(p + e.yyx) + e.yxy * handD(p + e.yxy) + e.xxx * handD(p + e.xxx));
}
float shadow(vec3 ro, vec3 rd, float k, float far) {
  float res = 1.0, t = 0.03;
  for (int i = 0; i < 44; i++) {
    float h = handD(ro + rd * t);
    res = min(res, k * h / t);
    t += clamp(h, 0.02, 0.22);
    if (res < 0.004 || t > far) break;
  }
  return clamp(res, 0.0, 1.0);
}
float occlusion(vec3 p, vec3 n) {
  float o = 0.0, s = 1.0;
  for (int i = 1; i <= 5; i++) { float h = 0.028 * float(i * i) * 0.6; o += (h - handD(p + n * h)) * s; s *= 0.72; }
  return clamp(1.0 - 2.1 * o, 0.0, 1.0);
}

vec3 wood(vec3 q, float dark) {
  float r = noise(q * vec3(7.0, 26.0, 26.0));
  float line = noise(q * vec3(3.0, 70.0, 70.0) + 9.0);
  float ring = 0.5 + 0.5 * sin(24.0 * q.y + 7.0 * r);
  vec3 c = mix(vec3(0.80, 0.545, 0.33), vec3(0.62, 0.375, 0.20), 0.42 * ring + 0.25 * r);
  c *= 0.90 + 0.18 * line;
  return c * mix(1.0, 0.70, dark);
}

const vec3 LIGHT = vec3(-0.52, 0.62, 0.59);
const float WALL = -2.3;

vec3 wall(vec3 p, bool lit) {
  // plaster, and light falling through a window
  vec3 c = vec3(0.33, 0.43, 0.455) * (0.95 + 0.07 * noise(vec3(p.xy * 5.0, 1.0)));
  vec2 w = (p.xy - vec2(-0.55, 0.28)) * mat2(0.985, 0.17, -0.17, 0.985);
  vec2 g = abs(vec2(mod(w.x + 5.0, 1.32) - 0.66, mod(w.y + 5.0, 1.50) - 0.75));
  float pane = smoothstep(0.66, 0.54, g.x) * smoothstep(0.75, 0.63, g.y);
  float win = pane * smoothstep(1.55, 1.25, abs(w.x)) * smoothstep(1.75, 1.35, abs(w.y));
  float fall = 0.62 + 0.40 * smoothstep(3.6, 0.0, length(p.xy - vec2(-0.8, 0.9)));
  float s = lit ? shadow(p + vec3(0, 0, 0.02), normalize(LIGHT), 5.0, 5.0) : 1.0;
  c = c * fall * (0.60 + 0.12 * s) + vec3(0.40, 0.33, 0.22) * win * s * 0.62;
  return c;
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uRes) / uRes.y;
  vec3 ro = vec3(0.0, 0.0, 3.4);
  vec3 rd = normalize(vec3(uv * tan(FOV * 0.5) * 0.86, -1.0));
  vec3 L = normalize(LIGHT);

  float t = 1.6, m = 0.0; vec3 q; bool hit = false;
  for (int i = 0; i < 110; i++) {
    float d = hand(ro + rd * t, m, q);
    if (d < 0.0012 * t) { hit = true; break; }
    t += d * 0.92;
    if (ro.z + rd.z * t < WALL) break;
  }
  vec3 col;
  if (hit) {
    vec3 p = ro + rd * t, n = normalAt(p);
    vec3 base; float gloss = 0.0;
    if (m < 1.5) { base = wood(q, 0.0); gloss = 0.32; }
    else if (m < 2.5) { base = wood(q, 1.0); gloss = 0.22; }
    else if (m < 3.5) { base = vec3(0.115, 0.135, 0.175) * (0.86 + 0.28 * noise(q * vec3(34.0, 60.0, 1.0))); }
    else { base = vec3(0.100, 0.118, 0.155) * (0.80 + 0.28 * noise(q * vec3(20.0, 24.0, 1.0))); }
    float s = shadow(p + n * 0.012, L, 9.0, 3.0), ao = occlusion(p, n);
    float dif = clamp(dot(n, L), 0.0, 1.0);
    float sky = 0.5 + 0.5 * n.y, back = clamp(dot(n, normalize(vec3(0.8, 0.1, 0.35))), 0.0, 1.0);
    vec3 light = vec3(1.62, 1.40, 1.14) * dif * s + vec3(0.36, 0.44, 0.50) * sky * ao + vec3(0.30, 0.33, 0.36) * back * ao + vec3(0.13);
    vec3 hv = normalize(L - rd);
    float spec = pow(clamp(dot(n, hv), 0.0, 1.0), 38.0) * s * gloss;
    float rim = pow(1.0 - clamp(dot(n, -rd), 0.0, 1.0), 4.0) * 0.10 * ao;
    col = base * light + spec * vec3(1.0, 0.93, 0.82) + rim * vec3(0.7, 0.82, 0.9);
  } else {
    float tw = (WALL - ro.z) / rd.z;
    col = wall(ro + rd * tw, true);
  }
  col *= 1.0 - 0.16 * dot(uv * vec2(0.56, 1.0), uv * vec2(0.56, 1.0));
  col = col * (2.51 * col + 0.03) / (col * (2.43 * col + 0.59) + 0.14);  // filmic
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  col += (hash(vec3(gl_FragCoord.xy, uGrain)) - 0.5) * 0.022;             // webcam noise
  outColor = vec4(col, 1.0);
}`;

// ---- skeleton -------------------------------------------------------------
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const mix = (a, b, t) => a + (b - a) * t;
const mixv = (a, b, t) => a.map((x, i) => mix(x, b[i], t));

const FINGERS = [
  { at: [0.285, 0.93, 0], spread: 0.09, len: [0.45, 0.28, 0.21], r: [0.108, 0.093, 0.084, 0.071] },   // index
  { at: [0.085, 0.985, 0], spread: 0.02, len: [0.50, 0.31, 0.22], r: [0.110, 0.095, 0.086, 0.073] },  // middle
  { at: [-0.12, 0.93, 0], spread: -0.06, len: [0.46, 0.30, 0.21], r: [0.105, 0.090, 0.081, 0.069] },  // ring
  { at: [-0.305, 0.82, 0], spread: -0.16, len: [0.36, 0.22, 0.18], r: [0.092, 0.078, 0.070, 0.060] }, // little
];

export const POSES = {
  point: { thumb: 1, curl: [0, 1, 1, 1], open: 0 },
  rock: { thumb: 1, curl: [0, 1, 1, 0], open: 0.35 },
  peace: { thumb: 1, curl: [0, 0, 1, 1], open: 0.8 },
  fist: { thumb: 1, curl: [1, 1, 1, 1], open: 0 },
  palm: { thumb: 0, curl: [0, 0, 0, 0], open: 1 },
};

export function blend(a, b, t) {
  return { thumb: mix(a.thumb, b.thumb, t), open: mix(a.open, b.open, t), curl: a.curl.map((c, i) => mix(c, b.curl[i], t)) };
}

/** 21 joints in palm space, in the order hand trackers use. */
export function joints(pose) {
  const out = [[0, 0, 0]];
  // thumb: out to the side, or folded across the curled fingers
  const base = [0.235, 0.20, 0.07];
  const dirs = [
    [norm([0.70, 0.70, 0.16]), norm([0.30, 0.72, 0.62])],
    [norm([0.60, 0.80, 0.05]), norm([-0.42, 0.72, 0.55])],
    [norm([0.50, 0.86, 0.02]), norm([-0.90, 0.40, 0.10])],
  ];
  let p = base;
  out.push(p);
  [0.36, 0.30, 0.24].forEach((l, k) => {
    p = add(p, norm(mixv(dirs[k][0], dirs[k][1], pose.thumb)), l);
    out.push(p);
  });
  FINGERS.forEach((f, i) => {
    const c = pose.curl[i];
    const bend = [mix(0.05, 1.42, c), mix(0.10, 1.78, c), mix(0.06, 1.05, c)];
    const s = f.spread * mix(0.55, 1.9, pose.open) * (1 - c);
    let a = 0;
    let q = f.at;
    out.push(q);
    f.len.forEach((l, k) => {
      a += bend[k];
      q = add(q, [Math.sin(s) * Math.cos(a), Math.cos(s) * Math.cos(a), Math.sin(a)], l);
      out.push(q);
    });
  });
  return out;
}

const RADII = [0.16, 0.135, 0.108, 0.098, 0.082, ...FINGERS.flatMap((f) => f.r)];

/** Column axes of the palm for a tilt (roll), a turn (yaw) and a nod (pitch). */
function axes({ roll = 0, yaw = 0, pitch = 0 }) {
  const [cr, sr, cy, sy, cp, sp] = [Math.cos(roll), Math.sin(roll), Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  const rot = (v) => {
    let [x, y, z] = v;
    [y, z] = [y * cp - z * sp, y * sp + z * cp];
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    [x, y] = [x * cr - y * sr, x * sr + y * cr];
    return [x, y, z];
  };
  return [rot([1, 0, 0]), rot([0, 1, 0]), rot([0, 0, 1])];
}

const TIP = joints(POSES.point)[8]; // where a straight index finger ends
const SPAN = Math.tan(1.18 / 2) * 0.86 * 3.4; // half the picture's height, at the hand

export class Hand {
  constructor(canvas) {
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true }));
    if (!gl) throw new Error('webgl2 is not available');
    this.canvas = canvas;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    this.u = Object.fromEntries(['uRes', 'uJ', 'uR', 'uPalm', 'uElbow', 'uGrain'].map((n) => [n, gl.getUniformLocation(prog, n)]));
  }

  /**
   * Draws the hand with its index fingertip at (x, y), both 0 to 1 across the
   * picture. The point stays put when the finger curls: the hand is what moves.
   */
  draw({ pose, x = 0.5, y = 0.4, roll = 0, yaw = 0, pitch = 0, size = 1, grain = 0 }) {
    const { gl, u, canvas } = this;
    const ax = axes({ roll, yaw, pitch });
    const world = (p) => [0, 1, 2].map((k) => (ax[0][k] * p[0] + ax[1][k] * p[1] + ax[2][k] * p[2]) * size);
    const aspect = canvas.width / canvas.height;
    const tip = world(TIP);
    const depth = 1 - tip[2] / 3.4; // nearer things look bigger
    const at = [(x * 2 - 1) * aspect * SPAN * depth - tip[0], (1 - y * 2) * SPAN * depth - tip[1], 0];
    const js = joints(pose).map((p) => add(world(p), at));
    // the arm comes from below, from wherever the shoulder is
    const elbow = [at[0] * 0.72 + 0.10, at[1] - 2.6, -0.55];
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(u.uRes, canvas.width, canvas.height);
    gl.uniform3fv(u.uJ, js.flat());
    gl.uniform1fv(u.uR, RADII.map((r) => r * size));
    gl.uniformMatrix3fv(u.uPalm, false, ax.flat());
    gl.uniform3fv(u.uElbow, elbow);
    gl.uniform1f(u.uGrain, grain);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
