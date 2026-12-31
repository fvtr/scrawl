// Person segmentation for background blur / removal (MediaPipe selfie
// segmenter). Runs on a small copy of the camera frame; the mask is upscaled
// with smoothing when composited, which also softens the edge.
import { FilesetResolver, ImageSegmenter } from './vendor/mediapipe/vision_bundle.mjs';

const WASM = new URL('./vendor/mediapipe/wasm', import.meta.url).href;
const MODEL = new URL('../models/selfie_segmenter_landscape.tflite', import.meta.url).href;
const INPUT_W = 256;

export class Segmenter {
  constructor() {
    this.seg = null;
    this.loading = null;
    this.input = null;
    this.mask = null; // OffscreenCanvas, alpha = person
    this.prev = null;
    this.lastTs = 0;
    this.failures = 0;
    this.error = null;
  }

  ensure(delegate) {
    if (this.seg || this.loading || this.error) return;
    this.loading = (async () => {
      const fileset = await FilesetResolver.forVisionTasks(WASM);
      const model = new Uint8Array(await (await fetch(MODEL)).arrayBuffer());
      const make = (d) =>
        ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: model, delegate: d },
          runningMode: 'VIDEO',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
      try {
        this.seg = await make(delegate);
      } catch (err) {
        if (delegate !== 'GPU') throw err;
        this.seg = await make('CPU');
      }
    })()
      .catch((err) => {
        console.error('[segmenter] init failed', err);
        this.error = err;
      })
      .finally(() => (this.loading = null));
  }

  get ready() {
    return !!this.seg;
  }

  /** Segments `source` (camera frame) and refreshes this.mask. */
  run(source, vw, vh, tMs) {
    if (!this.seg) return;
    const iw = INPUT_W;
    const ih = Math.max(16, Math.round((INPUT_W * vh) / vw));
    if (!this.input || this.input.width !== iw || this.input.height !== ih) {
      this.input = new OffscreenCanvas(iw, ih);
      this.ictx = this.input.getContext('2d', { willReadFrequently: false });
      this.mask = new OffscreenCanvas(iw, ih);
      this.mctx = this.mask.getContext('2d');
      this.img = this.mctx.createImageData(iw, ih);
      this.prev = new Float32Array(iw * ih);
    }
    this.ictx.drawImage(source, 0, 0, iw, ih);
    const ts = Math.max(this.lastTs + 1, Math.round(tMs));
    this.lastTs = ts;
    let result;
    try {
      result = this.seg.segmentForVideo(this.input, ts);
    } catch (err) {
      if (++this.failures > 5) this.error = err;
      return;
    }
    const m = result.confidenceMasks?.[0];
    if (m) {
      const a = m.getAsFloat32Array();
      const data = this.img.data;
      const prev = this.prev;
      const n = Math.min(a.length, prev.length);
      for (let i = 0; i < n; i++) {
        // temporal smoothing + a soft threshold
        const v = prev[i] * 0.35 + a[i] * 0.65;
        prev[i] = v;
        const t = Math.min(1, Math.max(0, (v - 0.25) / 0.5));
        const j = i * 4;
        data[j] = 255;
        data[j + 1] = 255;
        data[j + 2] = 255;
        data[j + 3] = t * t * (3 - 2 * t) * 255;
      }
      this.mctx.putImageData(this.img, 0, 0);
    }
    result.close();
  }
}
