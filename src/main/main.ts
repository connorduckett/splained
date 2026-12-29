import { app, BrowserWindow, ipcMain, Menu, MessageChannelMain, shell, systemPreferences, utilityProcess } from "electron";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaults, type Settings, upgrade } from "../shared.ts";
import { SplWindow } from "./splWindow.ts";
import { Updater } from "./updater.ts";

if (process.env.SPLAINED_DATA) app.setPath("userData", process.env.SPLAINED_DATA);
if (!app.requestSingleInstanceLock()) app.quit();

const file = () => join(app.getPath("userData"), "settings.json");
let settings: Settings = defaults, dirty = false, win: BrowserWindow | null = null, quitting = false;

function load() {
  if (!existsSync(file())) return;
  try {
    settings = upgrade(JSON.parse(readFileSync(file(), "utf8")));
  } catch { renameSync(file(), file() + ".damaged"); }
}
function flush() {
  if (!dirty) return;
  dirty = false;
  writeFileSync(file() + ".tmp", JSON.stringify(settings, null, 1));
  renameSync(file() + ".tmp", file());
}

const updater = new Updater((s) => win?.webContents.send("update", s), flush);

function startEngine() {
  const child = utilityProcess.fork(join(__dirname, "engine.cjs"), [], {
    serviceName: "SPLained Audio",
    env: { ...process.env, SPLAINED_ADDON: join(__dirname.replace("app.asar", "app.asar.unpacked"), "../build/Release/splained_audio.node") },
  });
  const { port1, port2 } = new MessageChannelMain();
  child.postMessage(null, [port1]);
  win!.webContents.postMessage("engine-port", null, [port2]);
  // If a driver takes the audio process down, reload so everything reconnects. Noise stays off.
  child.once("exit", () => { if (!quitting && win && !win.isDestroyed() && engine === child) setTimeout(() => win?.reload(), 1000); });
  return child;
}
let engine: Electron.UtilityProcess | null = null;
const spl = new SplWindow(() => win, () => settings.splWindow);

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1020, minHeight: 680, backgroundColor: "#14171a", title: "SPLained",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default", autoHideMenuBar: true, show: false,
    webPreferences: { preload: join(__dirname, "preload.cjs"), additionalArguments: [`--app-version=${app.getVersion()}`], backgroundThrottling: false },
  });
  win.once("ready-to-show", () => win?.show());
  win.webContents.on("did-finish-load", () => { const old = engine; engine = null; old?.kill(); engine = startEngine(); spl.announce(); });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("closed", () => { win = null; spl.close(); engine?.kill(); engine = null; });
  win.loadFile(join(__dirname, "ui/index.html"));
}

ipcMain.handle("load", () => settings);
ipcMain.on("save", (_, s: Settings) => { settings = s; dirty = true; spl.apply(); });
ipcMain.handle("mic-access", async () => {
  if (process.platform === "darwin" && !process.env.SPLAINED_SIM) return (await systemPreferences.askForMediaAccess("microphone")) ? "granted" : "denied";
  return systemPreferences.getMediaAccessStatus?.("microphone") === "denied" ? "denied" : "granted";
});
ipcMain.on("mic-settings", () => shell.openExternal(process.platform === "darwin" ? "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone" : "ms-settings:privacy-microphone"));
ipcMain.on("update-state", (e) => e.sender.send("update", updater.state));
ipcMain.on("update-check", () => updater.check());
ipcMain.on("update-install", () => updater.install());
ipcMain.on("open-releases", () => shell.openExternal("https://github.com/connorduckett/splained/releases"));

app.whenReady().then(() => {
  load();
  Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null);
  createWindow();
  setInterval(flush, 1000);
  if (settings.autoCheck && app.isPackaged) setTimeout(() => updater.check(true), 4000);
});
app.on("second-instance", () => { win?.show(); win?.focus(); });
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => { quitting = true; flush(); });
