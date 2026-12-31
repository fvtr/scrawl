// The wooden hand on film.
//
//   node scripts/hand/film.mjs clip OUT.mp4    what its webcam sees, for the self test
//   node scripts/hand/film.mjs hi FOLDER       the app drawing "hi", frame by frame
//   node scripts/hand/film.mjs window OUT.png  the app's window, halfway through
//
// Needs `npm i --no-save playwright` and ffmpeg.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const body = await readFile(join(root, normalize(new URL(req.url, 'http://x').pathname))).catch(() => null);
  res.writeHead(body ? 200 : 404, { 'content-type': TYPES[extname(req.url)] ?? 'application/octet-stream' }).end(body);
}).listen(0, '127.0.0.1');
await new Promise((ok) => server.once('listening', ok));

const [what = 'hi', out = 'test/out/hi', ...more] = process.argv.slice(2);
const option = (name, or) => (more.includes(`--${name}`) ? more[more.indexOf(`--${name}`) + 1] : or);
const fps = 30, [W, H] = option('size', what === 'clip' ? '640x360' : '1280x720').split('x').map(Number);
const settings = JSON.parse(option('settings', '{}'));
if (what === 'window') {
  const { makeLayer, makeScene } = await import('../../src/layers.js');
  const main = makeScene('main', [
    makeLayer('camera'),
    makeLayer('ink'),
    makeLayer('image', { name: 'mug', media: 'mug.svg', x: 0.865, y: 0.19, w: 0.15, h: (0.15 * 1280) / 720, rot: 9 }),
    makeLayer('text', { name: 'name tag', text: 'fvtr  ·  {time}', size: 34, bg: '#111111', bgOpacity: 0.72, x: 0.42, y: 0.9 }),
  ]);
  const brb = makeScene('brb', [makeLayer('shape', { color: '#1c1c1a' }), makeLayer('text', { text: 'be right back', size: 96, y: 0.5 }), makeLayer('ink')]);
  Object.assign(settings, { scenes: [main, brb], sceneId: main.id });
}

const browser = await chromium.launch(process.platform === 'darwin' ? { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: what === 'window' ? 2 : 1 });
page.on('pageerror', (e) => console.error('page:', e.message));
await page.addInitScript((s) => { window.__settings = s; }, settings);
await page.addInitScript({ path: join(root, 'scripts/hand/stage.js') });
// the app keeps media in its own folder; here the sticker lies next to this file
await page.route('**/src/media.js', async (route) => {
  const body = await (await route.fetch()).text();
  await route.fulfill({ contentType: 'text/javascript', body: body.replace('app://scrawl/media/', '/scripts/hand/') });
});
await page.goto(`http://127.0.0.1:${server.address().port}/src/index.html`);
const length = await page.evaluate(async ([what, W, H]) => {
  const { Hand } = await import('/scripts/hand/hand.js');
  const moves = await import('/scripts/hand/moves.js');
  const canvas = new OffscreenCanvas(W, H), hand = new Hand(canvas), move = what === 'clip' ? moves.TEST : moves.HI;
  const jpeg = async (c) => {
    const flat = new OffscreenCanvas(c.width, c.height);
    flat.getContext('2d').drawImage(c, 0, 0);
    const bytes = new Uint8Array(await (await flat.convertToBlob({ type: 'image/jpeg', quality: 0.96 })).arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  window.shoot = async (n) => {
    hand.draw({ ...move.at(n / 30), grain: what === 'clip' ? n : 0 });
    if (what === 'clip') return jpeg(canvas);
    await window.nextFrame(canvas, 1000 / 30);
    return jpeg(document.getElementById('scene'));
  };
  return move.length;
}, [what, W, H]);
if (what !== 'clip') await page.waitForFunction(() => document.getElementById('empty').hidden, null, { timeout: 60000 });

const frames = Math.round(length * fps), from = Number(option('from', 0)), to = Math.min(frames, Number(option('to', what === 'window' ? 246 : frames)));
let ffmpeg = null;
if (what === 'clip') ffmpeg = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(fps), '-i', '-', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
else if (what === 'hi') await mkdir(out, { recursive: true });
for (let n = 0; n < to; n++) {
  const shot = Buffer.from(await page.evaluate((n) => window.shoot(n), n), 'base64');
  if (ffmpeg) ffmpeg.stdin.write(shot);
  else if (what === 'hi' && n >= from) await writeFile(join(out, `${String(n).padStart(4, '0')}.jpg`), shot);
}
if (ffmpeg) await new Promise((ok) => { ffmpeg.on('close', ok); ffmpeg.stdin.end(); });
if (what === 'window') await page.screenshot({ path: out });
console.log(`${to} frames, ${(to / fps).toFixed(1)} s -> ${out}`);
await browser.close();
server.close();
