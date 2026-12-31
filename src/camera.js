// Webcam capture. Frames are pulled with MediaStreamTrackProcessor so the
// pipeline keeps running while the window is hidden or minimised (Discord in
// front); a <video> + timer fallback covers runtimes without it.
import { parseRes } from './settings.js';

export async function listCameras() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'videoinput')
      // never offer our own virtual camera as an input (feedback loop)
      .filter((d) => !/scrawl camera/i.test(d.label))
      .map((d, i) => ({ id: d.deviceId, label: d.label || `camera ${i + 1}` }));
  } catch {
    return [];
  }
}

export class Camera {
  constructor() {
    this.stream = null;
    this.track = null;
    this.reader = null;
    this.video = null;
    this.timer = 0;
    this.running = false;
    this.onFrame = null; // (source, tMs) => void
    this.onLost = null; // () => void: unplugged, or taken away by the system
    this.info = { width: 0, height: 0, fps: 0, label: '' };
  }

  async start({ deviceId, resolution, fps }) {
    await this.stop();
    const { w, h } = parseRes(resolution);
    const video = {
      width: { ideal: w },
      height: { ideal: h },
      frameRate: { ideal: fps, max: fps },
    };
    const cams = await listCameras();
    // without this the browser would hand out Scrawl Camera itself
    if (!cams.length) throw new DOMException('no camera', 'NotFoundError');
    if (deviceId && cams.some((c) => c.id === deviceId)) video.deviceId = { exact: deviceId };
    else video.deviceId = { exact: cams[0].id };
    this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    this.track = this.stream.getVideoTracks()[0];
    const track = this.track;
    track.addEventListener('ended', () => {
      if (this.track !== track || !this.running) return;
      this.stop();
      this.onLost?.();
    });
    const st = this.track.getSettings();
    this.info = { width: st.width, height: st.height, fps: st.frameRate, label: this.track.label, deviceId: st.deviceId };
    this.running = true;
    if (typeof MediaStreamTrackProcessor === 'function') this.pumpProcessor();
    else this.pumpVideo(fps);
    return this.info;
  }

  async pumpProcessor() {
    const proc = new MediaStreamTrackProcessor({ track: this.track, maxBufferSize: 1 });
    const reader = proc.readable.getReader();
    this.reader = reader;
    while (this.running) {
      let res;
      try {
        res = await reader.read();
      } catch {
        break;
      }
      if (res.done) break;
      const frame = res.value;
      try {
        this.onFrame?.(frame, performance.now());
      } catch (err) {
        console.error('[camera] frame handler', err);
      } finally {
        frame.close();
      }
    }
  }

  pumpVideo(fps) {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.srcObject = this.stream;
    v.play();
    this.video = v;
    let lastTime = -1;
    this.timer = setInterval(() => {
      if (!this.running || v.readyState < 2 || v.currentTime === lastTime) return;
      lastTime = v.currentTime;
      try {
        this.onFrame?.(v, performance.now());
      } catch (err) {
        console.error('[camera] frame handler', err);
      }
    }, 1000 / Math.max(5, fps));
  }

  async stop() {
    this.running = false;
    clearInterval(this.timer);
    this.timer = 0;
    try {
      await this.reader?.cancel();
    } catch {}
    this.reader = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.track = null;
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
  }
}

/** Frame size of a source handed to onFrame. */
export function sourceSize(src) {
  if ('displayWidth' in src) return { w: src.displayWidth, h: src.displayHeight };
  if ('videoWidth' in src) return { w: src.videoWidth, h: src.videoHeight };
  return { w: src.width, h: src.height };
}
