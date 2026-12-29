import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
export default defineConfig({ base: "./", plugins: [react()], test: { testTimeout: 60000 }, build: { outDir: "out/ui", emptyOutDir: true, modulePreload: false } });
