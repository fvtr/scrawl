import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HandClassifier, poseName, isSign, isPoint } from '../src/gestures.js';
import { makeHand, POSES } from './hands.mjs';

const real = JSON.parse(readFileSync(new URL('./fixtures/landmarks.json', import.meta.url)));
const classify = (h) => new HandClassifier().update(h.world, h.image);

test('real photos classify as the sign they show', () => {
  const want = { pointing_up: 'point', victory: 'peace', thumbs_up: 'thumbsup', thumbs_down: 'thumbsdown' };
  for (const [name, pose] of Object.entries(want)) {
    assert.equal(poseName(classify(real[name][0])), pose, name);
  }
});

test('tucked thumbs read as down on the real photos', () => {
  assert.equal(classify(real.pointing_up[0]).fingers.thumb, false);
  assert.equal(classify(real.victory[0]).fingers.thumb, false);
  assert.equal(classify(real.thumbs_up[0]).fingers.thumb, true);
});

test('synthetic hands produce every finger combination', () => {
  for (const [name, up] of Object.entries(POSES)) {
    const opts = name === 'thumbsup' ? { thumbDir: 'up' } : {};
    const c = classify(makeHand(up, opts));
    assert.deepEqual(c.fingers, up, name);
  }
});

test('sign matching', () => {
  const c = (n, o) => classify(makeHand(POSES[n], o));
  assert.ok(isSign(c('rock'), 'rock'));
  assert.ok(isSign(c('loveyou'), 'rock'), 'rock ignores the thumb');
  assert.ok(!isSign(c('rock'), 'loveyou'), 'love-you needs the thumb out');
  assert.ok(isSign(c('peace'), 'peace'));
  assert.ok(isSign(c('shaka'), 'shaka'));
  assert.ok(isSign(c('gun'), 'gun'));
  assert.ok(isSign(c('palm'), 'palm'));
  assert.ok(isSign(c('fist'), 'fist'));
  assert.ok(isSign(c('thumbsup', { thumbDir: 'up' }), 'thumbsup'));
  assert.ok(!isSign(c('thumbsup', { thumbDir: 'up' }), 'fist'), 'a thumbs up is not a fist');
  assert.ok(isPoint(c('point')));
  assert.ok(!isPoint(c('rock')));
});

test('finger states hold steady near the threshold (hysteresis)', () => {
  const cls = new HandClassifier();
  const h = makeHand(POSES.point);
  for (let i = 0; i < 5; i++) assert.equal(cls.update(h.world, h.image).fingers.index, true);
});
