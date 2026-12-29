import type { Frame } from "../shared.ts";

/** Highest level each band has reached, per input, in dBFS so later calibration still applies. */
const peaks = new Map<string, Float32Array>();
export function push(f: Frame) {
  for (const id of peaks.keys()) if (!f.rta[id]) peaks.delete(id);
  for (const [id, v] of Object.entries(f.rta)) {
    const o = f.offsets[id] ?? 0, p = peaks.get(id);
    if (!p || p.length !== v.length) peaks.set(id, v.map((x) => x - o));
    else for (let k = 0; k < v.length; k++) if (v[k] - o > p[k]) p[k] = v[k] - o;
  }
}
export const held = (id: string) => peaks.get(id);
export const clear = (id?: string) => { if (id) peaks.delete(id); else peaks.clear(); };
