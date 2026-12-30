import type { Input } from "../shared.ts";
import { INK, Plot } from "./plot.tsx";
import { app, change, detached, engine, frame, history, noise, resetMax, setNoise, settings, splView, useTick } from "./store.ts";
import { NOISE_MAX, NOISE_MIN } from "../shared.ts";

export const Tag = ({ input }: { input: Pick<Input, "name" | "color"> }) => (
  <span className="tag"><i style={{ background: input.color }} />{input.name}</span>
);
export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <div className="group" role="group" aria-label={label}>{options.map(([v, t]) => <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>;
}
const span = (sec: number) => (sec < 60 ? `${Math.floor(sec)} s` : sec < 3600 ? `${Math.floor(sec / 60)} min` : `${Math.floor(sec / 3600)} h ${Math.floor((sec % 3600) / 60)} min`);

export function Meter({ onCalibrate }: { onCalibrate: () => void }) {
  const s = settings.use(), out = detached.use(), view = splView();
  useTick(8);
  const input = s.inputs.find((i) => i.id === s.splInput), r = input && frame?.spl[input.id], mics = s.inputs.filter((i) => i.kind === "mic");
  if (!input) return null;
  const off = input.cal?.offset ?? 0, w = r?.[s.weight], n = (v?: number) => (v === undefined || v < -150 ? "--" : (v + off).toFixed(1));
  return (
    <section className="meter" aria-label="Sound level">
      <div className="meter-head">
        {mics.length > 1
          ? <select aria-label="Mic used for the level reading" value={input.id} onChange={(e) => change({ splInput: e.target.value })}>{mics.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
          : <Tag input={input} />}
        <button className="small" onClick={() => { engine({ type: "resetSpl" }); history.values = []; }}>Reset all</button>
      </div>
      {out ? <div className="away"><p>The SPL number is in its own window.</p><button className="small" title="Press E" onClick={() => app.splWindow.open(false)}>Bring it back</button></div> : <>
        <div className="big"><b className={view?.band ?? ""}>{view?.value}</b>
          <div><button className="max" onClick={resetMax} title="Reset the max" aria-label={`Max ${view?.max}. Press to reset.`}>Max <strong>{view?.max}</strong></button><span>{view?.unit}</span></div></div>
        <button className="small detach" title="Press E" onClick={() => app.splWindow.open(true)}>Detach SPL</button></>}
      {!input.cal && <p className="warn">Not calibrated, so this isn't a true SPL reading. <button className="link" onClick={onCalibrate}>Calibrate this mic</button></p>}
      <div className="pair">
        <Seg label="Weighting" value={s.weight} options={[["A", "A"], ["C", "C"]]} onChange={(weight) => { history.values = []; change({ weight }); }} />
        <Seg label="Response speed" value={s.speed} options={[["fast", "Fast"], ["slow", "Slow"]]} onChange={(speed) => change({ speed })} />
      </div>
      <dl>
        <div><dt>Average (Leq){r ? ` over ${span(r.seconds)}` : ""}</dt><dd>{n(w?.leq)}</dd></div>
        <div><dt>Peak, C-weighted</dt><dd>{n(r?.peakC)}</dd></div>
      </dl>
      <div className="trend">
        <Plot label="Level over the last 10 minutes" draw={(g, wd, h) => {
          const v = history.values.map((x) => x + off), hi = Math.ceil((Math.max(...v, -90 + off) + 3) / 10) * 10, lo = hi - 40;
          g.font = '12px "Archivo Variable"'; g.fillStyle = INK.soft; g.textBaseline = "middle"; g.textAlign = "right";
          for (const y of [hi, hi - 20, lo]) { const py = 8 + ((h - 26) * (hi - y)) / 40; g.fillText(`${y}`, 28, py); g.strokeStyle = INK.grid; g.beginPath(); g.moveTo(34, py); g.lineTo(wd, py); g.stroke(); }
          g.strokeStyle = input.color; g.lineWidth = 1.75; g.beginPath();
          v.forEach((x, i) => g.lineTo(wd - ((v.length - 1 - i) * (wd - 34)) / 600, 8 + ((h - 26) * (hi - Math.max(lo, x))) / 40)); g.stroke();
          g.textAlign = "left"; g.fillStyle = INK.soft; g.fillText("10 min ago", 34, h - 7); g.textAlign = "right"; g.fillText("now", wd, h - 7);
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
