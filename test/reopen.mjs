// Opens and closes a real audio device over and over, as changing settings does, and checks that audio still flows.
// Usage: node test/reopen.mjs "part of a device name"   (use a virtual device to stay silent)
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const audio = createRequire(import.meta.url)("../build/Release/splained_audio.node"), want = process.argv[2];
const d = audio.devices().find((x) => want && x.name.includes(want) && x.inputs && x.outputs);
assert.ok(d, "Name a connected device that has inputs and outputs.");
const modes = [[d.inputs, 0], [d.inputs, 0], [d.inputs, 2], [0, 2], [d.inputs, 0], [d.inputs, 2]];
for (let i = 0; i < 60; i++) {
  const [inputs, outputs] = modes[i % modes.length], s = new audio.Stream({ api: d.api, name: d.name, inputs, outputs, pick: inputs ? [0] : [], outMask: [] });
  if (i >= 54) { // the last round also has to deliver audio
    await new Promise((r) => setTimeout(r, 400));
    const n = s.read()[0].length; assert.ok(n > 4000, `only ${n} samples after reopening`); assert.equal(s.status().dead, false);
  }
  s.close();
}
console.log(`${d.name}: reopened 60 times`);
