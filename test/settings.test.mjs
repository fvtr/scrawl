import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merge, DEFAULTS } from '../src/settings.js';

test('a settings file full of nonsense still gives a working scrawl', () => {
  for (const bad of [null, 7, 'x', [], { scenes: 5 }, { scenes: [null, {}, { layers: 3 }] }]) {
    const s = merge(bad);
    assert.equal(s.toggleSign, DEFAULTS.toggleSign);
    assert.equal(s.scenes.length, 1);
    assert.equal(s.sceneId, s.scenes[0].id);
  }
  const s = merge({ size: -4, color: 'red;', vcamResolution: '9x9', fps: 'many', toggleSign: 'toString', holdMs: 1e9, mirror: 'no' });
  for (const k of ['size', 'color', 'vcamResolution', 'fps', 'toggleSign', 'holdMs', 'mirror']) assert.equal(s[k], DEFAULTS[k], k);
});

test('good settings come through as they were saved', () => {
  const s = merge({ size: 12, color: '#00ff88', toggleSign: 'peace', mirror: false, vcamFps: 24 });
  assert.deepEqual([s.size, s.color, s.toggleSign, s.mirror, s.vcamFps], [12, '#00ff88', 'peace', false, 24]);
});

test('damaged layers are repaired or left out, and no two share an id', () => {
  const layer = { id: 'a', type: 'text', text: 'hi', w: 0, x: 'left' };
  const s = merge({ scenes: [{ id: 's', name: 4, layers: [layer, layer, { type: 'constructor' }, null, { type: 'ink' }] }] });
  const { name, layers } = s.scenes[0];
  assert.equal(name, 'scene');
  assert.deepEqual(layers.map((l) => l.type), ['text', 'text', 'ink']);
  assert.equal(new Set(layers.map((l) => l.id)).size, 3);
  assert.ok(layers[0].w > 0 && typeof layers[0].x === 'number');
  assert.equal(layers[0].text, 'hi');
});
