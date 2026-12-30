import type { SplReading } from "./dsp/spl.ts";
import type { Target } from "./dsp/target.ts";
import type { DeviceInfo } from "./engine/native.ts";
export type { DeviceInfo };

const COLORS = ["#ffb454", "#62b6ff", "#b7d968", "#e58ad6", "#6fdccb", "#ff7f66", "#b69cff", "#f2e36b"];
/** A color no other input is using. Past the hand-picked set, new hues are spread around the wheel. */
export function freeColor(used: string[], set = COLORS) {
  const pick = set.find((c) => !used.includes(c));
  if (pick) return pick;
  for (let n = 0; ; n++) {
    const h = (n * 137.508 + 20) % 360, l = n % 2 ? 0.8 : 0.62;
    const ch = (k: number) => { const x = (k + h / 30) % 12; return Math.round(255 * (l - 0.75 * Math.min(l, 1 - l) * Math.max(-1, Math.min(x - 3, 9 - x, 1)))).toString(16).padStart(2, "0"); };
    const c = `#${ch(0)}${ch(8)}${ch(4)}`;
    if (!used.includes(c)) return c;
  }
}

export type Calibration = { offset: number; at: number; level: number;
  /** Set when the level was typed in from another meter instead of read from a calibrator. */
  weight?: "A" | "C" };
export type Input = {
  id: string; name: string; api: string; device: string; channel: number; kind: "mic" | "line"; color: string;
  visible: boolean; nudge: number; cal?: Calibration; correction?: { name: string; points: [number, number][] };
};
export type Output = { api: string; device: string; channels: number[] };
export type Weight = "A" | "C";
export type Speed = "fast" | "slow";
export type Trace = { id: string; name: string; color: string; visible: boolean; at: number; mag: number[]; phase: number[]; coh: number[];
  /** For an average, how many mic positions went into it. */
  spots?: number };
export type Panels = { spectrum: boolean; heat: boolean; response: boolean };
export type Settings = {
  inputs: Input[]; output: Output | null; 
  /** The mics whose SPL is on show, and the weightings to show for each. Neither is ever empty while there is a mic. */
  splInputs: string[]; weights: Weight[];
  /** "noise" or an input id. */
  ref: string; mic: string | null;
  speed: Speed;
  rta: { perOct: number; seconds: number };
  tf: { seconds: number; size: number | "auto"; smooth: number; normalize: boolean };
  peakHold: boolean; target: Target;
  traces: Trace[]; calLevel: number; calBy: "calibrator" | "reading"; autoCheck: boolean;
  panels: Panels; heat: { input: string | null; seconds: number };
  /** The detached SPL window. transparency is 0 (solid) to 100 (only the number shows). */
  splWindow: { float: boolean; transparency: number };
};
export const defaults: Settings = {
  inputs: [], output: null, splInputs: [], weights: ["A"], ref: "noise", mic: null, speed: "slow",
  rta: { perOct: 12, seconds: 0.5 }, tf: { seconds: 4, size: "auto", smooth: 12, normalize: true },
  peakHold: false, target: { kind: "flat", lows: 6, highs: -3 },
  traces: [], calLevel: 94, calBy: "calibrator", autoCheck: true,
  panels: { spectrum: true, heat: false, response: true }, heat: { input: null, seconds: 30 }, splWindow: { float: true, transparency: 25 },
};

/** Noise level limits, dBFS RMS. The top leaves 12 dB for peaks. */
export const NOISE_MIN = -70, NOISE_MAX = -12, NOISE_START = -40;
export type Noise = { on: boolean; type: "pink" | "white"; db: number };

export type TfFrame = {
  mag: Float32Array; phase: Float32Array; coh: Float32Array; ready: boolean;
  delayMs: number; drift: number | null;
};
export type Frame = {
  type: "frame";
  spl: Record<string, SplReading>;
  rta: Record<string, Float32Array>;
  /** Calibration already included in each rta reading, in dB. */
  offsets: Record<string, number>;
  centres: Float32Array;
  tf: TfFrame | null;
  noise: Noise;
  /** Highest sample since the last frame on every input channel, keyed by deviceKey. */
  peaks: Record<string, Float32Array>;
  problems: string[];
};
export type CalResult = { type: "calibrated"; input: string; ok: boolean; why?: string; /** Set, but worth knowing. */ note?: string; cal?: Calibration; dbfs?: number };
export type FromEngine = Frame | CalResult | { type: "devices"; list: DeviceInfo[] } | { type: "delay"; ms: number | null };
export type ToEngine =
  | { type: "settings"; settings: Settings; listen: { api: string; device: string } | null }
  | { type: "noise"; noise: Noise }
  | { type: "rescan" } | { type: "resetSpl" } | { type: "resetMax"; input: string; weight: Weight } | { type: "resetTf" } | { type: "findDelay" }
  | { type: "setDelay"; ms: number }
  | { type: "calibrate"; input: string; level: number; weight?: "A" | "C" };

export const deviceKey = (api: string, device: string) => `${api}|${device}`;

/** One SPL number, as shown in the main window and the detached one. */
export type SplView = { input: string; weight: Weight; name: string; color: string; value: string; unit: string; max: string; band: SplBand | null };
export type SplBand = "ok" | "loud" | "over";
/** Green below 85, yellow from 85, red from 93, judged on the number as displayed. */
export function splBand(db: number): SplBand {
  const shown = Math.round(db * 10) / 10;
  return shown >= 93 ? "over" : shown >= 85 ? "loud" : "ok";
}

/** 1.0 saved one "view" instead of separate panels, and up to 1.2 there was one SPL mic with one weighting. */
export function upgrade(s: Partial<Settings> & { view?: string; splInput?: string | null; weight?: Weight }): Settings {
  const { view, splInput, weight, ...rest } = s;
  const splInputs = s.splInputs ?? (splInput ? [splInput] : []), weights = s.weights ?? (weight ? [weight] : defaults.weights);
  const panels = s.panels ?? (view ? { spectrum: view !== "response", heat: false, response: view !== "spectrum" } : defaults.panels);
  return { ...defaults, ...rest, panels, splInputs, weights, rta: { ...defaults.rta, ...s.rta }, tf: { ...defaults.tf, ...s.tf }, heat: { ...defaults.heat, ...s.heat }, target: { ...defaults.target, ...s.target }, splWindow: { ...defaults.splWindow, ...s.splWindow } };
}

export type UpdateState =
  | { kind: "idle" } | { kind: "checking" } | { kind: "current"; at: number }
  | { kind: "available"; version: string; notes: string; size: number }
  | { kind: "installing"; version: string; step: string; progress: number | null }
  | { kind: "failed"; why: string };

export type Bridge = {
  platform: string; version: string;
  load(): Promise<Settings>; save(s: Settings): void;
  micAccess(): Promise<"granted" | "denied">; openMicSettings(): void;
  toEngine(m: ToEngine): void; onEngine(fn: (m: FromEngine) => void): () => void;
  checkUpdate(): void; installUpdate(): void; onUpdate(fn: (s: UpdateState) => void): () => void;
  openReleases(): void;
  /** The detached SPL window. The main window feeds it, because that is where measurements arrive. */
  splWindow: {
    open(on: boolean): void; onOpen(fn: (on: boolean) => void): () => void;
    show(v: SplView[]): void; onShow(fn: (v: SplView[]) => void): () => void;
    resetMax(which: { input: string; weight: Weight }): void; onResetMax(fn: (which: { input: string; weight: Weight }) => void): () => void;
    onTransparency(fn: (t: number) => void): () => void;
    resize(w: number, h: number): void;
  };
};
