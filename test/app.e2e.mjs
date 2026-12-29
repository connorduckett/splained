// Drives the real app on simulated hardware, end to end. Usage: node test/app.e2e.mjs [screenshot folder]
// SPLAINED_APP=<path to a packaged executable> tests that build instead of the source tree.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron } from "playwright-core";

const shots = process.argv[2], data = mkdtempSync(join(tmpdir(), "splained-e2e-"));
if (shots) mkdirSync(shots, { recursive: true });
const env = { ...process.env, SPLAINED_SIM: "1", SPLAINED_DATA: data };
const launch = () => _electron.launch(process.env.SPLAINED_APP ? { executablePath: process.env.SPLAINED_APP, env } : { args: ["."], env });
let app = await launch(), w = await app.firstWindow();
const errors = [];
const watch = () => { w.setDefaultTimeout(5000); w.on("pageerror", (e) => errors.push(String(e))); w.on("console", (m) => m.type() === "error" && errors.push(m.text())); };
watch();
const shot = async (n) => { if (shots) await w.screenshot({ path: join(shots, `${n}.png`) }); };
const click = (name) => w.getByRole("button", { name, exact: true }).first().click();
const saved = () => JSON.parse(readFileSync(join(data, "settings.json"), "utf8"));

try {
await w.getByText("Plug in your measurement mic").waitFor();
await shot("1-first-run");
await click("Set up the mic");
await w.waitForTimeout(600);
await shot("2-add-input");
await click("Channel 3"); // starts on the calibrator channel
await w.getByLabel("Name").fill("RTA mic");
await click("Add input");
await click("Calibrate");
await w.getByText("Done. The mic now reads 94.0 dB").waitFor({ timeout: 9000 });
await shot("3-calibrated");
await click("Back to measuring");
await w.waitForTimeout(6000);
await shot("3b-calibrated-view");
const big = parseFloat(await w.locator(".big b").innerText());
assert.ok(Math.abs(big - 94) < 0.15, `calibrator should read 94.0 dBA, got ${big}`);

// Moving the mic to another channel must drop the old calibration.
await click("Settings"); await click("Edit"); await click("Channel 1"); await click("Save input");
await click("Add an input"); await w.getByLabel("A line signal, such as the console cue").check(); await click("Channel 2"); await click("Add input");
await w.getByLabel("Device").last().selectOption({ label: "Simulated interface" });
await w.waitForTimeout(1300);
assert.equal(saved().inputs[0].cal, undefined);
assert.equal(saved().inputs.length, 2);
await shot("4-settings");
await click("Back to measuring");
await click("Start noise");
await w.getByRole("slider").fill("-20");
await w.waitForTimeout(14000);
await shot("5-both");
const delay = parseFloat(await w.getByLabel("Delay").inputValue());
assert.ok(Math.abs(delay - 12.34) < 0.05, `delay should be 12.34 ms, got ${delay}`);
await click("Save trace");
await w.waitForTimeout(1300);
const t = saved().traces[0], at = (f) => t.mag[Math.round(48 * Math.log2(f / 20))];
const rel = (f) => at(f) - at(700);
assert.ok(Math.abs(rel(125) - 7) < 1.2, `125 Hz buildup should be about +7 dB, got ${rel(125).toFixed(1)}`);
assert.ok(Math.abs(rel(2500) + 6) < 1.2, `2.5 kHz hole should be about -6 dB, got ${rel(2500).toFixed(1)}`);
await click("Response");
const box = await w.locator("canvas.plot").last().boundingBox();
await w.mouse.move(box.x + box.width * 0.27, box.y + 90);
await w.waitForTimeout(300);
await shot("6-response");
await click("Spectrum"); await w.waitForTimeout(400); await shot("7-spectrum");
await w.keyboard.press("Escape");
await w.getByRole("button", { name: "Start noise" }).waitFor();

// Smallest window, and a relaunch: settings persist and the noise stays off.
await click("Both");
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1020, 680));
await w.waitForTimeout(500); await shot("8-small");
const wide = await w.evaluate(() => document.documentElement.scrollWidth > innerWidth);
assert.equal(wide, false, "no sideways scrolling");
await w.waitForTimeout(900);
await app.close();
app = await launch(); w = await app.firstWindow(); watch();
await w.getByRole("button", { name: "Start noise" }).waitFor();
assert.equal(await w.getByLabel("Trace name").count(), 1);
await app.close();
assert.deepEqual(errors, []);
console.log("App test passed");
} catch (e) { await shot("failed").catch(() => {}); console.error(e, errors); await app.close().catch(() => {}); process.exit(1); }
