// Scene + layer model and the geometry behind direct manipulation.
// Positions are normalised to the output frame: x, y = centre (0..1),
// w, h = size as a fraction of output width / height. Pure, no DOM.

export const LAYER_TYPES = {
  camera: { label: 'camera', free: true },
  ink: { label: 'ink', free: true, fixed: true },
  image: { label: 'image', free: false },
  video: { label: 'video', free: false },
  text: { label: 'text', free: false },
  screen: { label: 'screen', free: true },
  webcam: { label: 'camera 2', free: true },
  shape: { label: 'color', free: true },
};

export const BLENDS = {
  'source-over': 'normal',
  screen: 'screen',
  multiply: 'multiply',
  overlay: 'overlay',
  lighten: 'lighten',
  darken: 'darken',
  'color-dodge': 'dodge',
  difference: 'difference',
};

export const FONTS = {
  geist: { label: 'geist', css: '"Geist Variable", system-ui, sans-serif' },
  mono: { label: 'mono', css: '"Geist Mono Variable", ui-monospace, monospace' },
  segoe: { label: 'segoe ui', css: '"Segoe UI", system-ui, sans-serif' },
  impact: { label: 'impact', css: 'Impact, "Arial Black", sans-serif' },
  arialblack: { label: 'arial black', css: '"Arial Black", Arial, sans-serif' },
  georgia: { label: 'georgia', css: 'Georgia, "Times New Roman", serif' },
  comic: { label: 'comic sans', css: '"Comic Sans MS", "Comic Neue", cursive' },
  courier: { label: 'courier', css: '"Courier New", Courier, monospace' },
};

let counter = 0;
export function uid(prefix = 'l') {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const BASE = {
  visible: true,
  locked: false,
  x: 0.5,
  y: 0.5,
  w: 1,
  h: 1,
  rot: 0,
  opacity: 1,
  blend: 'source-over',
  radius: 0,
  flip: false,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  hue: 0,
  blur: 0,
};

/** A new layer of `type` with sensible defaults. `aspect` = content w/h in pixels. */
export function makeLayer(type, props = {}, out = { w: 1280, h: 720 }) {
  const layer = { ...BASE, id: uid(), type, name: LAYER_TYPES[type]?.label || type };
  switch (type) {
    case 'camera':
      Object.assign(layer, { bg: 'none', bgBlur: 14, bgFeather: 3, dim: 0 });
      break;
    case 'ink':
      break;
    case 'text':
      Object.assign(layer, {
        w: 0.3,
        h: 0.1,
        text: 'hello',
        font: 'geist',
        size: 64,
        weight: 700,
        color: '#ffffff',
        outline: 0,
        outlineColor: '#000000',
        bg: '',
        bgOpacity: 0.6,
        shadow: true,
        align: 'center',
        y: 0.82,
      });
      break;
    case 'shape':
      Object.assign(layer, { color: '#1c1c1a', w: 1, h: 1, name: 'color' });
      break;
    case 'image':
    case 'video':
      Object.assign(layer, { media: '', loop: true, muted: true, rate: 1 });
      break;
    case 'screen':
      Object.assign(layer, { sourceId: '', sourceName: '', w: 0.42, h: 0.42, x: 0.73, y: 0.27 });
      break;
    case 'webcam':
      Object.assign(layer, { deviceId: '', w: 0.3, h: 0.3, x: 0.8, y: 0.78, radius: 18 });
      break;
  }
  Object.assign(layer, props);
  if (props.aspect) fitAspect(layer, props.aspect, out);
  delete layer.aspect;
  return layer;
}

/** Resizes `layer` to content aspect, keeping its width (and fitting inside the frame). */
export function fitAspect(layer, aspect, out, maxFrac = 0.6) {
  let wpx = layer.w * out.w;
  let hpx = wpx / aspect;
  const maxW = out.w * maxFrac;
  const maxH = out.h * maxFrac;
  if (wpx > maxW) {
    wpx = maxW;
    hpx = wpx / aspect;
  }
  if (hpx > maxH) {
    hpx = maxH;
    wpx = hpx * aspect;
  }
  layer.w = wpx / out.w;
  layer.h = hpx / out.h;
  return layer;
}

/** Cover the whole frame (keeping content aspect when it has one). */
export function fillFrame(layer, aspect, out) {
  layer.x = 0.5;
  layer.y = 0.5;
  layer.rot = 0;
  if (!aspect || LAYER_TYPES[layer.type]?.free) {
    layer.w = 1;
    layer.h = 1;
    return layer;
  }
  const frame = out.w / out.h;
  if (aspect > frame) {
    layer.h = 1;
    layer.w = (aspect * out.h) / out.w;
  } else {
    layer.w = 1;
    layer.h = out.w / aspect / out.h;
  }
  return layer;
}

export function makeScene(name = 'main', layers) {
  return {
    id: uid('s'),
    name,
    // the full-frame camera starts locked so clicks on the preview don't drag it around
    layers: layers || [makeLayer('camera', { locked: true }), makeLayer('ink')],
  };
}

export function cloneScene(scene, name) {
  const copy = JSON.parse(JSON.stringify(scene));
  copy.id = uid('s');
  copy.name = name;
  for (const l of copy.layers) l.id = uid();
  return copy;
}

/** Saved scenes with everything broken taken out or set back to its default. */
export function cleanScenes(scenes) {
  if (!Array.isArray(scenes)) return [];
  const ids = new Set();
  const fresh = (id, prefix) => {
    const ok = typeof id === 'string' && id && !ids.has(id) ? id : uid(prefix);
    ids.add(ok);
    return ok;
  };
  return scenes
    .filter((sc) => sc && Array.isArray(sc.layers))
    .map((sc) => ({
      ...sc,
      id: fresh(sc.id, 's'),
      name: typeof sc.name === 'string' && sc.name ? sc.name : 'scene',
      layers: sc.layers.filter((l) => l && Object.hasOwn(LAYER_TYPES, l.type)).map((l) => {
        const out = { ...l, id: fresh(l.id, 'l') };
        for (const [k, v] of Object.entries(makeLayer(l.type))) {
          if (k === 'id' || (typeof l[k] === typeof v && l[k] !== null)) continue;
          out[k] = v;
        }
        if (out.w <= 0) out.w = 0.3;
        if (out.h <= 0) out.h = 0.3;
        return out;
      }),
    }));
}

// ---------------------------------------------------------------------
// geometry (pixels in output space)
// ---------------------------------------------------------------------

export function box(layer, out) {
  return {
    cx: layer.x * out.w,
    cy: layer.y * out.h,
    w: layer.w * out.w,
    h: layer.h * out.h,
    rot: (layer.rot * Math.PI) / 180,
  };
}

/** World point -> layer-local point (origin at the centre, unrotated). */
export function toLocal(b, px, py) {
  const dx = px - b.cx;
  const dy = py - b.cy;
  const c = Math.cos(-b.rot);
  const s = Math.sin(-b.rot);
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}

export function toWorld(b, lx, ly) {
  const c = Math.cos(b.rot);
  const s = Math.sin(b.rot);
  return { x: b.cx + lx * c - ly * s, y: b.cy + lx * s + ly * c };
}

export function contains(b, px, py, pad = 0) {
  const p = toLocal(b, px, py);
  return Math.abs(p.x) <= b.w / 2 + pad && Math.abs(p.y) <= b.h / 2 + pad;
}

/** Topmost selectable layer under the point. */
export function hitTest(layers, out, px, py) {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (!l.visible || l.locked || l.type === 'ink') continue;
    if (contains(box(l, out), px, py)) return l;
  }
  return null;
}

/** Handle positions for a selected layer. `ui` = canvas px per css px. */
export function handles(layer, out, ui = 1) {
  const b = box(layer, out);
  const hw = b.w / 2;
  const hh = b.h / 2;
  const list = [
    { id: 'nw', x: -hw, y: -hh },
    { id: 'ne', x: hw, y: -hh },
    { id: 'se', x: hw, y: hh },
    { id: 'sw', x: -hw, y: hh },
  ];
  if (LAYER_TYPES[layer.type]?.free) {
    list.push({ id: 'n', x: 0, y: -hh }, { id: 'e', x: hw, y: 0 }, { id: 's', x: 0, y: hh }, { id: 'w', x: -hw, y: 0 });
  }
  list.push({ id: 'rot', x: 0, y: -hh - 28 * ui });
  return list.map((h) => ({ ...h, ...toWorldPt(b, h) }));
}

function toWorldPt(b, h) {
  const p = toWorld(b, h.x, h.y);
  return { wx: p.x, wy: p.y };
}

export function handleAt(layer, out, px, py, ui = 1) {
  const r = 9 * ui;
  for (const h of handles(layer, out, ui)) {
    if (Math.hypot(h.wx - px, h.wy - py) <= r) return h.id;
  }
  return null;
}

const SIGN = { nw: [-1, -1], ne: [1, -1], se: [1, 1], sw: [-1, 1], n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };

/**
 * Starts a transform drag. Returns a function (px, py, mods) -> layer patch.
 * mods: { shift } shift = snap rotation / keep free aspect on corners.
 */
export function beginDrag(layer, out, handle, px, py, snapLines = true, ui = 1) {
  const b0 = box(layer, out);
  const start = { ...layer };
  if (!handle) {
    return (qx, qy) => {
      let cx = b0.cx + (qx - px);
      let cy = b0.cy + (qy - py);
      const guides = [];
      if (snapLines) {
        const s = snap(cx, cy, b0, out, 7 * ui);
        cx = s.cx;
        cy = s.cy;
        guides.push(...s.guides);
      }
      return { patch: { x: cx / out.w, y: cy / out.h }, guides };
    };
  }
  if (handle === 'rot') {
    const a0 = Math.atan2(py - b0.cy, px - b0.cx);
    return (qx, qy, mods = {}) => {
      const a = Math.atan2(qy - b0.cy, qx - b0.cx);
      let deg = start.rot + ((a - a0) * 180) / Math.PI;
      deg = ((((deg + 180) % 360) + 360) % 360) - 180;
      if (mods.shift) deg = Math.round(deg / 15) * 15;
      else if (Math.abs(deg) < 3) deg = 0;
      return { patch: { rot: deg }, guides: [] };
    };
  }
  const [sx, sy] = SIGN[handle];
  // the opposite corner / edge midpoint stays put
  const anchor = toWorld(b0, (-sx * b0.w) / 2, (-sy * b0.h) / 2);
  const frame = { ...b0, cx: anchor.x, cy: anchor.y };
  const free = LAYER_TYPES[layer.type]?.free;
  const corner = sx !== 0 && sy !== 0;
  return (qx, qy, mods = {}) => {
    const p = toLocal(frame, qx, qy);
    let w = b0.w;
    let h = b0.h;
    if (corner && !(free && mods.shift)) {
      // uniform: project the pointer onto the diagonal
      const k = Math.max(0.02, (p.x * sx * b0.w + p.y * sy * b0.h) / (b0.w * b0.w + b0.h * b0.h));
      w = b0.w * k;
      h = b0.h * k;
    } else {
      if (sx !== 0) w = Math.max(8, p.x * sx);
      if (sy !== 0) h = Math.max(8, p.y * sy);
    }
    const c = toWorld(frame, (sx * w) / 2, (sy * h) / 2);
    const patch = { w: w / out.w, h: h / out.h, x: c.x / out.w, y: c.y / out.h };
    if (layer.type === 'text') patch.size = Math.max(8, start.size * (w / b0.w));
    return { patch, guides: [] };
  };
}

/** Snaps a moving box's centre / edges to the frame centre and edges. */
export function snap(cx, cy, b, out, tol) {
  const guides = [];
  const hw = b.w / 2;
  const hh = b.h / 2;
  const xs = [
    [out.w / 2, 0],
    [0, hw],
    [out.w, -hw],
  ];
  const ys = [
    [out.h / 2, 0],
    [0, hh],
    [out.h, -hh],
  ];
  if (!b.rot) {
    for (const [line, off] of xs) {
      if (Math.abs(cx - off - line) <= tol) {
        cx = line + off;
        guides.push({ axis: 'x', at: line });
        break;
      }
    }
    for (const [line, off] of ys) {
      if (Math.abs(cy - off - line) <= tol) {
        cy = line + off;
        guides.push({ axis: 'y', at: line });
        break;
      }
    }
  } else {
    if (Math.abs(cx - out.w / 2) <= tol) {
      cx = out.w / 2;
      guides.push({ axis: 'x', at: cx });
    }
    if (Math.abs(cy - out.h / 2) <= tol) {
      cy = out.h / 2;
      guides.push({ axis: 'y', at: cy });
    }
  }
  return { cx, cy, guides };
}

/** Cover-crop a source of size sw x sh into a box of bw x bh. */
export function coverCrop(sw, sh, bw, bh, zoom = 1, panX = 0, panY = 0) {
  const target = bw / bh;
  let cw = sw;
  let ch = sw / target;
  if (ch > sh) {
    ch = sh;
    cw = sh * target;
  }
  const z = Math.max(1, zoom);
  cw /= z;
  ch /= z;
  const maxX = (sw - cw) / 2;
  const maxY = (sh - ch) / 2;
  return { sx: maxX + panX * maxX, sy: maxY + panY * maxY, sw: cw, sh: ch };
}

/** Fills tokens like {time} / {date} in text layers. */
export function expandText(t, now = new Date()) {
  if (!t.includes('{')) return t;
  const pad = (n) => String(n).padStart(2, '0');
  return t
    .replaceAll('{time}', `${pad(now.getHours())}:${pad(now.getMinutes())}`)
    .replaceAll('{seconds}', `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`)
    .replaceAll('{date}', now.toLocaleDateString());
}
