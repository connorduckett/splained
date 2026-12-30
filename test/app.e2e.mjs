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
/** Every open graph keeps a usable height and is in view. On a short screen the last ones may need scrolling to. */
const allVisible = async (n) => {
  const floor = (await w.locator("footer").boundingBox()).y, short = (await w.evaluate(() => innerHeight)) < 800, graphs = w.locator(".graphs canvas");
  assert.equal(await graphs.count(), n);
  for (let i = 0; i < n; i++) {
    if (short) await graphs.nth(i).evaluate((c) => { const g = c.closest(".graphs"); g.scrollTop += c.getBoundingClientRect().bottom - g.getBoundingClientRect().bottom; });
    const b = await graphs.nth(i).boundingBox();
    assert.ok(b.height >= 145 && b.y + b.height <= floor + 1, `graph ${i + 1} can't be seen: ${JSON.stringify(b)}`);
  }
  if (short) await w.locator(".graphs").evaluate((g) => { g.scrollTop = 0; });
};
const saved = () => JSON.parse(readFileSync(join(data, "settings.json"), "utf8"));

try {
// SPLAINED_SIZE=1024x720 repeats the test on a small screen.
if (process.env.SPLAINED_SIZE) await app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows()[0].setSize(x, y), process.env.SPLAINED_SIZE.split("x").map(Number));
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
assert.equal(await w.locator(".big b").getAttribute("class"), "over", "94 dB is red");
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
await click("Spectrum");
const box = await w.locator(".graphs canvas").last().boundingBox();
await w.mouse.move(box.x + box.width * 0.27, box.y + 90);
await w.waitForTimeout(300);
await shot("6-response");
await click("Spectrum"); await click("Response"); await click("Heat map"); await w.waitForTimeout(400);
const map = await w.locator(".graphs canvas").nth(1).boundingBox();
await w.mouse.move(map.x + map.width * 0.6, map.y + 60); await w.waitForTimeout(200); await shot("7-spectrum-heat"); await allVisible(2);
await click("Response"); await w.waitForTimeout(400); await shot("7b-all-three"); await allVisible(3);
// The detached SPL window: opens, follows the reading, resets the max, floats, fades, and comes back.
const [pop] = await Promise.all([app.waitForEvent("window"), click("Detach SPL")]);
pop.setDefaultTimeout(5000); pop.on("pageerror", (e) => errors.push(String(e)));
await w.getByText("The SPL number is in its own window.").waitFor();
await w.waitForTimeout(900);
assert.match(await pop.locator("b").innerText(), /^-?\d+\.\d$/);
const top = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith("#spl")).isAlwaysOnTop());
assert.equal(await top(), true);
if (shots) await pop.screenshot({ path: join(shots, "10-pop.png"), omitBackground: true });
await click("Settings"); await click("SPL window");
await w.getByLabel("Transparency").fill("80"); await w.getByLabel("Float on top of everything else").uncheck();
await w.waitForTimeout(700); await shot("11-spl-settings");
assert.ok((await w.locator("header").boundingBox()).y === 0, "header stays put");
assert.equal(await top(), false);
assert.match(await pop.locator("main").getAttribute("style"), /0\.2\)/);
if (shots) await pop.screenshot({ path: join(shots, "12-pop-clear.png"), omitBackground: true });
await click("Back to measuring");
// Waits for each change rather than a fixed time, since GitHub's machines can stall for seconds.
const until = async (what, ok, ms = 20000) => { for (const end = Date.now() + ms; !(await ok());) { assert.ok(Date.now() < end, what); await w.waitForTimeout(200); } };
const num = async (at) => parseFloat(await pop.locator(at).innerText());
await w.keyboard.press("Escape"); const loud = await num(".max strong");
await until("the level drops when the noise stops", async () => (await num("b")) < loud - 5);
assert.ok((await num(".max strong")) >= loud, "max holds until it's pressed");
await pop.locator(".max").click();
await until("pressing max resets it", async () => (await num(".max strong")) < loud - 3);
const size = await pop.evaluate(() => innerWidth), corner = await pop.locator(".grip").boundingBox();
await pop.mouse.move(corner.x + 10, corner.y + 10); await pop.mouse.down(); await pop.mouse.move(corner.x + 90, corner.y + 40); await pop.mouse.up();
await w.waitForTimeout(300); assert.ok((await pop.evaluate(() => innerWidth)) > size + 40, "corner resizes the window");
await pop.getByRole("button", { name: /Put the SPL number back/ }).click();
await w.locator(".big b").waitFor();
await w.getByRole("button", { name: "Start noise" }).waitFor();
// E detaches and brings it back, from either window, but not while typing a name.
const away = w.getByText("The SPL number is in its own window."), press = async () => (await Promise.all([app.waitForEvent("window"), w.keyboard.press("e")]))[0];
await press(); await away.waitFor(); await w.keyboard.press("e"); await w.locator(".big b").waitFor();
const again = await press(); await away.waitFor(); await again.locator(".max").waitFor(); await again.keyboard.press("e").catch(() => {}); await w.locator(".big b").waitFor();
const name = w.getByLabel("Trace name"), was = await name.inputValue(); await name.focus(); await w.keyboard.press("End"); await w.keyboard.press("e"); await w.waitForTimeout(500);
assert.equal(await name.inputValue(), `${was}e`); assert.equal(app.windows().length, 1, "typing an e doesn't detach"); await name.blur();

// Smallest window, and a relaunch: settings persist and the noise stays off.
await click("Heat map");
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
