import { checkCalibrator, checkReading } from "../dsp/calibrate.ts";
import { History } from "../dsp/history.ts";
import { SplMeter } from "../dsp/spl.ts";
import { bandCentres, correctionAt, Rta } from "../dsp/spectrum.ts";
import { findDelay, tfFreqs, Transfer } from "../dsp/transfer.ts";
import { type CalResult, defaults, deviceKey, type FromEngine, type Input, type Noise, NOISE_MAX, NOISE_MIN, NOISE_START, type Settings, type ToEngine } from "../shared.ts";
import type { AudioStream, Backend, DeviceInfo } from "./native.ts";

type Open = { key: string; stream: AudioStream; fs: number; pick: number[]; hist: History[]; ref: History | null; hasInput: boolean; quietSince: number; peaks: Float32Array };
type Channel = { open: Open; hist: History };

/** Owns the open devices and everything measured from them. Runs in its own process. */
export class Engine {
  private s: Settings = defaults;
  private listen: { api: string; device: string } | null = null;
  private devices: DeviceInfo[] = [];
  private open: Open[] = [];
  private plan = "";
  private failed: string[] = [];
  private retryAt = 0;
  private noise: Noise = { on: false, type: "pink", db: NOISE_START };
  private spl = new Map<string, SplMeter>();
  private rta = new Map<string, Rta>();
  private rtaShape = "";
  private centres: Float64Array = bandCentres(12);
  private tf: { key: string; t: Transfer; base: number; located: boolean; tryAt: number; fs: number; cross: boolean } | null = null;
  private corr = new Map<string, { points: unknown; bands: number; rta: Float64Array; tf: Float64Array }>();
  private cal: { input: Input; level: number; weight?: "A" | "C"; from: number; hist: History; fs: number } | null = null;

  constructor(private backend: Backend, private send: (m: FromEngine) => void, private now = () => Date.now()) {}

  handle(m: ToEngine) {
    switch (m.type) {
      case "settings": this.s = m.settings; this.listen = m.listen; this.sync(); break;
      case "noise":
        this.noise = { ...m.noise, db: Math.min(NOISE_MAX, Math.max(NOISE_MIN, m.noise.db)) };
        this.applyNoise();
        break;
      case "rescan": this.closeAll(); this.devices = []; this.sync(); break;
      case "resetSpl": for (const x of this.spl.values()) x.reset(); break;
      case "resetMax": this.spl.get(m.input)?.resetMax(m.weight); break;
      case "resetTf": this.tf?.t.reset(); break;
      case "findDelay": this.locate(true); break;
      case "setDelay":
        if (this.tf) { this.tf.t.setDelay((m.ms / 1000) * this.tf.fs, this.channel(this.s.mic)?.hist.total); this.tf.located = true; }
        break;
      case "calibrate": this.startCal(m.input, m.level, m.weight); break;
    }
  }

  private scan() {
    if (this.devices.length) return;
    this.devices = this.backend.devices();
    this.send({ type: "devices", list: this.devices });
  }

  /** Opens and closes devices to match the settings. Anything unchanged keeps running. */
  private sync() {
    this.scan();
    const want = new Map<string, { api: string; name: string; inputs: number; outputs: number; pick: number[]; outMask: number[] }>();
    const need = (api: string, name: string) => {
      const d = this.devices.find((x) => x.api === api && x.name === name && x.inputs > 0), key = deviceKey(api, name);
      if (!want.has(key)) want.set(key, { api, name, inputs: d?.inputs ?? 1, outputs: 0, pick: [], outMask: [] });
      return want.get(key)!;
    };
    for (const i of this.s.inputs) { const w = need(i.api, i.device); if (!w.pick.includes(i.channel)) w.pick.push(i.channel); }
    if (this.listen) need(this.listen.api, this.listen.device);
    const o = this.s.output;
    if (o) {
      const outs = Math.max(2, ...o.channels.map((c) => c + 1)), key = deviceKey(o.api, o.device);
      const duplex = this.devices.find((d) => d.api === o.api && d.name === o.device && d.inputs > 0 && d.outputs > 0);
      const only = this.devices.find((d) => d.api === o.api && d.name === o.device && d.outputs > 0);
      const outputs = Math.min(outs, only?.outputs ?? outs), shared = want.get(key);
      if (shared && duplex) Object.assign(shared, { outputs, outMask: o.channels });
      else want.set(`${key}|out`, { api: o.api, name: o.device, inputs: 0, outputs, pick: [], outMask: o.channels });
    }
    const spec = new Map([...want].map(([k, w]) => [k, JSON.stringify(w)]));
    const plan = JSON.stringify([...spec]);
    if (plan !== this.plan || this.failed.length) {
      this.plan = plan;
      this.failed = [];
      const keep = this.open.filter((x) => spec.get(x.key) === (x as Open & { spec?: string }).spec);
      for (const x of this.open) if (!keep.includes(x)) x.stream.close();
      let changed = keep.length !== this.open.length;
      this.open = keep;
      for (const [key, w] of want) {
        if (keep.some((x) => x.key === key)) continue;
        try {
          const stream = this.backend.open(w), fs = stream.status().sampleRate, cap = fs > 60000 ? 1 << 19 : 1 << 18;
          const x: Open & { spec: string } = { key, stream, fs, pick: w.pick, hist: w.pick.map(() => new History(cap)), ref: w.outputs ? new History(cap) : null, hasInput: w.inputs > 0, quietSince: this.now(), peaks: new Float32Array(w.inputs), spec: spec.get(key)! };
          this.open.push(x);
          changed = true;
          // Noise never starts by itself after the outputs change.
          if (w.outputs) this.noise = { ...this.noise, on: false };
        } catch (e) { this.failed.push(e instanceof Error ? e.message : String(e)); }
      }
      if (this.failed.length) this.retryAt = this.now() + 4000;
      if (changed) { this.spl.clear(); this.rta.clear(); this.tf = null; this.cal = null; }
      if (!this.open.some((x) => x.ref)) this.noise = { ...this.noise, on: false };
      this.applyNoise();
    }
    this.shape();
  }

  /** Rebuilds only the analysis whose options changed. */
  private shape() {
    const { rta, tf, inputs } = this.s, shape = String(rta.perOct);
    if (shape !== this.rtaShape) { this.rtaShape = shape; this.centres = bandCentres(rta.perOct); this.rta.clear(); }
    for (const i of inputs) {
      const c = this.channel(i.id);
      if (!c) continue;
      if (!this.spl.has(i.id)) this.spl.set(i.id, new SplMeter(c.open.fs));
      const r = this.rta.get(i.id);
      if (r) r.seconds = rta.seconds; else this.rta.set(i.id, new Rta(c.open.fs, this.centres, rta.perOct, rta.seconds));
    }
    const ids = new Set(inputs.map((i) => i.id));
    for (const m of [this.spl, this.rta, this.corr]) for (const k of m.keys()) if (!ids.has(k)) m.delete(k);
    const pair = this.pair();
    if (!pair) { this.tf = null; return; }
    const key = `${this.s.ref}|${this.s.mic}|${tf.size}`;
    if (this.tf?.key !== key) {
      const cross = pair.ref.open !== pair.mic.open, fs = pair.mic.open.fs;
      this.tf = { key, t: new Transfer(fs, tf.size, tf.seconds, cross), base: pair.mic.hist.total - pair.ref.hist.total, located: false, tryAt: 0, fs, cross };
    }
    this.tf.t.seconds = tf.seconds;
  }

  private channel(id: string | null): Channel | null {
    const i = this.s.inputs.find((x) => x.id === id);
    const open = i && this.open.find((x) => x.key === deviceKey(i.api, i.device));
    const hist = open?.hist[open.pick.indexOf(i!.channel)];
    return open && hist ? { open, hist } : null;
  }
  private pair(): { ref: Channel; mic: Channel } | null {
    const mic = this.channel(this.s.mic);
    let ref: Channel | null;
    if (this.s.ref === "noise") { const o = this.open.find((x) => x.ref); ref = o ? { open: o, hist: o.ref! } : null; }
    else ref = this.s.ref === this.s.mic ? null : this.channel(this.s.ref);
    return mic && ref && mic.open.fs === ref.open.fs ? { ref, mic } : null;
  }

  private applyNoise() {
    const { on, type, db } = this.noise;
    // Levels are dBFS with a full-scale sine at 0, the same reference as the meters.
    for (const x of this.open) if (x.ref) x.stream.generator(on ? (type === "white" ? 2 : 1) : 0, 10 ** ((db - 3.0103) / 20));
  }

  private locate(tell = false) {
    const p = this.pair(), tf = this.tf;
    if (!p || !tf) { if (tell) this.send({ type: "delay", ms: null }); return; }
    const hit = findDelay(p.ref.hist, p.mic.hist, tf.base, tf.fs, tf.cross ? -0.5 : 0, 1);
    if (hit) { tf.t.setDelay(hit.samples, hit.at); tf.located = true; }
    if (tell) this.send({ type: "delay", ms: hit ? (hit.samples / tf.fs) * 1000 : null });
  }

  /** Call about 40 times a second. */
  tick() {
    const now = this.now();
    if (this.failed.length && now > this.retryAt) { this.devices = this.open.length ? this.devices : []; this.sync(); }
    for (const x of [...this.open]) {
      const data = x.stream.read();
      x.hist.forEach((h, i) => h.push(data[i]));
      if (x.ref) x.ref.push(data[x.pick.length]);
      if (data[0]?.length || !data.length) x.quietSince = now;
      if (x.stream.status().dead || now - x.quietSince > 3000) {
        x.stream.close();
        this.open = this.open.filter((o) => o !== x);
        this.failed.push(`${x.key.split("|")[1]} stopped sending audio. Trying to reconnect.`);
        this.retryAt = now + 2000; this.tf = null; this.cal = null;
        if (x.ref) this.noise = { ...this.noise, on: false };
        for (const i of this.s.inputs) if (deviceKey(i.api, i.device) === x.key) { this.spl.delete(i.id); this.rta.delete(i.id); }
        continue;
      }
      for (const i of this.s.inputs) {
        if (deviceKey(i.api, i.device) !== x.key) continue;
        const k = x.pick.indexOf(i.channel);
        this.spl.get(i.id)?.process(data[k]);
        this.rta.get(i.id)?.process(x.hist[k]);
      }
    }
    const p = this.pair(), tf = this.tf;
    if (p && tf && (this.s.ref !== "noise" || this.noise.on)) {
      if (!tf.located && now > tf.tryAt) { tf.tryAt = now + 700; this.locate(); }
      if (tf.located) tf.t.process(p.ref.hist, p.mic.hist, tf.base);
    }
    if (this.cal && this.cal.hist.total - this.cal.from >= this.cal.fs * 3.6) this.finishCal();
  }

  frame() {
    const byId = new Map(this.s.inputs.map((i) => [i.id, i]));
    const rta: Record<string, Float32Array> = {}, offsets: Record<string, number> = {}, spl: Record<string, ReturnType<SplMeter["read"]>> = {}, peaks: Record<string, Float32Array> = {};
    for (const [id, r] of this.rta) { const i = byId.get(id)!; offsets[id] = i.cal?.offset ?? 0; rta[id] = r.read(offsets[id], this.correction(i)?.rta); }
    for (const [id, m] of this.spl) spl[id] = m.read();
    for (const x of this.open) if (x.hasInput) peaks[x.key] = x.stream.peaks();
    const problems = [...new Set(this.failed)];
    const mic = this.channel(this.s.mic), refOpen = this.s.ref === "noise" ? this.open.find((x) => x.ref) : this.channel(this.s.ref)?.open;
    if (mic && refOpen && mic.open.fs !== refOpen.fs) problems.push(`The two devices run at different sample rates (${mic.open.fs / 1000} and ${refOpen.fs / 1000} kHz). Set them the same to measure a response.`);
    let tf = null;
    if (this.tf) {
      const r = this.tf.t.read(this.s.tf.smooth), c = this.correction(byId.get(this.s.mic!)!);
      if (c) for (let i = 0; i < r.mag.length; i++) r.mag[i] -= c.tf[i];
      tf = { ...r, ready: this.tf.located && this.tf.t.ready, delayMs: this.tf.located ? (this.tf.t.delay / this.tf.fs) * 1000 : NaN, drift: this.tf.cross ? this.tf.t.driftPpm : null };
    }
    this.send({ type: "frame", spl, rta, offsets, centres: Float32Array.from(this.centres), tf, noise: this.noise, peaks, problems });
  }

  private correction(i: Input) {
    if (!i.correction) return null;
    let c = this.corr.get(i.id);
    if (!c || c.bands !== this.centres.length || c.points !== i.correction.points) {
      c = { points: i.correction.points, bands: this.centres.length, rta: correctionAt(i.correction.points, this.centres), tf: correctionAt(i.correction.points, tfFreqs) };
      this.corr.set(i.id, c);
    }
    return c;
  }

  private startCal(id: string, level: number, weight?: "A" | "C") {
    const input = this.s.inputs.find((i) => i.id === id), c = this.channel(id);
    if (!input || !c) { this.send({ type: "calibrated", input: id, ok: false, why: "This input isn't running. Check that its device is connected." }); return; }
    this.cal = { input, level, weight, from: c.hist.total, hist: c.hist, fs: c.open.fs };
  }
  private finishCal() {
    const c = this.cal!; this.cal = null;
    const x = new Float64Array(Math.floor(c.fs * (c.weight ? 3.5 : 3)));
    c.hist.copy(c.hist.total - x.length, x);
    const r = c.weight ? checkReading(x, c.fs, c.level, c.weight) : checkCalibrator(x, c.fs, c.level, 1000);
    const m: CalResult = r.ok
      ? { type: "calibrated", input: c.input.id, ok: true, dbfs: r.dbfs, ...("note" in r && r.note ? { note: r.note } : {}), cal: { offset: r.offset, at: this.now(), level: c.level, ...(c.weight ? { weight: c.weight } : {}) } }
      : { type: "calibrated", input: c.input.id, ok: false, why: r.why };
    this.send(m);
  }
  closeAll() { for (const x of this.open) x.stream.close(); this.open = []; this.plan = ""; this.tf = null; this.spl.clear(); this.rta.clear(); this.cal = null; this.noise = { ...this.noise, on: false }; }
}
