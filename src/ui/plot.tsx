import { useEffect, useRef } from "react";

export type Box = { x: number; y: number; w: number; h: number };
export type Draw = (g: CanvasRenderingContext2D, w: number, h: number, mouse: { x: number; y: number } | null) => void;

export const INK = { text: "#eceae3", soft: "#a3abb0", grid: "#262c31", gridStrong: "#39424a", over: "#ff9d4d", under: "#4fa8ff" };
export const FONT = '"Archivo Variable", sans-serif';

/** A canvas that redraws every animation frame, sharp on any display. */
export function Plot({ draw, label, onWheel }: { draw: Draw; label: string; onWheel?: (d: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null), fn = useRef(draw), mouse = useRef<{ x: number; y: number } | null>(null);
  fn.current = draw;
  useEffect(() => {
    let id = 0;
    const loop = () => {
      const c = ref.current;
      if (c) {
        const r = devicePixelRatio, w = c.clientWidth, h = c.clientHeight;
        if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
        const g = c.getContext("2d")!;
        g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
        if (w > 80 && h > 60) fn.current(g, w, h, mouse.current);
      }
      id = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <div className="plot"><canvas ref={ref} role="img" aria-label={label}
      onMouseMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); mouse.current = { x: e.clientX - b.x, y: e.clientY - b.y }; }}
      onMouseLeave={() => { mouse.current = null; }}
      onWheel={onWheel && ((e) => onWheel(e.deltaY))} /></div>
  );
}

const LO = 20, HI = 20000, SPAN = Math.log(HI / LO);
export const fx = (b: Box, f: number) => b.x + (b.w * Math.log(f / LO)) / SPAN;
export const xf = (b: Box, x: number) => LO * Math.exp(((x - b.x) / b.w) * SPAN);
export const hz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 1 : 2)} kHz` : `${f.toFixed(f < 100 ? 1 : 0)} Hz`);

export function freqGrid(g: CanvasRenderingContext2D, b: Box, labels: boolean) {
  g.lineWidth = 1; g.font = `12px ${FONT}`; g.textAlign = "center"; g.textBaseline = "top";
  for (const dec of [10, 100, 1000, 10000]) for (let m = 1; m < 10; m++) {
    const f = dec * m;
    if (f < LO || f > HI) continue;
    const x = Math.round(fx(b, f)) + 0.5;
    g.strokeStyle = m === 1 ? INK.gridStrong : INK.grid;
    g.beginPath(); g.moveTo(x, b.y); g.lineTo(x, b.y + b.h); g.stroke();
    if (labels && (m === 1 || m === 2 || m === 5)) { g.fillStyle = INK.soft; g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x, b.y + b.h + 7); }
  }
}

export function levelGrid(g: CanvasRenderingContext2D, b: Box, top: number, bottom: number, step: number, side: "left" | "right", fmt: (v: number) => string, lines = true) {
  g.font = `12px ${FONT}`; g.textBaseline = "middle"; g.textAlign = side === "left" ? "right" : "left";
  for (let v = Math.ceil(bottom / step) * step; v <= top; v += step) {
    const y = Math.round(b.y + (b.h * (top - v)) / (top - bottom)) + 0.5;
    if (lines) { g.strokeStyle = v === 0 ? "#5a6670" : INK.grid; g.beginPath(); g.moveTo(b.x, y); g.lineTo(b.x + b.w, y); g.stroke(); }
    g.fillStyle = INK.soft; g.fillText(fmt(v), side === "left" ? b.x - 8 : b.x + b.w + 8, y);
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
