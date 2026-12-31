// Direct manipulation in the preview: select, move (with snapping), resize
// from handles, rotate, nudge with the keyboard, drop / paste files.
import { beginDrag, handleAt, hitTest, contains, box } from './layers.js';

const CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', rot: 'grab' };

export class Editor {
  /**
   * hooks: scene(), selected(), select(layer|null), changed(layer, final),
   * drop(files, point), remove(layer), duplicate(layer), reorder(layer, dir)
   */
  constructor(el, comp, hooks) {
    this.el = el;
    this.comp = comp;
    this.h = hooks;
    this.drag = null;
    this.guides = [];
    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    el.addEventListener('pointercancel', (e) => this.up(e));
    el.addEventListener('dblclick', (e) => {
      const p = this.point(e);
      const l = hitTest(this.h.scene().layers, this.comp.size, p.x, p.y);
      if (l) this.h.edit?.(l);
    });
    el.addEventListener('dragover', (e) => {
      if ([...(e.dataTransfer?.types || [])].includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        el.classList.add('dropping');
      }
    });
    el.addEventListener('dragleave', () => el.classList.remove('dropping'));
    el.addEventListener('drop', (e) => {
      el.classList.remove('dropping');
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;
      e.preventDefault();
      const p = this.point(e);
      this.h.drop(files, { x: p.x / this.comp.w, y: p.y / this.comp.h });
    });
  }

  /** Canvas pixels per CSS pixel (handles and hit areas stay a constant screen size). */
  get px() {
    const r = this.el.getBoundingClientRect();
    return r.width ? this.comp.w / r.width : 1;
  }

  point(e) {
    const r = this.el.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * this.comp.w, y: ((e.clientY - r.top) / r.height) * this.comp.h };
  }

  down(e) {
    if (e.button !== 0) return;
    // out of the text box, so delete and the arrows mean the layer again
    document.activeElement?.blur?.();
    const p = this.point(e);
    const out = this.comp.size;
    const sel = this.h.selected();
    const px = this.px;
    let target = null;
    let handle = null;
    // the selected layer's handles win, then whatever is on top under the pointer
    if (sel && !sel.locked) {
      handle = handleAt(sel, out, p.x, p.y, px);
      if (handle) target = sel;
    }
    if (!target) {
      target = hitTest(this.h.scene().layers, out, p.x, p.y);
      this.h.select(target);
    }
    if (!target || target.locked) return;
    this.el.setPointerCapture(e.pointerId);
    this.drag = { layer: target, fn: beginDrag(target, out, handle, p.x, p.y, true, px), moved: false, x: p.x, y: p.y };
    e.preventDefault();
  }

  move(e) {
    const p = this.point(e);
    if (this.drag) {
      if (!this.drag.moved && Math.hypot(p.x - this.drag.x, p.y - this.drag.y) < 2 * this.px) return;
      this.drag.moved = true;
      const { patch, guides } = this.drag.fn(p.x, p.y, { shift: e.shiftKey });
      Object.assign(this.drag.layer, patch);
      this.guides = guides;
      this.h.changed(this.drag.layer, false);
      return;
    }
    // hover cursor
    const out = this.comp.size;
    const sel = this.h.selected();
    let cursor = 'default';
    if (sel && !sel.locked) {
      const hd = handleAt(sel, out, p.x, p.y, this.px);
      if (hd) cursor = CURSORS[hd];
      else if (contains(box(sel, out), p.x, p.y)) cursor = 'move';
    }
    if (cursor === 'default' && hitTest(this.h.scene().layers, out, p.x, p.y)) cursor = 'pointer';
    this.el.style.cursor = cursor;
  }

  up(e) {
    if (!this.drag) return;
    try {
      this.el.releasePointerCapture(e.pointerId);
    } catch {}
    if (this.drag.moved) this.h.changed(this.drag.layer, true);
    this.drag = null;
    this.guides = [];
  }

  /** Keyboard editing; returns true when the key was used. */
  key(e) {
    const sel = this.h.selected();
    if (!sel) return false;
    const mod = e.ctrlKey || e.metaKey;
    const step = (e.shiftKey ? 10 : 1) * this.px;
    const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (nudge && !sel.locked) {
      sel.x += nudge[0] / this.comp.w;
      sel.y += nudge[1] / this.comp.h;
      this.h.changed(sel, true);
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !mod) {
      this.h.remove(sel);
      return true;
    }
    if (mod && e.code === 'KeyD') {
      this.h.duplicate(sel);
      return true;
    }
    if (mod && (e.key === ']' || e.key === '[')) {
      this.h.reorder(sel, e.key === ']' ? 1 : -1);
      return true;
    }
    if (e.key === 'Escape') {
      this.h.select(null);
      return true;
    }
    return false;
  }
}
