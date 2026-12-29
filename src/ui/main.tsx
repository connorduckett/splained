import "@fontsource-variable/archivo/wdth.css";
import "@fontsource/permanent-marker";
import "./style.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Meter, NoiseBar, Seg, Strips } from "./Meter.tsx";
import { Response } from "./Response.tsx";
import { SettingsPage } from "./Settings.tsx";
import { Spectrum } from "./Spectrum.tsx";
import { app, change, micDenied, problems, setNoise, settings, start, toast, update } from "./store.ts";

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
        {!page && s.inputs.length > 0 && <Seg label="View" value={s.view} options={[["spectrum", "Spectrum"], ["response", "Response"], ["both", "Both"]]} onChange={(view) => change({ view })} />}
        <button className="push" onClick={() => setPage(page ? null : { at: null })}>{page ? "Back to measuring" : "Settings"}{!page && u.kind === "available" && <em>Update ready</em>}</button>
      </header>
      {denied && <div className="problem" role="alert">{app.platform === "darwin" ? "macOS" : "Windows"} is blocking audio input, so every reading will be silent. <button onClick={() => app.openMicSettings()}>Open privacy settings</button> then reopen SPLained.</div>}
      {issues.map((p) => <div className="problem" role="alert" key={p}>{p}</div>)}
      {page ? <SettingsPage at={page.at} /> : s.inputs.length === 0 ? (
        <main className="empty"><h2>Plug in your measurement mic</h2><p>Connect your interface or start Dante Virtual Soundcard, then tell SPLained which channel the mic is on.</p><button className="primary" onClick={() => setPage({ at: "inputs" })}>Set up the mic</button></main>
      ) : (
        <main className="desk">
          <aside><Meter onCalibrate={() => setPage({ at: "calibration" })} /><Strips onAdd={() => setPage({ at: "inputs" })} /></aside>
          <div className="graphs">{s.view !== "response" && <Spectrum />}{s.view !== "spectrum" && <Response />}</div>
        </main>
      )}
      <NoiseBar onSetup={() => setPage({ at: "output" })} />
      <div className="toast" role="status">{t && <p>{t}</p>}</div>
    </div>
  );
}
start().then(() => createRoot(document.getElementById("root")!).render(<App />));
