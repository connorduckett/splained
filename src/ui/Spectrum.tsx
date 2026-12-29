import type { Input, Settings } from "../shared.ts";
import * as hold from "./hold.ts";
import { type Box, freqGrid, fx, hz, INK, levelGrid, Plot, readout, stepFor, xf } from "./plot.tsx";
import { change, settings, shown } from "./store.ts";
import { moveScale, scale, setScale } from "./zoom.ts";

/** Calibrated and uncalibrated inputs together need a dB SPL scale and a dBFS one. */
export const usesBothScales = (s: Settings) => s.inputs.some((i) => i.cal) && s.inputs.some((i) => !i.cal);
export const ScaleButtons = () => (
  <div className="group push" role="group" aria-label="Move the level scale">
    <button className="small" onClick={() => moveScale(-scale.get().span / 8)} aria-label="Show quieter levels">Quieter</button>
    <button className="small" onClick={() => moveScale(scale.get().span / 8)} aria-label="Show louder levels">Louder</button>
  </div>
);

export function Spectrum() {
  const s = settings.use(), { top, span } = scale.use();
  const inputs = s.inputs.filter((i) => i.visible), spl = s.inputs.some((i) => i.cal), fs = s.inputs.some((i) => !i.cal);
  // dB SPL and dBFS share the graph: 120 dB SPL lines up with 0 dBFS.
  const place = (i: Input, raw: number) => raw + i.nudge + (i.cal?.offset ?? 120);
  return (
    <section className="graph" aria-label="Spectrum">
      <div className="graph-bar">
        <h2>Spectrum</h2>
        <label>Bands
          <select value={s.rta.perOct} onChange={(e) => change({ rta: { ...s.rta, perOct: +e.target.value } })}>
            {[1, 3, 6, 12, 24].map((n) => <option key={n} value={n}>{n === 1 ? "1 octave" : `1/${n} octave`}</option>)}
          </select></label>
        <label>Averaging
          <select value={s.rta.seconds} onChange={(e) => { hold.clear(); change({ rta: { ...s.rta, seconds: +e.target.value } }); }}>
            <option value={0.125}>Fast</option><option value={0.5}>Half a second</option><option value={1}>1 second</option><option value={4}>4 seconds</option><option value={10}>10 seconds</option>
          </select></label>
        <label className="check"><input type="checkbox" checked={s.peakHold} onChange={(e) => { hold.clear(); change({ peakHold: e.target.checked }); }} />Peak hold</label>
        {s.peakHold && <button className="small" onClick={() => hold.clear()}>Clear peaks</button>}
        <ScaleButtons />
      </div>
      <Plot label="Live spectrum of the visible inputs" draw={(g, w, h, mouse) => {
        const b: Box = { x: 46, y: 22, w: w - 46 - (spl && fs ? 50 : 16), h: h - 22 - 28 }, bottom = top - span, step = stepFor(span, b.h, [1, 2, 5, 10, 20]);
        const y = (v: number) => b.y + (b.h * (top - v)) / span;
        freqGrid(g, b, true);
        levelGrid(g, b, top, bottom, step, "left", (v) => `${spl ? v : v - 120}`);
        if (spl && fs) levelGrid(g, b, top, bottom, step, "right", (v) => `${v - 120}`, false);
        g.fillStyle = INK.soft; g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillText(spl ? "dB SPL" : "dBFS", 6, 13);
        if (spl && fs) { g.textAlign = "right"; g.fillText("dBFS", w - 6, 13); }
        const zones = [{ box: b, level: { top, bottom, set: (t: number, l: number) => setScale(t, t - l) }, scroll: (up: number) => moveScale((up * span) / 40) }];
        const f = shown;
        if (!f || f.centres.length < 2) return zones;
        g.save(); g.beginPath(); g.rect(b.x, b.y, b.w, b.h); g.clip();
        const c = f.centres, half = Math.sqrt(c[1] / c[0]), smooth = half < 2 ** (0.5 / 12) * 0.999;
        const trace = (at: (k: number) => number) => {
          g.beginPath();
          for (let k = 0; k < c.length; k++) {
            const yy = y(Math.max(-200, at(k)));
            if (smooth) g.lineTo(fx(b, c[k]), yy);
            else { g.lineTo(fx(b, c[k] / half), yy); g.lineTo(fx(b, c[k] * half), yy); }
          }
        };
        g.lineJoin = "round";
        inputs.forEach((i, n) => {
          const v = f.rta[i.id], o = f.offsets[i.id] ?? 0, p = s.peakHold && hold.held(i.id);
          if (!v || v.length !== c.length) return;
          if (p && p.length === c.length) { trace((k) => place(i, p[k])); g.strokeStyle = i.color + "b0"; g.lineWidth = 1; g.stroke(); }
          trace((k) => place(i, v[k] - o));
          g.strokeStyle = i.color; g.lineWidth = 2; g.stroke();
          if (n === 0) { g.lineTo(b.x + b.w + 40, b.y + b.h + 4); g.lineTo(b.x - 40, b.y + b.h + 4); g.closePath(); g.fillStyle = i.color + "2b"; g.fill(); }
        });
        g.restore();
        if (mouse && mouse.x > b.x && mouse.x < b.x + b.w && inputs.length) {
          const at = xf(b, mouse.x); let k = 0;
          for (let j = 1; j < c.length; j++) if (Math.abs(Math.log(c[j] / at)) < Math.abs(Math.log(c[k] / at))) k = j;
          readout(g, b, Math.max(b.x, Math.min(b.x + b.w, fx(b, c[k]))), inputs.map((i) => {
            const cal = i.cal?.offset ?? 0, p = s.peakHold ? hold.held(i.id)?.[k] : undefined;
            return { color: i.color, text: `${i.name}  ${((f.rta[i.id]?.[k] ?? -200) - (f.offsets[i.id] ?? 0) + cal).toFixed(1)} ${i.cal ? "dB SPL" : "dBFS"}${p === undefined ? "" : `, peak ${(p + cal).toFixed(1)}`}` };
          }), hz(c[k]));
        }
        return zones;
      }} />
    </section>
  );
}
