import "@fontsource-variable/archivo/wdth.css";
import "./style.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Panels } from "../shared.ts";
import { HeatMap } from "./HeatMap.tsx";
import { Meter, NoiseBar, Strips } from "./Meter.tsx";
import { Response } from "./Response.tsx";
import { SplPop } from "./SplPop.tsx";
import { SettingsPage } from "./Settings.tsx";
import { Spectrum } from "./Spectrum.tsx";
import { app, change, micDenied, problems, setNoise, settings, start, toast, update } from "./store.ts";

const PANELS: [keyof Panels, string][] = [["spectrum", "Spectrum"], ["heat", "Heat map"], ["response", "Response"]];

function App() {
  const s = settings.use(), u = update.use(), issues = problems.use(), denied = micDenied.use(), t = toast.use();
  const [page, setPage] = useState<{ at: string | null } | null>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setNoise({ on: false }); };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, []);
  return (
    <div className={`app ${app.platform}`}>
      <header>
        <h1>SPL<span>ained</span></h1>
        {!page && s.inputs.length > 0 && <div className="group" role="group" aria-label="Graphs to show">{PANELS.map(([k, t]) => {
          const last = s.panels[k] && PANELS.filter(([x]) => s.panels[x]).length === 1; // one graph always stays open
          return <button key={k} aria-pressed={s.panels[k]} onClick={() => { if (!last) change({ panels: { ...s.panels, [k]: !s.panels[k] } }); }}>{t}</button>;
        })}</div>}
        <button className="push" onClick={() => setPage(page ? null : { at: null })}>{page ? "Back to measuring" : "Settings"}{!page && u.kind === "available" && <em>Update ready</em>}</button>
      </header>
      {denied && <div className="problem" role="alert">{app.platform === "darwin" ? "macOS" : "Windows"} is blocking audio input, so every reading will be silent. <button onClick={() => app.openMicSettings()}>Open privacy settings</button> then reopen SPLained.</div>}
      {issues.map((p) => <div className="problem" role="alert" key={p}>{p}</div>)}
      {page ? <SettingsPage at={page.at} /> : s.inputs.length === 0 ? (
        <main className="empty"><h2>Plug in your measurement mic</h2><p>Connect your interface or start Dante Virtual Soundcard, then tell SPLained which channel the mic is on.</p><button className="primary" onClick={() => setPage({ at: "inputs" })}>Set up the mic</button></main>
      ) : (
        <main className="desk">
          <div className="graphs">{s.panels.spectrum && <Spectrum />}{s.panels.heat && <HeatMap />}{s.panels.response && <Response />}</div>
          <aside><Meter onCalibrate={() => setPage({ at: "calibration" })} /><Strips onAdd={() => setPage({ at: "inputs" })} /></aside>
        </main>
      )}
      <NoiseBar onSetup={() => setPage({ at: "output" })} />
      <div className="toast" role="status">{t && <p>{t}</p>}</div>
    </div>
  );
}
const root = createRoot(document.getElementById("root")!);
if (location.hash === "#spl") { document.documentElement.classList.add("popped"); root.render(<SplPop />); }
else start().then(() => root.render(<App />));
