import { correctionAt } from "./spectrum.ts";
import { tfFreqs } from "./transfer.ts";

export type Curve = { mag: ArrayLike<number>; phase: ArrayLike<number>; coh: ArrayLike<number> };
export type Target = { kind: "flat" | "house" | "file"; lows: number; highs: number; file?: { name: string; points: [number, number][] } };

/**
 * A house curve: `lows` dB more from 60 Hz down, easing to nothing by 250 Hz, and a straight tilt
 * from 1 kHz that reaches `highs` dB at 20 kHz.
 */
export function houseDb(f: number, lows: number, highs: number) {
  const x = Math.max(0, Math.min(1, Math.log(f / 60) / Math.log(250 / 60)));
  return lows * (0.5 + 0.5 * Math.cos(Math.PI * x)) + (f > 1000 ? (highs * Math.log(f / 1000)) / Math.log(20) : 0);
}

/** The target in dB at each point of the response graph. */
export function targetCurve(t: Target): Float64Array {
  if (t.kind === "house") return tfFreqs.map((f) => houseDb(f, t.lows, t.highs));
  if (t.kind === "file" && t.file) return correctionAt(t.file.points, tfFreqs);
  return new Float64Array(tfFreqs.length);
}

/** How far a curve sits above the target overall, from 100 Hz to 10 kHz, trusting coherent points most. */
export function levelOver(c: Curve, target?: ArrayLike<number>) {
  let s = 0, w = 0;
  for (let i = 0; i < tfFreqs.length; i++) {
    if (tfFreqs[i] < 100 || tfFreqs[i] > 10000 || !Number.isFinite(c.mag[i])) continue;
    const k = c.coh[i] ** 2;
    s += (c.mag[i] - (target?.[i] ?? 0)) * k; w += k;
  }
  return w ? s / w : 0;
}

/**
 * Averages measurements from several mic positions. Each is level-matched first, so the nearest seat
 * doesn't outvote the rest, and points with poor coherence count for less. Phase differs at every
 * seat, so an average has none.
 */
export function spatialAverage(curves: Curve[]): { mag: number[]; phase: number[]; coh: number[] } {
  const n = tfFreqs.length, level = curves.map((c) => levelOver(c)), mean = level.reduce((a, b) => a + b, 0) / curves.length;
  const out = { mag: new Array<number>(n).fill(NaN), phase: new Array<number>(n).fill(NaN), coh: new Array<number>(n).fill(0) };
  for (let i = 0; i < n; i++) {
    let p = 0, w = 0, coh = 0;
    curves.forEach((c, k) => {
      if (!Number.isFinite(c.mag[i])) return;
      const g = c.coh[i] ** 2 + 1e-4;
      p += g * 10 ** ((c.mag[i] - level[k]) / 10); w += g; coh += c.coh[i];
    });
    if (w) { out.mag[i] = 10 * Math.log10(p / w) + mean; out.coh[i] = coh / curves.length; }
  }
  return out;
}
