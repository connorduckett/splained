import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
export default defineConfig({ base: "./", plugins: [react()], build: { outDir: "out/ui", emptyOutDir: true, modulePreload: false } });
