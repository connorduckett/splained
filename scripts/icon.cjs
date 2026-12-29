// Renders assets/icon.svg to assets/icon.png. Run with: npx electron scripts/icon.cjs
const { app, BrowserWindow } = require("electron"), fs = require("fs"), path = require("path");
const dir = path.join(__dirname, "../assets");
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1024, height: 1024, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  await w.loadURL("data:text/html," + encodeURIComponent(`<style>*{margin:0}svg{display:block;width:1024px;height:1024px}</style>${fs.readFileSync(path.join(dir, "icon.svg"), "utf8")}`));
  await new Promise((r) => setTimeout(r, 500));
  const img = await w.webContents.capturePage();
  fs.writeFileSync(path.join(dir, "icon.png"), img.resize({ width: 1024, height: 1024 }).toPNG());
  for (const s of (process.argv[2] ? [16, 32, 64] : [])) fs.writeFileSync(path.join(process.argv[2], `icon${s}.png`), img.resize({ width: s, height: s, quality: "best" }).toPNG());
  app.quit();
});
