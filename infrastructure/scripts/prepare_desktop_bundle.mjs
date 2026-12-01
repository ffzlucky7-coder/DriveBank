import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, "../../apps/desktop");
const pkgJson = JSON.parse(fs.readFileSync(path.join(desktopDir, "package.json"), "utf-8"));
const stageDir = path.join(desktopDir, "bundle-app");

if (fs.existsSync(stageDir)) {
  fs.rmSync(stageDir, { recursive: true, force: true });
}

fs.mkdirSync(path.join(stageDir, "node_modules"), { recursive: true });
fs.cpSync(path.join(desktopDir, "dist-electron"), path.join(stageDir, "dist-electron"), { recursive: true });
fs.cpSync(path.join(desktopDir, "dist-renderer"), path.join(stageDir, "dist-renderer"), { recursive: true });
fs.cpSync(path.join(desktopDir, "assets"), path.join(stageDir, "assets"), { recursive: true });

const runtimePkg = {
  name: "drivebank-desktop",
  productName: pkgJson.productName || "DriveBank",
  version: pkgJson.version,
  license: pkgJson.license || "Apache-2.0",
  description: pkgJson.description,
  author: pkgJson.author || "DriveBank Open Source Contributors",
  main: "dist-electron/main.cjs",
};

if (!/^3\.\d+\.\d+/.test(runtimePkg.version)) {
  throw new Error(`Expected desktop version 3.x.y, got ${runtimePkg.version}`);
}

fs.writeFileSync(path.join(stageDir, "package.json"), JSON.stringify(runtimePkg, null, 2) + "\n", "utf-8");
console.log(`Prepared fresh V${runtimePkg.version} electron-builder bundle at ${stageDir}`);
