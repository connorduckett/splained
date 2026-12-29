import { useState } from "react";
import { tfFreqs } from "../dsp/transfer.ts";
import { type Settings, type Trace } from "../shared.ts";
import { type Box, freqGrid, fx, hz, INK, levelGrid, Plot, readout, xf } from "./plot.tsx";
import { change, engine, frame, noise, say, settings, useTick } from "./store.ts";

const TRACE_COLORS = ["#e58ad6", "#b7d968", "#6fdccb", "#c9a2ff", "#ffe07a", "#ff8a8a"];
type Curve = { mag: ArrayLike<number>; phase: ArrayLike<number>; coh: ArrayLike<number> };

/** The curve's own average level from 100 Hz to 10 kHz, so 0 dB means "in line with the rest". */
function average(t: Curve) {
  let s = 0, w = 0;
  for (let i = 0; i < tfFreqs.length; i++) if (tfFreqs[i] >= 100 && tfFreqs[i] <= 10000 && Number.isFinite(t.mag[i])) { const c = t.coh[i] ** 2; s += t.mag[i] * c; w += c; }
  return w ? s / w : 0;
}

function status(s: Settings, noiseOn: boolean): string | null {
  if (!s.mic) return "Add a measurement mic in Settings to measure a response.";
  if (s.ref === "noise" && !s.output) return "Choose where the noise plays in Settings, or pick an input as the reference.";
  const t = frame?.tf;
  if (s.ref === "noise" && !noiseOn) return t?.ready ? "Noise is off. This is the last measurement." : "Start the noise to measure what comes back.";
  if (!t) return "Waiting for both signals.";
  if (Number.isNaN(t.delayMs)) return "Listening for the reference in the mic…";
  return t.ready ? null : "Measuring…";
}

export function Response() {
  const s = settings.use(), n = noise.use(), [typed, setTyped] = useState<string | null>(null), [options, setOptions] = useState(false);
  useTick(5);
  const tf = s.tf, t = frame?.tf, note = status(s, n.on);
  const setTf = (p: Partial<Settings["tf"]>) => change({ tf: { ...tf, ...p } });
  const capture = () => {
    if (!t?.ready) return;
    if (s.traces.length >= 6) return say("Six traces is the limit. Delete one first.");
    const used = new Set(s.traces.map((x) => x.color)), at = Date.now();
    const trace: Trace = { id: crypto.randomUUID(), name: `Trace ${s.traces.length + 1}, ${new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`, color: TRACE_COLORS.find((c) => !used.has(c))!, visible: true, at, mag: Array.from(t.mag), phase: Array.from(t.phase), coh: Array.from(t.coh) };
    change({ traces: [...s.traces, trace] });
  };
  const setTrace = (id: string, p: Partial<Trace>) => change({ traces: s.traces.map((x) => (x.id === id ? { ...x, ...p } : x)) });
  const ms = t && Number.isFinite(t.delayMs) ? t.delayMs : null;
  return (
    <section className="graph" aria-label="Response">
      <div className="graph-bar">
        <h2>Response</h2>
        <label>Sent
          <select value={s.ref} onChange={(e) => change({ ref: e.target.value })}>
            <option value="noise">Noise from SPLained</option>
            {s.inputs.filter((i) => i.id !== s.mic).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select></label>
        <label>Returned
          <select value={s.mic ?? ""} onChange={(e) => change({ mic: e.target.value, ref: s.ref === e.target.value ? "noise" : s.ref })}>
            {!s.mic && <option value="">No mic yet</option>}
            {s.inputs.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select></label>
        <button className="small" aria-expanded={options} onClick={() => setOptions(!options)}>Options</button>
        <button className="small push" onClick={capture} disabled={!t?.ready}>Save trace</button>
      </div>
      {options && <div className="graph-bar">
        <label>Smoothing
          <select value={tf.smooth} onChange={(e) => setTf({ smooth: +e.target.value })}>
            <option value={0}>None</option>{[48, 24, 12, 6, 3].map((x) => <option key={x} value={x}>1/{x} octave</option>)}
          </select></label>
        <label>Averaging
          <select value={tf.seconds} onChange={(e) => setTf({ seconds: +e.target.value })}>
            {[1, 2, 4, 8, 16, 32].map((x) => <option key={x} value={x}>{x} {x === 1 ? "second" : "seconds"}</option>)}
          </select></label>
        <label>FFT size
          <select value={tf.size} onChange={(e) => setTf({ size: e.target.value === "auto" ? "auto" : +e.target.value })}>
            <option value="auto">Auto, by frequency</option>{[4096, 8192, 16384, 32768].map((x) => <option key={x} value={x}>{x / 1024}K</option>)}
          </select></label>
        <label className="check"><input type="checkbox" checked={tf.normalize} onChange={(e) => setTf({ normalize: e.target.checked })} />Center on average</label>
        <button className="small" disabled={!t} onClick={() => engine({ type: "resetTf" })}>Restart average</button>
      </div>}
      <div className="delay">
        <label>Delay
          <input type="text" inputMode="decimal" value={typed ?? (ms === null ? "" : ms.toFixed(2))} placeholder="--" disabled={!t}
            onFocus={(e) => { setTyped(ms?.toFixed(2) ?? ""); e.target.select(); }} onChange={(e) => setTyped(e.target.value)}
            onBlur={() => setTyped(null)}
            onKeyDown={(e) => { if (e.key === "Enter") { const v = parseFloat(typed ?? ""); if (Number.isFinite(v) && Math.abs(v) < 2000) engine({ type: "setDelay", ms: v }); e.currentTarget.blur(); } if (e.key === "Escape") e.currentTarget.blur(); }} /> ms</label>
        {ms !== null && ms > 0 && <span className="soft">{(ms * 1.1286).toFixed(1)} ft, counting system latency</span>}
        <button className="small" disabled={!t} onClick={() => engine({ type: "findDelay" })}>Find delay</button>
        {t?.drift != null && ms !== null && <span className="soft">Following clock drift between devices ({t.drift.toFixed(0)} ppm)</span>}
        {note && <span className="note" role="status">{note}</span>}
      </div>
      {s.traces.length > 0 && (
        <ul className="traces" aria-label="Saved traces">
          {s.traces.map((x) => (
            <li key={x.id}>
              <input type="checkbox" checked={x.visible} aria-label={`Show ${x.name}`} style={{ accentColor: x.color }} onChange={(e) => setTrace(x.id, { visible: e.target.checked })} />
              <i style={{ background: x.color }} />
              <input type="text" value={x.name} aria-label="Trace name" maxLength={40} onChange={(e) => setTrace(x.id, { name: e.target.value })} />
              <button className="bare" onClick={() => { const all = s.traces; change({ traces: all.filter((y) => y.id !== x.id) }); }} aria-label={`Delete ${x.name}`}>Delete</button>
            </li>
          ))}
        </ul>
      )}
      <Plot label="Response of the system: level, phase and coherence by frequency" draw={(g, w, h, mouse) => {
        const split = h > 230, m: Box = { x: 46, y: 22, w: w - 62, h: split ? (h - 78) * 0.66 : h - 50 };
        const ph: Box = { x: 46, y: m.y + m.h + 28, w: m.w, h: h - m.y - m.h - 56 };
        const R = 18, y = (v: number) => m.y + (m.h * (R - v)) / (2 * R);
        freqGrid(g, m, !split); levelGrid(g, m, R, -R, 6, "left", (v) => (v > 0 ? `+${v}` : `${v}`));
        g.fillStyle = INK.soft; g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillText("dB", 6, 13);
        if (split) {
          freqGrid(g, ph, true); levelGrid(g, ph, 180, -180, 90, "left", (v) => `${v}°`);
          g.fillStyle = INK.soft; g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillText("Phase", 6, ph.y - 9);
        }
        const live: Curve | null = frame?.tf?.ready ? frame.tf : null, norm = settings.get().tf.normalize;
        const off = (c: Curve) => (norm ? average(c) : 0);
        const line = (c: Curve, color: string, width: number) => {
          const o = off(c);
          g.save(); g.beginPath(); g.rect(m.x, m.y, m.w, m.h); if (split) g.rect(ph.x, ph.y, ph.w, ph.h); g.clip();
          g.strokeStyle = color; g.lineJoin = "round";
          for (let i = 1; i < tfFreqs.length; i++) {
            if (!Number.isFinite(c.mag[i]) || !Number.isFinite(c.mag[i - 1])) continue;
            // The line thins to nothing where the measurement can't be trusted.
            g.globalAlpha = Math.max(0.12, Math.min(1, (Math.min(c.coh[i], c.coh[i - 1]) - 0.2) / 0.5));
            const x0 = fx(m, tfFreqs[i - 1]), x1 = fx(m, tfFreqs[i]);
            g.lineWidth = width; g.beginPath(); g.moveTo(x0, y(c.mag[i - 1] - o)); g.lineTo(x1, y(c.mag[i] - o)); g.stroke();
            if (split && Math.abs(c.phase[i] - c.phase[i - 1]) < 180) {
              const py = (v: number) => ph.y + (ph.h * (180 - v)) / 360;
              g.lineWidth = width * 0.75; g.beginPath(); g.moveTo(x0, py(c.phase[i - 1])); g.lineTo(x1, py(c.phase[i])); g.stroke();
            }
          }
          g.restore();
        };
        if (live) {
          const o = off(live), zero = y(0);
          g.save(); g.beginPath(); g.rect(m.x, m.y, m.w, m.h); g.clip();
          if (norm) for (const [color, from, to] of [[INK.over, m.y, zero], [INK.under, zero, m.y + m.h]] as const) {
            g.save(); g.beginPath(); g.rect(m.x, from, m.w, to - from); g.clip();
            g.beginPath();
            let open = false, last = 0;
            for (let i = 0; i < tfFreqs.length; i++) {
              const x = fx(m, tfFreqs[i]), ok = Number.isFinite(live.mag[i]) && live.coh[i] >= 0.3;
              if (ok && !open) g.moveTo(x, zero);
              if (ok) { g.lineTo(x, y(live.mag[i] - o)); last = x; }
              if (!ok && open) g.lineTo(last, zero);
              open = ok;
            }
            if (open) g.lineTo(last, zero);
            g.fillStyle = color; g.globalAlpha = 0.45; g.fill(); g.restore();
          }
          // Coherence, 0 to 1, across the top fifth of the graph.
          g.globalAlpha = 0.9; g.strokeStyle = "#8f9aa1"; g.lineWidth = 1.25; g.setLineDash([4, 3]); g.beginPath();
          for (let i = 0; i < tfFreqs.length; i++) g.lineTo(fx(m, tfFreqs[i]), m.y + 3 + (1 - live.coh[i]) * m.h * 0.2);
          g.stroke(); g.setLineDash([]); g.restore();
        }
        for (const x of settings.get().traces) if (x.visible) line({ mag: x.mag.map((v) => v ?? NaN), phase: x.phase.map((v) => v ?? NaN), coh: x.coh }, x.color, 1.75);
        if (live) line(live, INK.text, 2.25);
        if (live && norm) {
          g.textAlign = "right"; g.textBaseline = "alphabetic"; g.font = `12px "Archivo Variable"`;
          const keys: [string, string][] = [["Coherence, 1 at the top", "#8f9aa1"], ["Holes", INK.under], ["Buildups", INK.over]];
          let x = m.x + m.w;
          for (const [t2, c] of keys) { g.fillStyle = INK.soft; g.fillText(t2, x, 13); x -= g.measureText(t2).width + 14; g.fillStyle = c; g.fillRect(x, 5, 9, 9); x -= 12; }
        }
        if (mouse && mouse.x > m.x && mouse.x < m.x + m.w) {
          const i = Math.max(0, Math.min(tfFreqs.length - 1, Math.round(48 * Math.log2(xf(m, mouse.x) / 20))));
          const row = (c: Curve, color: string, name: string) => ({ color, text: `${name}  ${(c.mag[i] - off(c)).toFixed(1)} dB, ${c.phase[i]?.toFixed(0)}°, coherence ${c.coh[i]?.toFixed(2)}` });
          const rows = [...(live ? [row(live, INK.text, "Live")] : []), ...settings.get().traces.filter((x) => x.visible && x.mag[i] != null).map((x) => row(x, x.color, x.name))];
          if (rows.length) readout(g, m, fx(m, tfFreqs[i]), rows, hz(tfFreqs[i]));
        }
      }} />
    </section>
  );
}
