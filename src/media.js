// Runtime resources behind layers: decoded images (animated GIF / WebP / APNG
// too), looping videos, live sources (screen capture, a second webcam) and
// rendered text. Everything is keyed so scenes can share and swap them.
import { FONTS, expandText } from './layers.js';

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg', 'ico'];
const VIDEO_EXT = ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv'];
const MAX_ANIM_FRAMES = 400;
const MAX_ANIM_EDGE = 720;
const MAX_ANIM_PIXELS = 64e6; // all frames of one animation together: 256 MB
const MAX_IMAGE_EDGE = 2560; // no output is wider than 1920
const SVG_EDGE = 1024;

export function mediaKind(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  if (IMAGE_EXT.includes(ext)) return 'image';
  if (VIDEO_EXT.includes(ext)) return 'video';
  return null;
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp' };

/** createImageBitmap refuses svg files, so they go through an <img>, drawn large enough to stay sharp. */
async function openSvg(blob) {
  const url = URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 512;
    const h = img.naturalHeight || 512;
    const k = SVG_EDGE / Math.max(w, h);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    ctx.getImageData(0, 0, 1, 1); // throws for a file whose pixels may not be read back; the camera needs them
    return { kind: 'image', source: canvas.transferToImageBitmap(), w: canvas.width, h: canvas.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export class MediaStore {
  constructor() {
    this.items = new Map(); // media id -> resource | Promise
    this.live = new Map(); // layer id -> LiveSource
    this.text = new Map(); // layer id -> { key, canvas, w, h }
    this.failed = new Map(); // media id -> error
  }

  url(id) {
    return `app://scrawl/media/${encodeURIComponent(id)}`;
  }

  /** Resolves a media resource (cached). */
  load(id) {
    if (!id) return Promise.resolve(null);
    const have = this.items.get(id);
    if (have) return have instanceof Promise ? have : Promise.resolve(have);
    const p = this.open(id).then(
      (res) => {
        this.items.set(id, res);
        this.failed.delete(id);
        return res;
      },
      (err) => {
        console.error('[media] load failed', id, err);
        this.failed.set(id, String(err?.message || err));
        this.items.delete(id);
        return null;
      },
    );
    this.items.set(id, p);
    return p;
  }

  /** Synchronous: the resource if it is ready (kicks off loading otherwise). */
  get(id) {
    const have = this.items.get(id);
    if (!have) {
      if (id && !this.failed.has(id)) this.load(id);
      return null;
    }
    return have instanceof Promise ? null : have;
  }

  async open(id) {
    const kind = mediaKind(id);
    const res = await fetch(this.url(id));
    if (!res.ok) throw new Error(`missing media ${id}`);
    const blob = await res.blob();
    if (kind === 'video') return openVideo(blob);
    const ext = id.split('.').pop().toLowerCase();
    if (ext === 'svg') return openSvg(blob);
    const anim = await decodeAnimated(await blob.arrayBuffer(), MIME[ext]);
    if (anim) return anim;
    let bitmap = await createImageBitmap(blob);
    const { width: w, height: h } = bitmap;
    const k = MAX_IMAGE_EDGE / Math.max(w, h);
    if (k < 1) {
      const big = bitmap;
      bitmap = await createImageBitmap(big, { resizeWidth: Math.max(1, Math.round(w * k)), resizeHeight: Math.max(1, Math.round(h * k)), resizeQuality: 'high' });
      big.close();
    }
    return { kind: 'image', source: bitmap, w, h };
  }

  /** Drawable + intrinsic size for a layer right now. */
  frame(layer, now) {
    if (layer.type === 'screen' || layer.type === 'webcam') {
      const src = this.live.get(layer.id);
      return src && src.frame ? { source: src.frame, w: src.w, h: src.h } : null;
    }
    const res = this.get(layer.media);
    if (!res) return null;
    if (res.kind === 'image') return res;
    if (res.kind === 'anim') {
      let t = (now * (layer.rate || 1)) % res.total;
      for (const f of res.frames) {
        if (t < f.dur) return { source: f.bitmap, w: res.w, h: res.h };
        t -= f.dur;
      }
      return { source: res.frames[0].bitmap, w: res.w, h: res.h };
    }
    if (res.kind === 'video') {
      const v = res.el;
      res.shownAt = now;
      v.loop = layer.loop !== false;
      if (v.muted !== (layer.muted !== false)) v.muted = layer.muted !== false;
      if (v.playbackRate !== (layer.rate || 1)) v.playbackRate = layer.rate || 1;
      if (layer.paused && !v.paused) v.pause();
      if (!layer.paused && v.paused && !v.ended) v.play().catch(() => {});
      return v.readyState >= 2 ? { source: v, w: v.videoWidth, h: v.videoHeight } : null;
    }
    return null;
  }

  info(id) {
    const res = this.get(id);
    if (!res) return null;
    if (res.kind === 'anim') return { kind: 'anim', w: res.w, h: res.h, frames: res.frames.length };
    if (res.kind === 'video') return { kind: 'video', w: res.el.videoWidth, h: res.el.videoHeight, duration: res.el.duration };
    return { kind: 'image', w: res.w, h: res.h };
  }

  // ---------- live sources ----------

  async startLive(layer) {
    this.stopLive(layer.id);
    let stream;
    if (layer.type === 'screen') {
      if (!layer.sourceId) return null;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: layer.sourceId,
            maxWidth: 1920,
            maxHeight: 1080,
            maxFrameRate: 30,
          },
        },
      });
    } else {
      const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
      if (layer.deviceId) video.deviceId = { exact: layer.deviceId };
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    }
    const src = new LiveSource(stream);
    this.live.set(layer.id, src);
    return src;
  }

  stopLive(layerId) {
    const src = this.live.get(layerId);
    if (src) src.stop();
    this.live.delete(layerId);
  }

  // ---------- text ----------

  /** Rendered text for a layer at output scale k (= outH / 720). */
  textFor(layer, k) {
    const shown = expandText(layer.text || '');
    const key = JSON.stringify([shown, layer.font, layer.size, layer.weight, layer.color, layer.outline, layer.outlineColor, layer.bg, layer.bgOpacity, layer.shadow, layer.align, k]);
    const have = this.text.get(layer.id);
    if (have && have.key === key) return have;
    const out = renderText(layer, shown, k);
    out.key = key;
    this.text.set(layer.id, out);
    return out;
  }

  /** Stops videos nobody sees: hidden, deleted or in another scene. Showing one again plays it on. */
  rest(now) {
    for (const res of this.items.values()) {
      if (res.kind !== 'video') continue;
      res.shownAt ??= now;
      if (!res.el.paused && now - res.shownAt > 500) res.el.pause();
    }
  }

  /** Frees resources no scene uses any more. */
  prune(layers) {
    const media = new Set(layers.map((l) => l.media).filter(Boolean));
    const ids = new Set(layers.map((l) => l.id));
    for (const [id, res] of this.items) {
      if (media.has(id) || res instanceof Promise) continue;
      dispose(res);
      this.items.delete(id);
    }
    for (const id of [...this.live.keys()]) if (!ids.has(id)) this.stopLive(id);
    for (const id of [...this.text.keys()]) if (!ids.has(id)) this.text.delete(id);
  }
}

class LiveSource {
  constructor(stream) {
    this.stream = stream;
    this.track = stream.getVideoTracks()[0];
    this.frame = null;
    this.w = 0;
    this.h = 0;
    this.running = true;
    this.ended = false;
    this.track.addEventListener('ended', () => (this.ended = true));
    this.pump();
  }

  async pump() {
    const reader = new MediaStreamTrackProcessor({ track: this.track, maxBufferSize: 1 }).readable.getReader();
    this.reader = reader;
    while (this.running) {
      let r;
      try {
        r = await reader.read();
      } catch {
        break;
      }
      if (r.done) break;
      if (!this.running) {
        r.value.close();
        break;
      }
      const old = this.frame;
      this.frame = r.value;
      this.w = r.value.displayWidth;
      this.h = r.value.displayHeight;
      old?.close();
    }
  }

  stop() {
    this.running = false;
    try {
      this.reader?.cancel();
    } catch {}
    this.stream.getTracks().forEach((t) => t.stop());
    this.frame?.close();
    this.frame = null;
  }
}

async function openVideo(blob) {
  const el = document.createElement('video');
  el.muted = true;
  el.loop = true;
  el.playsInline = true;
  el.preload = 'auto';
  el.src = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      el.addEventListener('loadeddata', resolve, { once: true });
      el.addEventListener('error', () => reject(new Error(el.error?.message || 'video failed to load')), { once: true });
    });
    if (!el.videoWidth) throw new Error('there is no picture in it');
  } catch (err) {
    URL.revokeObjectURL(el.src);
    throw err;
  }
  el.play().catch(() => {});
  return { kind: 'video', el, w: el.videoWidth, h: el.videoHeight };
}

async function decodeAnimated(buf, type) {
  if (!type || typeof ImageDecoder === 'undefined') return null;
  try {
    if (!(await ImageDecoder.isTypeSupported(type))) return null;
    const dec = new ImageDecoder({ data: buf, type });
    await dec.tracks.ready;
    const track = dec.tracks.selectedTrack;
    if (!track || !track.animated) {
      dec.close();
      return null;
    }
    await dec.completed;
    const count = Math.min(track.frameCount, MAX_ANIM_FRAMES);
    if (count <= 1) {
      dec.close();
      return null;
    }
    const frames = [];
    let w = 0;
    let h = 0;
    for (let i = 0; i < count; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      w = image.displayWidth;
      h = image.displayHeight;
      const scale = Math.min(1, MAX_ANIM_EDGE / Math.max(w, h), Math.sqrt(MAX_ANIM_PIXELS / (count * w * h)));
      const bitmap = await createImageBitmap(image, scale < 1 ? { resizeWidth: Math.max(1, Math.round(w * scale)), resizeHeight: Math.max(1, Math.round(h * scale)), resizeQuality: 'medium' } : {});
      const dur = Math.max(20, (image.duration || 100000) / 1000);
      image.close();
      frames.push({ bitmap, dur });
    }
    dec.close();
    return { kind: 'anim', frames, total: frames.reduce((n, f) => n + f.dur, 0), w, h };
  } catch (err) {
    console.warn('[media] animated decode failed, using first frame', err);
    return null;
  }
}

function dispose(res) {
  if (!res) return;
  if (res.kind === 'image') res.source.close?.();
  if (res.kind === 'anim') res.frames.forEach((f) => f.bitmap.close?.());
  if (res.kind === 'video') {
    res.el.pause();
    URL.revokeObjectURL(res.el.src);
    res.el.removeAttribute('src');
    res.el.load();
  }
}

function hexToRgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function renderText(layer, shown, k) {
  const size = Math.max(6, layer.size * k);
  const font = `${layer.weight || 700} ${size}px ${FONTS[layer.font]?.css || FONTS.geist.css}`;
  const lines = shown.split('\n');
  const probe = new OffscreenCanvas(8, 8).getContext('2d');
  probe.font = font;
  const widths = lines.map((l) => probe.measureText(l || ' ').width);
  const lineH = size * 1.18;
  const pad = layer.bg ? size * 0.38 : size * 0.12;
  const stroke = (layer.outline || 0) * k;
  const shadow = layer.shadow ? size * 0.12 : 0;
  const w = Math.ceil(Math.max(...widths, 1) + pad * 2 + stroke * 2 + shadow * 2);
  const h = Math.ceil(lines.length * lineH + pad * 2 + stroke * 2 + shadow * 2);
  const canvas = new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
  const ctx = canvas.getContext('2d');
  if (layer.bg) {
    ctx.fillStyle = hexToRgba(layer.bg, layer.bgOpacity ?? 0.6);
    ctx.beginPath();
    ctx.roundRect(shadow, shadow, w - shadow * 2, h - shadow * 2, Math.min(size * 0.35, 24 * k));
    ctx.fill();
  }
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const align = layer.align || 'center';
  ctx.textAlign = align;
  const x = align === 'left' ? pad + stroke + shadow : align === 'right' ? w - pad - stroke - shadow : w / 2;
  lines.forEach((line, i) => {
    const y = pad + stroke + shadow + lineH * (i + 0.5);
    if (layer.shadow) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = size * 0.18;
      ctx.shadowOffsetY = size * 0.04;
      ctx.fillStyle = layer.color;
      ctx.fillText(line, x, y);
      ctx.restore();
    }
    if (stroke > 0) {
      ctx.lineWidth = stroke * 2;
      ctx.strokeStyle = layer.outlineColor || '#000';
      ctx.strokeText(line, x, y);
    }
    ctx.fillStyle = layer.color;
    ctx.fillText(line, x, y);
  });
  return { canvas, w, h };
}
