// What part of the graphs is in view. The frequency range is shared, so the graphs stay lined up.
import { cell } from "./cell.ts";

export const LOW = 20, HIGH = 20000, SPAN = 80;
const TIGHTEST = 2 ** 0.5; // half an octave
export const freq = cell({ lo: LOW, hi: HIGH });
/** Top and height of the level scale for the spectrum. The heat map's colors follow it. */
export const scale = cell({ top: 100, span: SPAN });
/** Level range of the response graph, in dB. */
export const FULL_RESPONSE = { top: 18, bottom: -18 };
export const response = cell(FULL_RESPONSE);
let homeTop = 100;

export function setFreq(lo: number, hi: number) {
  if (hi < lo) [lo, hi] = [hi, lo];
  if (hi / lo < TIGHTEST) { const mid = Math.sqrt(lo * hi); lo = mid / Math.sqrt(TIGHTEST); hi = mid * Math.sqrt(TIGHTEST); }
  // Slide back into range rather than squash.
  if (lo < LOW) { hi = Math.min(HIGH, (hi * LOW) / lo); lo = LOW; }
  if (hi > HIGH) { lo = Math.max(LOW, (lo * HIGH) / hi); hi = HIGH; }
  freq.set({ lo, hi });
}
export function zoomFreq(at: number, factor: number) {
  const { lo, hi } = freq.get(), k = Math.max(factor, Math.log(TIGHTEST) / Math.log(hi / lo));
  setFreq(at * (lo / at) ** k, at * (hi / at) ** k);
}
export function panFreq(octaves: number) { const { lo, hi } = freq.get(); setFreq(lo * 2 ** octaves, hi * 2 ** octaves); }

export function setScale(top: number, span: number) {
  const now = scale.get();
  if (now.span === SPAN && span !== SPAN) homeTop = now.top;
  span = Math.max(6, Math.min(SPAN, span));
  scale.set({ span, top: Math.max(span - 40, Math.min(140, top)) });
}
export const moveScale = (d: number) => setScale(scale.get().top + d, scale.get().span);
export function setResponse(top: number, bottom: number) {
  const span = Math.max(3, Math.min(60, top - bottom)), mid = Math.max(-40, Math.min(40, (top + bottom) / 2));
  response.set({ top: mid + span / 2, bottom: mid - span / 2 });
}
const useAll = () => [freq.use(), scale.use(), response.use()] as const;
export function useZoomed() {
  const [f, s, r] = useAll();
  return f.lo > LOW * 1.001 || f.hi < HIGH * 0.999 || s.span !== SPAN || r.top !== FULL_RESPONSE.top || r.bottom !== FULL_RESPONSE.bottom;
}
export function resetZoom() {
  if (scale.get().span !== SPAN) scale.set({ top: homeTop, span: SPAN });
  freq.set({ lo: LOW, hi: HIGH }); response.set(FULL_RESPONSE);
}
