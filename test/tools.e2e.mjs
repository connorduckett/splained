// Zoom, pause, peak hold, spatial averaging and targets, in the real app on the simulated rig.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron } from "playwright-core";
const shots = process.argv[2], data = mkdtempSync(join(tmpdir(), "splained-tools-")), sim = "Simulated interface";
if (shots) mkdirSync(shots, { recursive: true });
const input = (id, name, channel, kind, color) => ({ id, name, api: "sim", device: sim, channel, kind, color, visible: true, nudge: 0 });
writeFileSync(join(data, "settings.json"), JSON.stringify({
  inputs: [input("m", "RTA mic", 0, "mic", "#ffb454"), input("c", "Console cue", 1, "line", "#62b6ff")], output: { api: "sim", device: sim, channels: [0] },
  splInput: "m", mic: "m", ref: "noise", panels: { spectrum: true, heat: true, response: true },
}));
const env = { ...process.env, SPLAINED_SIM: "1", SPLAINED_DATA: data }, exe = process.env.SPLAINED_APP;
const app = await _electron.launch(exe ? { executablePath: exe, env } : { args: ["."], env }), w = await app.firstWindow(), errors = [];
w.setDefaultTimeout(5000); w.on("pageerror", (e) => errors.push(String(e))); w.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const shot = async (n) => { if (shots) await w.screenshot({ path: join(shots, `t-${n}.png`) }); }, click = (name) => w.getByRole("button", { name, exact: true }).first().click();
const load = () => w.evaluate(() => window.splained.load()), graph = (n) => w.locator(".graphs canvas").nth(n), pixels = (n) => graph(n).evaluate((c) => c.toDataURL());
const range = () => w.getByLabel("Frequencies shown").evaluate((s) => s.selectedOptions[0].textContent);
if (process.env.SPLAINED_SIZE) await app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows()[0].setSize(x, y), process.env.SPLAINED_SIZE.split("x").map(Number));
// GitHub's Intel machine can stall for seconds, so wait for a change instead of guessing how long it takes.
const until = async (what, ok, ms = 20000) => { for (const end = Date.now() + ms; !(await ok());) { assert.ok(Date.now() < end, what); await w.waitForTimeout(150); } };
try {
  await click("Start noise"); await w.getByRole("slider").fill("-20");
  await w.getByLabel("Peak hold").check();
  await w.waitForTimeout(9000);

  // Pause: graphs stop, SPL doesn't. P works as well as the button.
  await w.mouse.move(5, 300); await click("Pause"); await w.waitForTimeout(200);
  const [a, b] = [await pixels(0), await pixels(1)], leq = await w.locator("dt").first().innerText();
  await w.waitForTimeout(1300);
  assert.equal(await pixels(0), a, "spectrum is frozen"); assert.equal(await pixels(1), b, "heat map is frozen");
  assert.notEqual(await w.locator("dt").first().innerText(), leq, "SPL keeps running");
  await w.keyboard.press("p"); await w.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await until("spectrum runs again", async () => (await pixels(0)) !== a);

  // Drag across the spectrum: every graph zooms. Double-click comes back.
  const box = await graph(0).boundingBox(), x = (f) => box.x + 46 + ((box.width - 62) * Math.log(f / 20)) / Math.log(1000);
  await w.mouse.move(x(60), box.y + 40); await w.mouse.down(); await w.mouse.move(x(200), box.y + 45, { steps: 4 }); await w.mouse.move(x(400), box.y + 45, { steps: 4 }); await shot("dragging"); await w.mouse.up();
  await until("dragging zooms in", async () => (await range()) === "Zoomed in"); await w.waitForTimeout(300); await shot("zoomed");
  await graph(0).dblclick({ position: { x: 300, y: 60 } }); assert.equal(await range(), "All frequencies");
  await w.getByLabel("Frequencies shown").selectOption({ label: "Lows, to 250 Hz" }); await click("Reset zoom"); assert.equal(await range(), "All frequencies");

  // Dragging down zooms levels only. Pinch zooms frequency at the pointer; sideways scroll moves along it.
  await w.mouse.move(x(500), box.y + 40); await w.mouse.down(); await w.mouse.move(x(500) + 3, box.y + 100, { steps: 4 }); await w.mouse.up(); await w.waitForTimeout(200);
  assert.equal(await range(), "All frequencies"); await shot("zoomed-levels"); await click("Reset zoom");
  const wheel = (o) => graph(0).evaluate((c, o) => { const b = c.getBoundingClientRect(); c.dispatchEvent(new WheelEvent("wheel", { clientX: b.x + b.width / 2, clientY: b.y + 60, bubbles: true, cancelable: true, ...o })); }, o);
  await wheel({ ctrlKey: true, deltaY: -60 }); await until("pinching zooms in", async () => (await range()) === "Zoomed in");
  const before = await pixels(2); await wheel({ deltaX: 200 }); await until("sideways scroll moves every graph", async () => (await pixels(2)) !== before);
  await click("Reset zoom"); assert.equal(await w.getByRole("button", { name: "Reset zoom" }).count(), 0);

  // Two spots, one average, then a target.
  await click("Save trace"); await w.waitForTimeout(400); await click("Save trace"); await click("Average 2 traces");
  await w.getByLabel("Target").selectOption("house"); await w.getByLabel("Lows").fill("8"); await w.waitForTimeout(1300);
  const s = await load();
  assert.equal(s.traces.length, 3); assert.equal(s.traces[2].spots, 2); assert.equal(s.target.lows, 8);
  const i = Math.round(48 * Math.log2(125 / 20)), j = Math.round(48 * Math.log2(700 / 20));
  assert.ok(Math.abs(s.traces[2].mag[i] - s.traces[2].mag[j] - 7) < 1.2, "the average keeps the 125 Hz buildup");
  await shot("average-target");
  const file = w.locator('.delay input[type="file"]');
  await w.getByLabel("Target").selectOption("file");
  await file.setInputFiles({ name: "bad.txt", mimeType: "text/plain", buffer: Buffer.from("not a curve") }); await w.getByText("doesn't have frequency and dB columns").waitFor();
  await file.setInputFiles({ name: "room.txt", mimeType: "text/plain", buffer: Buffer.from("20 6\n200 0\n2000 0\n20000 -4\n") }); await w.waitForTimeout(900);
  const t = (await load()).target; assert.equal(t.kind, "file"); assert.equal(t.file.name, "room.txt"); assert.equal(t.file.points.length, 4);
  await w.getByLabel("Target").selectOption("house");
  await click("Spectrum"); await click("Heat map");
  const r = await graph(0).boundingBox(); await w.mouse.move(r.x + r.width * 0.3, r.y + 120); await w.waitForTimeout(300); await shot("response-target");
  await click("Spectrum"); await click("Response"); await w.mouse.move(r.x + r.width * 0.3, r.y + 120); await w.waitForTimeout(300); await shot("peak-hold");
  await click("Response"); await click("Heat map");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1020, 680)); await w.getByLabel("Frequencies shown").selectOption({ index: 1 }); await w.waitForTimeout(400); await shot("small");
  const last = await w.locator("header button").last().boundingBox(); assert.ok(last.x + last.width <= (await w.evaluate(() => innerWidth)), "header fits");

  // Calibrating to a typed level, with no calibrator.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 860));
  await w.getByRole("button", { name: "Calibrate this mic" }).click(); await click("Type in the SPL");
  const go = w.getByRole("button", { name: "Set level" }); assert.ok(await go.isDisabled(), "needs a number first");
  await w.getByLabel("SPL now").fill("500"); assert.ok(await go.isDisabled(), "refuses a wild number");
  await w.getByLabel("SPL now").fill("88.5"); await shot("type-spl"); await go.click();
  await w.getByText("Done. That sound now reads 88.5 dBA.").waitFor({ timeout: 8000 }); await w.waitForTimeout(700); await shot("typed-done");
  const cal = (await load()).inputs[0].cal; assert.equal(cal.level, 88.5); assert.equal(cal.weight, "A");
  await click("Back to measuring"); await w.waitForTimeout(500); await shot("typed-view");
  const now = parseFloat(await w.locator(".big b").innerText()); assert.equal(await w.locator(".big b").getAttribute("class"), "loud", "88.5 is yellow"); assert.ok(Math.abs(now - 88.5) < 0.6, `should read about 88.5, got ${now}`);

  // A quiet room, set with the Return key: the number still takes.
  await click("Stop noise"); await w.waitForTimeout(6000);
  await click("Settings"); await click("Calibration"); await w.getByLabel("SPL now").fill("36.7"); await w.getByLabel("SPL now").press("Enter");
  await w.getByText("Done. That sound now reads 36.7 dBA.").waitFor({ timeout: 15000 }); await w.getByText(/set in a quiet room/).waitFor(); await w.waitForTimeout(700);
  const msg = await w.getByText("Done. That sound now reads 36.7 dBA.").boundingBox(), bar = await w.locator("footer").boundingBox(); assert.ok(msg.y > 60 && msg.y + msg.height <= bar.y, `the result is in view: ${JSON.stringify(msg)}`); await shot("typed-quiet");
  const quiet = parseFloat((await w.locator(".live").innerText()).match(/-?\d+\.\d/)[0]); assert.ok(Math.abs(quiet - 36.7) < 3, `should read about 36.7, got ${quiet}`);
  await click("Back to measuring"); await until("quiet is green", async () => (await w.locator(".big b").getAttribute("class")) === "ok"); await shot("quiet-view");
  assert.deepEqual(errors, []);
  await app.close(); console.log("Tools test passed");
} catch (e) { await shot("failed").catch(() => {}); console.error(e, errors); await app.close().catch(() => {}); process.exit(1); }
