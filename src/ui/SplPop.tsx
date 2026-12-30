import { useEffect, useRef, useState } from "react";
import type { SplView } from "../shared.ts";
import { app } from "./store.ts";

/** The detached SPL window. Drag anywhere to move it, or the corner to resize it. */
export function SplPop() {
  const [list, setList] = useState<SplView[]>([]), [box, setBox] = useState({ w: innerWidth, h: innerHeight }), [clear, setClear] = useState(0), grip = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  useEffect(() => {
    let quiet = 0;
    const offs = [app.splWindow.onShow((x) => { setList(x); clearTimeout(quiet); quiet = window.setTimeout(() => setList((o) => o.map((v) => ({ ...v, value: "--", band: null }))), 2000); }), app.splWindow.onTransparency(setClear)];
    const key = (e: KeyboardEvent) => { if (e.key.toLowerCase() === "e" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat) app.splWindow.open(false); };
    const fit = () => setBox({ w: innerWidth, h: innerHeight });
    addEventListener("keydown", key); addEventListener("resize", fit);
    return () => { removeEventListener("keydown", key); removeEventListener("resize", fit); clearTimeout(quiet); offs.forEach((f) => f()); };
  }, []);
  const named = new Set(list.map((v) => v.input)).size > 1;
  // However many numbers there are, use the grid that lets them be biggest in a window of this shape.
  const n = Math.max(1, list.length), fits = (cols: number) => Math.min(((named ? 0.6 : 0.76) * box.h) / Math.ceil(n / cols), (0.31 * box.w) / cols);
  const cols = Array.from({ length: n }, (_, i) => i + 1).reduce((a, b) => (fits(b) > fits(a) * 1.01 ? b : a), 1);
  return (
    <main className={`pop ${clear > 40 ? "see-through" : ""}`} style={{ background: `rgb(20 23 26 / ${1 - clear / 100})`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {list.map((v) => (
        <div key={v.input + v.weight} className={named ? "pop-cell named" : "pop-cell"}><div className="pop-in">
          {named && <em style={{ borderColor: v.color }}>{v.name}</em>}
          <b className={v.band ?? ""} aria-label={`${v.name} ${v.value} ${v.unit}`}>{v.value}</b>
          <div className="pop-side"><button className="max" onClick={() => app.splWindow.resetMax({ input: v.input, weight: v.weight })} title="Reset the max" aria-label={`Max ${v.max} ${v.unit}. Press to reset.`}>Max <strong>{v.max}</strong></button><span>{v.unit}</span></div>
        </div></div>))}
      <button className="pop-close" onClick={() => app.splWindow.open(false)} aria-label="Put the SPL number back in the main window" title="Back to main window (E)">×</button>
      <div className="grip" title="Drag to resize"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); grip.current = { x: e.screenX, y: e.screenY, w: innerWidth, h: innerHeight }; }}
        onPointerMove={(e) => { const g = grip.current; if (g) app.splWindow.resize(g.w + e.screenX - g.x, g.h + e.screenY - g.y); }}
        onPointerUp={() => { grip.current = null; }} />
    </main>
  );
}
