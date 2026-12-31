import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/engine.js';
import { Ink } from '../src/ink.js';
import { DEFAULTS } from '../src/settings.js';
import { makeHand, POSES } from './hands.mjs';

const map = (x, y) => ({ x, y });
const FRAME = 33;

function pinchHand(at) {
  const h = makeHand(POSES.point, { at });
  // thumb tip onto the index tip
  h.world[4] = { ...h.world[8], x: h.world[8].x - 0.004 };
  h.image[4] = { ...h.image[8], x: h.image[8].x - 0.004 };
  return h;
}

function rig(over = {}, grab) {
  const ink = new Ink();
  const events = { toggles: [], clears: 0 };
  const engine = new Engine({ ...DEFAULTS, ...over }, ink, {
    onToggle: (on) => events.toggles.push(on),
    onClear: () => events.clears++,
    grab,
  });
  let t = 1000;
  const play = (pose, ms, opts = {}) => {
    const n = Math.round(ms / FRAME);
    let view;
    for (let i = 0; i < n; i++) {
      const at = opts.move ? [0.3 + (0.4 * i) / n, 0.5] : [0.5, 0.5];
      const frames = pose === 'pinch' ? [pinchHand(at)] : pose ? [makeHand(POSES[pose], { at, thumbDir: opts.thumbDir })] : [];
      view = engine.update(frames, t, map);
      t += FRAME;
    }
    return view;
  };
  return { ink, engine, events, play };
}

test('holding the toggle sign turns drawing on once', () => {
  const { engine, events, play } = rig();
  play('rock', 300);
  assert.equal(engine.drawing, false, 'not before the hold time');
  play('rock', 400);
  assert.equal(engine.drawing, true);
  play('rock', 1500);
  assert.deepEqual(events.toggles, [true], 'keeping the sign up does not re-toggle');
});

test('pointing draws one stroke, any other pose lifts the pen', () => {
  const { ink, play } = rig();
  play('rock', 700);
  play(null, 300);
  play('point', 1000, { move: true });
  assert.equal(ink.strokes.length, 0, 'still drawing');
  play('fist', 300);
  assert.equal(ink.strokes.length, 1);
  assert.ok(ink.strokes[0].points.length > 20, `points: ${ink.strokes[0].points.length}`);
  const xs = ink.strokes[0].points.map((p) => p.x);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 0.25, 'stroke follows the finger');
});

test('nothing is drawn while drawing mode is off', () => {
  const { ink, play } = rig();
  play('point', 1000, { move: true });
  play('fist', 200);
  assert.equal(ink.strokes.length, 0);
});

test('toggle sign while drawing stops drawing and lifts the pen', () => {
  const { ink, engine, play } = rig();
  play('rock', 700);
  play(null, 300);
  play('point', 600, { move: true });
  play('rock', 700);
  assert.equal(engine.drawing, false);
  assert.equal(ink.strokes.length, 1);
  assert.equal(ink.active.size, 0);
});

test('open palm erases', () => {
  const { ink, play } = rig();
  play('rock', 700);
  play(null, 300);
  play('point', 600, { move: true });
  play('palm', 500, { move: true });
  play('fist', 200);
  assert.deepEqual(ink.strokes.map((s) => s.kind), ['pen', 'erase']);
});

test('losing the hand ends the stroke', () => {
  const { ink, play } = rig();
  play('rock', 700);
  play(null, 300);
  play('point', 500, { move: true });
  play(null, 400);
  assert.equal(ink.strokes.length, 1);
});

test('clear sign wipes the canvas, undo brings it back', () => {
  const { ink, events, play } = rig({ clearSign: 'fist', clearHoldMs: 800 });
  play('rock', 700);
  play(null, 300);
  play('point', 600, { move: true });
  play('fist', 1200);
  assert.equal(events.clears, 1);
  assert.equal(ink.strokes.length, 0);
  ink.undo();
  assert.equal(ink.strokes.length, 1);
});

test('pinch mode draws while pinching only', () => {
  const { ink, engine, play } = rig({ penTrigger: 'pinch' });
  play('rock', 700);
  assert.equal(engine.drawing, true);
  play('point', 800, { move: true });
  play('fist', 200);
  assert.equal(ink.strokes.length, 0, 'pointing is not a pinch');
});

test('left/right hand filter', () => {
  // label 'Right' from mediapipe means the user's left hand on a raw image
  const { engine, play } = rig({ hand: 'right' });
  play('rock', 900);
  assert.equal(engine.drawing, false);
  const b = rig({ hand: 'left' });
  b.play('rock', 900);
  assert.equal(b.engine.drawing, true);
});

test('pinch grabs and moves a sticker while drawing', () => {
  const calls = { begin: 0, moves: [], end: 0 };
  const grab = {
    begin: () => (calls.begin++, true),
    move: (_k, x, y) => calls.moves.push([x, y]),
    end: () => calls.end++,
  };
  const { ink, play } = rig({}, grab);
  play('rock', 700);
  play(null, 300);
  play('pinch', 800, { move: true });
  play(null, 400);
  assert.equal(calls.begin, 1);
  assert.ok(calls.moves.length > 10);
  assert.ok(calls.moves.at(-1)[0] > calls.moves[0][0], 'follows the hand');
  assert.equal(calls.end, 1);
  assert.equal(ink.strokes.length, 0, 'grabbing does not draw');
});

test('pinch over nothing just hovers', () => {
  const grab = { begin: () => false, move: () => assert.fail('no move without a target'), end: () => assert.fail('no end without a target') };
  const { ink, play } = rig({}, grab);
  play('rock', 700);
  play(null, 300);
  play('pinch', 600, { move: true });
  play('fist', 200);
  assert.equal(ink.strokes.length, 0);
});

test('a hand that changes its left / right label keeps its line and its sign', () => {
  const { ink, engine } = rig();
  let t = 1000;
  const frames = (pose, n, move = 0) => {
    for (let i = 0; i < n; i++, t += FRAME) {
      const h = makeHand(POSES[pose], { at: [0.4 + move * i, 0.5] });
      engine.update([{ ...h, label: i % 4 < 2 ? 'Left' : 'Right' }], t, map);
    }
  };
  frames('rock', 20);
  assert.equal(engine.drawing, true);
  frames('fist', 6);
  frames('point', 30, 0.01);
  frames('fist', 6);
  assert.equal(ink.strokes.length, 1);
});

test('two hands with the same label draw two lines and never swap', () => {
  const { ink, engine } = rig({ maxHands: 2 });
  engine.setDrawing(true, 0);
  for (let i = 0; i < 30; i++) {
    const a = makeHand(POSES.point, { at: [0.2 + i * 0.004, 0.5] });
    const b = makeHand(POSES.point, { at: [0.8 - i * 0.004, 0.5] });
    const both = [{ ...a, label: 'Left' }, { ...b, label: 'Left' }];
    engine.update(i % 3 ? both : both.reverse(), 1000 + i * FRAME, map);
  }
  engine.setDrawing(false, 3000);
  assert.equal(ink.strokes.length, 2);
  for (const s of ink.strokes) {
    const xs = s.points.map((p) => p.x);
    assert.ok(Math.max(...xs) - Math.min(...xs) < 0.2, 'each line stays with its hand');
  }
});

test('a hand that is open for one moment wipes nothing', () => {
  const { ink, play } = rig();
  play('rock', 700);
  play('fist', 200);
  play('palm', 100);
  play('fist', 200);
  assert.equal(ink.strokes.length, 0);
  play('palm', 300);
  play('fist', 200);
  assert.equal(ink.strokes[0]?.kind, 'erase');
});
