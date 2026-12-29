import { createRequire } from "node:module";
import { Engine } from "./engine.ts";
import type { AudioStream, Backend, StreamOptions } from "./native.ts";
import { simDevices, SimStream } from "./sim.ts";

type Port = { postMessage(m: unknown): void; on(e: "message", fn: (e: { data: unknown }) => void): void; start(): void };
const parent = (process as unknown as { parentPort: { on(e: "message", fn: (e: { data: unknown; ports: Port[] }) => void): void } }).parentPort;

function backend(): Backend {
  if (process.env.SPLAINED_SIM) return { devices: simDevices, open: (o) => new SimStream(o) };
  const native = createRequire(__filename)(process.env.SPLAINED_ADDON!) as { devices: Backend["devices"]; Stream: new (o: StreamOptions) => AudioStream };
  return { devices: () => native.devices(), open: (o) => new native.Stream(o) };
}

let started = false;
parent.on("message", (e) => {
  const port = e.ports[0];
  if (!port || started) return;
  started = true;
  const engine = new Engine(backend(), (m) => port.postMessage(m));
  port.on("message", (x) => {
    try { engine.handle(x.data as never); } catch (err) { console.error(err); }
  });
  port.start();
  let n = 0;
  setInterval(() => {
    try { engine.tick(); if (++n % 2 === 0) engine.frame(); } catch (err) { console.error(err); }
  }, 25);
  process.on("exit", () => engine.closeAll());
});
