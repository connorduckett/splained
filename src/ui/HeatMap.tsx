import { useRef } from "react";
import { PALETTE, ROW_MS, ROWS, track } from "./heat.ts";
import { ScaleButtons, usesBothScales } from "./Spectrum.tsx";
import { type Box, freqGrid, fx, hz, INK, Plot, readout } from "./plot.tsx";
import { change, settings, shown } from "./store.ts";
import { moveScale, scale } from "./zoom.ts";

/** Level over time for one input: newest at the top, lined up with the spectrum above it. */
export function HeatMap() {
  const s = settings.use(), level = scale.use();
  // Black to white covers most of the spectrum's scale, starting a little under its top.
  const top = level.top - level.span / 8, SPAN = level.span * 0.75;
  const input = s.inputs.find((i) => i.id === s.heat.input) ?? s.inputs.find((i) => s.splInputs.includes(i.id)) ?? s.inputs[0];
  const cache = useRef<{ canvas: HTMLCanvasElement; key: string; last: number } | null>(null);
  if (!input) return null;
  const offset = input.nudge + (input.cal?.offset ?? 0), shift = offset + (input.cal ? 0 : 120), units = input.cal ? "dB SPL" : "dBFS", show = (v: number) => (input.cal ? v : v - 120);
  return (
    <section className="graph" aria-label="Heat map">
      <div className="graph-bar">
        <h2>Heat map</h2>
        <label>Input
          <select value={input.id} onChange={(e) => change({ heat: { ...s.heat, input: e.target.value } })}>{s.inputs.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
        <label>Time
          <select value={s.heat.seconds} onChange={(e) => change({ heat: { ...s.heat, seconds: +e.target.value } })}>{[10, 30, 60].map((x) => <option key={x} value={x}>{x} seconds</option>)}</select></label>
        <span className="heat-key"><span>{+show(top - SPAN).toFixed(0)}</span><i style={{ background: `linear-gradient(90deg, ${PALETTE.filter((_, i) => i % 51 === 0).map((c) => `rgb(${c})`).join(",")})` }} /><span>{+show(top).toFixed(0)} {units}</span></span>
        {!s.panels.spectrum && <ScaleButtons />}
      </div>
      <Plot label={`Level of ${input.name} by frequency over the last ${s.heat.seconds} seconds`} draw={(g, w, h, mouse) => {
        const b: Box = { x: 46, y: 8, w: w - 46 - (usesBothScales(s) ? 50 : 16), h: h - 8 - 28 }, t = track(input.id), c = shown?.centres;
        freqGrid(g, b, true);
        if (t && c && c.length === t.bands) {
          const key = `${input.id}|${t.bands}|${top}|${SPAN}|${shift}`;
          let m = cache.current;
          if (!m || m.key !== key) {
            const canvas = document.createElement("canvas"); canvas.width = t.bands; canvas.height = ROWS;
            m = cache.current = { canvas, key, last: t.last - ROWS };
          }
          // Only new rows are colored; the rest of the picture is reused.
          const ctx = m.canvas.getContext("2d")!, line = ctx.createImageData(t.bands, 1);
          for (let r = Math.max(m.last + 1, t.last - ROWS + 1); r <= t.last; r++) {
            const y = ((r % ROWS) + ROWS) % ROWS;
            for (let k = 0; k < t.bands; k++) {
              const v = (t.rows[y * t.bands + k] + shift - (top - SPAN)) / SPAN, p = PALETTE[Math.max(0, Math.min(255, Math.round(v * 255)))];
              line.data.set([p[0], p[1], p[2], 255], k * 4);
            }
            ctx.putImageData(line, 0, y);
          }
          m.last = t.last;
          const half = Math.sqrt(c[1] / c[0]), x0 = fx(b, c[0] / half), x1 = fx(b, c[c.length - 1] * half);
          const rows = Math.round((s.heat.seconds * 1000) / ROW_MS), px = b.h / rows, newest = ((t.last % ROWS) + ROWS) % ROWS;
          g.save(); g.beginPath(); g.rect(b.x, b.y, b.w, b.h); g.clip(); g.imageSmoothingEnabled = false;
          // The buffer is a loop and runs oldest to newest, so draw it flipped, in two pieces.
          const piece = (from: number, n: number, y: number) => { if (n <= 0) return; g.save(); g.translate(0, y + n * px); g.scale(1, -1); g.drawImage(m!.canvas, 0, from, t.bands, n, x0, 0, x1 - x0, n * px); g.restore(); };
          const first = Math.min(rows, newest + 1);
          piece(newest + 1 - first, first, b.y);
          piece(ROWS - (rows - first), rows - first, b.y + first * px);
          g.restore();
          if (mouse && mouse.x > b.x && mouse.x < b.x + b.w && mouse.y > b.y && mouse.y < b.y + b.h) {
            const k = Math.max(0, Math.min(t.bands - 1, Math.floor(((mouse.x - x0) / (x1 - x0)) * t.bands))), ago = Math.floor((mouse.y - b.y) / px);
            const v = t.rows[((((t.last - ago) % ROWS) + ROWS) % ROWS) * t.bands + k];
            readout(g, b, Math.max(b.x, Math.min(b.x + b.w, fx(b, c[k]))), [{ color: input.color, text: v < -200 ? "Nothing recorded yet" : `${(v + offset).toFixed(1)} ${units}, ${((ago * ROW_MS) / 1000).toFixed(1)} s ago` }], hz(c[k]));
          }
        }
        g.font = '12px "Archivo Variable"'; g.fillStyle = INK.soft; g.textAlign = "right"; g.textBaseline = "middle";
        for (const f of [0, 0.5, 1]) g.fillText(f ? `${s.heat.seconds * f} s` : "now", b.x - 8, b.y + 6 + (b.h - 12) * f);
        return [{ box: b, scroll: (up) => moveScale((up * level.span) / 40) }];
      }} />
    </section>
  );
}
