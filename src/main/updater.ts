// Finds newer versions on GitHub Releases and replaces the running app with them.
// scripts/release.sh pushes a tag; GitHub Actions builds and attaches the files named in assetName().
import { app, net } from "electron";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdtemp, open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { UpdateState } from "../shared.ts";
import { assetName, newer } from "./version.ts";

const run = promisify(execFile), REPO = "connorduckett/splained", BUNDLE_ID = "com.connorduckett.splained";
class Problem extends Error {}
type Found = { version: string; notes: string; size: number; url: string; sha256: string };

export class Updater {
  state: UpdateState = { kind: "idle" };
  private found: Found | null = null;
  constructor(private tell: (s: UpdateState) => void, private beforeQuit: () => void) {}
  private set(s: UpdateState) { this.state = s; this.tell(s); }

  async check(quiet = false) {
    if (this.state.kind === "installing" || this.state.kind === "checking") return;
    if (!quiet) this.set({ kind: "checking" });
    try {
      const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "SPLained" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (r.status === 404) return this.set({ kind: "current", at: Date.now() });
      if (r.status === 403 || r.status === 429) throw new Problem("GitHub is limiting requests from this network. Try again in an hour.");
      if (!r.ok) throw new Problem(`GitHub returned an error (${r.status}).`);
      const j = (await r.json()) as { tag_name: string; body?: string; assets: { name: string; size: number; digest?: string; browser_download_url: string }[] };
      const version = j.tag_name.replace(/^v/, "");
      if (!newer(version, app.getVersion())) return this.set({ kind: "current", at: Date.now() });
      const a = j.assets.find((x) => x.name === assetName(process.platform, process.arch));
      if (!a) throw new Problem(`Version ${version} doesn't have a download for this computer yet.`);
      if (!a.browser_download_url.startsWith(`https://github.com/${REPO}/`) || !a.digest?.startsWith("sha256:")) throw new Problem(`Version ${version}'s download can't be verified.`);
      this.found = { version, notes: j.body ?? "", size: a.size, url: a.browser_download_url, sha256: a.digest.slice(7).toLowerCase() };
      this.set({ kind: "available", version, notes: this.found.notes, size: a.size });
    } catch (e) {
      if (!quiet) this.set({ kind: "failed", why: e instanceof Problem ? e.message : "Couldn't reach GitHub. Check the internet connection." });
    }
  }

  async install() {
    const f = this.found;
    if (!f || this.state.kind === "installing") return;
    const step = (s: string, progress: number | null = null) => this.set({ kind: "installing", version: f.version, step: s, progress });
    let dir = "";
    try {
      if (!app.isPackaged) throw new Problem("Updates work when SPLained is running as an installed app.");
      const bundle = process.execPath.split("/Contents/MacOS/")[0];
      if (process.platform === "darwin") {
        const ok = !bundle.includes("/AppTranslocation/") && !bundle.startsWith("/Volumes/") && (await access(dirname(bundle), constants.W_OK).then(() => true, () => false));
        if (!ok) throw new Problem("Move SPLained to your Applications folder, open it from there, and try again.");
      }
      dir = await mkdtemp(join(tmpdir(), "SPLainedUpdate-"));
      const file = join(dir, assetName(process.platform, process.arch));
      step("Downloading", 0);
      await this.download(f, file, (p) => step("Downloading", p));
      step("Installing");
      if (process.platform === "darwin") await this.swapMac(f, file, dir, bundle);
      else {
        // The installer waits for this copy to close, replaces it, then opens the new one.
        spawn(file, ["/S", "--updated", "--force-run"], { detached: true, stdio: "ignore" }).unref();
      }
      this.beforeQuit();
      app.quit();
    } catch (e) {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
      this.set({ kind: "failed", why: e instanceof Problem ? e.message : "The update couldn't be installed. Your current version is unchanged." });
    }
  }

  private async download(f: Found, file: string, progress: (p: number) => void) {
    const r = await net.fetch(f.url).catch(() => { throw new Problem("The download was interrupted. Check the internet connection."); });
    if (!r.ok || !r.body) throw new Problem("The download failed.");
    const out = await open(file, "w"), hash = createHash("sha256"), rd = r.body.getReader();
    let got = 0, last = 0;
    try {
      for (;;) {
        const { done, value } = await rd.read().catch(() => { throw new Problem("The download was interrupted. Check the internet connection."); });
        if (done) break;
        hash.update(value); await out.write(value); got += value.length;
        if (Date.now() - last > 100) { last = Date.now(); progress(got / f.size); }
      }
    } finally { await out.close(); }
    if (hash.digest("hex") !== f.sha256) throw new Problem("The download was damaged. Try again.");
  }

  private async swapMac(f: Found, zip: string, dir: string, bundle: string) {
    await run("/usr/bin/ditto", ["-x", "-k", zip, dir]);
    const next = join(dir, "SPLained.app"), plist = join(next, "Contents/Info.plist");
    await readFile(plist).catch(() => { throw new Problem("The download isn't SPLained."); });
    const read = async (k: string) => (await run("/usr/bin/plutil", ["-extract", k, "raw", "-o", "-", plist])).stdout.trim();
    if ((await read("CFBundleIdentifier")) !== BUNDLE_ID || (await read("CFBundleShortVersionString")) !== f.version) throw new Problem(`The download isn't SPLained ${f.version}.`);
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", next]).catch(() => { throw new Problem("The download couldn't be verified."); });
    // Runs after this process exits. The old copy goes back if the new one can't be moved into place.
    const sh = `while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; if mv "$3" "$4/old.app"; then if mv "$2" "$3"; then xattr -dr com.apple.quarantine "$3" 2>/dev/null; else mv "$4/old.app" "$3"; fi; fi; open "$3"; rm -rf "$4"`;
    spawn("/bin/sh", ["-c", sh, "sh", String(process.pid), next, bundle, dir], { detached: true, stdio: "ignore" }).unref();
  }
}
