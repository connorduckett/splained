import { useEffect, useRef } from "react";
import { freq, panFreq, resetZoom, setFreq, zoomFreq } from "./zoom.ts";

export type Box = { x: number; y: number; w: number; h: number };
/** A part of a graph that can be zoomed. Without `level` only its frequencies zoom. */
export type Zone = { box: Box; level?: { top: number; bottom: number; set: (top: number, bottom: number) => void }; scroll?: (up: number) => void };
export type Draw = (g: CanvasRenderingContext2D, w: number, h: number, mouse: { x: number; y: number } | null) => Zone[] | void;

export const INK = { text: "#eceae3", soft: "#a3abb0", grid: "#262c31", gridStrong: "#39424a", over: "#ff9d4d", under: "#4fa8ff" };
export const FONT = '"Archivo Variable", sans-serif';

type Drag = { zone: Zone; x0: number; y0: number; x: number; y: number };
const WIDE = 8, TALL = 24; // how far a drag must go before it counts as zooming that way

/** A canvas that redraws every animation frame, sharp on any display. Drag to zoom, double-click to reset. */
export function Plot({ draw, label }: { draw: Draw; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null), fn = useRef(draw), mouse = useRef<{ x: number; y: number } | null>(null);
  const zones = useRef<Zone[]>([]), drag = useRef<Drag | null>(null);
  fn.current = draw;
  const at = (e: { clientX: number; clientY: number }) => { const b = ref.current!.getBoundingClientRect(); return { x: e.clientX - b.x, y: e.clientY - b.y }; };
  const inside = (p: { x: number; y: number }) => zones.current.find(({ box: b }) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
  useEffect(() => {
    let id = 0;
    const loop = () => {
      const c = ref.current;
      if (c) {
        const r = devicePixelRatio, w = c.clientWidth, h = c.clientHeight;
        if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
        const g = c.getContext("2d")!, d = drag.current;
        g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
        const dragging = d && (Math.abs(d.x - d.x0) > WIDE || (d.zone.level && Math.abs(d.y - d.y0) > TALL));
        if (w > 80 && h > 60) zones.current = fn.current(g, w, h, dragging ? null : mouse.current) ?? [];
        if (d && dragging) {
          const b = d.zone.box, wide = Math.abs(d.x - d.x0) > WIDE, tall = d.zone.level && Math.abs(d.y - d.y0) > TALL;
          const s = { x: wide ? Math.min(d.x, d.x0) : b.x, y: tall ? Math.min(d.y, d.y0) : b.y, w: wide ? Math.abs(d.x - d.x0) : b.w, h: tall ? Math.abs(d.y - d.y0) : b.h };
          g.fillStyle = "#eceae326"; g.fillRect(s.x, s.y, s.w, s.h); g.strokeStyle = INK.text; g.lineWidth = 1; g.strokeRect(s.x + 0.5, s.y + 0.5, s.w, s.h);
        }
      }
      id = requestAnimationFrame(loop);
    };
    loop();
    // React's wheel handler can't stop the page from scrolling or pinch-zooming, so listen directly.
    const c = ref.current!, wheel = (e: WheelEvent) => {
      const p = at(e), z = inside(p);
      if (!z) return;
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomFreq(xf(z.box, p.x), Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.01)); return; }
      const side = e.shiftKey ? e.deltaY || e.deltaX : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0;
      if (side) { e.preventDefault(); const { lo, hi } = freq.get(); panFreq((side / z.box.w) * Math.log2(hi / lo)); return; }
      const page = c.closest(".graphs");
      if (!z.scroll || !e.deltaY || (page && page.scrollHeight > page.clientHeight + 1)) return; // let a short window scroll
      e.preventDefault(); z.scroll(-Math.sign(e.deltaY));
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => { cancelAnimationFrame(id); c.removeEventListener("wheel", wheel); };
  }, []);
  const finish = () => {
    const d = drag.current; drag.current = null;
    if (!d) return;
    const { box: b, level: l } = d.zone, dx = Math.abs(d.x - d.x0), dy = Math.abs(d.y - d.y0);
    if (l && dy > TALL) { const v = (y: number) => l.top - ((y - b.y) / b.h) * (l.top - l.bottom); l.set(v(Math.min(d.y, d.y0)), v(Math.max(d.y, d.y0))); }
    if (dx > WIDE) setFreq(xf(b, d.x0), xf(b, d.x));
  };
  return (
    <div className="plot"><canvas ref={ref} role="img" aria-label={label}
      onPointerDown={(e) => { const p = at(e), zone = e.button === 0 && inside(p); if (zone) { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { zone, x0: p.x, y0: p.y, ...p }; } }}
      onPointerMove={(e) => {
        const p = at(e), d = drag.current;
        mouse.current = p;
        if (d) { const b = d.zone.box; d.x = Math.max(b.x, Math.min(b.x + b.w, p.x)); d.y = Math.max(b.y, Math.min(b.y + b.h, p.y)); }
        e.currentTarget.style.cursor = inside(p) ? "crosshair" : "";
      }}
      onPointerUp={finish} onPointerCancel={() => { drag.current = null; }}
      onPointerLeave={() => { mouse.current = null; }}
      onDoubleClick={() => { if (zones.current.length) resetZoom(); }} /></div>
  );
}

export const fx = (b: Box, f: number) => { const { lo, hi } = freq.get(); return b.x + (b.w * Math.log(f / lo)) / Math.log(hi / lo); };
export const xf = (b: Box, x: number) => { const { lo, hi } = freq.get(); return lo * Math.exp(((x - b.x) / b.w) * Math.log(hi / lo)); };
export const hz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 1 : 2)} kHz` : `${f.toFixed(f < 100 ? 1 : 0)} Hz`);

export function freqGrid(g: CanvasRenderingContext2D, b: Box, labels: boolean) {
  const { lo, hi } = freq.get(), close = hi / lo < 6, ticks: { f: number; rank: number }[] = [];
  for (const dec of [10, 100, 1000, 10000]) for (let t = 10; t < 100; t += close ? 1 : 10) {
    const f = (dec * t) / 10;
    if (f >= lo * 0.9999 && f <= hi * 1.0001) ticks.push({ f, rank: t === 10 ? 0 : t === 20 || t === 50 ? 1 : t % 10 === 0 ? 2 : t % 5 === 0 ? 3 : 4 });
  }
  g.lineWidth = 1; g.font = `12px ${FONT}`; g.textAlign = "center"; g.textBaseline = "top";
  const taken: number[] = [], zoomed = hi / lo < 200;
  for (const { f, rank } of ticks.sort((p, q) => p.rank - q.rank)) {
    const x = Math.round(fx(b, f)) + 0.5;
    g.strokeStyle = rank === 0 ? INK.gridStrong : INK.grid;
    g.beginPath(); g.moveTo(x, b.y); g.lineTo(x, b.y + b.h); g.stroke();
    // The most useful numbers claim their space first; the rest fit in where there's room.
    if (labels && rank < (zoomed ? 5 : 2) && taken.every((t) => Math.abs(t - x) > 38)) {
      taken.push(x); g.fillStyle = INK.soft; g.fillText(f >= 1000 ? `${+(f / 1000).toFixed(1)}k` : `${+f.toFixed(1)}`, x, b.y + b.h + 7);
    }
  }
}

/** The finest of these steps that leaves room for the numbers. */
export const stepFor = (range: number, h: number, steps: number[]) => steps.find((s) => (h * s) / range >= 26) ?? steps[steps.length - 1];

export function levelGrid(g: CanvasRenderingContext2D, b: Box, top: number, bottom: number, step: number, side: "left" | "right", fmt: (v: number) => string, lines = true) {
  g.font = `12px ${FONT}`; g.textBaseline = "middle"; g.textAlign = side === "left" ? "right" : "left";
  for (let v = Math.ceil(bottom / step - 1e-6) * step; v <= top + 1e-6; v += step) {
    const y = Math.round(b.y + (b.h * (top - v)) / (top - bottom)) + 0.5;
    if (lines) { g.strokeStyle = v === 0 ? "#5a6670" : INK.grid; g.beginPath(); g.moveTo(b.x, y); g.lineTo(b.x + b.w, y); g.stroke(); }
    g.fillStyle = INK.soft; g.fillText(fmt(+v.toFixed(1)), side === "left" ? b.x - 8 : b.x + b.w + 8, y);
  }
}

/** The readout that follows the pointer. */
export function readout(g: CanvasRenderingContext2D, b: Box, x: number, rows: { color: string; text: string }[], title: string) {
  g.strokeStyle = "#8b949b"; g.lineWidth = 1; g.beginPath(); g.moveTo(Math.round(x) + 0.5, b.y); g.lineTo(Math.round(x) + 0.5, b.y + b.h); g.stroke();
  g.font = `600 13px ${FONT}`;
  const w = Math.max(g.measureText(title).width, ...rows.map((r) => g.measureText(r.text).width + 16)) + 20, h = 26 + rows.length * 19;
  const left = x + 14 + w > b.x + b.w ? x - 14 - w : x + 14;
  g.fillStyle = "#0d0f11f2"; g.fillRect(left, b.y + 8, w, h);
  g.textAlign = "left"; g.textBaseline = "middle"; g.fillStyle = INK.text; g.fillText(title, left + 10, b.y + 22);
  rows.forEach((r, i) => {
    const y = b.y + 41 + i * 19;
    g.fillStyle = r.color; g.fillRect(left + 10, y - 5, 9, 9);
    g.fillStyle = INK.text; g.fillText(r.text, left + 26, y);
  });
}
