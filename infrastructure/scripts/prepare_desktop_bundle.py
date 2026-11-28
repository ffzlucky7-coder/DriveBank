"""Prepares an isolated app bundle directory for electron-builder dynamically from apps/desktop/package.json."""
from __future__ import annotations

import json
import shutil
from pathlib import Path


def main() -> None:
    desktop = Path(__file__).resolve().parents[2] / "apps/desktop"
    src_pkg = json.loads((desktop / "package.json").read_text(encoding="utf-8"))
    stage = desktop / "bundle-app"
    if stage.exists():
        shutil.rmtree(stage)
    (stage / "node_modules").mkdir(parents=True, exist_ok=True)
    shutil.copytree(desktop / "dist-electron", stage / "dist-electron")
    shutil.copytree(desktop / "dist-renderer", stage / "dist-renderer")
    shutil.copytree(desktop / "assets", stage / "assets")
    runtime_pkg = {
        "name": "drivebank-desktop",
        "productName": src_pkg.get("productName", "DriveBank"),
        "version": src_pkg["version"],
        "license": src_pkg.get("license", "Apache-2.0"),
        "description": src_pkg.get("description", "DriveBank V3 — Liquid Glass Edition"),
        "author": src_pkg.get("author", "DriveBank Open Source Contributors"),
        "main": "dist-electron/main.cjs",
    }
    (stage / "package.json").write_text(json.dumps(runtime_pkg, indent=2) + "\n", encoding="utf-8")
    print(f"Prepared isolated V{runtime_pkg['version']} electron-builder app bundle at {stage}")


if __name__ == "__main__":
    main()
