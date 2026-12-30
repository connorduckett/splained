import { useMemo, useState } from "react";
import { parseCorrection } from "../dsp/spectrum.ts";
import { type Curve, levelOver, spatialAverage, type Target, targetCurve } from "../dsp/target.ts";
import { tfFreqs } from "../dsp/transfer.ts";
import { freeColor, type Settings, type Trace } from "../shared.ts";
import { type Box, FONT, freqGrid, fx, hz, INK, levelGrid, Plot, readout, stepFor, xf } from "./plot.tsx";
import { usesBothScales } from "./Spectrum.tsx";
import { change, engine, noise, paused, say, settings, shown, useTick } from "./store.ts";
import { response, setResponse } from "./zoom.ts";

const TRACE_COLORS = ["#e58ad6", "#b7d968", "#6fdccb", "#c9a2ff", "#ffe07a", "#ff8a8a"], MOST = 12;

function status(s: Settings, noiseOn: boolean): string | null {
  if (paused.get()) return "Paused.";
  if (!s.mic) return "Add a measurement mic in Settings to measure a response.";
  if (s.ref === "noise" && !s.output) return "Choose where the noise plays in Settings, or pick an input as the reference.";
  const t = shown?.tf;
  if (s.ref === "noise" && !noiseOn) return t?.ready ? "Noise is off. This is the last measurement." : "Start the noise to measure what comes back.";
  if (!t) return "Waiting for both signals.";
  if (Number.isNaN(t.delayMs)) return "Listening for the reference in the mic…";
  return t.ready ? null : "Measuring…";
}

function TargetPicker({ target }: { target: Target }) {
  const set = (p: Partial<Target>) => change({ target: { ...target, ...p } });
  const load = async (f: File | undefined) => {
    if (!f) return;
    const points = f.size < 1e6 ? parseCorrection(await f.text()) : null;
    if (!points) return say("That file doesn't have frequency and dB columns SPLained can read.");
    set({ kind: "file", file: { name: f.name, points } });
  };
  const amount = (label: string, key: "lows" | "highs", min: number, max: number) => (
    <label>{label} <input type="number" min={min} max={max} step={1} value={target[key]} onChange={(e) => set({ [key]: Math.max(min, Math.min(max, +e.target.value || 0)) })} /> dB</label>
  );
  return <>
    <label>Target
      <select value={target.kind} onChange={(e) => set({ kind: e.target.value as Target["kind"] })}>
        <option value="flat">Flat</option><option value="house">House curve</option><option value="file">{target.file ? target.file.name : "From a file"}</option>
      </select></label>
    {target.kind === "house" && <>{amount("Lows", "lows", -6, 18)}{amount("Highs", "highs", -18, 6)}</>}
    {target.kind === "file" && <label className="button small">Choose file<input type="file" accept=".txt,.csv,.frd,.cal" onChange={(e) => { load(e.target.files?.[0]); e.target.value = ""; }} /></label>}
  </>;
}

export function Response() {
  const s = settings.use(), n = noise.use(), view = response.use(), [typed, setTyped] = useState<string | null>(null), [options, setOptions] = useState(false);
  paused.use(); useTick(5);
  const tf = s.tf, t = shown?.tf, note = status(s, n.on);
  const target = useMemo(() => targetCurve(s.target), [s.target]);
  // Settings files store gaps as null.
  const traces = useMemo(() => s.traces.map((x) => ({ ...x, mag: x.mag.map((v) => v ?? NaN), phase: x.phase.map((v) => v ?? NaN) })), [s.traces]);
  const spots = traces.filter((x) => x.visible && !x.spots);
  const setTf = (p: Partial<Settings["tf"]>) => change({ tf: { ...tf, ...p } });
  const add = (name: string, c: { mag: number[]; phase: number[]; coh: number[] }, count?: number) => {
    if (s.traces.length >= MOST) return say(`${MOST} traces is the limit. Delete one first.`);
    change({ traces: [...s.traces, { id: crypto.randomUUID(), name, color: freeColor(s.traces.map((x) => x.color), TRACE_COLORS), visible: true, at: Date.now(), ...c, ...(count ? { spots: count } : {}) }] });
  };
  const capture = () => { if (t?.ready) add(`Trace ${s.traces.length + 1}, ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`, { mag: Array.from(t.mag), phase: Array.from(t.phase), coh: Array.from(t.coh) }); };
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
        {ms !== null && ms > 0 && <span className="soft" title="Counts system latency as well as distance">{(ms * 1.1286).toFixed(1)} ft</span>}
        <button className="small" disabled={!t} onClick={() => engine({ type: "findDelay" })}>Find delay</button>
        <TargetPicker target={s.target} />
        {t?.drift != null && ms !== null && <span className="soft">Following clock drift between devices ({t.drift.toFixed(0)} ppm)</span>}
        {note && <span className="note" role="status">{note}</span>}
      </div>
      {s.traces.length > 0 && (
        <div className="traces">
          <ul aria-label="Saved traces">
            {s.traces.map((x) => (
              <li key={x.id}>
                <input type="checkbox" checked={x.visible} aria-label={`Show ${x.name}`} style={{ accentColor: x.color }} onChange={(e) => setTrace(x.id, { visible: e.target.checked })} />
                <i style={{ background: x.color, height: x.spots ? 5 : 3 }} />
                <input type="text" value={x.name} aria-label="Trace name" maxLength={40} onChange={(e) => setTrace(x.id, { name: e.target.value })} />
                <button className="bare" onClick={() => change({ traces: s.traces.filter((y) => y.id !== x.id) })} aria-label={`Delete ${x.name}`}>Delete</button>
              </li>
            ))}
          </ul>
          {spots.length > 1 ? <button className="small" onClick={() => add(`Average of ${spots.length} spots`, spatialAverage(spots), spots.length)}>Average {spots.length} traces</button>
            : <span className="soft">Save a trace at each mic spot, then average them.</span>}
        </div>
      )}
      <Plot label="Response of the system: level, phase and coherence by frequency" draw={(g, w, h, mouse) => {
        const split = h > 230, m: Box = { x: 46, y: 22, w: w - 46 - (usesBothScales(s) ? 50 : 16), h: split ? (h - 78) * 0.66 : h - 50 };
        const ph: Box = { x: 46, y: m.y + m.h + 28, w: m.w, h: h - m.y - m.h - 56 };
        const { top, bottom } = view, range = top - bottom, y = (v: number) => m.y + (m.h * (top - v)) / range;
        freqGrid(g, m, !split); levelGrid(g, m, top, bottom, stepFor(range, m.h, [1, 3, 6, 12]), "left", (v) => (v > 0 ? `+${v}` : `${v}`));
        g.fillStyle = INK.soft; g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillText("dB", 6, 13);
        if (split) {
          freqGrid(g, ph, true); levelGrid(g, ph, 180, -180, 90, "left", (v) => `${v}°`);
          g.fillStyle = INK.soft; g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillText("Phase", 6, ph.y - 9);
        }
        const live: Curve | null = shown?.tf?.ready ? shown.tf : null, norm = tf.normalize, seen = traces.filter((x) => x.visible);
        const off = (c: Curve) => (norm ? levelOver(c, target) : 0), X = tfFreqs.map((f) => fx(m, f)), clip = (...boxes: Box[]) => { g.beginPath(); for (const b of boxes) g.rect(b.x, b.y, b.w, b.h); g.clip(); };
        // The shading judges the average of the room when there is one, otherwise the live mic.
        const average = seen.findLast((x) => x.spots), judged: Curve | null = average ?? live, lift = norm || !judged ? 0 : levelOver(judged, target);
        const goal = (i: number) => y(target[i] + lift);
        if (judged) {
          const o = off(judged);
          for (const [color, edge] of [[INK.over, m.y - 9999], [INK.under, m.y + m.h + 9999]] as const) {
            g.save(); clip(m);
            // Only the side of the target line this color belongs to.
            g.beginPath(); g.moveTo(X[0], edge); X.forEach((x, i) => g.lineTo(x, goal(i))); g.lineTo(X[X.length - 1], edge); g.clip();
            g.beginPath();
            for (let i = 0; i < X.length; i++) {
              const ok = (k: number) => k < X.length && Number.isFinite(judged.mag[k]) && judged.coh[k] >= 0.3;
              if (!ok(i)) continue;
              const from = i; g.moveTo(X[i], goal(i));
              while (ok(i)) { g.lineTo(X[i], y(judged.mag[i] - o)); i++; }
              for (let k = i - 1; k >= from; k--) g.lineTo(X[k], goal(k));
            }
            g.fillStyle = color; g.globalAlpha = 0.45; g.fill(); g.restore();
          }
        }
        if (s.target.kind !== "flat") { g.save(); clip(m); g.strokeStyle = INK.text; g.lineWidth = 1.5; g.setLineDash([9, 5]); g.beginPath(); X.forEach((x, i) => g.lineTo(x, goal(i))); g.stroke(); g.restore(); }
        if (live) { // Coherence, 0 to 1, across the top fifth of the graph.
          g.save(); clip(m); g.globalAlpha = 0.9; g.strokeStyle = "#8f9aa1"; g.lineWidth = 1.25; g.setLineDash([4, 3]); g.beginPath();
          X.forEach((x, i) => g.lineTo(x, m.y + 3 + (1 - live.coh[i]) * m.h * 0.2)); g.stroke(); g.restore();
        }
        const line = (c: Curve, color: string, width: number) => {
          const o = off(c), py = (v: number) => ph.y + (ph.h * (180 - v)) / 360;
          // The line thins to nothing where the measurement can't be trusted, in four steps.
          const trust = (i: number) => Math.max(0.12, Math.min(1, Math.ceil(((Math.min(c.coh[i], c.coh[i - 1]) - 0.2) / 0.5) * 4) / 4));
          const run = (v: ArrayLike<number>, at: (v: number) => number, thick: number, jump: number) => {
            g.lineWidth = thick; let a = -1;
            for (let i = 1; i < X.length; i++) {
              const ok = Number.isFinite(v[i]) && Number.isFinite(v[i - 1]) && Math.abs(v[i] - v[i - 1]) < jump, t = ok ? trust(i) : -1;
              if (t !== a) { if (a > 0) g.stroke(); a = t; if (ok) { g.globalAlpha = t; g.beginPath(); g.moveTo(X[i - 1], at(v[i - 1])); } }
              if (ok) g.lineTo(X[i], at(v[i]));
            }
            if (a > 0) g.stroke();
          };
          g.save(); clip(...(split ? [m, ph] : [m])); g.strokeStyle = color; g.lineJoin = "round";
          run(c.mag, (v) => y(v - o), width, Infinity);
          if (split) run(c.phase, py, width * 0.75, 180);
          g.restore();
        };
        for (const x of seen) line(x, x.color, x.spots ? 3.25 : 1.75);
        if (live) line(live, INK.text, average ? 1.5 : 2.25);
        if (judged) {
          g.textAlign = "right"; g.textBaseline = "alphabetic"; g.font = `12px ${FONT}`;
          const against = s.target.kind === "flat" ? "" : " over target", under = s.target.kind === "flat" ? "" : " under target", who = average ? ` in ${average.name}` : "";
          let x = m.x + m.w;
          for (const [text, c] of [...(live ? [["Coherence, 1 at the top", "#8f9aa1"]] : []), [`Holes${under}`, INK.under], [`Buildups${against}${who}`, INK.over]]) { g.fillStyle = INK.soft; g.fillText(text, x, 13); x -= g.measureText(text).width + 14; g.fillStyle = c; g.fillRect(x, 5, 9, 9); x -= 12; }
        }
        if (mouse && mouse.x > m.x && mouse.x < m.x + m.w) {
          const i = Math.max(0, Math.min(tfFreqs.length - 1, Math.round(48 * Math.log2(xf(m, mouse.x) / 20))));
          const row = (c: Curve, color: string, name: string) => ({ color, text: `${name}  ${(c.mag[i] - off(c)).toFixed(1)} dB${Number.isFinite(c.phase[i]) ? `, ${c.phase[i].toFixed(0)}°` : ""}, coherence ${c.coh[i]?.toFixed(2)}` });
          const rows = [...(live ? [row(live, INK.text, "Live")] : []), ...seen.filter((x) => Number.isFinite(x.mag[i])).map((x) => row(x, x.color, x.name))];
          if (rows.length && s.target.kind !== "flat") rows.push({ color: INK.soft, text: `Target  ${(target[i] + lift).toFixed(1)} dB` });
          if (rows.length) readout(g, m, X[i], rows, hz(tfFreqs[i]));
        }
        return [{ box: m, level: { top, bottom, set: setResponse }, scroll: (up) => setResponse(top + (up * range) / 24, bottom + (up * range) / 24) }, ...(split ? [{ box: ph }] : [])];
      }} />
    </section>
  );
}
