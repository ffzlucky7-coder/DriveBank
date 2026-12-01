import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  HyperDiskAppEntryDTO,
  HyperDiskCacheStatsDTO,
  HyperDiskExecutionMode,
  HyperDiskInstallTaskDTO,
  HyperDiskSettingsDTO,
  HyperDiskSpaceAnalysisDTO,
} from "@drivebank/shared";
import { HyperDiskCacheManager } from "./cacheManager";
import { analyzeApplicationCompatibility } from "./compatibility";
import { HyperDiskExecutionModeManager } from "./executionModes";
import { HyperDiskMountSupervisor } from "./mountSupervisor";
import { HyperDiskProfileStore } from "./profileStore";
import { SystemEnvironmentProbe } from "./win32Bridge";

function walkAppTree(rootDir: string): Array<{ relPosix: string; absPath: string; size: number }> {
  const out: Array<{ relPosix: string; absPath: string; size: number }> = [];
  if (!fs.existsSync(rootDir)) return out;
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      try {
        const lst = fs.lstatSync(full);
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) walk(full);
        else if (lst.isFile()) {
          out.push({
            relPosix: path.relative(rootDir, full).split(path.sep).join("/"),
            absPath: full,
            size: lst.size,
          });
        }
      } catch {
        // skip
      }
    }
  };
  walk(rootDir);
  return out;
}

export interface InstallRequest {
  appName: string;
  sourcePath: string; // .exe / .msi installer OR portable application folder
  sourceKind: "installer" | "portable_folder";
  installerArgs?: string[];
  targetFolderName?: string;
  category?: HyperDiskAppEntryDTO["category"];
  preferredMode?: HyperDiskExecutionMode;
}

export class HyperInstallManager {
  constructor(
    private readonly mountSup: HyperDiskMountSupervisor,
    private readonly cacheMgr: HyperDiskCacheManager,
    private readonly modeMgr: HyperDiskExecutionModeManager,
    private readonly profiles: HyperDiskProfileStore
  ) {}

  async runInstall(options: {
    req: InstallRequest;
    settings: HyperDiskSettingsDTO;
    mountRoot: string;
    envProbe: SystemEnvironmentProbe;
    inspectCacheFn: () => Promise<{ stats: HyperDiskCacheStatsDTO; items: Array<{ relPosix: string; physicalBytes: number; isDirty: boolean }> }>;
    onTaskProgress: (task: HyperDiskInstallTaskDTO) => void;
    onAppRegistered: (app: HyperDiskAppEntryDTO, manifestJson: Record<string, unknown>) => Promise<string | null>;
  }): Promise<{ task: HyperDiskInstallTaskDTO; app: HyperDiskAppEntryDTO }> {
    const { req, settings, mountRoot, envProbe } = options;
    if (!this.mountSup.isMounted() || !fs.existsSync(mountRoot)) {
      throw new Error("HyperDisk X virtual drive must be mounted before running HyperInstall.");
    }
    if (!fs.existsSync(req.sourcePath)) {
      throw new Error(`Installer or source path does not exist: ${req.sourcePath}`);
    }

    const folderSlug = (req.targetFolderName || req.appName)
      .trim()
      .replace(/[<>:"/\\|?*]+/g, "_")
      .replace(/\s+/g, " ")
      .slice(0, 96);
    const appKey = folderSlug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `app-${Date.now()}`;
    const targetAppDir = path.join(mountRoot, "Applications", folderSlug);
    const virtualPath = `${settings.authorizedVirtualPath.replace(/\/$/, "")}/Applications/${folderSlug}`;
    const relPrefix = `Applications/${folderSlug}`;

    const task: HyperDiskInstallTaskDTO = {
      id: `install-${crypto.randomBytes(5).toString("hex")}`,
      appName: req.appName.trim(),
      installerPath: req.sourcePath,
      targetFolderName: folderSlug,
      targetDrivePath: targetAppDir,
      virtualPath,
      category: req.category || "application",
      status: "staging",
      startedAt: new Date().toISOString(),
      filesWritten: 0,
      bytesWritten: 0,
      bytesSynced: 0,
      dirtyFilesRemaining: 0,
      logs: [`Prepared HyperInstall destination at ${targetAppDir} (cloud ${virtualPath}).`],
    };
    const emitTask = (patch: Partial<HyperDiskInstallTaskDTO>, logLine?: string) => {
      Object.assign(task, patch);
      if (logLine) {
        task.logs.push(`[${new Date().toISOString().slice(11, 19)}] ${logLine}`);
        if (task.logs.length > 80) task.logs.shift();
      }
      options.onTaskProgress({ ...task, logs: [...task.logs] });
    };

    fs.mkdirSync(targetAppDir, { recursive: true });
    emitTask({ status: "running_installer" }, `Starting ${req.sourceKind === "portable_folder" ? "portable copy" : "installer"}...`);

    const watcher = setInterval(() => {
      try {
        const files = walkAppTree(targetAppDir);
        const bytes = files.reduce((a, b) => a + b.size, 0);
        emitTask({ filesWritten: files.length, bytesWritten: bytes });
      } catch {
        // ignore transient walk errors during active installation
      }
    }, 800);

    try {
      if (req.sourceKind === "portable_folder") {
        fs.cpSync(req.sourcePath, targetAppDir, { recursive: true, force: true });
        emitTask({ installerExitCode: 0 }, `Copied portable application tree into ${targetAppDir}.`);
      } else {
        const ext = path.extname(req.sourcePath).toLowerCase();
        let spawnExe = req.sourcePath;
        let args = req.installerArgs ? [...req.installerArgs] : [];
        if (ext === ".msi") {
          spawnExe = "msiexec.exe";
          if (args.length === 0) {
            args = ["/i", req.sourcePath, `TARGETDIR=${targetAppDir}`, `INSTALLDIR=${targetAppDir}`];
          }
        }
        const exitCode = await new Promise<number>((resolve, reject) => {
          const child = spawn(spawnExe, args, {
            cwd: path.dirname(req.sourcePath),
            windowsHide: false,
            stdio: "ignore",
          });
          child.once("error", reject);
          child.once("exit", (code) => resolve(code ?? 0));
        });
        emitTask({ installerExitCode: exitCode }, `Installer exited with code ${exitCode}.`);
        if (exitCode !== 0 && exitCode !== 3010) {
          throw new Error(`Installer exited with failure code ${exitCode}.`);
        }
      }
    } catch (err) {
      clearInterval(watcher);
      emitTask(
        {
          status: "failed",
          finishedAt: new Date().toISOString(),
          errorMessage: err instanceof Error ? err.message : String(err),
        },
        `Installation failed: ${err instanceof Error ? err.message : String(err)}`
      );
      throw err;
    } finally {
      clearInterval(watcher);
    }

    const installedFiles = walkAppTree(targetAppDir);
    const totalLogicalBytes = installedFiles.reduce((a, b) => a + b.size, 0);
    emitTask(
      {
        status: "syncing_cloud",
        filesWritten: installedFiles.length,
        bytesWritten: totalLogicalBytes,
      },
      `Waiting for cloud write-back synchronization of ${installedFiles.length} file(s) (${(totalLogicalBytes / (1024 * 1024)).toFixed(2)} MiB)...`
    );

    // Monitor incremental upload progress until all dirty ranges flush cleanly
    const syncDeadline = Date.now() + 300_000;
    while (Date.now() < syncDeadline) {
      const stats = await this.mountSup.getVfsStats();
      const { items } = await options.inspectCacheFn();
      const appDirtyItems = items.filter(
        (i) => i.relPosix.toLowerCase().startsWith(relPrefix.toLowerCase()) && i.isDirty
      );
      const uploadsActive = Number(stats?.diskCache?.uploadsInProgress || 0) + Number(stats?.diskCache?.uploadsQueued || 0);
      const dirtyBytes = appDirtyItems.reduce((a, b) => a + b.physicalBytes, 0);
      emitTask({
        dirtyFilesRemaining: appDirtyItems.length + uploadsActive,
        bytesSynced: Math.max(0, totalLogicalBytes - dirtyBytes),
      });
      if (uploadsActive === 0 && appDirtyItems.length === 0) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }

    // Wait quiet confirmation pass
    await this.mountSup.waitForWriteBackDrain(10_000, 1500).catch(() => undefined);

    emitTask({ status: "verifying", bytesSynced: totalLogicalBytes, dirtyFilesRemaining: 0 }, "Running PE + Compatibility verification and generating sync manifest...");

    const compat = analyzeApplicationCompatibility(targetAppDir, envProbe);
    const chosenMode: HyperDiskExecutionMode =
      req.preferredMode || (compat.recommendedMode === "cloud_direct" ? "cloud_direct" : "hybrid_optimized");

    let localUsed = 0;
    if (chosenMode === "hybrid_optimized" || chosenMode === "full_local") {
      const modeRes = await this.modeMgr.applyExecutionMode({
        appKey,
        targetMode: chosenMode,
        cloudMountAppDir: targetAppDir,
        envProbe,
        hasDirtyUnsyncedFiles: false,
      });
      localUsed = modeRes.localRuntimeBytes;
      for (const w of modeRes.warnings) emitTask({}, `Mode note: ${w}`);
    } else {
      const { items } = await options.inspectCacheFn();
      localUsed = items
        .filter((i) => i.relPosix.toLowerCase().startsWith(relPrefix.toLowerCase()))
        .reduce((a, b) => a + b.physicalBytes, 0);
    }

    // Pin primary EXE & DLLs in cache manager
    const criticalRelPaths = installedFiles
      .filter((f) => {
        const ext = path.extname(f.relPosix).toLowerCase();
        return [".exe", ".dll", ".ini", ".cfg", ".json", ".manifest", ".config"].includes(ext);
      })
      .map((f) => `${relPrefix}/${f.relPosix}`);
    this.cacheMgr.pinAppFiles(appKey, criticalRelPaths);

    // Seed initial startup profile from core binaries
    this.profiles.recordStartupSequence(
      appKey,
      criticalRelPaths.slice(0, 60).map((p, idx) => ({
        relPath: p,
        offset: 0,
        size: 1024 * 1024,
        orderIndex: idx,
      }))
    );

    const manifestJson = {
      app_key: appKey,
      name: req.appName.trim(),
      virtual_path: virtualPath,
      file_count: installedFiles.length,
      logical_bytes: totalLogicalBytes,
      execution_mode: chosenMode,
      compatibility: compat.compatibility,
      pe_architecture: compat.peArchitecture,
      files: installedFiles.slice(0, 500).map((f) => ({ relPath: f.relPosix, size: f.size })),
      verified_at: new Date().toISOString(),
    };

    const appEntry: HyperDiskAppEntryDTO = {
      appKey,
      name: req.appName.trim(),
      installPath: targetAppDir,
      virtualPath,
      executableRelPath: compat.executableRelPath,
      category: req.category || "application",
      executionMode: chosenMode,
      compatibility: compat.compatibility,
      compatibilityReasons: compat.reasons,
      peArchitecture: compat.peArchitecture,
      missingDependencies: compat.missingDependencies,
      logicalBytes: totalLogicalBytes,
      localDiskUsedBytes: localUsed,
      cloudOnlySavedBytes: Math.max(0, totalLogicalBytes - localUsed),
      pinnedBytes: criticalRelPaths.length > 0 ? Math.min(localUsed, totalLogicalBytes) : 0,
      installStatus: "installed",
      verified60sCloudDirect: false,
      dirtyCount: 0,
    };

    const manifestSha = await options.onAppRegistered(appEntry, manifestJson).catch(() => null);
    if (manifestSha) appEntry.manifestSha256 = manifestSha;

    emitTask(
      {
        status: "ready",
        finishedAt: new Date().toISOString(),
        dirtyFilesRemaining: 0,
        bytesSynced: totalLogicalBytes,
      },
      `HyperInstall complete. Logical ${(totalLogicalBytes / (1024 * 1024)).toFixed(2)} MiB, local SSD ${(localUsed / (1024 * 1024)).toFixed(2)} MiB, saved ${((totalLogicalBytes - localUsed) / (1024 * 1024)).toFixed(2)} MiB.`
    );

    return { task, app: appEntry };
  }

  async analyzeSpace(options: {
    apps: HyperDiskAppEntryDTO[];
    inspectCacheFn: () => Promise<{ stats: HyperDiskCacheStatsDTO; items: Array<{ relPosix: string; physicalBytes: number; isDirty: boolean; isPinned: boolean }> }>;
  }): Promise<HyperDiskSpaceAnalysisDTO> {
    const { items } = await options.inspectCacheFn();
    let totalLogical = 0;
    let totalPhysical = 0;
    let totalSaved = 0;
    let totalReclaimable = 0;

    const appRows = options.apps.map((app) => {
      const relPrefix = app.virtualPath.replace(/^\/DriveBank\/HyperDisk\/?/i, "").replace(/^\/+/, "").toLowerCase();
      const matched = items.filter((i) => i.relPosix.toLowerCase().startsWith(relPrefix));
      const cachePhys = matched.reduce((a, b) => a + b.physicalBytes, 0);
      const hasDirty = matched.some((m) => m.isDirty) || app.dirtyCount > 0;
      const hybridDir = this.modeMgr.getHybridDir(app.appKey);
      const localDir = this.modeMgr.getFullLocalDir(app.appKey);
      let extraModeBytes = 0;
      const dirToMeasure =
        app.executionMode === "full_local" ? localDir : app.executionMode === "hybrid_optimized" ? hybridDir : null;
      if (dirToMeasure && fs.existsSync(dirToMeasure)) {
        extraModeBytes = walkAppTree(dirToMeasure).reduce((a, b) => a + b.size, 0);
      }
      const totalLocalForApp = cachePhys + extraModeBytes;
      const verifiedSynced = Boolean(app.manifestSha256) && !hasDirty && app.installStatus === "installed";
      const reclaimable = verifiedSynced ? Math.max(0, cachePhys) : 0;
      const blockReason = !verifiedSynced
        ? hasDirty
          ? "Dirty local blocks pending cloud upload."
          : !app.manifestSha256
            ? "Cloud verification manifest has not been finalized."
            : "Install/sync currently in progress."
        : null;

      totalLogical += app.logicalBytes;
      totalPhysical += totalLocalForApp;
      totalSaved += Math.max(0, app.logicalBytes - totalLocalForApp);
      totalReclaimable += reclaimable;

      return {
        appKey: app.appKey,
        name: app.name,
        executionMode: app.executionMode,
        logicalBytes: app.logicalBytes,
        physicalCacheBytes: totalLocalForApp,
        reclaimableBytes: reclaimable,
        verifiedSynced,
        blockReason,
      };
    });

    return {
      analyzedAt: new Date().toISOString(),
      totalAppLogicalBytes: totalLogical,
      totalPhysicalLocalBytes: totalPhysical,
      totalVerifiedCloudSavedBytes: totalSaved,
      reclaimableVerifiedBytes: totalReclaimable,
      applications: appRows,
    };
  }
}
