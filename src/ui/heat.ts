import type { Frame } from "../shared.ts";

/** Rows are 50 ms apart, so a minute of history is 1,200 rows. */
export const ROW_MS = 50, ROWS = 1200;
type Track = { bands: number; rows: Float32Array; last: number };
const tracks = new Map<string, Track>();

/** Levels are kept in dBFS and calibrated when drawn, so calibrating never leaves two scales in one picture. */
function store(t: Track, row: number, v: Float32Array, offset: number) {
  for (let k = 0; k < t.bands; k++) t.rows[row * t.bands + k] = v[k] - offset;
}

/** Remembers every input's spectrum, so opening the map or switching inputs shows the past minute. */
export function push(f: Frame, now = performance.now()) {
  const slot = Math.floor(now / ROW_MS);
  for (const id of tracks.keys()) if (!f.rta[id]) tracks.delete(id);
  for (const [id, v] of Object.entries(f.rta)) {
    let t = tracks.get(id);
    if (!t || t.bands !== v.length) tracks.set(id, (t = { bands: v.length, rows: new Float32Array(v.length * ROWS).fill(-300), last: slot - 1 }));
    // A late frame fills the rows it missed, which keeps the time scale true. After a pause the gap stays blank.
    const gap = slot - t.last > 10;
    for (let s = Math.max(t.last + 1, slot - ROWS + 1); s <= slot; s++) if (gap && s < slot) t.rows.fill(-300, (s % ROWS) * t.bands, (s % ROWS + 1) * t.bands); else store(t, s % ROWS, v, f.offsets[id] ?? 0);
    t.last = Math.max(t.last, slot);
  }
}
/** For an input that now listens to something else. */
export const forget = (id: string) => tracks.delete(id);
export const track = (id: string | null) => (id ? tracks.get(id) : undefined);

const STOPS: [number, number, number][] = [[13, 15, 17], [44, 27, 84], [138, 42, 107], [229, 85, 61], [255, 180, 84], [255, 246, 216]];
/** Quiet to loud, always getting lighter, so it reads without relying on hue. */
export const PALETTE = Array.from({ length: 256 }, (_, i) => {
  const x = (i / 255) * (STOPS.length - 1), k = Math.min(STOPS.length - 2, Math.floor(x)), f = x - k;
  return STOPS[k].map((c, j) => Math.round(c + (STOPS[k + 1][j] - c) * f)) as [number, number, number];
});
