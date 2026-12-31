// Stroke model + rendering. Points are stored normalised to the scene (0..1)
// so strokes survive resolution changes; widths are in "px at 720p".

const REF_H = 720;
const RECENT = 40; // lines that undo can take back without drawing all the others again

export const BRUSHES = {
  pen: { label: 'pen' },
  neon: { label: 'neon' },
  marker: { label: 'marker' },
  dotted: { label: 'dots' },
  rainbow: { label: 'rainbow' },
};

let nextId = 1;

export class Ink {
  constructor() {
    this.strokes = []; // committed, in draw order
    this.ops = []; // undo history: {type:'stroke', stroke} | {type:'clear', prev}
    this.redoOps = [];
    this.active = new Map(); // handKey -> stroke being drawn
    this.cache = null; // offscreen canvas with committed strokes
    this.cacheW = 0;
    this.cacheH = 0;
    this.dirty = true;
    this.version = 0;
    this.base = null; // the oldest `baseN` lines, already drawn
    this.baseN = 0;
    this.baseLast = null;
    this.scratch = null;
  }

  begin(key, style, kind = 'pen') {
    const stroke = {
      id: nextId++,
      kind,
      color: style.color,
      size: kind === 'erase' ? style.eraserSize : style.size,
      opacity: style.opacity,
      brush: style.brush,
      outline: style.outline,
      taper: style.taper,
      hue0: style.hue0 ?? 0,
      points: [],
      start: performance.now(),
      end: 0,
    };
    this.active.set(key, stroke);
    return stroke;
  }

  /** Adds a point. `w` is a width factor (speed thinning). */
  add(key, x, y, t, w = 1) {
    const s = this.active.get(key);
    if (!s) return;
    const last = s.points[s.points.length - 1];
    if (last && Math.abs(last.x - x) < 0.0008 && Math.abs(last.y - y) < 0.0008) return;
    s.points.push({ x, y, t, w });
    if (s.kind === 'erase') this.eraseIncrement(s);
  }

  /** Drops trailing points newer than `cutoff` (finger was curling). */
  trim(key, cutoff) {
    const s = this.active.get(key);
    if (!s) return;
    while (s.points.length > 1 && s.points[s.points.length - 1].t > cutoff) s.points.pop();
  }

  end(key) {
    const s = this.active.get(key);
    if (!s) return null;
    this.active.delete(key);
    if (s.points.length === 0) return null;
    s.end = performance.now();
    this.strokes.push(s);
    this.ops.push({ type: 'stroke', stroke: s });
    this.redoOps.length = 0;
    if (s.kind === 'pen' && this.cache) this.drawStroke(this.cacheCtx(), s, this.cacheW, this.cacheH, 1);
    if (this.base && this.baseFits()) this.growBase();
    this.version++;
    return s;
  }

  cancel(key) {
    const s = this.active.get(key);
    this.active.delete(key);
    if (s && s.kind === 'erase') this.dirty = true;
  }

  isDrawing(key) {
    return this.active.has(key);
  }

  undo() {
    // a line that is still being drawn is the last thing you did
    const open = [...this.active.values()].some((s) => s.points.length);
    for (const k of [...this.active.keys()]) this.cancel(k);
    if (open) {
      this.dirty = true;
      this.version++;
      return true;
    }
    const op = this.ops.pop();
    if (!op) return false;
    if (op.type === 'stroke') {
      const i = this.strokes.lastIndexOf(op.stroke);
      if (i >= 0) this.strokes.splice(i, 1);
    } else if (op.type === 'clear') {
      this.strokes = op.prev;
    }
    this.redoOps.push(op);
    this.dirty = true;
    this.version++;
    return true;
  }

  redo() {
    const op = this.redoOps.pop();
    if (!op) return false;
    if (op.type === 'stroke') this.strokes.push(op.stroke);
    else if (op.type === 'clear') this.strokes = [];
    this.ops.push(op);
    this.dirty = true;
    this.version++;
    return true;
  }

  clear() {
    for (const [k, s] of [...this.active]) {
      if (s.kind !== 'pen') {
        this.cancel(k);
        continue;
      }
      // a line in the middle of being drawn goes too, and the pen writes on
      if (s.points.length) this.strokes.push({ ...s, id: nextId++, end: performance.now() });
      s.points = [];
    }
    if (this.strokes.length === 0) return false;
    this.ops.push({ type: 'clear', prev: this.strokes });
    this.redoOps.length = 0;
    this.strokes = [];
    this.dirty = true;
    this.version++;
    return true;
  }

  get count() {
    return this.strokes.filter((s) => s.kind === 'pen').length;
  }

  // ---------- fading ----------

  /** Alpha multiplier for a committed stroke under the fade setting. */
  static fadeAlpha(stroke, now, fadeMs) {
    if (!fadeMs || stroke.kind !== 'pen') return 1;
    const age = now - stroke.end;
    const hold = fadeMs * 0.7;
    if (age <= hold) return 1;
    return Math.max(0, 1 - (age - hold) / (fadeMs - hold));
  }

  /** Removes fully faded strokes. Returns true when something is fading. */
  pruneFaded(now, fadeMs) {
    if (!fadeMs) return false;
    let fading = false;
    const before = this.strokes.length;
    this.strokes = this.strokes.filter((s) => {
      if (s.kind !== 'pen') return true;
      const a = Ink.fadeAlpha(s, now, fadeMs);
      if (a < 1) fading = true;
      return a > 0;
    });
    // erasers only matter while there is older ink under them
    while (this.strokes.length && this.strokes[0].kind === 'erase') this.strokes.shift();
    if (this.strokes.length !== before) {
      this.ops = this.ops.filter((op) => op.type !== 'stroke' || this.strokes.includes(op.stroke));
      this.version++;
    }
    return fading;
  }

  // ---------- rendering ----------

  cacheCtx() {
    return this.cache.getContext('2d');
  }

  ensureCache(w, h) {
    if (!this.cache || this.cacheW !== w || this.cacheH !== h) {
      this.cache = new OffscreenCanvas(w, h);
      this.cacheW = w;
      this.cacheH = h;
      this.dirty = true;
    }
  }

  /** Re-renders committed strokes into the cache when needed. */
  render(w, h, now, fadeMs) {
    this.ensureCache(w, h);
    const fading = this.pruneFaded(now, fadeMs);
    if (!this.dirty && !fading) return this.cache;
    const ctx = this.cacheCtx();
    ctx.clearRect(0, 0, w, h);
    let from = 0;
    if (fadeMs > 0) this.base = null;
    else if (this.strokes.length > RECENT) {
      if (!this.base || !this.baseFits()) {
        this.base = new OffscreenCanvas(w, h);
        this.baseN = 0;
      }
      this.growBase();
      from = this.baseN;
      ctx.drawImage(this.base, 0, 0);
    }
    for (const s of this.strokes.slice(from)) this.drawStroke(ctx, s, w, h, Ink.fadeAlpha(s, now, fadeMs));
    for (const s of this.active.values()) if (s.kind === 'erase') this.drawStroke(ctx, s, w, h, 1);
    this.dirty = false;
    return this.cache;
  }

  /** Are the lines in `base` still the first ones, in this size? */
  baseFits() {
    return this.base.width === this.cacheW && this.base.height === this.cacheH && this.baseN > 0 && this.strokes[this.baseN - 1] === this.baseLast;
  }

  growBase() {
    const ctx = this.base.getContext('2d');
    while (this.strokes.length - this.baseN > RECENT) this.drawStroke(ctx, this.strokes[this.baseN++], this.cacheW, this.cacheH, 1);
    this.baseLast = this.strokes[this.baseN - 1];
  }

  /**
   * Paints a line somewhere else first and puts it down in one piece: pieces
   * that overlap would show as beads when they are half transparent, and each
   * would cost its own glow.
   */
  inOnePiece(ctx, w, h, s, reach, alpha, glow, paint) {
    if (this.scratch?.width !== w || this.scratch.height !== h) this.scratch = new OffscreenCanvas(w, h);
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of s.points) {
      x0 = Math.min(x0, p.x * w);
      y0 = Math.min(y0, p.y * h);
      x1 = Math.max(x1, p.x * w);
      y1 = Math.max(y1, p.y * h);
    }
    x0 = Math.max(0, Math.floor(x0 - reach));
    y0 = Math.max(0, Math.floor(y0 - reach));
    const bw = Math.min(w, Math.ceil(x1 + reach)) - x0;
    const bh = Math.min(h, Math.ceil(y1 + reach)) - y0;
    if (bw <= 0 || bh <= 0) return;
    const sc = this.scratch.getContext('2d');
    sc.save();
    sc.clearRect(x0, y0, bw, bh);
    sc.lineCap = 'round';
    sc.lineJoin = 'round';
    paint(sc);
    sc.restore();
    ctx.globalAlpha = alpha;
    if (glow) {
      ctx.shadowColor = s.color;
      ctx.shadowBlur = glow;
      ctx.drawImage(this.scratch, x0, y0, bw, bh, x0, y0, bw, bh);
    }
    ctx.drawImage(this.scratch, x0, y0, bw, bh, x0, y0, bw, bh);
    ctx.shadowBlur = 0;
  }

  /** Applies the newest eraser segment straight onto the cache. */
  eraseIncrement(s) {
    if (!this.cache) return;
    const n = s.points.length;
    const sub = { ...s, points: s.points.slice(Math.max(0, n - 2)) };
    this.drawStroke(this.cacheCtx(), sub, this.cacheW, this.cacheH, 1);
  }

  drawActive(ctx, w, h) {
    for (const s of this.active.values()) if (s.kind === 'pen') this.drawStroke(ctx, s, w, h, 1);
  }

  drawStroke(ctx, s, w, h, fade) {
    const pts = s.points;
    if (!pts.length || fade <= 0) return;
    const k = h / REF_H;
    const width = Math.max(1, s.size * k);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (s.kind === 'erase') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = '#000';
      ctx.fillStyle = '#000';
      ctx.lineWidth = width;
      pathUniform(ctx, pts, w, h);
      ctx.restore();
      return;
    }

    const alpha = s.opacity * fade;
    const variable = s.taper && (s.brush === 'pen' || s.brush === 'rainbow' || s.brush === 'neon');

    if (s.outline && s.brush !== 'neon') {
      ctx.globalAlpha = alpha * 0.55;
      ctx.strokeStyle = '#000';
      if (variable) {
        this.inOnePiece(ctx, w, h, s, width + 5 * k, alpha * 0.55, 0, (c) => {
          c.strokeStyle = '#000';
          segments(c, pts, w, h, (p) => width * p.w + 5 * k, null);
        });
      } else {
        ctx.lineWidth = (s.brush === 'marker' ? width * 1.7 : width) + 5 * k;
        pathUniform(ctx, pts, w, h);
      }
    }

    switch (s.brush) {
      case 'neon': {
        const line = (c, part) => {
          if (variable) return segments(c, pts, w, h, (p) => width * p.w * part, null);
          c.lineWidth = width * part;
          pathUniform(c, pts, w, h);
        };
        this.inOnePiece(ctx, w, h, s, width * 1.3, alpha, Math.max(6, width * 1.6), (c) => {
          c.strokeStyle = s.color;
          line(c, 1);
          c.strokeStyle = 'rgb(255 255 255 / 0.85)';
          line(c, 0.38);
        });
        break;
      }
      case 'marker': {
        ctx.globalAlpha = alpha * 0.62;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = width * 1.7;
        ctx.lineCap = 'square';
        pathUniform(ctx, pts, w, h);
        break;
      }
      case 'dotted': {
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = width;
        ctx.setLineDash([0.01, width * 2.1]);
        pathUniform(ctx, pts, w, h);
        break;
      }
      case 'rainbow': {
        const paint = (c) => {
          let d = 0;
          segments(c, pts, w, h, (p) => (variable ? width * p.w : width), (p, prev) => {
            if (prev) d += Math.hypot((p.x - prev.x) * w, (p.y - prev.y) * h) / k;
            return `hsl(${(s.hue0 + d * 0.6) % 360} 95% 60%)`;
          });
        };
        if (alpha < 1) this.inOnePiece(ctx, w, h, s, width * 1.3, alpha, 0, paint);
        else paint(ctx);
        break;
      }
      default: {
        const paint = (c) => {
          c.strokeStyle = s.color;
          segments(c, pts, w, h, (p) => width * p.w, null);
        };
        if (variable && alpha < 1) this.inOnePiece(ctx, w, h, s, width * 1.3, alpha, 0, paint);
        else if (variable) paint(ctx);
        else {
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = s.color;
          ctx.lineWidth = width;
          pathUniform(ctx, pts, w, h);
        }
      }
    }
    ctx.restore();
  }
}

/** One smooth path through the points (quadratic curves via midpoints). */
function pathUniform(ctx, pts, w, h) {
  ctx.beginPath();
  if (pts.length === 1) {
    const p = pts[0];
    ctx.moveTo(p.x * w, p.y * h);
    ctx.lineTo(p.x * w + 0.01, p.y * h);
    ctx.stroke();
    return;
  }
  ctx.moveTo(pts[0].x * w, pts[0].y * h);
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const n = pts[i + 1];
    ctx.quadraticCurveTo(p.x * w, p.y * h, ((p.x + n.x) / 2) * w, ((p.y + n.y) / 2) * h);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x * w, last.y * h);
  ctx.stroke();
}

/** Per-segment drawing for variable width / colour. */
function segments(ctx, pts, w, h, widthOf, colorOf) {
  if (pts.length === 1) {
    const p = pts[0];
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, widthOf(p) / 2, 0, Math.PI * 2);
    if (colorOf) ctx.fillStyle = colorOf(p, null);
    else ctx.fillStyle = ctx.strokeStyle;
    ctx.fill();
    return;
  }
  let prevMid = { x: pts[0].x, y: pts[0].y };
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    const n = pts[i + 1];
    const mid = n ? { x: (p.x + n.x) / 2, y: (p.y + n.y) / 2 } : p;
    ctx.beginPath();
    ctx.moveTo(prevMid.x * w, prevMid.y * h);
    if (n) ctx.quadraticCurveTo(p.x * w, p.y * h, mid.x * w, mid.y * h);
    else ctx.lineTo(p.x * w, p.y * h);
    ctx.lineWidth = Math.max(1, widthOf(p));
    if (colorOf) ctx.strokeStyle = colorOf(p, pts[i - 1]);
    ctx.stroke();
    prevMid = mid;
  }
}
