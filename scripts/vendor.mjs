// Copies runtime assets out of node_modules into src/vendor so the renderer
// can load them over app:// without touching node_modules at runtime.
import { cpSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const out = join(root, 'src', 'vendor');

if (!existsSync(join(nm, '@mediapipe', 'tasks-vision'))) {
  console.log('[vendor] dev deps missing, skipping');
  process.exit(0);
}

mkdirSync(join(out, 'mediapipe', 'wasm'), { recursive: true });
mkdirSync(join(out, 'fonts'), { recursive: true });

const mp = join(nm, '@mediapipe', 'tasks-vision');
cpSync(join(mp, 'vision_bundle.mjs'), join(out, 'mediapipe', 'vision_bundle.mjs'));
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm']) {
  cpSync(join(mp, 'wasm', f), join(out, 'mediapipe', 'wasm', f));
}

const fonts = [
  ['@fontsource-variable/geist', 'geist-latin-wght-normal.woff2', 'geist.woff2'],
  ['@fontsource-variable/geist-mono', 'geist-mono-latin-wght-normal.woff2', 'geist-mono.woff2'],
];
for (const [pkg, file, name] of fonts) {
  const dir = join(nm, pkg, 'files');
  const src = existsSync(join(dir, file)) ? join(dir, file) : join(dir, readdirSync(dir).find((f) => f.includes('latin-wght-normal')));
  cpSync(src, join(out, 'fonts', name));
}
console.log('[vendor] ok');
