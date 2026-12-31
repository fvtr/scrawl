// MediaPipe hand landmarker wrapper. Assets are served from app:// so the app
// works offline.
import { FilesetResolver, HandLandmarker } from './vendor/mediapipe/vision_bundle.mjs';

const WASM = new URL('./vendor/mediapipe/wasm', import.meta.url).href;
const MODEL = new URL('../models/hand_landmarker.task', import.meta.url).href;

export class Tracker {
  constructor() {
    this.lm = null;
    this.opts = null;
    this.lastTs = 0;
    this.delegate = null;
    this.failures = 0;
    this.falling = false;
  }

  async init(opts) {
    const fileset = await FilesetResolver.forVisionTasks(WASM);
    const model = new Uint8Array(await (await fetch(MODEL)).arrayBuffer());
    const make = (delegate) =>
      HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: model, delegate },
        runningMode: 'VIDEO',
        numHands: opts.maxHands,
        minHandDetectionConfidence: opts.detectConfidence,
        minHandPresenceConfidence: opts.detectConfidence,
        minTrackingConfidence: opts.trackConfidence,
      });
    try {
      this.lm = await make(opts.delegate);
      this.delegate = opts.delegate;
    } catch (err) {
      if (opts.delegate !== 'GPU') throw err;
      console.warn('[tracker] gpu delegate failed, using cpu', err);
      this.lm = await make('CPU');
      this.delegate = 'CPU';
    }
    this.opts = { ...opts };
  }

  async fallbackToCpu() {
    this.falling = true;
    const opts = { ...this.opts, delegate: 'CPU' };
    try {
      this.lm?.close();
    } catch {}
    this.lm = null;
    try {
      await this.init(opts);
      this.failures = 0;
    } finally {
      this.falling = false;
    }
  }

  async configure(opts) {
    if (!this.lm) return;
    if (opts.delegate !== this.opts.delegate) {
      this.lm.close();
      this.lm = null;
      await this.init(opts);
      return;
    }
    await this.lm.setOptions({
      numHands: opts.maxHands,
      minHandDetectionConfidence: opts.detectConfidence,
      minHandPresenceConfidence: opts.detectConfidence,
      minTrackingConfidence: opts.trackConfidence,
    });
    this.opts = { ...opts };
  }

  /**
   * Camera VideoFrames arrive as I420/NV12. Handing those to MediaPipe
   * directly loses detections on some frames (dark, low contrast scenes), so
   * they go through a plain RGBA canvas first.
   */
  normalize(source) {
    if (typeof VideoFrame === 'undefined' || !(source instanceof VideoFrame)) return source;
    const w = source.displayWidth;
    const h = source.displayHeight;
    if (!this.canvas || this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas = new OffscreenCanvas(w, h);
      this.ctx = this.canvas.getContext('2d', { alpha: false });
    }
    this.ctx.drawImage(source, 0, 0, w, h);
    return this.canvas;
  }

  /** Returns [{ image, world, label }] for a frame (VideoFrame / video / canvas). */
  detect(source, tMs) {
    if (!this.lm) return [];
    // timestamps must strictly increase
    const ts = Math.max(this.lastTs + 1, Math.round(tMs));
    this.lastTs = ts;
    let r;
    try {
      r = this.lm.detectForVideo(this.normalize(source), ts);
    } catch (err) {
      console.error('[tracker] detect failed', err);
      if (++this.failures >= 3 && this.delegate === 'GPU' && !this.falling) this.fallbackToCpu();
      return [];
    }
    return r.landmarks.map((image, i) => ({
      image,
      world: r.worldLandmarks[i],
      label: r.handedness?.[i]?.[0]?.categoryName || 'Hand',
    }));
  }
}
