// Bundles the main, preload and audio processes. The window itself is built by Vite.
import { build } from "esbuild";
await build({
  entryPoints: { main: "src/main/main.ts", preload: "src/main/preload.ts", engine: "src/engine/process.ts" },
  outdir: "out", outExtension: { ".js": ".cjs" }, bundle: true, platform: "node", format: "cjs", target: "node22", external: ["electron"], logLevel: "warning",
});
