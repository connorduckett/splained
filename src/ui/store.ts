import { useEffect, useState, useSyncExternalStore } from "react";
import { type Bridge, type CalResult, defaults, type DeviceInfo, type Frame, type Noise, NOISE_START, type Settings, type ToEngine, type UpdateState } from "../shared.ts";

declare global { interface Window { splained: Bridge } }
export const app = window.splained;

/** A value outside React that components can subscribe to. */
function cell<T>(value: T) {
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set(v: T) { value = v; for (const f of subs) f(); },
    use: () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => value),
  };
}
export const settings = cell<Settings>(defaults);
export const devices = cell<DeviceInfo[]>([]);
export const update = cell<UpdateState>({ kind: "idle" });
export const noise = cell<Noise>({ on: false, type: "pink", db: NOISE_START });
export const calibration = cell<{ input: string; busy: boolean; result: CalResult | null } | null>(null);
export const toast = cell<string | null>(null);
export const micDenied = cell(false);
export const problems = cell<string[]>([]);
const listen = cell<{ api: string; device: string } | null>(null);

/** The newest measurement. Graphs read it on every animation frame without re-rendering React. */
export let frame: Frame | null = null;
export const history: { id: string | null; values: number[] } = { id: null, values: [] };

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

export async function start() {
  settings.set(await app.load());
  app.onUpdate((s) => update.set(s));
  let sentNoise = 0;
  noise.set({ ...noise.get(), on: false });
  app.onEngine((m) => {
    if (m.type === "frame") {
      frame = m;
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
  setInterval(() => {
    const id = settings.get().splInput, r = id ? frame?.spl[id] : null;
    if (history.id !== id) { history.id = id; history.values = []; }
    if (r) { history.values.push(r[settings.get().weight].slow); if (history.values.length > 600) history.values.shift(); }
  }, 1000);
  if ((await app.micAccess()) === "denied") micDenied.set(true);
  push();
}
