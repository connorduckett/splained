import { fftOf, hann } from "./fft.ts";
import { dbfs, WeightingFilter } from "./spl.ts";

export type CalCheck = { ok: true; offset: number; dbfs: number; freq: number } | { ok: false; why: string };

/** Checks that a recording really is a steady calibrator tone, then works out dBFS -> dB SPL. */
export function checkCalibrator(x: Float64Array, fs: number, level: number, freq: number): CalCheck {
  const n = 16384, blocks: number[] = [];
  let peak = 0, total = 0, tone = 0, found = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const re = new Float64Array(n), im = new Float64Array(n), w = hann(n), hz = fs / n, g = 2 / (n * n * 0.375);
  for (let s = 0; s + n <= x.length; s += n / 2) {
    for (let i = 0; i < n; i++) { re[i] = x[s + i] * w[i]; im[i] = 0; }
    fftOf(n).forward(re, im);
    let band = 0, all = 0, top = 0, topK = 0;
    // Below 60 Hz is handling rumble, not a sign of the wrong signal.
    for (let k = Math.ceil(60 / hz); k < n / 2; k++) {
      const p = g * (re[k] ** 2 + im[k] ** 2), f = k * hz;
      all += p;
      if (p > top) { top = p; topK = k; }
      if (f > freq * 0.89 && f < freq * 1.12) band += p;
    }
    const m = (k: number) => Math.log(re[k] ** 2 + im[k] ** 2 + 1e-30);
    const l = m(topK - 1), c = m(topK), r = m(topK + 1);
    found += (topK + (l - r) / (2 * (l - 2 * c + r) || 1)) * hz;
    blocks.push(dbfs(band)); tone += band; total += all;
  }
  if (!blocks.length) return { ok: false, why: "Not enough audio arrived. Check that the interface is connected." };
  found /= blocks.length;
  const mean = dbfs(tone / blocks.length);
  if (peak >= 0.99) return { ok: false, why: "The mic input is clipping. Turn the preamp down and try again." };
  if (dbfs(total / blocks.length) < -75) return { ok: false, why: "Almost no signal on this input. Check the channel, the preamp gain and phantom power." };
  if (Math.abs(found / freq - 1) > 0.05 || tone / total < 0.9)
    return { ok: false, why: `No clean ${freq} Hz tone here. Seat the calibrator fully on the mic, switch it on, and check that this is the right input.` };
  if (Math.max(...blocks) - Math.min(...blocks) > 0.4)
    return { ok: false, why: "The tone isn't steady. Hold the calibrator still, or check its battery, and try again." };
  return { ok: true, offset: level - mean, dbfs: mean, freq: found };
}

export type ReadingCheck = { ok: true; offset: number; dbfs: number; note?: string } | { ok: false; why: string };

/** Matches the mic to a level read some other way, such as on a handheld meter, using whatever is playing.
 * The number is the user's call, so this only refuses a signal that can't be matched at all, and warns about a weak match. */
export function checkReading(x: Float64Array, fs: number, level: number, weight: "A" | "C"): ReadingCheck {
  const f = new WeightingFilter(weight, fs), settle = Math.floor(fs / 2), seconds: number[] = [];
  let peak = 0, sum = 0, n = 0;
  for (let i = 0; i < x.length; i++) {
    peak = Math.max(peak, Math.abs(x[i]));
    const y = f.step(x[i]);
    if (i < settle) continue;
    sum += y * y;
    if (++n === fs) { seconds.push(sum / n); sum = 0; n = 0; }
  }
  if (!seconds.length) return { ok: false, why: "Not enough audio arrived. Check that the interface is connected." };
  if (peak >= 0.99) return { ok: false, why: "The mic input is clipping. Turn the preamp down and try again." };
  const mean = dbfs(seconds.reduce((a, b) => a + b, 0) / seconds.length), each = seconds.map(dbfs);
  if (mean < -125) return { ok: false, why: "No signal at all on this input. Check the channel, the preamp gain and phantom power." };
  const note = Math.max(...each) - Math.min(...each) > 3 ? "The sound was moving up and down, so this may be off by a few dB. Steady pink noise gives a closer match."
    : level < 60 ? "This was set in a quiet room, where the mic's own noise can throw it off. For a closer match, set it again with pink noise at 75 dB or more." : undefined;
  return { ok: true, offset: level - mean, dbfs: mean, ...(note ? { note } : {}) };
}
