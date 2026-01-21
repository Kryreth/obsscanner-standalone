import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  cacheDir: process.env.OBSSCANNER_VITE_CACHE_DIR || path.resolve(__dirname, "../.vite-cache"),
  build: {
    outDir: path.resolve(__dirname, "dist"),
    emptyOutDir: true,
  },
  server: {
    port: 5200,
    strictPort: false,
  },
});
