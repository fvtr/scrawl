// One Euro filter (Casiez et al. 2012): low jitter at rest, low lag when moving.
class LowPass {
  constructor() {
    this.y = null;
  }
  apply(x, a) {
    this.y = this.y === null ? x : a * x + (1 - a) * this.y;
    return this.y;
  }
}

const alpha = (cutoff, dt) => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

export class OneEuro {
  constructor(minCutoff = 1.5, beta = 0.01, dCutoff = 1.0) {
    this.set(minCutoff, beta, dCutoff);
    this.reset();
  }
  set(minCutoff, beta, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }
  reset() {
    this.x = new LowPass();
    this.dx = new LowPass();
    this.last = null;
    this.t = null;
  }
  filter(value, tMs) {
    if (this.t === null) {
      this.t = tMs;
      this.last = value;
      this.dx.apply(0, 1);
      return this.x.apply(value, 1);
    }
    const dt = Math.max(1e-3, (tMs - this.t) / 1000);
    this.t = tMs;
    const d = (value - this.last) / dt;
    this.last = value;
    const ed = this.dx.apply(d, alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(ed);
    return this.x.apply(value, alpha(cutoff, dt));
  }
}

/** 2D point filter driven by a 0..1 "smoothing" amount from settings. */
export class PointFilter {
  constructor(smoothing = 0.5) {
    this.fx = new OneEuro();
    this.fy = new OneEuro();
    this.setSmoothing(smoothing);
  }
  setSmoothing(s) {
    // s=0: twitchy but zero lag, s=1: buttery with a little lag
    const minCutoff = 4.0 * (1 - s) + 0.35 * s;
    const beta = 0.004 + 0.03 * (1 - s);
    this.fx.set(minCutoff, beta);
    this.fy.set(minCutoff, beta);
  }
  reset() {
    this.fx.reset();
    this.fy.reset();
  }
  filter(x, y, t) {
    return { x: this.fx.filter(x, t), y: this.fy.filter(y, t) };
  }
}
