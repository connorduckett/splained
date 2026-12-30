import { describe, expect, it } from "vitest";
import { checkCalibrator, checkReading } from "../src/dsp/calibrate.ts";
import { FFT } from "../src/dsp/fft.ts";
import { History } from "../src/dsp/history.ts";
import { dbfs, SplMeter, WeightingFilter, weightingDb } from "../src/dsp/spl.ts";
import { bandCentres, correctionAt, parseCorrection, Rta } from "../src/dsp/spectrum.ts";
import { findDelay, tfFreqs, Transfer } from "../src/dsp/transfer.ts";
import { defaults, freeColor, splBand, upgrade } from "../src/shared.ts";
import { houseDb, levelOver, spatialAverage, targetCurve } from "../src/dsp/target.ts";
import { push, ROWS, track } from "../src/ui/heat.ts";
import { type Eq, eqDb, Pink, Rng, Room } from "../src/engine/sim.ts";

const FS = 48000;
const sine = (f: number, amp: number, sec: number, fs = FS) => Float32Array.from({ length: Math.round(sec * fs) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / fs));

describe("FFT", () => {
  it("matches a direct DFT and inverts", () => {
    const n = 64, r = new Rng(3), re = Float64Array.from({ length: n }, () => r.next()), im = Float64Array.from({ length: n }, () => r.next());
    const a = re.slice(), b = im.slice(), f = new FFT(n);
    f.forward(a, b);
    for (const k of [0, 1, 17, 63]) {
      let x = 0, y = 0;
      for (let i = 0; i < n; i++) { const w = (-2 * Math.PI * k * i) / n; x += re[i] * Math.cos(w) - im[i] * Math.sin(w); y += re[i] * Math.sin(w) + im[i] * Math.cos(w); }
      expect(a[k]).toBeCloseTo(x, 9); expect(b[k]).toBeCloseTo(y, 9);
    }
    f.inverse(a, b);
    for (let i = 0; i < n; i++) expect(a[i] / n).toBeCloseTo(re[i], 10);
  });
});

describe("weighting", () => {
  // Published IEC 61672-1 table values.
  const table: [number, number, number][] = [[31.5, -39.4, -3.0], [63, -26.2, -0.8], [125, -16.1, -0.2], [250, -8.6, 0], [500, -3.2, 0], [1000, 0, 0], [2000, 1.2, -0.2], [4000, 1.0, -0.8], [8000, -1.1, -3.0], [16000, -6.6, -8.5]];
  it("formulas match the standard's table", () => {
    // The table rounds to 0.1 dB at exact base-10 frequencies.
    for (const [f, a, c] of table) {
      const exact = 1000 * 10 ** (Math.round(10 * Math.log10(f / 1000)) / 10);
      expect(Math.abs(weightingDb("A", exact) - a)).toBeLessThan(0.11);
      expect(Math.abs(weightingDb("C", exact) - c)).toBeLessThan(0.11);
    }
  });
  it.each([44100, 48000, 96000])("filters follow the curves at %i Hz", (fs) => {
    for (const w of ["A", "C"] as const) {
      const f = new WeightingFilter(w, fs);
      for (let hz = 20; hz <= 20000; hz *= 1.1) expect(Math.abs(f.db(hz) - weightingDb(w, hz)), `${w} ${hz.toFixed(0)} Hz`).toBeLessThan(hz < 16000 ? 0.55 : 0.8);
    }
  });
  it("reads a full-scale 1 kHz sine as 0 dBFS in A, C and Z", () => {
    const m = new SplMeter(FS);
    m.process(sine(1000, 1, 8));
    const r = m.read();
    for (const k of ["A", "C", "Z"] as const) { expect(r[k].slow).toBeCloseTo(0, 1); expect(r[k].leq).toBeCloseTo(0, 1); }
    expect(r.peakC).toBeCloseTo(3.01, 1);
  });
  it("Fast falls 34.7 dB/s after the sound stops", () => {
    const m = new SplMeter(FS);
    m.process(sine(1000, 1, 3));
    const a = m.read().Z.fast; m.process(new Float32Array(FS / 2));
    expect((a - m.read().Z.fast) * 2).toBeCloseTo(34.7, 0);
  });
});

describe("RTA", () => {
  const run = (next: () => number, perOct: number, sec = 12) => {
    const h = new History(1 << 18), r = new Rta(FS, bandCentres(perOct), perOct, 4), b = new Float32Array(1024);
    for (let i = 0; i < (sec * FS) / 1024; i++) { for (let k = 0; k < 1024; k++) b[k] = next(); h.push(b); r.process(h); }
    return r.read();
  };
  it("shows pink noise flat in 1/3 octaves", () => {
    const p = new Pink(5), c = bandCentres(3), v = [...run(() => p.next() * 0.1, 3)].filter((_, i) => c[i] > 60 && c[i] < 18000);
    expect(Math.max(...v) - Math.min(...v)).toBeLessThan(2.5);
  });
  it("shows white noise rising 3 dB per octave", () => {
    const p = new Rng(5), c = bandCentres(3), v = run(() => p.next() * 0.1, 3), at = (f: number) => v[c.findIndex((x) => Math.abs(x / f - 1) < 0.05)];
    expect((at(8000) - at(250)) / 5).toBeCloseTo(3.01, 0);
  });
  it("puts a sine at the right level in the right band", () => {
    let i = 0; const c = bandCentres(12), v = run(() => 0.1 * Math.sin((2 * Math.PI * 1000 * i++) / FS), 12, 3), top = v.indexOf(Math.max(...v));
    expect(c[top]).toBeCloseTo(1000, 5); expect(v[top]).toBeCloseTo(-20, 1);
  });
  it("bands add up to the broadband level", () => {
    const p = new Rng(8), v = run(() => p.next() * 0.1, 24, 6);
    const sum = 10 * Math.log10([...v].reduce((a, d) => a + 10 ** (d / 10), 0));
    expect(Math.abs(sum - (dbfs(0.01) + 10 * Math.log10(20000 / 24000)))).toBeLessThan(0.4);
  });
});

/** Runs pink noise through a known room and returns the measurement. */
function measure(o: { eqs: Eq[]; delay: number; drift?: number; noise?: number; sec?: number; size?: number | "auto"; base?: number }) {
  const src = new Pink(11), hiss = new Pink(99), room = new Room(FS, o.eqs, o.delay, o.drift);
  const ref = new History(1 << 18), mic = new History(1 << 18), t = new Transfer(FS, o.size ?? "auto", 4, !!o.drift);
  const base = o.base ?? 0;
  if (base) mic.push(new Float32Array(base));
  let set = false, found: ReturnType<typeof findDelay> = null;
  const a = new Float32Array(1024), b = new Float32Array(1024);
  for (let n = 0; n < (o.sec ?? 14) * FS; n += 1024) {
    for (let i = 0; i < 1024; i++) { a[i] = src.next() * 0.1; b[i] = room.step(a[i]) + hiss.next() * (o.noise ?? 0); }
    ref.push(a); mic.push(b);
    if (!set && n > 3 * FS) { found = findDelay(ref, mic, base, FS, -0.5, 1); if (found) { t.setDelay(found.samples, found.at); set = true; } }
    if (set) t.process(ref, mic, base);
  }
  return { t, found, r: t.read(6) };
}

describe("transfer function", () => {
  const eqs: Eq[] = [{ f: 125, db: 7, q: 2 }, { f: 2500, db: -6, q: 2.5 }];
  const check = (mag: Float32Array, tol: number, from = 40, to = 16000) => {
    for (let i = 0; i < tfFreqs.length; i += 4) {
      const f = tfFreqs[i];
      if (f < from || f > to) continue;
      // Smooth the truth the same way before comparing.
      let p = 0; for (let k = -10; k <= 10; k++) p += 10 ** (eqDb(eqs, f * 2 ** (k / 120), FS) / 10);
      expect(Math.abs(mag[i] - 10 * Math.log10(p / 21)), `${f.toFixed(0)} Hz`).toBeLessThan(tol);
    }
  };
  it("finds a fractional delay", () => {
    const { found } = measure({ eqs: [], delay: 592.32, sec: 4 });
    expect(found!.samples).toBeCloseTo(592.32, 1);
  });
  it("recovers the room's EQ faults, with flat phase elsewhere and high coherence", () => {
    const { r } = measure({ eqs, delay: 592.32 });
    check(r.mag, 0.7);
    const i = tfFreqs.findIndex((f) => f > 9000);
    expect(Math.abs(r.phase[i])).toBeLessThan(6); expect(r.coh[i]).toBeGreaterThan(0.97);
  });
  it("works with a single fixed FFT size", () => check(measure({ eqs, delay: 100, size: 16384 }).r.mag, 0.9));
  it("coherence drops when noise swamps the mic", () => {
    const { r } = measure({ eqs: [], delay: 300, noise: 0.1 }), i = tfFreqs.findIndex((f) => f > 1000);
    expect(r.coh[i]).toBeGreaterThan(0.3); expect(r.coh[i]).toBeLessThan(0.7);
  });
  it.each([60e-6, -60e-6])("follows clock drift of %f between separate devices", (drift) => {
    const { t, r } = measure({ eqs, delay: 592.32, drift, sec: 20, base: 1700 });
    expect(t.driftPpm).toBeCloseTo(drift * 1e6, -1);
    check(r.mag, 1);
    const i = tfFreqs.findIndex((f) => f > 10000);
    expect(r.coh[i]).toBeGreaterThan(0.95); expect(Math.abs(r.phase[i])).toBeLessThan(15);
  });
  it("doesn't claim a delay when the mic hears something else", () => {
    const a = new Pink(1), b = new Pink(2), ref = new History(1 << 18), mic = new History(1 << 18);
    ref.push(Float32Array.from({ length: 200000 }, () => a.next())); mic.push(Float32Array.from({ length: 200000 }, () => b.next()));
    expect(findDelay(ref, mic, 0, FS, 0, 1)).toBeNull();
  });
});

describe("calibration", () => {
  it("matches a typed reading in that reading's own weighting", () => {
    const x = Float64Array.from({ length: FS * 3.5 }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 100 * i) / FS)); // 100 Hz at -20 dBFS
    for (const w of ["A", "C"] as const) {
      const r = checkReading(x, FS, 85, w);
      expect(r.ok && r.offset).toBeCloseTo(85 - (-20 + weightingDb(w, 100)), 1);
    }
  });
  const steady = (g: (t: number) => number) => Float64Array.from({ length: FS * 3.5 }, (_, i) => g(i / FS) * Math.sin((2 * Math.PI * 1000 * i) / FS));
  it("won't match a typed reading to a dead or clipping input", () => {
    for (const g of [() => 0, () => 1]) expect(checkReading(steady(g), FS, 85, "A").ok).toBe(false);
  });
  it("matches a quiet room or a moving level, with a warning", () => {
    const quiet = checkReading(steady(() => 10 ** (-94 / 20)), FS, 36.7, "A");
    expect(quiet.ok && quiet.offset).toBeCloseTo(130.7, 1); expect(quiet.ok && quiet.note).toMatch(/quiet room/);
    const moving = checkReading(steady((t) => 0.005 * 3 ** t), FS, 85, "A"); expect(moving.ok && moving.note).toMatch(/moving/);
    const good = checkReading(steady(() => 0.1), FS, 85, "A"); expect(good.ok && good.note).toBe(undefined);
  });
  const tone = (f: number, amp: number) => Float64Array.from(sine(f, amp, 3.2));
  it("turns a 114 dB calibrator tone into an offset", () => {
    const c = checkCalibrator(tone(1000, 0.1), FS, 114, 1000);
    expect(c.ok && c.offset).toBeCloseTo(134, 1);
  });
  it("refuses the wrong tone, noise, silence and clipping", () => {
    const p = new Pink(4);
    for (const x of [tone(500, 0.1), Float64Array.from({ length: 150000 }, () => p.next() * 0.1), new Float64Array(150000), tone(1000, 1)])
      expect(checkCalibrator(x, FS, 94, 1000).ok).toBe(false);
  });
  it("refuses an unsteady tone", () => {
    const x = tone(1000, 0.1).map((v, i) => v * (1 + 0.1 * Math.sin(i / 9000)));
    expect(checkCalibrator(x, FS, 94, 1000).ok).toBe(false);
  });
});

describe("mic correction files", () => {
  it("reads common layouts and interpolates", () => {
    const pts = parseCorrection('"Sens Factor =-1.2dB, SERNO: 123"\n20\t-1.0\n1000 0.0\n10000, 2.0\n')!;
    expect(pts).toHaveLength(3);
    const v = correctionAt(pts, Float64Array.of(10, 1000, 3162.28, 20000));
    expect(v[0]).toBe(-1); expect(v[1]).toBe(0); expect(v[2]).toBeCloseTo(1, 3); expect(v[3]).toBe(2);
  });
  it("rejects files with no data", () => expect(parseCorrection("hello\nworld")).toBeNull());
});

describe("interface rules", () => {
  it("colors the SPL number at 85 and 93, by what's displayed", () => {
    expect([60, 84.94, 84.96, 85, 92.94, 92.96, 93, 110].map(splBand)).toEqual(["ok", "ok", "loud", "loud", "loud", "over", "over", "over"]);
  });
  it("never repeats an input color", () => {
    const used: string[] = [];
    for (let i = 0; i < 40; i++) { const c = freeColor(used); expect(c).toMatch(/^#[0-9a-f]{6}$/); used.push(c); }
    expect(new Set(used).size).toBe(40);
  });
  it("opens settings saved by version 1.0", () => {
    expect(upgrade({ view: "response" }).panels).toEqual({ spectrum: false, heat: false, response: true });
    expect(upgrade({ view: "both" })).toEqual(defaults);
  });
  it("resets the max without touching the average", () => {
    const m = new SplMeter(FS);
    m.process(sine(1000, 1, 3)); m.process(sine(1000, 0.1, 10)); const before = m.read();
    expect(before.A.maxSlow).toBeGreaterThan(-1);
    m.resetMax(); m.process(sine(1000, 0.1, 0.5)); const after = m.read();
    expect(after.A.maxSlow).toBeLessThan(-19); expect(after.A.leq).toBeGreaterThan(-8); expect(after.seconds).toBeGreaterThan(before.seconds);
  });
  it("keeps heat map history on one scale through calibration, and fills late frames", () => {
    const f = (v: number, off: number) => ({ rta: { m: Float32Array.of(v) }, offsets: { m: off } }) as never;
    push(f(-40, 0), 1000); push(f(80, 120), 1200); // same sound before and after calibrating
    const t = track("m")!;
    for (let r = 20; r <= 24; r++) expect(t.rows[r % ROWS]).toBeCloseTo(-40, 3);
    expect(t.last).toBe(24);
    push(f(-40, 0), 5000); // back from a pause: the gap is blank, not smeared
    expect(t.rows[50]).toBe(-300); expect(t.rows[100]).toBeCloseTo(-40, 3);
  });
});

describe("targets and spatial averaging", () => {
  const curve = (db: (f: number) => number, coh = 1) => ({ mag: Array.from(tfFreqs, db), phase: Array.from(tfFreqs, () => 0), coh: Array.from(tfFreqs, () => coh) });
  const at = (v: ArrayLike<number>, f: number) => v[Math.round(48 * Math.log2(f / 20))];
  it("shapes a house curve", () => {
    expect(houseDb(30, 6, -3)).toBeCloseTo(6); expect(houseDb(500, 6, -3)).toBeCloseTo(0); expect(houseDb(20000, 6, -3)).toBeCloseTo(-3);
    for (const v of targetCurve({ kind: "flat", lows: 6, highs: -3 })) expect(v).toBe(0);
  });
  it("a system that matches the target shows no error at any volume", () => {
    const t = targetCurve({ kind: "house", lows: 8, highs: -4 }), c = curve((f) => houseDb(f, 8, -4) - 23), o = levelOver(c, t);
    c.mag.forEach((v, i) => expect(v - o - t[i]).toBeCloseTo(0, 6));
  });
  it("averages power, and a louder seat doesn't outvote the rest", () => {
    const bump = (f: number) => (f > 1900 && f < 2100 ? 6 : 0), a = curve(bump), b = curve(() => 0), loud = curve((f) => bump(f) + 20);
    const want = 10 * Math.log10((10 ** 0.6 + 1) / 2);
    const rel = (v: ReturnType<typeof spatialAverage>) => at(v.mag, 2000) - at(v.mag, 500);
    expect(rel(spatialAverage([a, b]))).toBeCloseTo(want, 0);
    expect(rel(spatialAverage([loud, b]))).toBeCloseTo(rel(spatialAverage([a, b])), 6);
  });
  it("leans on coherent points, has no phase, and skips gaps", () => {
    const good = curve(() => 0), bad = curve((f) => (f > 1900 && f < 2100 ? -20 : 0));
    bad.coh = bad.coh.map((c, i) => (tfFreqs[i] > 1900 && tfFreqs[i] < 2100 ? 0.1 : c));
    const v = spatialAverage([good, bad]);
    expect(Math.abs(at(v.mag, 2000) - at(v.mag, 500))).toBeLessThan(0.5); expect(at(v.phase, 500)).toBeNaN();
    good.mag[0] = bad.mag[0] = NaN; expect(spatialAverage([good, bad]).mag[0]).toBeNaN();
  });
});
