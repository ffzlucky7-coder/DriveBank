import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    main: "src/main/main.ts",
    preload: "src/preload/preload.ts",
  },
  outDir: "dist-electron",
  format: ["cjs"],
  external: ["electron"],
  clean: true,
  outExtension() {
    return { js: ".cjs" };
  },
});
