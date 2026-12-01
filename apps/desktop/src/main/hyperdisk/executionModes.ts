import fs from "node:fs";
import path from "node:path";
import type { HyperDiskExecutionMode } from "@drivebank/shared";
import { SystemEnvironmentProbe, WindowsNativeBridge } from "./win32Bridge";

export interface ModeSwitchResult {
  mode: HyperDiskExecutionMode;
  launchDir: string;
  localRuntimeBytes: number;
  junctionsCreated: string[];
  fileSymlinksCreated: string[];
  warnings: string[];
}

const HOT_EXTENSIONS = new Set([
  ".exe",
  ".dll",
  ".sys",
  ".ini",
  ".cfg",
  ".json",
  ".xml",
  ".yaml",
  ".yml",
  ".toml",
  ".manifest",
  ".config",
  ".so",
  ".bat",
  ".cmd",
]);

const BULKY_FOLDER_NAMES = new Set([
  "assets",
  "content",
  "data",
  "media",
  "resources",
  "paks",
  "textures",
  "audio",
  "video",
  "movies",
  "maps",
  "levels",
  "bundles",
]);

function folderSize(dir: string): number {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    try {
      const lst = fs.lstatSync(full);
      if (lst.isSymbolicLink()) continue; // Do not double count junctions/symlinks
      if (lst.isDirectory()) total += folderSize(full);
      else if (lst.isFile()) total += lst.size;
    } catch {
      // ignore
    }
  }
  return total;
}

export class HyperDiskExecutionModeManager {
  readonly hybridRoot: string;
  readonly fullLocalRoot: string;

  constructor(stateDir: string, private readonly win32: WindowsNativeBridge) {
    this.hybridRoot = path.join(stateDir, "HybridApps");
    this.fullLocalRoot = path.join(stateDir, "LocalApps");
    fs.mkdirSync(this.hybridRoot, { recursive: true });
    fs.mkdirSync(this.fullLocalRoot, { recursive: true });
  }

  getHybridDir(appKey: string): string {
    return path.join(this.hybridRoot, appKey.replace(/[^a-zA-Z0-9._-]/g, "_"));
  }

  getFullLocalDir(appKey: string): string {
    return path.join(this.fullLocalRoot, appKey.replace(/[^a-zA-Z0-9._-]/g, "_"));
  }

  getLaunchDir(appKey: string, mode: HyperDiskExecutionMode, cloudMountAppDir: string): string {
    if (mode === "hybrid_optimized") {
      const h = this.getHybridDir(appKey);
      if (fs.existsSync(h)) return h;
    }
    if (mode === "full_local") {
      const l = this.getFullLocalDir(appKey);
      if (fs.existsSync(l)) return l;
    }
    return cloudMountAppDir;
  }

  async applyExecutionMode(options: {
    appKey: string;
    targetMode: HyperDiskExecutionMode;
    cloudMountAppDir: string;
    envProbe: SystemEnvironmentProbe;
    hasDirtyUnsyncedFiles: boolean;
  }): Promise<ModeSwitchResult> {
    const warnings: string[] = [];
    const junctionsCreated: string[] = [];
    const fileSymlinksCreated: string[] = [];

    if (!fs.existsSync(options.cloudMountAppDir) && options.targetMode !== "full_local") {
      throw new Error(`Cloud mount application folder not found at ${options.cloudMountAppDir}`);
    }

    const hybridDir = this.getHybridDir(options.appKey);
    const localDir = this.getFullLocalDir(options.appKey);

    if (options.targetMode === "cloud_direct") {
      if (options.hasDirtyUnsyncedFiles) {
        throw new Error("Cannot discard local hybrid/local runtime while dirty files are awaiting cloud upload.");
      }
      this.safeRemoveModeDir(hybridDir);
      this.safeRemoveModeDir(localDir);
      return {
        mode: "cloud_direct",
        launchDir: options.cloudMountAppDir,
        localRuntimeBytes: 0,
        junctionsCreated,
        fileSymlinksCreated,
        warnings,
      };
    }

    if (options.targetMode === "full_local") {
      this.safeRemoveModeDir(hybridDir);
      fs.mkdirSync(localDir, { recursive: true });
      fs.cpSync(options.cloudMountAppDir, localDir, { recursive: true, force: true });
      return {
        mode: "full_local",
        launchDir: localDir,
        localRuntimeBytes: folderSize(localDir),
        junctionsCreated,
        fileSymlinksCreated,
        warnings,
      };
    }

    // Hybrid Optimized Mode:
    // - Copies hot runtime binaries (.exe/.dll/configs) & smaller files locally.
    // - Links bulky asset subfolders back to H: via unprivileged NTFS Directory Junctions.
    // - Links bulky top-level asset files ONLY if Developer Mode / Admin allows file symlinks; otherwise warns & copies safely.
    this.safeRemoveModeDir(localDir);
    this.safeRemoveModeDir(hybridDir);
    fs.mkdirSync(hybridDir, { recursive: true });

    const materializeNode = async (srcDir: string, dstDir: string) => {
      fs.mkdirSync(dstDir, { recursive: true });
      for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        const srcFull = path.join(srcDir, entry.name);
        const dstFull = path.join(dstDir, entry.name);
        if (entry.isDirectory()) {
          const lowerName = entry.name.toLowerCase();
          const dirBytes = folderSize(srcFull);
          const hasExecutablesInside = this.containsHotBinaries(srcFull);
          const shouldJunction =
            !hasExecutablesInside &&
            (BULKY_FOLDER_NAMES.has(lowerName) || dirBytes >= 8 * 1024 * 1024);
          if (shouldJunction && options.envProbe.canCreateJunctions) {
            await this.win32.createDirectoryJunction(dstFull, srcFull);
            junctionsCreated.push(path.relative(hybridDir, dstFull));
          } else {
            await materializeNode(srcFull, dstFull);
          }
        } else if (entry.isFile()) {
          const st = fs.statSync(srcFull);
          const ext = path.extname(entry.name).toLowerCase();
          const isHot = HOT_EXTENSIONS.has(ext) || st.size < 4 * 1024 * 1024;
          if (!isHot && options.envProbe.canCreateFileSymlinks) {
            await this.win32.createFileSymlink(dstFull, srcFull);
            fileSymlinksCreated.push(path.relative(hybridDir, dstFull));
          } else {
            if (!isHot && !options.envProbe.canCreateFileSymlinks) {
              warnings.push(
                `Copied bulky root file '${entry.name}' (${(st.size / (1024 * 1024)).toFixed(1)} MiB) locally because Windows Developer Mode is disabled for unprivileged file symlinks.`
              );
            }
            fs.copyFileSync(srcFull, dstFull);
          }
        }
      }
    };

    await materializeNode(options.cloudMountAppDir, hybridDir);
    return {
      mode: "hybrid_optimized",
      launchDir: hybridDir,
      localRuntimeBytes: folderSize(hybridDir),
      junctionsCreated,
      fileSymlinksCreated,
      warnings,
    };
  }

  private containsHotBinaries(dir: string): boolean {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (this.containsHotBinaries(full)) return true;
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (ext === ".exe" || ext === ".dll") return true;
      }
    }
    return false;
  }

  private safeRemoveModeDir(dir: string): void {
    if (!fs.existsSync(dir)) return;
    const unlinkReparseFirst = (cur: string) => {
      for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, e.name);
        const lst = fs.lstatSync(full);
        if (lst.isSymbolicLink()) {
          fs.unlinkSync(full);
        } else if (lst.isDirectory()) {
          unlinkReparseFirst(full);
        }
      }
    };
    unlinkReparseFirst(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
