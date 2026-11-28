import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  base: "./",
  publicDir: path.resolve(__dirname, "../web/public"),
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "../web/src"),
    },
  },
  build: {
    outDir: "dist-renderer",
    emptyOutDir: true,
  },
});
