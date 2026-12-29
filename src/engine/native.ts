export type DeviceInfo = { api: string; apiLabel: string; name: string; inputs: number; outputs: number; sampleRate: number; defaultInput: boolean; defaultOutput: boolean };
export type StreamOptions = { api: string; name: string; inputs: number; outputs: number; pick: number[]; outMask: number[] };
export interface AudioStream {
  /** One array per picked input, then the noise reference if the stream has outputs. */
  read(): Float32Array[];
  peaks(): Float32Array;
  generator(type: number, rms: number): void;
  status(): { sampleRate: number; dropped: number; dead: boolean; error: string };
  close(): void;
}
export type Backend = { devices(): DeviceInfo[]; open(o: StreamOptions): AudioStream };
