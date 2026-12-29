import { contextBridge, ipcRenderer } from "electron";
import type { Bridge, FromEngine, ToEngine, UpdateState } from "../shared.ts";

// Measurements come straight from the audio process over their own port, not through the main process.
let port: MessagePort | null = null;
const waiting: ToEngine[] = [];
const listeners = new Set<(m: FromEngine) => void>();
ipcRenderer.on("engine-port", (e) => {
  port = e.ports[0];
  port.onmessage = (m) => { for (const fn of listeners) fn(m.data); };
  for (const m of waiting.splice(0)) port.postMessage(m);
});
const bridge: Bridge = {
  platform: process.platform,
  version: process.argv.find((a) => a.startsWith("--app-version="))?.slice(14) ?? "",
  load: () => ipcRenderer.invoke("load"),
  save: (s) => ipcRenderer.send("save", s),
  micAccess: () => ipcRenderer.invoke("mic-access"),
  openMicSettings: () => ipcRenderer.send("mic-settings"),
  toEngine: (m) => { if (port) port.postMessage(m); else waiting.push(m); },
  onEngine: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  checkUpdate: () => ipcRenderer.send("update-check"),
  installUpdate: () => ipcRenderer.send("update-install"),
  onUpdate: (fn) => {
    const h = (_: unknown, s: UpdateState) => fn(s);
    ipcRenderer.on("update", h); ipcRenderer.send("update-state");
    return () => ipcRenderer.off("update", h);
  },
  openReleases: () => ipcRenderer.send("open-releases"),
};
contextBridge.exposeInMainWorld("splained", bridge);
