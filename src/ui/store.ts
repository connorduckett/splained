import { cell } from "./cell.ts";
import * as heat from "./heat.ts";
import * as hold from "./hold.ts";
import { useEffect, useState } from "react";
import { type Bridge, type CalResult, defaults, type DeviceInfo, type Frame, type Noise, NOISE_START, type Settings, splBand, type SplView, type ToEngine, type UpdateState, type Weight } from "../shared.ts";

declare global { interface Window { splained: Bridge } }
export const app = window.splained;

export const settings = cell<Settings>(defaults);
export const devices = cell<DeviceInfo[]>([]);
export const update = cell<UpdateState>({ kind: "idle" });
export const noise = cell<Noise>({ on: false, type: "pink", db: NOISE_START });
export const calibration = cell<{ input: string; busy: boolean; result: CalResult | null } | null>(null);
export const toast = cell<string | null>(null);
export const micDenied = cell(false);
export const problems = cell<string[]>([]);
/** Whether the SPL number is in its own window. */
export const detached = cell(false);
/** Freezes the graphs. The SPL reading and any noise carry on. */
export const paused = cell(false);
const listen = cell<{ api: string; device: string } | null>(null);

/** The newest measurement. Graphs read it on every animation frame without re-rendering React. */
export let frame: Frame | null = null;
/** What the graphs draw: the newest measurement, or the one they were paused on. */
export let shown: Frame | null = null;
/** Slow levels once a second for the last 10 minutes, for every mic and weighting, in dBFS. */
export const history = new Map<string, Record<Weight, number[]>>();

const push = () => app.toEngine({ type: "settings", settings: settings.get(), listen: listen.get() });
export function change(patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)) {
  const s = settings.get();
  settings.set({ ...s, ...(typeof patch === "function" ? patch(s) : patch) });
  app.save(settings.get()); push();
}
export function setListen(l: { api: string; device: string } | null) { listen.set(l); push(); }
export const engine = (m: ToEngine) => app.toEngine(m);
export function setNoise(p: Partial<Noise>) { noise.set({ ...noise.get(), ...p }); engine({ type: "noise", noise: noise.get() }); }
let toastTimer = 0;
export function say(m: string) { toast.set(m); clearTimeout(toastTimer); toastTimer = window.setTimeout(() => toast.set(null), 5000); }

export function useTick(hz: number) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), 1000 / hz); return () => clearInterval(t); }, [hz]);
}

/** Every SPL number on show, for the main window and the detached one. */
export function splViews(): SplView[] {
  const s = settings.get();
  return s.inputs.filter((i) => s.splInputs.includes(i.id)).flatMap((i) => s.weights.map((weight) => {
    const w = frame?.spl[i.id]?.[weight], off = i.cal?.offset ?? 0, now = w?.[s.speed];
    const text = (v?: number) => (v === undefined || v < -150 ? "--" : (v + off).toFixed(1));
    return {
      input: i.id, weight, name: i.name, color: i.color, value: text(now), unit: i.cal ? `dB${weight}` : `dBFS ${weight}`,
      max: text(s.speed === "fast" ? w?.maxFast : w?.maxSlow),
      // The colors are dB SPL limits, so they mean nothing until the mic is calibrated.
      band: i.cal && now !== undefined && now > -150 ? splBand(now + off) : null,
    };
  }));
}
export const resetMax = (which: { input: string; weight: Weight }) => engine({ type: "resetMax", input: which.input, weight: which.weight });

export async function start() {
  settings.set(await app.load());
  app.onUpdate((s) => update.set(s));
  let sentNoise = 0;
  noise.set({ ...noise.get(), on: false });
  app.onEngine((m) => {
    if (m.type === "frame") {
      frame = m;
      if (!paused.get()) { shown = m; heat.push(m); hold.push(m); }
      if (m.problems.join() !== problems.get().join()) problems.set(m.problems);
      // The engine can stop the noise on its own, for example when the output is unplugged.
      const n = noise.get();
      if (n.on && !m.noise.on) { if (++sentNoise > 6) { sentNoise = 0; noise.set({ ...n, on: false }); } } else sentNoise = 0;
    } else if (m.type === "devices") devices.set(m.list);
    else if (m.type === "calibrated") {
      calibration.set({ input: m.input, busy: false, result: m });
      if (m.ok) change((s) => ({ inputs: s.inputs.map((i) => (i.id === m.input ? { ...i, cal: m.cal } : i)) }));
    } else if (m.type === "delay") say(m.ms === null ? "Couldn't find the reference in the mic. Raise the level or check the inputs." : `Delay set to ${m.ms.toFixed(2)} ms.`);
  });
  app.splWindow.onOpen((on) => detached.set(on));
  app.splWindow.onResetMax(resetMax);
  setInterval(() => { if (detached.get()) app.splWindow.show(splViews()); }, 125);
  setInterval(() => {
    const mics = settings.get().inputs.filter((i) => i.kind === "mic");
    for (const id of history.keys()) if (!mics.some((i) => i.id === id)) history.delete(id);
    for (const { id } of mics) {
      const r = frame?.spl[id], h = history.get(id) ?? { A: [], C: [] };
      if (!r) continue;
      history.set(id, h);
      for (const w of ["A", "C"] as const) { h[w].push(r[w].slow); if (h[w].length > 600) h[w].shift(); }
    }
  }, 1000);
  if ((await app.micAccess()) === "denied") micDenied.set(true);
  push();
}
