import { fftOf, fftPair, hann } from "./fft.ts";
import type { History } from "./history.ts";

/** Points per octave on the response graph. */
export const TF_PER_OCT = 48;
export const tfFreqs = Float64Array.from({ length: Math.floor(TF_PER_OCT * Math.log2(1000)) + 1 }, (_, i) => 20 * 2 ** (i / TF_PER_OCT));

type DelayAt = (micSample: number) => number;

/**
 * One dual-channel FFT measurement: the averaged cross-spectrum of what was sent (ref) and what came
 * back (mic). ref is read `delay` samples earlier; the fractional part is applied as a phase ramp.
 */
class Analyzer {
  readonly bins: number;
  readonly hop: number;
  sxx: Float64Array; syy: Float64Array; re: Float64Array; im: Float64Array;
  private a: Float64Array; private b: Float64Array;
  private xr: Float64Array; private xi: Float64Array; private yr: Float64Array; private yi: Float64Array;
  private pos = -1;
  count = 0;
  constructor(readonly fs: number, readonly n: number) {
    this.bins = n / 2 + 1; this.hop = n / 4;
    const z = () => new Float64Array(this.bins);
    this.sxx = z(); this.syy = z(); this.re = z(); this.im = z();
    this.xr = z(); this.xi = z(); this.yr = z(); this.yi = z();
    this.a = new Float64Array(n); this.b = new Float64Array(n);
  }
  reset() { this.count = 0; }
  process(ref: History, mic: History, base: number, delayAt: DelayAt, seconds: number, onBlock?: (re: Float64Array, im: Float64Array, at: number) => void) {
    const { n, hop, bins, xr, xi, yr, yi } = this;
    if (this.pos < 0 || !mic.has(this.pos, 1)) this.pos = Math.max(0, mic.total - n);
    while (mic.has(this.pos, n)) {
      const at = this.pos, delay = delayAt(at + n / 2), whole = Math.floor(delay), frac = delay - whole;
      const rp = at - base - whole;
      if (rp + n > ref.total) return; // the reference hasn't arrived yet
      this.pos += hop;
      if (!ref.has(rp, n)) continue;
      ref.copy(rp, this.a, hann(n));
      mic.copy(at, this.b, hann(n));
      fftPair(this.a, this.b, xr, xi, yr, yi);
      // A true mean until the averaging time is filled, then exponential.
      this.count++;
      const k = Math.max(1 / this.count, seconds === Infinity ? 0 : 1 - Math.exp(-hop / (seconds * this.fs)));
      const w = (2 * Math.PI * frac) / n;
      for (let i = 0; i < bins; i++) {
        const c = Math.cos(w * i), s = Math.sin(w * i);
        const cr = xr[i] * yr[i] + xi[i] * yi[i], ci = xr[i] * yi[i] - xi[i] * yr[i];
        const pr = cr * c - ci * s, pi = ci * c + cr * s;
        this.sxx[i] += (xr[i] ** 2 + xi[i] ** 2 - this.sxx[i]) * k;
        this.syy[i] += (yr[i] ** 2 + yi[i] ** 2 - this.syy[i]) * k;
        this.re[i] += (pr - this.re[i]) * k;
        this.im[i] += (pi - this.im[i]) * k;
        xr[i] = pr; xi[i] = pi; // hand this block's cross-spectrum to the tracker
      }
      onBlock?.(xr, xi, at + n / 2);
    }
  }
}

export type TfResult = { mag: Float32Array; phase: Float32Array; coh: Float32Array };

/**
 * Which FFT covers which range. Long windows resolve the lows; short ones keep late room reflections
 * out of the highs, much as the ear does.
 */
const AUTO = [{ n: 32768, to: 200 }, { n: 8192, to: 1600 }, { n: 2048, to: Infinity }];

export class Transfer {
  private parts: { an: Analyzer; to: number }[];
  private origin = 0;
  private d0 = 0;
  private rate = 0; // samples of drift per sample
  private short: { re: Float64Array; im: Float64Array };
  private tracker: Analyzer;
  constructor(readonly fs: number, size: number | "auto", public seconds: number, readonly track: boolean) {
    const scale = fs > 60000 ? 2 : 1;
    this.parts = (size === "auto" ? AUTO : [{ n: size, to: Infinity }]).map((p) => ({ an: new Analyzer(fs, p.n * scale), to: p.to }));
    this.tracker = (this.parts.find((p) => p.an.n === 8192 * scale) ?? this.parts[0]).an;
    this.short = { re: new Float64Array(this.tracker.bins), im: new Float64Array(this.tracker.bins) };
  }
  private delayAt = (m: number) => this.d0 + this.rate * (m - this.origin);
  get delay() { return this.d0; }
  get driftPpm() { return this.rate * 1e6; }
  setDelay(samples: number, at = this.origin) {
    this.d0 = samples; this.origin = at;
    this.short.re.fill(0); this.short.im.fill(0);
    this.reset();
  }
  reset() { for (const p of this.parts) p.an.reset(); }
  process(ref: History, mic: History, base: number) {
    // The tracker goes first so the others use its newest delay estimate.
    this.tracker.process(ref, mic, base, this.delayAt, this.seconds, this.track ? this.onBlock : undefined);
    for (const p of this.parts) if (p.an !== this.tracker) p.an.process(ref, mic, base, this.delayAt, this.seconds);
  }
  /** Follows the slow slide between two devices that don't share a clock. */
  private onBlock = (re: Float64Array, im: Float64Array, at: number) => {
    const s = this.short;
    for (let i = 0; i < re.length; i++) { s.re[i] = s.re[i] * 0.7 + re[i]; s.im[i] = s.im[i] * 0.7 + im[i]; }
    const hit = peakLag(s.re, s.im, this.tracker.n, -96, 96);
    if (hit.strength < 10) return; // nothing coherent to follow: hold course
    const now = this.delayAt(at), kp = 0.07, ki = (kp * kp) / 4;
    this.d0 = now + kp * hit.lag;
    this.origin = at;
    this.rate = Math.max(-5e-4, Math.min(5e-4, this.rate + (ki * hit.lag) / this.tracker.hop));
  };
  get ready() { return this.parts.every((p) => p.an.count >= 6); }
  /** Response in dB, phase in degrees and coherence 0..1 at tfFreqs, smoothed over 1/smooth octave (0 = none). */
  read(smooth: number): TfResult {
    const n = tfFreqs.length, out = { mag: new Float32Array(n).fill(NaN), phase: new Float32Array(n).fill(NaN), coh: new Float32Array(n) };
    let from = 0;
    for (const { an, to } of this.parts) {
      if (an.count < 6) { while (from < n && tfFreqs[from] < to) from++; continue; }
      const { bins, sxx, syy, re, im } = an, hz = an.fs / an.n;
      // Running totals make every smoothing width the same cost.
      const P = new Float64Array(bins + 1), R = new Float64Array(bins + 1), I = new Float64Array(bins + 1), C = new Float64Array(bins + 1);
      for (let k = 0; k < bins; k++) {
        const x = sxx[k] + 1e-30, hr = re[k] / x, hi = im[k] / x, m2 = hr * hr + hi * hi;
        P[k + 1] = P[k] + m2; R[k + 1] = R[k] + hr; I[k + 1] = I[k] + hi;
        C[k + 1] = C[k] + Math.min(1, (m2 * x) / (syy[k] + 1e-30));
      }
      const upTo = (T: Float64Array, x: number) => { const k = Math.floor(x); return T[k] + (T[k + 1] - T[k]) * (x - k); };
      const half = smooth ? 2 ** (0.5 / smooth) : 1;
      for (; from < n && tfFreqs[from] < to; from++) {
        const c = tfFreqs[from] / hz + 0.5;
        let lo = (c - 0.5) / half + 0.5, hi = (c - 0.5) * half + 0.5;
        if (hi - lo < 1) { lo = c - 0.5; hi = c + 0.5; }
        lo = Math.max(1, lo); hi = Math.min(bins - 0.001, hi);
        if (hi <= lo) continue;
        const w = hi - lo;
        out.mag[from] = 10 * Math.log10(Math.max((upTo(P, hi) - upTo(P, lo)) / w, 1e-20));
        out.phase[from] = (Math.atan2(upTo(I, hi) - upTo(I, lo), upTo(R, hi) - upTo(R, lo)) * 180) / Math.PI;
        out.coh[from] = (upTo(C, hi) - upTo(C, lo)) / w;
      }
    }
    return out;
  }
}

/** Finds the strongest arrival in a cross-spectrum. strength is the peak against the background. */
function peakLag(re: Float64Array, im: Float64Array, n: number, min: number, max: number) {
  const a = new Float64Array(n), b = new Float64Array(n);
  let mean = 0;
  for (let k = 1; k < n / 2; k++) mean += Math.hypot(re[k], im[k]);
  mean /= n / 2;
  // Whitening sharpens the arrival; the floor stops empty bins from shouting.
  for (let k = 1; k < n / 2; k++) {
    const g = 1 / (Math.hypot(re[k], im[k]) + mean * 0.01 + 1e-30);
    a[k] = re[k] * g; b[k] = im[k] * g; a[n - k] = a[k]; b[n - k] = -b[k];
  }
  const wr = a.slice(0, n / 2), wi = b.slice(0, n / 2);
  fftOf(n).inverse(a, b);
  let e = 0, best = min, top = 0;
  for (let i = 0; i < n; i++) e += a[i] * a[i];
  for (let l = min; l <= max; l++) {
    const v = Math.abs(a[(l + n) % n]);
    if (v > top) { top = v; best = l; }
  }
  // Refine between samples by evaluating the whitened spectrum directly, so there is no curve-fit bias.
  const at = (lag: number) => {
    const w = (2 * Math.PI * lag) / n, c = Math.cos(w), d = Math.sin(w);
    let pr = c, pi = d, sum = 0;
    for (let k = 1; k < n / 2; k++) {
      sum += wr[k] * pr - wi[k] * pi;
      const t = pr * c - pi * d;
      pi = pr * d + pi * c; pr = t;
    }
    return Math.abs(sum);
  };
  let lo = best - 0.7, hi = best + 0.7;
  for (let i = 0; i < 14; i++) {
    const p = lo + (hi - lo) / 3, q = hi - (hi - lo) / 3;
    if (at(p) < at(q)) lo = p; else hi = q;
  }
  return { lag: (lo + hi) / 2, strength: top / Math.sqrt(e / n + 1e-30) };
}

/** Delay of mic behind ref in samples, or null when nothing in the mic clearly matches the reference. */
export function findDelay(ref: History, mic: History, base: number, fs: number, minSec: number, maxSec: number) {
  const n = fs > 60000 ? 262144 : 131072, end = Math.min(mic.total, ref.total + base);
  const start = end - n;
  if (!mic.has(start, n) || !ref.has(start - base, n)) return null;
  const a = new Float64Array(n), b = new Float64Array(n), z = () => new Float64Array(n / 2 + 1);
  const xr = z(), xi = z(), yr = z(), yi = z();
  ref.copy(start - base, a, hann(n)); mic.copy(start, b, hann(n));
  fftPair(a, b, xr, xi, yr, yi);
  for (let k = 0; k <= n / 2; k++) {
    const cr = xr[k] * yr[k] + xi[k] * yi[k], ci = xr[k] * yi[k] - xi[k] * yr[k];
    xr[k] = cr; xi[k] = ci;
  }
  const hit = peakLag(xr, xi, n, Math.round(minSec * fs), Math.round(maxSec * fs));
  return hit.strength > 9 ? { samples: hit.lag, at: start + n / 2, strength: hit.strength } : null;
}
