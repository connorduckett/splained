// A simulated rig for tests and for running the app with no hardware (SPLAINED_SIM=1).
// The "room" has faults of a known size, so the analysis can be checked against the truth.
import type { AudioStream, DeviceInfo, StreamOptions } from "./native.ts";

export const SIM_DELAY_MS = 12.34;
export const SIM_DRIFT = 60e-6;

export type Eq = { f: number; db: number; q: number };
export const SIM_ROOM: Eq[] = [{ f: 125, db: 7, q: 2 }, { f: 2500, db: -6, q: 2.5 }];

const coefs = ({ f, db, q }: Eq, fs: number) => {
  const A = 10 ** (db / 40), w = (2 * Math.PI * f) / fs, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al / A;
  return { b0: (1 + al * A) / a0, b1: (-2 * c) / a0, b2: (1 - al * A) / a0, a1: (-2 * c) / a0, a2: (1 - al / A) / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
};
export function eqDb(eqs: Eq[], f: number, fs: number) {
  let db = 0;
  const w = (2 * Math.PI * f) / fs;
  for (const e of eqs) {
    const q = coefs(e, fs), h = (a: number, b: number, c: number) => Math.hypot(a + b * Math.cos(w) + c * Math.cos(2 * w), b * Math.sin(w) + c * Math.sin(2 * w));
    db += 20 * Math.log10(h(q.b0, q.b1, q.b2) / h(1, q.a1, q.a2));
  }
  return db;
}

export class Rng {
  private s: number;
  constructor(seed: number) { this.s = seed >>> 0 || 1; }
  /** White, RMS 1. */
  next() { this.s ^= this.s << 13; this.s >>>= 0; this.s ^= this.s >>> 17; this.s ^= this.s << 5; this.s >>>= 0; return (this.s / 2147483648 - 1) * 1.7320508; }
}
export class Pink {
  private b = [0, 0, 0, 0, 0, 0, 0];
  private r: Rng;
  constructor(seed: number) { this.r = new Rng(seed); }
  /** RMS close to 1. */
  next() {
    const b = this.b, w = this.r.next();
    b[0] = 0.99886 * b[0] + w * 0.0555179; b[1] = 0.99332 * b[1] + w * 0.0750759; b[2] = 0.969 * b[2] + w * 0.153852;
    b[3] = 0.8665 * b[3] + w * 0.3104856; b[4] = 0.55 * b[4] + w * 0.5329522; b[5] = -0.7616 * b[5] - w * 0.016898;
    const y = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362;
    b[6] = w * 0.115926;
    return y / 1.745;
  }
}

/** Room = EQ faults, then a delay that may be fractional and may drift. */
export class Room {
  private line = new Float64Array(1 << 17);
  private w = 0;
  private eq: ReturnType<typeof coefs>[];
  constructor(fs: number, eqs: Eq[], private delay: number, private drift = 0) { this.eq = eqs.map((e) => coefs(e, fs)); }
  step(x: number) {
    for (const q of this.eq) {
      const y = q.b0 * x + q.b1 * q.x1 + q.b2 * q.x2 - q.a1 * q.y1 - q.a2 * q.y2;
      q.x2 = q.x1; q.x1 = x; q.y2 = q.y1; q.y1 = y; x = y;
    }
    const m = this.line.length - 1;
    this.line[this.w & m] = x;
    const p = this.w - this.delay - this.drift * this.w, i = Math.floor(p), f = p - i;
    let y = 0;
    if (f < 1e-9) y = this.line[i & m];
    else for (let k = -15; k <= 16; k++) { // windowed sinc
      const t = f - k, win = 0.5 + 0.5 * Math.cos((Math.PI * t) / 17);
      y += this.line[(i + k) & m] * win * (Math.abs(t) < 1e-9 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t));
    }
    this.w++;
    return y;
  }
}

const FS = 48000;
export const simDevices = (): DeviceInfo[] => [
  { api: "sim", apiLabel: "Simulated", name: "Simulated interface", inputs: 4, outputs: 2, sampleRate: FS, defaultInput: true, defaultOutput: true },
  { api: "sim", apiLabel: "Simulated", name: "Simulated second device", inputs: 2, outputs: 0, sampleRate: FS, defaultInput: false, defaultOutput: false },
];

// The two simulated devices share this so the second one can "hear" the noise from the first.
// It starts 100 ms ahead, like a driver buffer, so the reader never runs dry.
let bus: Room | null = null;
const busBuf = new Float32Array(1 << 18);
let busW = 0, busR = 0;

/** Inputs: 1 = mic in the room, 2 = console cue (music-like), 3 = 1 kHz calibrator, 4 = silence. */
export class SimStream implements AudioStream {
  private t0 = Date.now();
  private n = 0;
  private type = 0; private rms = 0; private env = 0;
  private pink = new Pink(7); private white = new Rng(9); private cue = new Pink(21); private hiss = new Pink(33);
  private room = new Room(FS, SIM_ROOM, (SIM_DELAY_MS / 1000) * FS);
  private pk: number[] = [];
  private second: boolean;
  constructor(private o: StreamOptions) {
    this.second = o.name.includes("second");
    if (o.outputs) { bus = new Room(FS, SIM_ROOM, (SIM_DELAY_MS / 1000) * FS, SIM_DRIFT); busW = 4800; busR = 0; busBuf.fill(0); }
    this.pk = Array(o.inputs).fill(0);
  }
  read() {
    const due = Math.floor(((Date.now() - this.t0) / 1000) * FS) - this.n, n = Math.max(0, Math.min(due, FS));
    const ins = Array.from({ length: this.o.inputs }, () => new Float32Array(n)), ref = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = (this.n + i) / FS;
      this.env += ((this.type ? 1 : 0) - this.env) * 0.0003;
      const s = (this.type === 2 ? this.white.next() : this.pink.next()) * this.rms * this.env;
      ref[i] = s;
      const floor = this.hiss.next() * 0.0008, on = this.o.outMask.length > 0;
      const beat = 0.35 + 0.65 * Math.exp(-((t * 2) % 1) * 4);
      const cue = this.cue.next() * 0.05 * beat + 0.04 * Math.sin(2 * Math.PI * 220 * t) * beat + 0.02 * Math.sin(2 * Math.PI * 440 * t);
      if (this.second) { ins[0][i] = (busR < busW ? busBuf[busR++ & (busBuf.length - 1)] : 0) + floor; continue; }
      if (bus && this.o.outputs) { busBuf[busW++ & (busBuf.length - 1)] = bus.step(on ? s : 0); }
      if (ins[0]) ins[0][i] = this.room.step((on ? s : 0) + cue * 0.15) + floor;
      if (ins[1]) ins[1][i] = cue;
      if (ins[2]) ins[2][i] = 0.05 * Math.SQRT2 * Math.sin(2 * Math.PI * 1000 * t);
    }
    this.n += n;
    ins.forEach((x, c) => { for (const v of x) this.pk[c] = Math.max(this.pk[c], Math.abs(v)); });
    const out = this.o.pick.map((c) => ins[c]);
    if (this.o.outputs) out.push(ref);
    return out;
  }
  peaks() { const p = Float32Array.from(this.pk); this.pk.fill(0); return p; }
  generator(type: number, rms: number) { this.type = type; this.rms = rms; }
  status() { return { sampleRate: FS, dropped: 0, dead: false, error: "" }; }
  close() {}
}
