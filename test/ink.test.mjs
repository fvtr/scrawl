import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ink } from '../src/ink.js';
import { DEFAULTS } from '../src/settings.js';

function stroke(ink, key = 'a', n = 5) {
  ink.begin(key, DEFAULTS);
  for (let i = 0; i < n; i++) ink.add(key, 0.1 + i * 0.05, 0.5, i * 33);
  return ink.end(key);
}

test('undo / redo strokes', () => {
  const ink = new Ink();
  stroke(ink);
  stroke(ink);
  assert.equal(ink.count, 2);
  ink.undo();
  assert.equal(ink.count, 1);
  ink.redo();
  assert.equal(ink.count, 2);
});

test('clear is undoable', () => {
  const ink = new Ink();
  stroke(ink);
  stroke(ink);
  ink.clear();
  assert.equal(ink.count, 0);
  ink.undo();
  assert.equal(ink.count, 2);
  ink.redo();
  assert.equal(ink.count, 0);
});

test('a new stroke drops the redo stack', () => {
  const ink = new Ink();
  stroke(ink);
  ink.undo();
  stroke(ink);
  assert.equal(ink.redo(), false);
});

test('trim removes the curl at the end of a stroke', () => {
  const ink = new Ink();
  ink.begin('a', DEFAULTS);
  for (let i = 0; i < 10; i++) ink.add('a', i * 0.05, 0.5, i * 33);
  ink.trim('a', 6 * 33);
  const s = ink.end('a');
  assert.equal(s.points.length, 7);
});

test('faded strokes are pruned', () => {
  const ink = new Ink();
  const s = stroke(ink);
  s.end = 0;
  ink.pruneFaded(10000, 3000);
  assert.equal(ink.count, 0);
});

test('empty strokes are dropped', () => {
  const ink = new Ink();
  ink.begin('a', DEFAULTS);
  assert.equal(ink.end('a'), null);
  assert.equal(ink.strokes.length, 0);
});

test('undo in the middle of a line takes only that line', () => {
  const ink = new Ink();
  stroke(ink);
  ink.begin('a', DEFAULTS);
  ink.add('a', 0.5, 0.5, 0);
  assert.equal(ink.undo(), true);
  assert.equal(ink.count, 1);
  assert.equal(ink.isDrawing('a'), false);
});

test('clear in the middle of a line takes it too, and undo brings both back', () => {
  const ink = new Ink();
  stroke(ink);
  ink.begin('a', DEFAULTS);
  ink.add('a', 0.5, 0.5, 0);
  assert.equal(ink.clear(), true);
  assert.equal(ink.count, 0);
  assert.equal(ink.isDrawing('a'), true, 'the pen writes on');
  ink.undo();
  assert.equal(ink.count, 2);
});

test('the picture always shows exactly the lines there are, whatever is undone', () => {
  // a canvas that only remembers which lines were drawn on it
  globalThis.OffscreenCanvas = class {
    constructor(width, height) {
      const on = { lines: [], clearRect: () => (on.lines.length = 0), drawImage: (from) => on.lines.push(...from.getContext().lines) };
      Object.assign(this, { width, height, getContext: () => on });
    }
  };
  let drawn = 0;
  class Probe extends Ink {
    drawStroke(ctx, s) {
      drawn++;
      ctx.lines.push(s.id);
    }
  }
  const ink = new Probe();
  let seed = 7;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 4000; i++) {
    const v = r();
    if (v < 0.62) stroke(ink);
    else if (v < 0.86) ink.undo();
    else if (v < 0.99) ink.redo();
    else if (v < 0.993) ink.clear();
    const w = i % 900 === 899 ? 640 : 1280;
    if (i % 3 === 0) assert.deepEqual(ink.render(w, 720, 0, 0).getContext().lines, ink.strokes.map((s) => s.id), `step ${i}`);
  }
  for (let i = 0; i < 500; i++) stroke(ink);
  ink.render(1280, 720, 0, 0);
  drawn = 0;
  ink.undo();
  ink.render(1280, 720, 0, 0);
  assert.ok(drawn <= 41, `one undo drew ${drawn} lines`);
  delete globalThis.OffscreenCanvas;
});
