import { fftPair, hann } from "./fft.ts";
import type { History } from "./history.ts";

export const F_LOW = 20, F_HIGH = 20000;

/** Band centres: base-2 fractional octaves aligned to 1 kHz. */
export function bandCentres(perOct: number) {
  const out: number[] = [], lo = Math.ceil(perOct * Math.log2(F_LOW / 1000) - 0.35), hi = Math.floor(perOct * Math.log2(F_HIGH / 1000) + 0.35);
  // Even fractions put edges, not centres, on 1 kHz in the standard; 1 kHz centres are easier to read.
  for (let i = lo; i <= hi; i++) out.push(1000 * 2 ** (i / perOct));
  return Float64Array.from(out);
}

/** Sums a power spectrum into bands, sharing bins that straddle an edge. */
export function toBands(power: Float64Array, binHz: number, centres: Float64Array, perOct: number, out: Float64Array) {
  const half = 2 ** (0.5 / perOct);
  for (let b = 0; b < centres.length; b++) {
    const lo = centres[b] / half / binHz + 0.5, hi = (centres[b] * half) / binHz + 0.5;
    const first = Math.floor(lo), last = Math.min(Math.floor(hi), power.length - 1);
    let s = 0;
    for (let k = first; k <= last; k++) s += power[k] * (Math.min(hi, k + 1) - Math.max(lo, k));
    out[b] = s;
  }
}

/** Banded real-time analyser for one or two channels of the same stream. */
export class Rta {
  private pos = -1;
  private power: Float64Array;
  private bandNow: Float64Array;
  private avg: Float64Array;
  private a: Float64Array; private z: Float64Array;
  private r: Float64Array[];
  private started = false;
  readonly hop: number;
  constructor(readonly fs: number, readonly centres: Float64Array, readonly perOct: number, public seconds: number, readonly n = fs > 60000 ? 32768 : 16384) {
    this.hop = n / 8;
    this.power = new Float64Array(n / 2 + 1);
    this.bandNow = new Float64Array(centres.length);
    this.avg = new Float64Array(centres.length);
    this.a = new Float64Array(n); this.z = new Float64Array(n);
    this.r = [0, 1, 2, 3].map(() => new Float64Array(n / 2 + 1));
  }
  process(h: History) {
    if (this.pos < 0 || !h.has(this.pos, 1)) this.pos = Math.max(0, h.total - this.n);
    while (h.has(this.pos, this.n)) {
      h.copy(this.pos, this.a, hann(this.n));
      this.z.fill(0);
      fftPair(this.a, this.z, this.r[0], this.r[1], this.r[2], this.r[3]);
      // Hann power gain is 3/8. Scaled so the band powers add up to the mean square.
      const g = 2 / (this.n * this.n * 0.375);
      for (let k = 0; k <= this.n / 2; k++) this.power[k] = g * (this.r[0][k] ** 2 + this.r[1][k] ** 2);
      toBands(this.power, this.fs / this.n, this.centres, this.perOct, this.bandNow);
      const k = this.started ? 1 - Math.exp(-this.hop / (this.seconds * this.fs)) : 1;
      for (let b = 0; b < this.avg.length; b++) this.avg[b] += (this.bandNow[b] - this.avg[b]) * k;
      this.started = true;
      this.pos += this.hop;
    }
  }
  /** dBFS per band. */
  read(offset = 0, corr?: Float64Array) {
    const out = new Float32Array(this.avg.length);
    for (let b = 0; b < out.length; b++) out[b] = 10 * Math.log10(Math.max(this.avg[b] * 2, 1e-20)) + offset - (corr ? corr[b] : 0);
    return out;
  }
}

/** Parses a mic correction file: lines of frequency and dB, anything else ignored. */
export function parseCorrection(text: string) {
  const pts: [number, number][] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^"?(\d+(?:\.\d+)?)"?[\s,;]+"?([+-]?\d+(?:\.\d+)?)/);
    if (m && +m[1] > 0 && Math.abs(+m[2]) < 60) pts.push([+m[1], +m[2]]);
  }
  pts.sort((a, b) => a[0] - b[0]);
  return pts.length >= 3 ? pts : null;
}

/** Correction in dB at each frequency, interpolated on a log axis and held flat past the ends. */
export function correctionAt(pts: [number, number][], freqs: Float64Array) {
  return freqs.map((f) => {
    if (f <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      if (f <= pts[i][0]) {
        const [f0, d0] = pts[i - 1], [f1, d1] = pts[i];
        return f1 === f0 ? d1 : d0 + ((d1 - d0) * Math.log(f / f0)) / Math.log(f1 / f0);
      }
    }
    return pts[pts.length - 1][1];
  });
}
