// Mic and noise on two devices with clocks 60 ppm apart: the delay must be found and the drift followed.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron } from "playwright-core";
const data = mkdtempSync(join(tmpdir(), "splained-mixed-")), id = "m";
writeFileSync(join(data, "settings.json"), JSON.stringify({
  inputs: [{ id, name: "USB mic", api: "sim", device: "Simulated second device", channel: 0, kind: "mic", color: "#ffb454", visible: true, nudge: 0 }],
  output: { api: "sim", device: "Simulated interface", channels: [0] }, splInput: id, mic: id, ref: "noise", panels: { spectrum: false, heat: false, response: true },
}));
const app = await _electron.launch({ args: ["."], env: { ...process.env, SPLAINED_SIM: "1", SPLAINED_DATA: data } }), w = await app.firstWindow();
w.setDefaultTimeout(5000);
try {
  await w.getByRole("button", { name: "Start noise" }).click();
  await w.getByRole("slider").fill("-20");
  await w.waitForTimeout(22000);
  const ppm = parseFloat((await w.getByText("Following clock drift").innerText()).match(/\((-?\d+) ppm/)[1]);
  assert.ok(Math.abs(Math.abs(ppm) - 60) < 8, `drift should be near 60 ppm, got ${ppm}`);
  await w.getByRole("button", { name: "Save trace" }).click(); await w.waitForTimeout(1300);
  const t = await w.evaluate(async () => (await window.splained.load()).traces[0]), at = (k, f) => t[k][Math.round(48 * Math.log2(f / 20))];
  assert.ok(at("coh", 10000) > 0.9, `10 kHz coherence ${at("coh", 10000)}`);
  assert.ok(Math.abs(at("mag", 125) - at("mag", 700) - 7) < 1.2);
  if (process.argv[2]) await w.screenshot({ path: join(process.argv[2], "9-mixed.png") });
  await app.close(); console.log("Mixed-device test passed, drift", ppm, "ppm");
} catch (e) { console.error(e); await app.close().catch(() => {}); process.exit(1); }
