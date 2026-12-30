// The SPL number in a small window of its own, which can float over everything else.
import { app, BrowserWindow, ipcMain, type Rectangle, screen } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Settings } from "../shared.ts";

const MIN = { width: 170, height: 84 }, START = { width: 340, height: 160 };

export class SplWindow {
  private win: BrowserWindow | null = null;
  private file = () => join(app.getPath("userData"), "spl-window.json");
  constructor(private owner: () => BrowserWindow | null, private options: () => Settings["splWindow"]) {
    const mine = (e: Electron.IpcMainEvent) => !!this.win && e.sender === this.win.webContents;
    ipcMain.on("spl-open", (_, on: boolean) => (on ? this.open() : this.close()));
    ipcMain.on("spl-show", (_, v) => this.win?.webContents.send("spl-show", v));
    ipcMain.on("spl-reset-max", (_, which) => this.owner()?.webContents.send("spl-reset-max", which));
    ipcMain.on("spl-ready", (e) => { if (mine(e)) this.apply(); });
    ipcMain.on("spl-resize", (e, w: number, h: number) => {
      if (!mine(e) || !Number.isFinite(w) || !Number.isFinite(h)) return;
      const b = this.win!.getBounds();
      this.win!.setBounds({ x: b.x, y: b.y, width: Math.round(Math.min(1600, Math.max(MIN.width, w))), height: Math.round(Math.min(900, Math.max(MIN.height, h))) });
    });
  }
  /** Where it was last time, unless that screen is gone. */
  private place(): Partial<Rectangle> {
    try {
      const b = JSON.parse(readFileSync(this.file(), "utf8")) as Rectangle, a = screen.getDisplayMatching(b).workArea;
      const seen = b.x + b.width > a.x + 40 && b.x < a.x + a.width - 40 && b.y >= a.y - 5 && b.y < a.y + a.height - 40;
      return seen ? b : { width: b.width, height: b.height };
    } catch { return START; }
  }
  open() {
    if (this.win) { this.win.show(); return; }
    // A panel can sit over full-screen apps on a Mac without taking the keyboard from them.
    const w = new BrowserWindow({
      ...START, ...this.place(), title: "SPLained SPL", frame: false, transparent: true, hasShadow: false, resizable: false, maximizable: false, fullscreenable: false, minimizable: false,
      skipTaskbar: false, show: false, ...(process.platform === "darwin" ? { type: "panel" } : {}),
      webPreferences: { preload: join(__dirname, "preload.cjs"), backgroundThrottling: false },
    });
    this.win = w;
    w.once("ready-to-show", () => w.showInactive());
    w.on("close", () => { try { writeFileSync(this.file(), JSON.stringify(w.getBounds())); } catch { /* position is a nicety */ } });
    w.on("closed", () => { this.win = null; this.announce(); });
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.loadFile(join(__dirname, "ui/index.html"), { hash: "spl" });
    this.apply();
    this.announce();
  }
  close() { this.win?.close(); }
  apply() {
    if (!this.win) return;
    const { float, transparency } = this.options();
    if (this.win.isAlwaysOnTop() !== float) {
      this.win.setAlwaysOnTop(float, "screen-saver");
      if (process.platform === "darwin") this.win.setVisibleOnAllWorkspaces(float, { visibleOnFullScreen: float, skipTransformProcessType: true });
    }
    this.win.webContents.send("spl-transparency", transparency);
  }
  announce() { const o = this.owner(); if (o && !o.isDestroyed()) o.webContents.send("spl-opened", !!this.win); }
}
