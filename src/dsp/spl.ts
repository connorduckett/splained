export type Weighting = "A" | "C" | "Z";

const F1 = 20.598997, F2 = 107.65265, F3 = 737.86223, F4 = 12194.217;

/** The IEC 61672 weighting curves in dB. */
export function weightingDb(w: Weighting, f: number) {
  if (w === "Z") return 0;
  const f2 = f * f, lp = (F4 * F4) / (f2 + F4 * F4), hp = f2 / (f2 + F1 * F1);
  if (w === "C") return 20 * Math.log10(lp * hp) + 0.062;
  return 20 * Math.log10(lp * hp * (f / Math.hypot(f, F2)) * (f / Math.hypot(f, F3))) + 2.0;
}

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number; z1: number; z2: number };

/** Two real high-pass poles, by bilinear transform (accurate here: both sit far below Nyquist). */
function highpass(p: number, q: number, fs: number): Biquad {
  const k = 2 * fs, wa = k * Math.tan((Math.PI * p) / fs), wb = k * Math.tan((Math.PI * q) / fs);
  const a0 = (k + wa) * (k + wb), g = (k * k) / a0;
  return { b0: g, b1: -2 * g, b2: g, a1: ((wa - k) * (k + wb) + (wb - k) * (k + wa)) / a0, a2: ((k - wa) * (k - wb)) / a0, z1: 0, z2: 0 };
}

/**
 * The double pole at 12.2 kHz. A bilinear transform would read several dB low near 16 kHz, so this
 * matches the analogue magnitude at DC, near 16 kHz and at Nyquist (Vicanek's method). Worst error is
 * about 0.7 dB at 19 kHz; a Class 1 meter is allowed several dB there.
 */
function matchedLowpass(p: number, fs: number): Biquad {
  const mag2 = (f: number) => ((p * p) / (f * f + p * p)) ** 2;
  const e = Math.exp((-2 * Math.PI * p) / fs), a1 = -2 * e, a2 = e * e;
  const A0 = (1 + a1 + a2) ** 2, A1 = (1 - a1 + a2) ** 2, A2 = -4 * a2;
  const f0 = Math.min(20000, fs * 0.34), s = Math.sin((Math.PI * f0) / fs) ** 2, c = 1 - s, x = 4 * s * c;
  const B0 = A0, B1 = A1 * mag2(fs / 2);
  const B2 = (mag2(f0) * (A0 * c + A1 * s + A2 * x) - B0 * c - B1 * s) / x;
  const W = 0.5 * (Math.sqrt(B0) + Math.sqrt(B1));
  const b0 = 0.5 * (W + Math.sqrt(Math.max(0, W * W + B2)));
  return { b0, b1: 0.5 * (Math.sqrt(B0) - Math.sqrt(B1)), b2: -B2 / (4 * b0), a1, a2, z1: 0, z2: 0 };
}

function gainAt(sections: Biquad[], f: number, fs: number) {
  let g = 1;
  const w = (2 * Math.PI * f) / fs, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  for (const q of sections)
    g *= Math.hypot(q.b0 + q.b1 * c1 + q.b2 * c2, q.b1 * s1 + q.b2 * s2) / Math.hypot(1 + q.a1 * c1 + q.a2 * c2, q.a1 * s1 + q.a2 * s2);
  return g;
}

export class WeightingFilter {
  readonly sections: Biquad[] = [];
  constructor(readonly kind: Weighting, readonly fs: number) {
    if (kind === "Z") return;
    this.sections.push(matchedLowpass(F4, fs), highpass(F1, F1, fs));
    if (kind === "A") this.sections.push(highpass(F2, F3, fs));
    const g = 1 / gainAt(this.sections, 1000, fs); // exactly 0 dB at 1 kHz, where it is calibrated
    const q = this.sections[0];
    q.b0 *= g; q.b1 *= g; q.b2 *= g;
  }
  db(f: number) { return 20 * Math.log10(gainAt(this.sections, f, this.fs)); }
  step(x: number) {
    for (const q of this.sections) {
      const y = q.b0 * x + q.z1;
      q.z1 = q.b1 * x - q.a1 * y + q.z2;
      q.z2 = q.b2 * x - q.a2 * y;
      x = y;
    }
    return x;
  }
}

/** dB re full scale, where a full-scale sine reads 0 dBFS (AES17). */
export const dbfs = (meanSquare: number) => 10 * Math.log10(Math.max(meanSquare * 2, 1e-20));

export type WeightedLevels = { fast: number; slow: number; maxFast: number; maxSlow: number; leq: number };
export type SplReading = { A: WeightedLevels; C: WeightedLevels; Z: WeightedLevels; peakC: number; seconds: number };

/** Fast and Slow time weighting, the highest of each, session Leq and peak C, all in dBFS. */
export class SplMeter {
  private filters: WeightingFilter[];
  private fast = [0, 0, 0];
  private slow = [0, 0, 0];
  private maxFast = [0, 0, 0];
  private maxSlow = [0, 0, 0];
  private sum = [0, 0, 0];
  private count = 0;
  private peak = 0;
  private settle: number;
  private kf: number;
  private ks: number;
  constructor(readonly fs: number) {
    this.filters = (["A", "C", "Z"] as const).map((k) => new WeightingFilter(k, fs));
    this.kf = 1 - Math.exp(-1 / (0.125 * fs));
    this.ks = 1 - Math.exp(-1 / fs);
    this.settle = fs * 0.5;
  }
  process(x: Float32Array) {
    for (let i = 0; i < x.length; i++) {
      for (let k = 0; k < 3; k++) {
        const y = this.filters[k].step(x[i]), p = y * y;
        this.fast[k] += (p - this.fast[k]) * this.kf;
        this.slow[k] += (p - this.slow[k]) * this.ks;
        if (this.settle <= 0) {
          this.sum[k] += p;
          if (this.fast[k] > this.maxFast[k]) this.maxFast[k] = this.fast[k];
          if (this.slow[k] > this.maxSlow[k]) this.maxSlow[k] = this.slow[k];
          if (k === 1 && p > this.peak) this.peak = p;
        }
      }
      if (this.settle > 0) this.settle--; else this.count++;
    }
  }
  /** Restarts Leq, max and peak. The live reading carries on. */
  reset() { this.sum = [0, 0, 0]; this.resetMax(); this.count = 0; this.peak = 0; }
  /** Restarts only the highest reading, from wherever the level is now. */
  resetMax(w?: Weighting) { ["A", "C", "Z"].forEach((k, i) => { if (!w || w === k) this.maxFast[i] = this.maxSlow[i] = 0; }); }
  read(): SplReading {
    const at = (k: number): WeightedLevels => ({
      fast: dbfs(this.fast[k]), slow: dbfs(this.slow[k]), maxFast: dbfs(this.maxFast[k]), maxSlow: dbfs(this.maxSlow[k]),
      leq: dbfs(this.count ? this.sum[k] / this.count : 0),
    });
    // Peak is a sample value, not a mean square, so it takes the same reference without a crest factor.
    return { A: at(0), C: at(1), Z: at(2), peakC: 10 * Math.log10(Math.max(this.peak, 1e-20)) + 3.0103, seconds: this.count / this.fs };
  }
}
