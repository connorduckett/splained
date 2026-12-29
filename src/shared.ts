import type { SplReading } from "./dsp/spl.ts";
import type { DeviceInfo } from "./engine/native.ts";
export type { DeviceInfo };

export const COLORS = ["#ffb454", "#62b6ff", "#b7d968", "#e58ad6", "#6fdccb", "#ff8a6b"];

export type Calibration = { offset: number; at: number; level: number };
export type Input = {
  id: string; name: string; api: string; device: string; channel: number; kind: "mic" | "line"; color: string;
  visible: boolean; nudge: number; cal?: Calibration; correction?: { name: string; points: [number, number][] };
};
export type Output = { api: string; device: string; channels: number[] };
export type Weight = "A" | "C";
export type Speed = "fast" | "slow";
export type Trace = { id: string; name: string; color: string; visible: boolean; at: number; mag: number[]; phase: number[]; coh: number[] };
export type Settings = {
  inputs: Input[]; output: Output | null; splInput: string | null;
  /** "noise" or an input id. */
  ref: string; mic: string | null;
  weight: Weight; speed: Speed;
  rta: { perOct: number; seconds: number };
  tf: { seconds: number; size: number | "auto"; smooth: number; normalize: boolean };
  traces: Trace[]; calLevel: number; autoCheck: boolean; view: "spectrum" | "response" | "both";
};
export const defaults: Settings = {
  inputs: [], output: null, splInput: null, ref: "noise", mic: null, weight: "A", speed: "slow",
  rta: { perOct: 12, seconds: 0.5 }, tf: { seconds: 4, size: "auto", smooth: 12, normalize: true },
  traces: [], calLevel: 94, autoCheck: true, view: "both",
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
  centres: Float32Array;
  tf: TfFrame | null;
  noise: Noise;
  /** Highest sample since the last frame on every input channel, keyed by deviceKey. */
  peaks: Record<string, Float32Array>;
  problems: string[];
};
export type CalResult = { type: "calibrated"; input: string; ok: boolean; why?: string; cal?: Calibration; dbfs?: number };
export type FromEngine = Frame | CalResult | { type: "devices"; list: DeviceInfo[] } | { type: "delay"; ms: number | null };
export type ToEngine =
  | { type: "settings"; settings: Settings; listen: { api: string; device: string } | null }
  | { type: "noise"; noise: Noise }
  | { type: "rescan" } | { type: "resetSpl" } | { type: "resetTf" } | { type: "findDelay" }
  | { type: "setDelay"; ms: number }
  | { type: "calibrate"; input: string; level: number };

export const deviceKey = (api: string, device: string) => `${api}|${device}`;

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
};
