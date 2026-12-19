import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  optimizeDeps: {
    exclude: ["@wasmedia/wghostscript"],
  },
  worker: {
    format: "es",
  },
  build: {
    outDir: "dist",
    target: "es2022",
    sourcemap: false,
  },
});
