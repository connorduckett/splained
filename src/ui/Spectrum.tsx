import type { Input, Settings } from "../shared.ts";
import { type Box, freqGrid, fx, hz, INK, levelGrid, Plot, readout, xf } from "./plot.tsx";
import { change, frame, moveScale, scaleTop, settings } from "./store.ts";

const SPAN = 80;
/** Calibrated and uncalibrated inputs together need a dB SPL scale and a dBFS one. */
export const usesBothScales = (s: Settings) => s.inputs.some((i) => i.cal) && s.inputs.some((i) => !i.cal);
export const ScaleButtons = () => (
  <div className="group push" role="group" aria-label="Move the level scale">
    <button className="small" onClick={() => moveScale(-10)} aria-label="Show quieter levels">Quieter</button>
    <button className="small" onClick={() => moveScale(10)} aria-label="Show louder levels">Louder</button>
  </div>
);
export function Spectrum() {
  const s = settings.use(), top = scaleTop.use();
  const shown = s.inputs.filter((i) => i.visible), spl = s.inputs.some((i) => i.cal), fs = s.inputs.some((i) => !i.cal);
  // dB SPL and dBFS share the graph: 120 dB SPL lines up with 0 dBFS.
  const value = (i: Input, v: number) => v + i.nudge + (i.cal ? 0 : 120);
  return (
    <section className="graph" aria-label="Spectrum">
      <div className="graph-bar">
        <h2>Spectrum</h2>
        <label>Bands
          <select value={s.rta.perOct} onChange={(e) => change({ rta: { ...s.rta, perOct: +e.target.value } })}>
            {[1, 3, 6, 12, 24].map((n) => <option key={n} value={n}>{n === 1 ? "1 octave" : `1/${n} octave`}</option>)}
          </select></label>
        <label>Averaging
          <select value={s.rta.seconds} onChange={(e) => change({ rta: { ...s.rta, seconds: +e.target.value } })}>
            <option value={0.125}>Fast</option><option value={0.5}>Half a second</option><option value={1}>1 second</option><option value={4}>4 seconds</option><option value={10}>10 seconds</option>
          </select></label>
        <ScaleButtons />
      </div>
      <Plot label="Live spectrum of the visible inputs" onWheel={(d) => moveScale(d > 0 ? -2 : 2)} draw={(g, w, h, mouse) => {
        const b: Box = { x: 46, y: 22, w: w - 46 - (spl && fs ? 50 : 16), h: h - 22 - 28 }, bottom = top - SPAN;
        const y = (v: number) => b.y + (b.h * (top - v)) / SPAN;
        freqGrid(g, b, true);
        levelGrid(g, b, top, bottom, 10, "left", (v) => `${spl ? v : v - 120}`);
        if (spl && fs) levelGrid(g, b, top, bottom, 10, "right", (v) => `${v - 120}`, false);
        g.fillStyle = INK.soft; g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillText(spl ? "dB SPL" : "dBFS", 6, 13);
        if (spl && fs) { g.textAlign = "right"; g.fillText("dBFS", w - 6, 13); }
        if (!frame) return;
        g.save(); g.beginPath(); g.rect(b.x, b.y, b.w, b.h); g.clip();
        const c = frame.centres, half = 2 ** (0.5 / s.rta.perOct);
        shown.forEach((i, n) => {
          const v = frame!.rta[i.id];
          if (!v || v.length !== c.length) return;
          g.beginPath();
          for (let k = 0; k < c.length; k++) {
            const yy = y(Math.max(-200, value(i, v[k])));
            if (s.rta.perOct > 12) g.lineTo(fx(b, c[k]), yy);
            else { g.lineTo(fx(b, c[k] / half), yy); g.lineTo(fx(b, c[k] * half), yy); }
          }
          g.strokeStyle = i.color; g.lineWidth = 2; g.lineJoin = "round"; g.stroke();
          if (n === 0) { g.lineTo(b.x + b.w + 40, b.y + b.h + 4); g.lineTo(b.x - 40, b.y + b.h + 4); g.closePath(); g.fillStyle = i.color + "2b"; g.fill(); }
        });
        g.restore();
        if (mouse && mouse.x > b.x && mouse.x < b.x + b.w && shown.length) {
          const f = xf(b, mouse.x); let k = 0;
          for (let j = 1; j < c.length; j++) if (Math.abs(Math.log(c[j] / f)) < Math.abs(Math.log(c[k] / f))) k = j;
          readout(g, b, fx(b, c[k]), shown.map((i) => ({ color: i.color, text: `${i.name}  ${((frame!.rta[i.id]?.[k] ?? -200)).toFixed(1)} ${i.cal ? "dB SPL" : "dBFS"}` })), hz(c[k]));
        }
      }} />
    </section>
  );
}
