import type { Input, Weight } from "../shared.ts";
import { INK, Plot } from "./plot.tsx";
import { app, change, detached, engine, frame, history, noise, resetMax, setNoise, settings, splViews, useTick } from "./store.ts";
import { NOISE_MAX, NOISE_MIN } from "../shared.ts";

export const Tag = ({ input }: { input: Pick<Input, "name" | "color"> }) => (
  <span className="tag"><i style={{ background: input.color }} />{input.name}</span>
);
export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <div className="group" role="group" aria-label={label}>{options.map(([v, t]) => <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>;
}
const span = (sec: number) => (sec < 60 ? `${Math.floor(sec)} s` : sec < 3600 ? `${Math.floor(sec / 60)} min` : `${Math.floor(sec / 3600)} h ${Math.floor((sec % 3600) / 60)} min`);

/** Shows or hides a mic's numbers. One always stays on. */
const toggled = (ids: string[], id: string) => (ids.includes(id) ? (ids.length > 1 ? ids.filter((x) => x !== id) : ids) : [...ids, id]);

export function Meter({ onCalibrate }: { onCalibrate: () => void }) {
  const s = settings.use(), out = detached.use(), views = splViews();
  useTick(8);
  const mics = s.inputs.filter((i) => i.kind === "mic"), on = s.inputs.filter((i) => s.splInputs.includes(i.id)), one = on.length === 1;
  if (!on.length) return null;
  // The more numbers there are, the smaller they get.
  const size = views.length === 1 ? "" : views.length === 2 ? "two" : "many";
  const controls = (
    <div className="pair">
        <Seg label="Weighting" value={s.weights.join("")} options={[["A", "A"], ["C", "C"], ["AC", "A + C"]]} onChange={(v) => change({ weights: [...v] as Weight[] })} />
        <Seg label="Response speed" value={s.speed} options={[["fast", "Fast"], ["slow", "Slow"]]} onChange={(speed) => change({ speed })} />
      </div>
  );
  return (
    <section className="meter" aria-label="Sound level">
      <div className="meter-head">
        {one ? <Tag input={on[0]} /> : <h2>Sound level</h2>}
        <button className="small" onClick={() => { engine({ type: "resetSpl" }); history.clear(); }}>Reset all</button>
      </div>
      {mics.length > 1 && <div className="mics" role="group" aria-label="Mics to show">
        {mics.map((i) => <button key={i.id} className="small" aria-pressed={s.splInputs.includes(i.id)} onClick={() => change({ splInputs: toggled(s.splInputs, i.id) })}>{i.name}</button>)}</div>}
      {mics.length > 1 && controls}
      {out && <div className="away"><p>{views.length > 1 ? "The SPL numbers are" : "The SPL number is"} in {views.length > 1 ? "their" : "its"} own window.</p><button className="small" title="Press E" onClick={() => app.splWindow.open(false)}>Bring {views.length > 1 ? "them" : "it"} back</button></div>}
      {on.map((i) => {
        const r = frame?.spl[i.id], n = (v?: number) => (v === undefined || v < -150 ? "--" : (v + (i.cal?.offset ?? 0)).toFixed(1));
        return (
          <div key={i.id} className={one ? "mic" : "mic among"} role="group" aria-label={i.name}>
            {!one && <Tag input={i} />}
            {!out && <div className={!one && s.weights.length > 1 ? "nums side" : "nums"}>{views.filter((v) => v.input === i.id).map((v) => (
              <div key={v.weight} className={`big ${size}`}><b className={v.band ?? ""}>{v.value}</b>
                <div><button className="max" onClick={() => resetMax(v)} title="Reset the max" aria-label={`Max ${v.max} ${v.unit}. Press to reset.`}>Max <strong>{v.max}</strong></button><span>{v.unit}</span></div></div>))}</div>}
            {!i.cal && <p className="warn">{one ? "Not calibrated, so this isn't a true SPL reading." : "Not calibrated."} <button className="link" onClick={onCalibrate}>Calibrate this mic</button></p>}
            <dl>
              <div><dt>{s.weights.length > 1 ? "Leq" : "Average (Leq)"}{r ? ` over ${span(r.seconds)}` : ""}</dt><dd>{s.weights.map((w) => <span key={w}>{n(r?.[w].leq)}{s.weights.length > 1 && <small>{w}</small>}</span>)}</dd></div>
              <div><dt>Peak, C-weighted</dt><dd>{n(r?.peakC)}</dd></div>
            </dl>
          </div>
        );
      })}
      {!out && <button className="small detach" title="Press E" onClick={() => app.splWindow.open(true)}>Detach SPL</button>}
      {mics.length < 2 && controls}
      <div className="trend">
        <Plot label="Level over the last 10 minutes" draw={(g, wd, h) => {
          // dB SPL and dBFS can't share this scale, so once a mic is calibrated only calibrated ones are drawn.
          const from = on.some((i) => i.cal) ? on.filter((i) => i.cal) : on;
          const lines = from.flatMap((i) => s.weights.map((w) => ({ color: i.color, dashed: w === "C" && s.weights.length > 1, v: (history.get(i.id)?.[w] ?? []).map((x) => x + (i.cal?.offset ?? 0)) })));
          const floor = from.some((i) => i.cal) ? 30 : -90, hi = Math.ceil((lines.reduce((m, l) => l.v.reduce((a, b) => Math.max(a, b), m), floor) + 3) / 10) * 10, lo = hi - 40;
          g.font = '12px "Archivo Variable"'; g.fillStyle = INK.soft; g.textBaseline = "middle"; g.textAlign = "right";
          for (const y of [hi, hi - 20, lo]) { const py = 8 + ((h - 26) * (hi - y)) / 40; g.fillText(`${y}`, 28, py); g.strokeStyle = INK.grid; g.beginPath(); g.moveTo(34, py); g.lineTo(wd, py); g.stroke(); }
          for (const { color, dashed, v } of lines) {
            g.strokeStyle = color; g.lineWidth = 1.75; g.setLineDash(dashed ? [4, 3] : []); g.beginPath();
            v.forEach((x, i) => g.lineTo(wd - ((v.length - 1 - i) * (wd - 34)) / 600, 8 + ((h - 26) * (hi - Math.max(lo, x))) / 40)); g.stroke();
          }
          g.setLineDash([]);
          g.textAlign = "left"; g.fillStyle = INK.soft; g.fillText("10 min ago", 34, h - 7); g.textAlign = "right"; g.fillText("now", wd, h - 7);
          if (s.weights.length > 1) { g.textAlign = "center"; g.fillText("dashed is C", (wd + 34) / 2, h - 7); }
        }} />
      </div>
    </section>
  );
}

export function Strips({ onAdd }: { onAdd: () => void }) {
  const s = settings.use();
  useTick(15);
  const set = (id: string, p: Partial<Input>) => change({ inputs: s.inputs.map((i) => (i.id === id ? { ...i, ...p } : i)) });
  return (
    <section className="strips" aria-label="Inputs">
      <h2>Inputs</h2>
      <ul>
        {s.inputs.map((i) => {
          const z = frame?.spl[i.id]?.Z.fast ?? -200, pct = Math.max(0, Math.min(100, ((z + 80) / 80) * 100));
          return (
            <li key={i.id} className={i.visible ? "" : "off"}>
              <label className="strip-name"><input type="checkbox" checked={i.visible} style={{ accentColor: i.color }} onChange={(e) => set(i.id, { visible: e.target.checked })} aria-label={`Show ${i.name} on the spectrum`} /><Tag input={i} /></label>
              <div className="bar" role="img" aria-label={`Level ${z < -150 ? "none" : z.toFixed(0) + " dBFS"}`}><div style={{ width: `${pct}%`, background: i.color }} /></div>
              <label className="nudge">Shift <input type="number" step={1} min={-60} max={60} value={i.nudge} onChange={(e) => set(i.id, { nudge: Math.max(-60, Math.min(60, +e.target.value || 0)) })} /> dB</label>
            </li>
          );
        })}
      </ul>
      <button className="small" onClick={onAdd}>Add an input</button>
    </section>
  );
}

export function NoiseBar({ onSetup }: { onSetup: () => void }) {
  const s = settings.use(), n = noise.use(), o = s.output;
  return (
    <footer className={n.on ? "noise live" : "noise"} aria-label="Test noise">
      {o ? <button className="go" aria-pressed={n.on} onClick={() => setNoise({ on: !n.on })}>{n.on ? "Stop noise" : "Start noise"}</button> : <button className="go" onClick={onSetup}>Choose noise output</button>}
      <Seg label="Noise color" value={n.type} options={[["pink", "Pink"], ["white", "White"]]} onChange={(type) => setNoise({ type })} />
      <label className="level">Level
        <input type="range" min={NOISE_MIN} max={NOISE_MAX} step={1} value={n.db} onChange={(e) => setNoise({ db: +e.target.value })} aria-valuetext={`${n.db} dBFS`} />
        <output>{n.db} dBFS</output></label>
      <span className="soft">{o ? `${n.on ? "Playing" : "Plays"} on ${o.device}, ${o.channels.length > 1 ? "outputs" : "output"} ${o.channels.map((c) => c + 1).join(", ")}. Esc stops it.` : "Noise needs an output before it can play."}</span>
    </footer>
  );
}
