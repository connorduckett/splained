// Several SPL numbers at once: A and C together, more than one mic, and the same set in the detached window.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron } from "playwright-core";
const shots = process.argv[2], data = mkdtempSync(join(tmpdir(), "splained-levels-")), sim = "Simulated interface";
if (shots) mkdirSync(shots, { recursive: true });
const input = (id, name, channel, kind, color, offset) => ({ id, name, api: "sim", device: sim, channel, kind, color, visible: true, nudge: 0, cal: { offset, at: 1, level: 94 } });
// Settings as 1.2.3 saved them: one mic for SPL, one weighting.
writeFileSync(join(data, "settings.json"), JSON.stringify({
  inputs: [input("m", "Balcony left", 0, "mic", "#ffb454", 110), input("b", "Balcony right", 2, "mic", "#62b6ff", 100)], output: { api: "sim", device: sim, channels: [0] },
  splInput: "m", weight: "C", speed: "slow", mic: "m", ref: "noise",
}));
const env = { ...process.env, SPLAINED_SIM: "1", SPLAINED_DATA: data }, exe = process.env.SPLAINED_APP;
const app = await _electron.launch(exe ? { executablePath: exe, env } : { args: ["."], env }), w = await app.firstWindow(), errors = [];
w.setDefaultTimeout(5000); w.on("pageerror", (e) => errors.push(String(e))); w.on("console", (m) => m.type() === "error" && errors.push(m.text()));
if (process.env.SPLAINED_SIZE) await app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows()[0].setSize(x, y), process.env.SPLAINED_SIZE.split("x").map(Number));
const shot = async (n, p = w) => { if (shots) await p.screenshot({ path: join(shots, `l-${n}.png`), omitBackground: p !== w }); }, click = (name) => w.getByRole("button", { name, exact: true }).first().click();
const load = () => w.evaluate(() => window.splained.load());
const until = async (what, ok, ms = 20000) => { for (const end = Date.now() + ms; !(await ok());) { assert.ok(Date.now() < end, what); await w.waitForTimeout(150); } };
const units = (p, at) => p.locator(at).allInnerTexts(), panel = () => units(w, ".big > div > span");
const mic = (name) => w.getByRole("group", { name, exact: true }), num = async (name, k, at = "b") => parseFloat(await mic(name).locator(`.big ${at}`).nth(k).innerText());
try {
  await w.locator(".big b").first().waitFor();
  assert.deepEqual(await panel(), ["dBC"], "an update keeps the mic and weighting you had");
  await click("Start noise"); await w.getByRole("slider").fill("-20");
  await click("A + C"); await until("both weightings show", async () => (await panel()).join() === "dBA,dBC"); await w.waitForTimeout(4000); await shot("both");
  assert.deepEqual(await w.locator(".meter dd").first().locator("span").count(), 2, "Leq for each");

  await click("Balcony right"); assert.deepEqual(await panel(), ["dBA", "dBC", "dBA", "dBC"]);
  await until("the calibrator tone reads the same in A and C", async () => { const [a, c] = [await num("Balcony right", 0), await num("Balcony right", 1)]; return a > 50 && Math.abs(a - c) < 0.15; });
  assert.ok((await num("Balcony left", 1)) > (await num("Balcony left", 0)), "pink noise reads higher in C"); await shot("two-mics");
  const panelBox = await w.locator("aside").evaluate((a) => a.scrollWidth > a.clientWidth); assert.equal(panelBox, false, "the panel doesn't overflow sideways");

  // The detached window shows the same four, all inside it, in any shape.
  const [pop] = await Promise.all([app.waitForEvent("window"), click("Detach SPL")]);
  pop.setDefaultTimeout(5000); pop.on("pageerror", (e) => errors.push(String(e)));
  await until("four numbers in the window", async () => (await pop.locator(".pop-cell b").count()) === 4);
  assert.deepEqual(await units(pop, ".pop-side > span"), ["dBA", "dBC", "dBA", "dBC"]);
  for (const [name, x, y] of [["small", 340, 160], ["wide", 900, 130], ["tall", 260, 520], ["big", 640, 320]]) {
    await pop.evaluate(([x, y]) => window.splained.splWindow.resize(x, y), [x, y]); await until("resized", () => pop.evaluate((x) => innerWidth === x, x)); await w.waitForTimeout(200); await shot(`pop-${name}`, pop);
    const spill = await pop.evaluate(() => [...document.querySelectorAll(".pop-cell")].flatMap((c) => { const o = c.getBoundingClientRect(); return [...c.querySelectorAll("b, em, .pop-side > *")].filter((e) => { const r = e.getBoundingClientRect(); return r.left < o.left - 1 || r.right > o.right + 1 || r.bottom > o.bottom + 1 || r.top < o.top - 1; }).map((e) => e.textContent); }));
    assert.deepEqual(spill, [], `${name}: everything fits`);
  }
  assert.deepEqual(await pop.locator("em").evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent)), [], "mic names show in full");
  // Three-digit levels are the widest, so they have to fit too, for one number and for several.
  const wide = (n) => app.evaluate(({ BrowserWindow }, n) => { const x = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().endsWith("#spl")); x.webContents.send("spl-show", Array.from({ length: n }, (_, i) => ({ input: `x${i}`, weight: "A", name: "Mic", color: "#fff", value: "108.8", unit: "dBA", max: "118.8", band: "over" }))); }, n);
  await pop.evaluate(() => window.splained.splWindow.resize(340, 160)); await w.waitForTimeout(300);
  for (const n of [1, 4]) {
    const over = await pop.evaluate(() => 0).then(() => wide(n)).then(() => pop.waitForFunction((n) => document.querySelectorAll(".pop-cell").length === n && document.querySelector("b").textContent === "108.8" && { over: [...document.querySelectorAll(".pop-side > *")].some((e) => e.getBoundingClientRect().right > e.closest(".pop-cell").getBoundingClientRect().right - 2) }, n, { polling: 5 })).then((h) => h.jsonValue());
    assert.equal(over.over, false, `${n} three-digit levels fit`);
  }
  await until("the real levels are back", async () => (await pop.locator("b").first().innerText()) !== "108.8" && (await pop.locator(".pop-cell").count()) === 4);
  // Resetting one max leaves the other alone.
  await click("Stop noise"); const max = async (k) => parseFloat(await pop.locator(".max strong").nth(k).innerText()), was = [await max(0), await max(1)];
  await until("the level drops", async () => parseFloat(await pop.locator("b").first().innerText()) < was[0] - 6);
  await pop.locator(".max").first().click(); await until("A's max resets", async () => (await max(0)) < was[0] - 3); const c = await max(1); assert.ok(c >= was[1], `C's max stays (was ${was}, now ${c})`);
  await w.keyboard.press("e"); await until("back in the panel", async () => (await panel()).length === 4);

  // One mic always stays, and removing a mic tidies up.
  await click("Balcony left"); await click("Balcony right"); assert.deepEqual(await panel(), ["dBA", "dBC"], "the last mic can't be turned off");
  await click("A"); assert.deepEqual(await panel(), ["dBA"]);
  await click("Settings"); await w.getByRole("button", { name: "Remove Balcony right" }).click(); await click("Back to measuring");
  await w.waitForTimeout(1300); const s = await load(); assert.deepEqual(s.splInputs, ["m"]); assert.deepEqual(s.weights, ["A"]); assert.equal(await w.locator(".mics").count(), 0);
  // A new mic shows up by itself.
  await click("Add an input"); await w.getByLabel("A measurement mic").check(); await click("Channel 4"); await w.getByLabel("Name").fill("Balcony 2"); await click("Add input"); await click("Back to measuring");
  await until("two mics on show", async () => (await panel()).length === 2);
  assert.deepEqual(errors, []);
  await app.close(); console.log("Levels test passed");
} catch (e) { await shot("failed").catch(() => {}); console.error(e, errors); await app.close().catch(() => {}); process.exit(1); }
