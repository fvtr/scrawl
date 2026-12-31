// Builds a settings.json with a demo scene that uses every layer type that
// works without user interaction. Used for screenshots and the Windows e2e.
//   node test/scene-fixture.mjs <out settings.json> [variant]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { makeLayer, makeScene } from '../src/layers.js';

const [, , out = 'test/out/profile/settings.json', variant = 'demo'] = process.argv;
const O = { w: 1280, h: 720 };

let scene;
if (variant === 'e2e') {
  // fixed colours at known spots so the harness can find them in the stream
  scene = makeScene('e2e', [
    makeLayer('shape', { name: 'green bg', color: '#00ff00', w: 1, h: 1 }),
    makeLayer('camera', { bg: 'remove', bgFeather: 0 }),
    makeLayer('image', { name: 'blue', media: 'blue.png', x: 0.88, y: 0.16, w: 0.12, h: (0.12 * 1280) / 720 }),
    makeLayer('image', { name: 'gif', media: 'anim.gif', x: 0.12, y: 0.84, w: 0.18, h: (0.18 * 1280 * 180) / 240 / 720 }),
    makeLayer('video', { name: 'clip', media: 'clip.webm', x: 0.12, y: 0.16, w: 0.2, h: (0.2 * 1280 * 180) / 320 / 720 }),
    makeLayer('video', { name: 'mp4', media: 'clip.mp4', x: 0.88, y: 0.84, w: 0.2, h: (0.2 * 1280 * 180) / 320 / 720 }),
    makeLayer('webcam', { name: 'cam2', deviceId: '', x: 0.62, y: 0.16, w: 0.16, h: 0.18, radius: 0 }),
    makeLayer('screen', { name: 'screen', sourceId: 'auto', x: 0.36, y: 0.16, w: 0.16, h: 0.18 }),
    makeLayer('text', { text: 'SCRAWL', color: '#ff8800', size: 72, shadow: false, x: 0.5, y: 0.9 }),
    makeLayer('ink'),
  ]);
} else {
  scene = makeScene('main', [
    makeLayer('camera', { bg: 'none' }),
    makeLayer('image', { name: 'sticker', media: 'sticker.png', x: 0.86, y: 0.2, w: 0.14, h: (0.14 * 1280) / 720, rot: -8 }),
    makeLayer('image', { name: 'test pattern', media: 'anim.gif', x: 0.15, y: 0.2, w: 0.2, h: (0.2 * 1280 * 180) / 240 / 720, radius: 14 }),
    makeLayer('text', { name: 'name tag', text: 'fvtr  ·  {time}', size: 40, bg: '#111111', bgOpacity: 0.7, x: 0.2, y: 0.88, align: 'left' }),
    makeLayer('ink'),
  ]);
}
const brb = makeScene('brb', [makeLayer('shape', { color: '#1c1c1a' }), makeLayer('text', { text: 'be right back', size: 96, y: 0.5 }), makeLayer('ink')]);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ scenes: variant === 'e2e' ? [scene] : [scene, brb], sceneId: scene.id, onboarded: true }, null, 2));
console.log('wrote', out, scene.layers.map((l) => l.type).join(','));
