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
