// Renders a scene (a stack of layers) into the output canvas. The preview
// shows that canvas as is. Only the camera picture is mirrored; text and
// images never are. With "flip for discord" the whole frame is flipped on its
// way to the virtual camera, so Discord's own mirror turns it back into what
// the preview shows.
import { LOOKS } from './settings.js';
import { box, coverCrop, handles } from './layers.js';

const REF_H = 720;
const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

export class Compositor {
  constructor(scene, overlay) {
    this.scene = scene;
    this.ctx = scene.getContext('2d', { alpha: false });
    this.overlay = overlay;
    this.octx = overlay.getContext('2d');
    this.out = null;
    this.outCtx = null;
    this.tmp = null;
    this.accent = '#dcec5c';
    this.cam = null; // { layer, crop, vw, vh, b } for the main camera layer
    this.fade = null; // { canvas, start, ms } scene crossfade
  }

  resize(w, h) {
    if (this.scene.width !== w || this.scene.height !== h) {
      this.scene.width = w;
      this.scene.height = h;
      this.overlay.width = w;
      this.overlay.height = h;
    }
  }

  get w() {
    return this.scene.width;
  }
  get h() {
    return this.scene.height;
  }
  get size() {
    return { w: this.scene.width, h: this.scene.height };
  }

  /** Works out how the camera frame lands in the output, for drawing and hand mapping. */
  updateCamera(scene, vw, vh, s) {
    const layer = scene.layers.find((l) => l.type === 'camera') || null;
    const b = layer ? box(layer, this.size) : { cx: this.w / 2, cy: this.h / 2, w: this.w, h: this.h, rot: 0 };
    const px = s.mirror ? -s.panX : s.panX;
    const crop = coverCrop(vw, vh, Math.max(1, b.w), Math.max(1, b.h), s.zoom, px, s.panY);
    this.cam = { layer, crop, vw, vh, b, mirror: s.mirror, frameSpace: s.inkSpace === 'frame' || !layer };
  }

  /** Image-normalised landmark -> output-normalised point. */
  map = (x, y) => {
    const c = this.cam;
    if (!c) return { x, y };
    let u = (x * c.vw - c.crop.sx) / c.crop.sw;
    const v = (y * c.vh - c.crop.sy) / c.crop.sh;
    if (c.mirror) u = 1 - u;
    if (c.frameSpace) return { x: u, y: v };
    const lx = (u - 0.5) * c.b.w;
    const ly = (v - 0.5) * c.b.h;
    const cos = Math.cos(c.b.rot);
    const sin = Math.sin(c.b.rot);
    return { x: (c.b.cx + lx * cos - ly * sin) / this.w, y: (c.b.cy + lx * sin + ly * cos) / this.h };
  };

  startFade(ms) {
    if (!ms) return;
    const c = document.createElement('canvas');
    c.width = this.w;
    c.height = this.h;
    c.getContext('2d').drawImage(this.scene, 0, 0);
    this.fade = { canvas: c, start: performance.now(), ms };
  }

  render(frame, s, scene, ink, view, now, media, seg, drawing) {
    const { ctx, w, h } = this;
    const k = h / REF_H;
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    for (const layer of scene.layers) {
      if (!layer.visible || layer.opacity <= 0) continue;
      if (layer.type === 'ink') {
        ctx.save();
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = layer.blend || 'source-over';
        ctx.drawImage(ink.render(w, h, now, s.fade), 0, 0);
        ink.drawActive(ctx, w, h);
        ctx.restore();
        continue;
      }
      this.drawLayer(layer, frame, s, now, media, seg, k);
    }

    if (s.showCursor) this.drawFeedback(ctx, view);
    if (s.showBadge && drawing) this.drawBadge(ctx);

    if (this.fade) {
      const p = (performance.now() - this.fade.start) / this.fade.ms;
      if (p >= 1) this.fade = null;
      else {
        ctx.save();
        ctx.globalAlpha = 1 - p * p * (3 - 2 * p);
        ctx.drawImage(this.fade.canvas, 0, 0);
        ctx.restore();
      }
    }
  }

  drawLayer(layer, frame, s, now, media, seg, k) {
    const { ctx } = this;
    const b = box(layer, this.size);
    if (b.w < 1 || b.h < 1) return;

    let content = null;
    if (layer.type === 'camera') {
      if (!frame) return;
    } else if (layer.type === 'text') {
      const t = media.textFor(layer, k);
      // the box follows the rendered text
      layer.w = t.w / this.w;
      layer.h = t.h / this.h;
      b.w = t.w;
      b.h = t.h;
      content = { source: t.canvas, w: t.w, h: t.h };
    } else if (layer.type !== 'shape') {
      content = media.frame(layer, now);
      if (!content || !content.w) return;
    }

    ctx.save();
    ctx.translate(b.cx, b.cy);
    if (b.rot) ctx.rotate(b.rot);
    ctx.globalAlpha = layer.opacity;
    ctx.globalCompositeOperation = layer.blend || 'source-over';
    if (layer.radius > 0) {
      ctx.beginPath();
      ctx.roundRect(-b.w / 2, -b.h / 2, b.w, b.h, Math.min(layer.radius * k, b.w / 2, b.h / 2));
      ctx.clip();
    }
    const filter = layer.type === 'camera' ? cameraFilter(s) : layerFilter(layer, k);
    if (layer.type === 'camera') {
      this.drawCamera(layer, frame, s, seg, b, filter);
    } else if (layer.type === 'shape') {
      ctx.fillStyle = layer.color || '#000';
      ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
    } else {
      if (filter) ctx.filter = filter;
      if (layer.flip) ctx.scale(-1, 1);
      if (layer.type === 'text' || layer.type === 'image' || layer.type === 'video') {
        ctx.drawImage(content.source, -b.w / 2, -b.h / 2, b.w, b.h);
      } else {
        // live sources fill their box (cover)
        const c = coverCrop(content.w, content.h, b.w, b.h);
        ctx.drawImage(content.source, c.sx, c.sy, c.sw, c.sh, -b.w / 2, -b.h / 2, b.w, b.h);
      }
    }
    ctx.restore();
  }

  drawCamera(layer, frame, s, seg, b, filter) {
    const { ctx } = this;
    const c = this.cam?.layer === layer ? this.cam.crop : coverCrop(frame.w, frame.h, b.w, b.h, s.zoom, s.mirror ? -s.panX : s.panX, s.panY);
    if (s.mirror) ctx.scale(-1, 1);
    const mode = layer.bg || 'none';
    const cut = (mode === 'remove' || mode === 'blur') && seg?.ready && seg.mask;
    if (!cut) {
      if (filter) ctx.filter = filter;
      ctx.drawImage(frame.source, c.sx, c.sy, c.sw, c.sh, -b.w / 2, -b.h / 2, b.w, b.h);
      ctx.filter = 'none';
    } else {
      const tw = Math.max(1, Math.round(b.w));
      const th = Math.max(1, Math.round(b.h));
      if (!this.tmp || this.tmp.width !== tw || this.tmp.height !== th) {
        this.tmp = new OffscreenCanvas(tw, th);
        this.tctx = this.tmp.getContext('2d');
      }
      const t = this.tctx;
      t.globalCompositeOperation = 'source-over';
      t.clearRect(0, 0, tw, th);
      t.drawImage(frame.source, c.sx, c.sy, c.sw, c.sh, 0, 0, tw, th);
      t.globalCompositeOperation = 'destination-in';
      const m = seg.mask;
      const fx = m.width / frame.w;
      const fy = m.height / frame.h;
      if (layer.bgFeather > 0) t.filter = `blur(${layer.bgFeather * (th / REF_H)}px)`;
      t.drawImage(m, c.sx * fx, c.sy * fy, c.sw * fx, c.sh * fy, 0, 0, tw, th);
      t.filter = 'none';
      t.globalCompositeOperation = 'source-over';
      if (mode === 'blur') {
        // keep the blur inside the camera box
        ctx.beginPath();
        ctx.rect(-b.w / 2, -b.h / 2, b.w, b.h);
        ctx.clip();
        const r = Math.max(1, layer.bgBlur) * (b.h / REF_H);
        ctx.filter = filter ? `${filter} blur(${r}px)` : `blur(${r}px)`;
        // drawn a little oversized so the blur doesn't darken the edges
        const m = r * 2;
        ctx.drawImage(frame.source, c.sx, c.sy, c.sw, c.sh, -b.w / 2 - m, -b.h / 2 - m, b.w + m * 2, b.h + m * 2);
      }
      ctx.filter = filter || 'none';
      ctx.drawImage(this.tmp, -b.w / 2, -b.h / 2, b.w, b.h);
      ctx.filter = 'none';
    }
    if (layer.dim > 0) {
      ctx.globalAlpha *= layer.dim;
      ctx.fillStyle = '#000';
      ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
    }
  }

  /** Preview-only layer: skeleton, selection, guides, missing media. */
  drawOverlay(s, view, detected, ui) {
    const { octx: ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    if (s.showSkeleton && detected.length) {
      ctx.save();
      ctx.lineWidth = Math.max(1.5, 1.5 * ui.px);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      for (const d of detected) {
        const pts = d.image.map((p) => this.map(p.x, p.y));
        ctx.beginPath();
        for (const [a, b] of CONNECTIONS) {
          ctx.moveTo(pts[a].x * w, pts[a].y * h);
          ctx.lineTo(pts[b].x * w, pts[b].y * h);
        }
        ctx.stroke();
        for (const p of pts) {
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, Math.max(2, 2.2 * ui.px), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
    if (!s.showCursor) this.drawFeedback(ctx, view);
    for (const m of ui.missing || []) this.drawMissing(ctx, m, ui.px);
    if (ui.selected) this.drawSelection(ctx, ui.selected, ui.px);
    for (const g of ui.guides || []) {
      ctx.save();
      ctx.strokeStyle = this.accent;
      ctx.lineWidth = ui.px;
      ctx.setLineDash([4 * ui.px, 4 * ui.px]);
      ctx.beginPath();
      if (g.axis === 'x') {
        ctx.moveTo(g.at, 0);
        ctx.lineTo(g.at, h);
      } else {
        ctx.moveTo(0, g.at);
        ctx.lineTo(w, g.at);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  drawSelection(ctx, layer, px) {
    const b = box(layer, this.size);
    ctx.save();
    ctx.translate(b.cx, b.cy);
    ctx.rotate(b.rot);
    ctx.strokeStyle = this.accent;
    ctx.lineWidth = 1.5 * px;
    ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
    ctx.beginPath();
    ctx.moveTo(0, -b.h / 2);
    ctx.lineTo(0, -b.h / 2 - 28 * px);
    ctx.stroke();
    ctx.restore();
    if (layer.locked) return;
    for (const hd of handles(layer, this.size, px)) {
      ctx.beginPath();
      if (hd.id === 'rot') ctx.arc(hd.wx, hd.wy, 5.5 * px, 0, Math.PI * 2);
      else ctx.rect(hd.wx - 4.5 * px, hd.wy - 4.5 * px, 9 * px, 9 * px);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 1.5 * px;
      ctx.strokeStyle = '#1c1c1a';
      ctx.stroke();
    }
  }

  drawMissing(ctx, layer, px) {
    const b = box(layer, this.size);
    ctx.save();
    ctx.translate(b.cx, b.cy);
    ctx.rotate(b.rot);
    ctx.fillStyle = 'rgba(20,20,18,0.55)';
    ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
    ctx.setLineDash([6 * px, 5 * px]);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1.5 * px;
    ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.font = `500 ${13 * px}px "Geist Variable", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(layer.missingLabel || `${layer.name}: not available`, 0, 0, b.w - 12 * px);
    ctx.restore();
  }

  drawFeedback(ctx, view) {
    const { w, h } = this;
    const k = h / REF_H;
    ctx.save();
    for (const c of view.cursors) {
      const x = c.x * w;
      const y = c.y * h;
      ctx.beginPath();
      if (c.mode === 'pen') {
        const r = Math.max(3, (c.size * k) / 2);
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = c.color;
        ctx.fill();
        ctx.lineWidth = 1.5 * k;
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.stroke();
      } else if (c.mode === 'erase') {
        const r = (c.size * k) / 2;
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.lineWidth = 4 * k;
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.stroke();
        ctx.setLineDash([6 * k, 6 * k]);
        ctx.lineWidth = 2 * k;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (c.mode === 'grab') {
        const r = c.holding ? 12 * k : 15 * k;
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.lineWidth = 4.5 * k;
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.stroke();
        ctx.lineWidth = 2.5 * k;
        ctx.strokeStyle = c.holding ? this.accent : '#fff';
        ctx.stroke();
        if (c.holding) {
          ctx.beginPath();
          ctx.arc(x, y, 4 * k, 0, Math.PI * 2);
          ctx.fillStyle = this.accent;
          ctx.fill();
        }
      } else {
        const r = Math.max(7 * k, (c.size * k) / 2 + 5 * k);
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.lineWidth = 4.5 * k;
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.stroke();
        ctx.lineWidth = 2 * k;
        ctx.strokeStyle = c.color;
        ctx.stroke();
      }
    }
    for (const hold of view.holds) {
      const x = hold.x * w;
      const y = hold.y * h;
      const r = 46 * k;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.lineWidth = 7 * k;
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hold.progress);
      ctx.lineWidth = 5 * k;
      ctx.strokeStyle = hold.kind === 'clear' ? '#ff6b6b' : hold.on ? this.accent : '#f2f0ea';
      ctx.stroke();
    }
    ctx.restore();
  }

  /** CPU copy of the output for the virtual camera / snapshots, optionally flipped sideways. */
  composeOutput(flip = false) {
    const { w, h } = this;
    if (!this.out || this.out.width !== w || this.out.height !== h) {
      this.out = document.createElement('canvas');
      this.out.width = w;
      this.out.height = h;
      this.outCtx = this.out.getContext('2d', { willReadFrequently: true, alpha: false });
    }
    if (flip) this.outCtx.setTransform(-1, 0, 0, 1, w, 0);
    this.outCtx.drawImage(this.scene, 0, 0);
    if (flip) this.outCtx.setTransform(1, 0, 0, 1, 0, 0);
    return this.out;
  }

  drawBadge(ctx) {
    const k = this.h / REF_H;
    const x = 18 * k;
    const y = 18 * k;
    const ph = 30 * k;
    ctx.save();
    ctx.font = `600 ${14 * k}px "Geist Variable", system-ui, sans-serif`;
    const label = 'drawing';
    const tw = ctx.measureText(label).width;
    const pw = tw + 40 * k;
    ctx.fillStyle = 'rgba(12,12,12,0.55)';
    ctx.beginPath();
    ctx.roundRect(x, y, pw, ph, ph / 2);
    ctx.fill();
    ctx.fillStyle = this.accent;
    ctx.beginPath();
    ctx.arc(x + 15 * k, y + ph / 2, 4.5 * k, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f2f0ea';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 27 * k, y + ph / 2 + 0.5 * k);
    ctx.restore();
  }
}

function cameraFilter(s) {
  const parts = [];
  if (s.brightness !== 100) parts.push(`brightness(${s.brightness / 100})`);
  if (s.contrast !== 100) parts.push(`contrast(${s.contrast / 100})`);
  if (s.saturation !== 100) parts.push(`saturate(${s.saturation / 100})`);
  const look = LOOKS[s.look]?.filter;
  if (look) parts.push(look);
  return parts.join(' ');
}

function layerFilter(l, k) {
  const parts = [];
  if (l.brightness !== 100) parts.push(`brightness(${l.brightness / 100})`);
  if (l.contrast !== 100) parts.push(`contrast(${l.contrast / 100})`);
  if (l.saturation !== 100) parts.push(`saturate(${l.saturation / 100})`);
  if (l.hue) parts.push(`hue-rotate(${l.hue}deg)`);
  if (l.blur > 0) parts.push(`blur(${l.blur * k}px)`);
  return parts.join(' ');
}
