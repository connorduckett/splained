import { useEffect, useRef, useState } from "react";
import type { SplView } from "../shared.ts";
import { app } from "./store.ts";

/** The detached SPL window. Drag anywhere to move it, or the corner to resize it. */
export function SplPop() {
  const [v, setV] = useState<SplView | null>(null), [clear, setClear] = useState(0), grip = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  useEffect(() => {
    let quiet = 0;
    const offs = [app.splWindow.onShow((x) => { setV(x); clearTimeout(quiet); quiet = window.setTimeout(() => setV((o) => o && { ...o, value: "--", band: null }), 2000); }), app.splWindow.onTransparency(setClear)];
    const key = (e: KeyboardEvent) => { if (e.key.toLowerCase() === "e" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat) app.splWindow.open(false); };
    addEventListener("keydown", key);
    return () => { removeEventListener("keydown", key); clearTimeout(quiet); offs.forEach((f) => f()); };
  }, []);
  return (
    <main className={`pop ${clear > 40 ? "see-through" : ""}`} style={{ background: `rgb(20 23 26 / ${1 - clear / 100})` }}>
      <b className={v?.band ?? ""} aria-label={`Level ${v?.value} ${v?.unit}`}>{v?.value ?? "--"}</b>
      <div className="pop-side"><button className="max" onClick={() => app.splWindow.resetMax()} title="Reset the max" aria-label={`Max ${v?.max}. Press to reset.`}>Max <strong>{v?.max ?? "--"}</strong></button><span>{v?.unit}</span></div>
      <button className="pop-close" onClick={() => app.splWindow.open(false)} aria-label="Put the SPL number back in the main window" title="Back to main window (E)">×</button>
      <div className="grip" title="Drag to resize"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); grip.current = { x: e.screenX, y: e.screenY, w: innerWidth, h: innerHeight }; }}
        onPointerMove={(e) => { const g = grip.current; if (g) app.splWindow.resize(g.w + e.screenX - g.x, g.h + e.screenY - g.y); }}
        onPointerUp={() => { grip.current = null; }} />
    </main>
  );
}
