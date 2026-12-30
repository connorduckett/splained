import { useEffect, useRef, useState } from "react";
import { parseCorrection } from "../dsp/spectrum.ts";
import { deviceKey, freeColor, type Calibration, type DeviceInfo, type Input } from "../shared.ts";
import { Tag } from "./Meter.tsx";
import { forget } from "./heat.ts";
import * as hold from "./hold.ts";
import { app, calibration, change, detached, devices, engine, frame, say, setListen, setNoise, settings, update, useTick } from "./store.ts";

const label = (d: DeviceInfo, all: DeviceInfo[]) => (new Set(all.map((x) => x.api)).size > 1 ? `${d.name} (${d.apiLabel})` : d.name);

/** Every channel on a device with a live level, so you can tap the mic and see where it lands. */
function Channels({ device, count, chosen, onPick, live }: { device: string; count: number; chosen: number[]; onPick: (c: number) => void; live: boolean }) {
  useTick(live ? 15 : 1);
  const hold = useRef<number[]>([]), p = frame?.peaks[device];
  return (
    <div className="channels" role="group" aria-label="Channel">
      {Array.from({ length: count }, (_, c) => {
        const now = p?.[c] ?? 0, v = (hold.current[c] = Math.max(now, (hold.current[c] ?? 0) * 0.85)), db = 20 * Math.log10(v + 1e-9);
        return (
          <button type="button" key={c} aria-pressed={chosen.includes(c)} aria-label={`Channel ${c + 1}`} onClick={() => onPick(c)}>
            {live && <i style={{ height: `${Math.max(0, Math.min(100, ((db + 70) / 70) * 100))}%` }} />}<span>{c + 1}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Which mics' SPL is on show after the inputs change. A new mic joins in, and one always stays. */
function shownMics(inputs: Input[], shown: string[]) {
  const mics = inputs.filter((i) => i.kind === "mic").map((i) => i.id), keep = shown.filter((id) => mics.includes(id));
  return keep.length ? keep : mics.slice(0, 1);
}

function InputForm({ start, onDone }: { start: Input | null; onDone: () => void }) {
  const s = settings.use(), list = devices.use().filter((d) => d.inputs > 0);
  const first = list.find((d) => d.defaultInput) ?? list[0];
  const [key, setKey] = useState(start ? deviceKey(start.api, start.device) : first ? deviceKey(first.api, first.name) : "");
  const [channel, setChannel] = useState(start?.channel ?? 0), [kind, setKind] = useState<Input["kind"]>(start?.kind ?? (s.inputs.some((i) => i.kind === "mic") ? "line" : "mic"));
  const [name, setName] = useState(start?.name ?? "");
  const d = list.find((x) => deviceKey(x.api, x.name) === key);
  useEffect(() => { if (d) setListen({ api: d.api, device: d.name }); return () => setListen(null); }, [key, !!d]);
  const fallback = kind === "mic" ? "RTA mic" : "Console cue";
  const save = () => {
    if (!d) return;
    const moved = start && (start.api !== d.api || start.device !== d.name || start.channel !== channel);
    const color = start?.color ?? freeColor(s.inputs.map((i) => i.color));
    const next: Input = { visible: true, nudge: 0, ...start, id: start?.id ?? crypto.randomUUID(), name: name.trim() || fallback, api: d.api, device: d.name, channel, kind, color };
    if (moved) { forget(start.id); hold.clear(start.id); }
    if (moved || kind === "line") delete next.cal; // a calibration belongs to one mic on one preamp
    const inputs = start ? s.inputs.map((i) => (i.id === start.id ? next : i)) : [...s.inputs, next], mics = inputs.filter((i) => i.kind === "mic");
    const keep = (id: string | null) => (mics.some((i) => i.id === id) ? id : mics[0]?.id ?? null);
    change({ inputs, splInputs: shownMics(inputs, next.kind === "mic" && start?.kind !== "mic" ? [...s.splInputs, next.id] : s.splInputs), mic: keep(s.mic) });
    onDone();
  };
  if (!list.length) return <p>No input devices found. Connect your interface, or open Dante Virtual Soundcard and start it, then press "Look for devices again".</p>;
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <label>Device
        <select value={key} onChange={(e) => { setKey(e.target.value); setChannel(0); }}>
          {start && !d && <option value={key}>{start.device} (not connected)</option>}
          {list.map((x) => <option key={deviceKey(x.api, x.name)} value={deviceKey(x.api, x.name)}>{label(x, list)}</option>)}
        </select></label>
      {d && <div><span className="label">Channel</span><Channels live device={key} count={d.inputs} chosen={[channel]} onPick={setChannel} /><p className="soft">Bars show live signal. Tap the mic or play the cue to find its channel.</p></div>}
      <fieldset><legend>What's plugged in</legend>
        <label className="check"><input type="radio" name="kind" checked={kind === "mic"} onChange={() => setKind("mic")} />A measurement mic</label>
        <label className="check"><input type="radio" name="kind" checked={kind === "line"} onChange={() => setKind("line")} />A line signal, such as the console cue</label></fieldset>
      <label>Name<input type="text" value={name} maxLength={28} placeholder={fallback} onChange={(e) => setName(e.target.value)} /></label>
      <div className="row"><button type="submit" className="primary" disabled={!d}>{start ? "Save input" : "Add input"}</button><button type="button" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

function Inputs({ adding }: { adding: boolean }) {
  const s = settings.use(), [edit, setEdit] = useState<string | null>(adding || !s.inputs.length ? "new" : null);
  const remove = (id: string) => {
    const inputs = s.inputs.filter((i) => i.id !== id), mic = inputs.find((i) => i.kind === "mic")?.id ?? null;
    change({ inputs, splInputs: shownMics(inputs, s.splInputs), mic: s.mic === id ? mic : s.mic, ref: s.ref === id ? "noise" : s.ref });
  };
  return (
    <section id="inputs">
      <h2>Inputs</h2>
      <p>Add everything you want to see: the measurement mic, and the console cue or any other feed.</p>
      <ul className="list">
        {s.inputs.map((i) => (
          <li key={i.id}>
            {edit === i.id ? <InputForm start={i} onDone={() => setEdit(null)} /> : <>
              <Tag input={i} /><span className="soft grow">{i.kind === "mic" ? "Mic" : "Line"} on {i.device}, channel {i.channel + 1}</span>
              <button onClick={() => setEdit(i.id)}>Edit</button><button onClick={() => remove(i.id)} aria-label={`Remove ${i.name}`}>Remove</button></>}
          </li>
        ))}
      </ul>
      {edit === "new" ? <InputForm start={null} onDone={() => setEdit(null)} /> : (
        <div className="row"><button className="primary" onClick={() => setEdit("new")}>Add an input</button><button onClick={() => { setNoise({ on: false }); engine({ type: "rescan" }); }}>Look for devices again</button></div>)}
    </section>
  );
}

function Output() {
  const s = settings.use(), list = devices.use().filter((d) => d.outputs > 0), o = s.output, d = o && list.find((x) => x.api === o.api && x.name === o.device);
  const mic = s.inputs.find((i) => i.id === s.mic);
  return (
    <section id="output">
      <h2>Noise output</h2>
      <p>Where pink and white noise plays. Patch these outputs to a console channel or straight to the system processor.</p>
      <div className="form">
        <label>Device
          <select value={o ? deviceKey(o.api, o.device) : ""} onChange={(e) => { setNoise({ on: false }); const x = list.find((y) => deviceKey(y.api, y.name) === e.target.value); change({ output: x ? { api: x.api, device: x.name, channels: [0] } : null }); }}>
            <option value="">None</option>
            {o && !d && <option value={deviceKey(o.api, o.device)}>{o.device} (not connected)</option>}
            {list.map((x) => <option key={deviceKey(x.api, x.name)} value={deviceKey(x.api, x.name)}>{label(x, list)}</option>)}
          </select></label>
        {o && d && <div><span className="label">Outputs</span>
          <Channels live={false} device="" count={d.outputs} chosen={o.channels} onPick={(c) => {
            const has = o.channels.includes(c);
            if (has && o.channels.length === 1) return;
            setNoise({ on: false }); change({ output: { ...o, channels: has ? o.channels.filter((x) => x !== c) : [...o.channels, c].sort((a, b) => a - b) } });
          }} /></div>}
        {o && mic && (mic.device !== o.device || mic.api !== o.api) && <p className="soft">The mic and the noise are on different devices, so their clocks drift apart. SPLained follows the drift, but one device for both gives the steadiest phase.</p>}
      </div>
    </section>
  );
}

const calText = (c: Calibration) => (c.weight ? `${c.level.toFixed(1)} dB${c.weight}` : `${c.level} dB`);

function Calibrate() {
  const [typed, setTyped] = useState(""), [weight, setWeight] = useState<"A" | "C">("A");
  const s = settings.use(), c = calibration.use(), mics = s.inputs.filter((i) => i.kind === "mic");
  const set = (id: string, p: Partial<Input>) => change({ inputs: s.inputs.map((i) => (i.id === id ? { ...i, ...p } : i)) });
  const reading = s.calBy === "reading", level = parseFloat(typed), valid = !reading || (level >= 20 && level <= 140);
  useTick(4);
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => { // The answer may be below the fold, so bring it up.
    const li = row.current, box = li?.closest(".pages"), over = li && box ? li.getBoundingClientRect().bottom + 16 - box.getBoundingClientRect().bottom : 0;
    if (c && over > 0) box!.scrollTop += over;
  }, [c]);
  const start = (i: Input) => { calibration.set({ input: i.id, busy: true, result: null }); engine({ type: "calibrate", input: i.id, ...(reading ? { level, weight } : { level: s.calLevel }) }); };
  /** What the mic reads right now, so a change is there to see. */
  const live = (i: Input) => { const v = frame?.spl[i.id]?.[weight].slow; return v === undefined || v < -150 ? "No signal" : `Reads ${(v + (i.cal?.offset ?? 0)).toFixed(1)} ${i.cal ? `dB${weight}` : `dBFS ${weight}`} now`; };
  const load = async (i: Input, f: File | undefined) => {
    if (!f) return;
    const points = f.size < 1e6 ? parseCorrection(await f.text()) : null;
    if (!points) return say("That file doesn't have frequency and dB columns SPLained can read.");
    set(i.id, { correction: { name: f.name, points } }); say(`Loaded ${points.length} correction points for ${i.name}.`);
  };
  return (
    <section id="calibration">
      <h2>Calibration</h2>
      <div className="group" role="group" aria-label="How to calibrate">
        <button aria-pressed={!reading} disabled={c?.busy} onClick={() => { calibration.set(null); change({ calBy: "calibrator" }); }}>With a calibrator</button>
        <button aria-pressed={reading} disabled={c?.busy} onClick={() => { calibration.set(null); change({ calBy: "reading" }); }}>Type in the SPL</button></div>
      <p>{reading ? "Play something steady, such as pink noise. Hold another SPL meter right beside the mic, type in what it reads, and press Set level. SPLained will only be as accurate as that number."
        : "Fit the calibrator over the mic, switch it on, and press Calibrate."} Do it again whenever the preamp gain changes.</p>
      {!mics.length && <p className="soft">Add a measurement mic first.</p>}
      {reading ? <div className="row"><label className="inline">SPL now <input type="text" inputMode="decimal" className="short" value={typed} placeholder="85.0" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && valid && !c?.busy && mics.length === 1) start(mics[0]); }} /> dB</label>
        <div className="group" role="group" aria-label="Weighting of that reading">{(["A", "C"] as const).map((w) => <button key={w} aria-pressed={weight === w} onClick={() => setWeight(w)}>{w}</button>)}</div>
        <span className="soft">{typed && !valid ? "Enter a level from 20 to 140 dB." : "Match the A or C setting on that meter, and set it to Slow."}</span></div>
      : <div className="row"><span className="label" id="cal-level">Calibrator level</span>
        <div className="group" role="group" aria-labelledby="cal-level">{[94, 104, 114].map((v) => <button key={v} aria-pressed={s.calLevel === v} onClick={() => change({ calLevel: v })}>{v} dB</button>)}</div>
        <span className="soft">at 1 kHz</span></div>}
      <ul className="list">
        {mics.map((i) => {
          const mine = c?.input === i.id ? c : null;
          return (
            <li key={i.id} className="stack" ref={mine ? row : undefined}>
              <div className="row wide"><Tag input={i} />
                <span className="soft grow">{i.cal ? `${i.cal.weight ? "Level set" : "Calibrated"} ${new Date(i.cal.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} at ${calText(i.cal)}` : "Not calibrated"}</span>
                {reading && <strong className="live">{live(i)}</strong>}
                {i.cal && !mine?.busy && <button onClick={() => { calibration.set(null); set(i.id, { cal: undefined }); }}>Clear</button>}
                <button className="primary" disabled={c?.busy || !valid} onClick={() => start(i)}>{mine?.busy ? "Listening…" : reading ? "Set level" : "Calibrate"}</button></div>
              <div role="status">{mine?.busy && <div className="progress"><div /></div>}
                {mine?.result && (mine.result.ok ? i.cal && <p className="good">{mine.result.cal!.weight ? `Done. That sound now reads ${calText(mine.result.cal!)}.` : `Done. The mic now reads ${mine.result.cal!.level}.0 dB with the calibrator on.`}{mine.result.note && <span className="soft"> {mine.result.note}</span>}</p> : <p className="bad">{mine.result.why}</p>)}</div>
              <div className="row"><span className="soft grow">{i.correction ? `Correction file: ${i.correction.name}. Applied to the graphs, not the SPL number.` : "Have the mic's correction file? Add it to flatten the graphs."}</span>
                {i.correction ? <button onClick={() => set(i.id, { correction: undefined })}>Remove file</button> : <label className="button">Choose file<input type="file" accept=".txt,.cal,.csv,.frd" onChange={(e) => { load(i, e.target.files?.[0]); e.target.value = ""; }} /></label>}</div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SplWindowOptions() {
  const s = settings.use(), out = detached.use(), o = s.splWindow, set = (p: Partial<typeof o>) => change({ splWindow: { ...o, ...p } });
  return (
    <section id="spl-window">
      <h2>SPL window</h2>
      <p>Shows only the SPL, in a small window you can put anywhere. Drag it to move it, and drag its corner to resize it.</p>
      <label className="check"><input type="checkbox" checked={o.float} onChange={(e) => set({ float: e.target.checked })} />Float on top of everything else</label>
      <label className="level">Transparency
        <input type="range" min={0} max={100} step={5} value={o.transparency} onChange={(e) => set({ transparency: +e.target.value })} aria-valuetext={`${o.transparency}%`} /><output>{o.transparency}%</output></label>
      <p className="soft">This fades the background. The number itself stays solid.</p>
      <div className="row"><button className="primary" disabled={!out && !s.splInputs.length} onClick={() => app.splWindow.open(!out)}>{out ? "Close SPL window" : "Open SPL window"}</button></div>
    </section>
  );
}

function Updates() {
  const s = settings.use(), u = update.use();
  return (
    <section id="updates">
      <h2>Updates</h2>
      <p>You have SPLained {app.version}.</p>
      <div role="status">
        {u.kind === "current" && <p className="good">That's the newest version.</p>}
        {u.kind === "failed" && <p className="bad">{u.why}</p>}
        {u.kind === "available" && <div className="offer"><h3>SPLained {u.version} is ready</h3>{u.notes && <p className="notes">{u.notes}</p>}<p className="soft">{(u.size / 1e6).toFixed(0)} MB. SPLained closes, replaces itself and reopens. Your settings stay.</p></div>}
        {u.kind === "installing" && <div><p>{u.step} SPLained {u.version}{u.progress !== null ? `, ${Math.round(u.progress * 100)}%` : ""}</p><progress value={u.progress ?? undefined} max={1} /></div>}
      </div>
      <div className="row">
        {u.kind === "available" ? <button className="primary" onClick={() => { setNoise({ on: false }); app.installUpdate(); }}>Download and install</button>
          : <button className="primary" disabled={u.kind === "checking" || u.kind === "installing"} onClick={() => app.checkUpdate()}>{u.kind === "checking" ? "Checking…" : "Check for updates"}</button>}
        <button onClick={() => app.openReleases()}>See all versions</button></div>
      <label className="check"><input type="checkbox" checked={s.autoCheck} onChange={(e) => change({ autoCheck: e.target.checked })} />Look for updates when SPLained opens</label>
    </section>
  );
}

/** Scrolls only the page itself; scrollIntoView would drag the whole window with it. */
function goTo(id: string, smooth: boolean) {
  const el = document.getElementById(id), box = el?.parentElement;
  if (el && box) box.scrollTo({ top: el.offsetTop - box.offsetTop - 28, behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
}

export function SettingsPage({ at }: { at: string | null }) {
  useEffect(() => { if (at) goTo(at, false); }, [at]);
  return (
    <main className="settings">
      <nav aria-label="Settings sections">{[["inputs", "Inputs"], ["output", "Noise output"], ["calibration", "Calibration"], ["spl-window", "SPL window"], ["updates", "Updates"]].map(([id, t]) => <button key={id} onClick={() => goTo(id, true)}>{t}</button>)}</nav>
      <div className="pages"><Inputs adding={at === "inputs"} /><Output /><Calibrate /><SplWindowOptions /><Updates /></div>
    </main>
  );
}
