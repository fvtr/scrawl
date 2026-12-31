import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeLayer, box, toWorld, hitTest, beginDrag, snap, coverCrop, fillFrame, handleAt, expandText, cloneScene, makeScene } from '../src/layers.js';
import { merge } from '../src/settings.js';

const O = { w: 1280, h: 720 };
const near = (a, b, eps = 0.5) => Math.abs(a - b) <= eps;

test('hit testing follows rotation', () => {
  const l = makeLayer('shape', { x: 0.5, y: 0.5, w: 0.2, h: 0.2 * (1280 / 720), rot: 45 }); // a 256px square
  const b = box(l, O);
  assert.ok(hitTest([l], O, b.cx, b.cy));
  // the unrotated corner is outside a square rotated by 45 degrees
  assert.equal(hitTest([l], O, b.cx + 120, b.cy - 120), null);
  // ...but the rotated tip on the x axis is inside
  assert.ok(hitTest([l], O, b.cx + 170, b.cy));
});

test('hit testing skips ink, hidden and locked layers and prefers the top', () => {
  const a = makeLayer('shape', { name: 'a' });
  const b = makeLayer('shape', { name: 'b' });
  const ink = makeLayer('ink');
  assert.equal(hitTest([a, b, ink], O, 640, 360).name, 'b');
  b.visible = false;
  assert.equal(hitTest([a, b, ink], O, 640, 360).name, 'a');
  a.locked = true;
  assert.equal(hitTest([a, b, ink], O, 640, 360), null);
});

test('corner resize keeps the opposite corner pinned, even rotated', () => {
  const l = makeLayer('image', { x: 0.4, y: 0.5, w: 0.25, h: 0.3, rot: 30 });
  const b0 = box(l, O);
  const anchor = toWorld(b0, -b0.w / 2, -b0.h / 2); // nw stays when dragging se
  const se = toWorld(b0, b0.w / 2, b0.h / 2);
  const drag = beginDrag(l, O, 'se', se.x, se.y);
  const { patch } = drag(se.x + 60, se.y + 40);
  Object.assign(l, patch);
  const b1 = box(l, O);
  const anchor1 = toWorld(b1, -b1.w / 2, -b1.h / 2);
  assert.ok(near(anchor.x, anchor1.x) && near(anchor.y, anchor1.y), `${JSON.stringify(anchor)} vs ${JSON.stringify(anchor1)}`);
  assert.ok(b1.w > b0.w);
  assert.ok(near(b1.w / b1.h, b0.w / b0.h, 0.01), 'images keep their aspect');
});

test('edge resize on free layers changes one side only', () => {
  const l = makeLayer('camera', { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  const b0 = box(l, O);
  const drag = beginDrag(l, O, 'e', b0.cx + b0.w / 2, b0.cy);
  Object.assign(l, drag(b0.cx + b0.w / 2 + 100, b0.cy + 30).patch);
  const b1 = box(l, O);
  assert.ok(near(b1.w, b0.w + 100));
  assert.ok(near(b1.h, b0.h));
  assert.ok(near(b1.cx - b1.w / 2, b0.cx - b0.w / 2), 'left edge stays');
});

test('shift + corner stretches free layers', () => {
  const l = makeLayer('shape', { x: 0.5, y: 0.5, w: 0.2, h: 0.2 });
  const b0 = box(l, O);
  const se = { x: b0.cx + b0.w / 2, y: b0.cy + b0.h / 2 };
  Object.assign(l, beginDrag(l, O, 'se', se.x, se.y)(se.x + 100, se.y, { shift: true }).patch);
  const b1 = box(l, O);
  assert.ok(near(b1.w, b0.w + 100) && near(b1.h, b0.h));
});

test('rotation handle snaps to 15 degrees with shift', () => {
  const l = makeLayer('shape', { x: 0.5, y: 0.5, w: 0.2, h: 0.2 });
  const b = box(l, O);
  const drag = beginDrag(l, O, 'rot', b.cx, b.cy - 100);
  const r = drag(b.cx + 100, b.cy - 95, { shift: true }).patch.rot;
  assert.equal(r % 15, 0);
  assert.ok(r > 30 && r < 60);
});

test('moving snaps to the frame centre', () => {
  const l = makeLayer('shape', { x: 0.3, y: 0.3, w: 0.1, h: 0.1 });
  const b = box(l, O);
  const drag = beginDrag(l, O, null, b.cx, b.cy);
  const { patch, guides } = drag(b.cx + (640 - b.cx) + 4, b.cy + 5);
  assert.equal(patch.x, 0.5);
  assert.ok(guides.some((g) => g.axis === 'x'));
  const s = snap(3, 200, { w: 0, h: 0, rot: 0 }, O, 7);
  assert.equal(s.cx, 0);
});

test('handles are found near their corner', () => {
  const l = makeLayer('image', { x: 0.5, y: 0.5, w: 0.2, h: 0.2 });
  const b = box(l, O);
  assert.equal(handleAt(l, O, b.cx + b.w / 2 + 3, b.cy + b.h / 2 - 2), 'se');
  assert.equal(handleAt(l, O, b.cx, b.cy - b.h / 2 - 28), 'rot');
  assert.equal(handleAt(l, O, b.cx + b.w / 2, b.cy), null, 'images have no edge handles');
});

test('cover crop fills the box without distortion', () => {
  const c = coverCrop(1280, 720, 300, 300);
  assert.ok(near(c.sw, 720) && near(c.sh, 720));
  assert.ok(near(c.sx, 280));
  const z = coverCrop(1280, 720, 1280, 720, 2, 1, 0);
  assert.ok(near(z.sw, 640) && near(z.sx, 640), 'pan to the right edge');
});

test('fill frame covers the output keeping aspect', () => {
  const l = makeLayer('image', { w: 0.2, h: 0.2 });
  fillFrame(l, 1, O);
  assert.equal(l.w, 1);
  assert.ok(near(l.h * 720, 1280));
});

test('text tokens', () => {
  const d = new Date(2026, 9, 18, 9, 5, 7);
  assert.equal(expandText('at {time}', d), 'at 09:05');
  assert.equal(expandText('{seconds}', d), '09:05:07');
  assert.equal(expandText('plain', d), 'plain');
});

test('scenes clone with fresh ids', () => {
  const a = makeScene('main');
  const b = cloneScene(a, 'copy');
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.layers[0].id, b.layers[0].id);
  assert.equal(b.layers.length, a.layers.length);
});

test('settings migrate from 0.1', () => {
  const s = merge({ mirrorOutput: false, color: '#ff0000' });
  assert.equal(s.mirror, false);
  assert.equal(s.color, '#ff0000');
  assert.equal(s.scenes.length, 1);
  assert.deepEqual(s.scenes[0].layers.map((l) => l.type), ['camera', 'ink']);
  assert.equal(s.sceneId, s.scenes[0].id);
  const again = merge(JSON.parse(JSON.stringify(s)));
  assert.equal(again.sceneId, s.sceneId, 'saved scenes survive a reload');
});
