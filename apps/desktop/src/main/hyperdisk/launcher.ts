import { ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { HyperDiskAppEntryDTO, HyperDiskSettingsDTO } from "@drivebank/shared";
import { HyperDiskExecutionModeManager } from "./executionModes";
import { PredictiveStreamingEngine } from "./streamingEngine";
import { decodeNtStatusHex, WindowsNativeBridge } from "./win32Bridge";

export interface LaunchReport {
  appKey: string;
  pid: number | null;
  launchDir: string;
  executablePath: string;
  startedAt: string;
}

export class HyperDiskLauncher {
  private readonly runningProcs = new Map<string, ChildProcess>();
  private readonly verificationTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly modes: HyperDiskExecutionModeManager,
    private readonly streaming: PredictiveStreamingEngine,
    private readonly win32: WindowsNativeBridge
  ) {}

  isRunning(appKey: string): boolean {
    const p = this.runningProcs.get(appKey);
    return Boolean(p && !p.killed && p.exitCode === null);
  }

  async launchApp(options: {
    app: HyperDiskAppEntryDTO;
    settings: HyperDiskSettingsDTO;
    args?: string[];
    onAppUpdated: (appKey: string, patch: Partial<HyperDiskAppEntryDTO>, note?: string) => void;
  }): Promise<LaunchReport> {
    const { app, settings } = options;
    if (
      app.executionMode === "cloud_direct" &&
      !settings.experimentalCloudDirectEnabled &&
      !app.verified60sCloudDirect
    ) {
      throw new Error(
        "Cloud Direct mode is disabled until this application passes a 60-second verified run or 'Enable Experimental Cloud Direct' is enabled in HyperDisk Settings."
      );
    }

    if (!app.executableRelPath) {
      throw new Error(`No launchable executable configured for '${app.name}'.`);
    }

    const launchDir = this.modes.getLaunchDir(app.appKey, app.executionMode, app.installPath);
    const exePath = path.join(launchDir, app.executableRelPath);
    if (!fs.existsSync(exePath)) {
      throw new Error(`Executable not found at ${exePath}`);
    }

    const mountRelPrefix = app.virtualPath.replace(/^\/DriveBank\/HyperDisk\/?/i, "").replace(/^\/+/, "");
    this.streaming.beginAppLaunchSession(app.appKey, mountRelPrefix);

    const startedMs = Date.now();
    const startedAt = new Date(startedMs).toISOString();
    const child = spawn(exePath, options.args || [], {
      cwd: path.dirname(exePath),
      windowsHide: false,
      stdio: "ignore",
      detached: false,
    });
    this.runningProcs.set(app.appKey, child);

    options.onAppUpdated(app.appKey, {
      lastLaunchedAt: startedAt,
      lastLaunchStatus: "running",
    });

    const verifyTimer = setTimeout(() => {
      if (this.runningProcs.get(app.appKey) === child && child.exitCode === null) {
        this.streaming.finishAppLaunchTraining();
        options.onAppUpdated(
          app.appKey,
          {
            verified60sCloudDirect: app.executionMode === "cloud_direct" ? true : app.verified60sCloudDirect,
            lastLaunchDurationSec: 60,
            lastLaunchStatus: "verified_60s_running",
          },
          `${app.name} passed 60s stability verification.`
        );
      }
    }, 60_000);
    this.verificationTimers.set(app.appKey, verifyTimer);

    child.once("exit", (code) => {
      this.runningProcs.delete(app.appKey);
      const t = this.verificationTimers.get(app.appKey);
      if (t) {
        clearTimeout(t);
        this.verificationTimers.delete(app.appKey);
      }
      this.streaming.finishAppLaunchTraining();
      const durationSec = Number(((Date.now() - startedMs) / 1000).toFixed(1));
      if (code === 0 || code === null) {
        options.onAppUpdated(app.appKey, {
          lastLaunchDurationSec: durationSec,
          lastLaunchStatus: "exited_cleanly",
        });
      } else {
        const ntHint = decodeNtStatusHex(code);
        const exeName = path.basename(exePath);
        void this.win32.queryCrashDiagnostics(exeName, startedAt).then((evts) => {
          const detail = [
            `exit=${code}`,
            ntHint ? ntHint : null,
            evts[0] ? `EventLog(${evts[0].source}): ${evts[0].message.slice(0, 180)}` : null,
          ]
            .filter(Boolean)
            .join(" | ");
          options.onAppUpdated(
            app.appKey,
            {
              lastLaunchDurationSec: durationSec,
              lastLaunchStatus: `error: ${detail}`,
            },
            `${app.name} exited abnormally (${detail}).`
          );
        });
      }
    });

    child.once("error", (err) => {
      this.runningProcs.delete(app.appKey);
      const t = this.verificationTimers.get(app.appKey);
      if (t) {
        clearTimeout(t);
        this.verificationTimers.delete(app.appKey);
      }
      this.streaming.finishAppLaunchTraining();
      options.onAppUpdated(
        app.appKey,
        {
          lastLaunchStatus: `spawn_error: ${err.message}`,
        },
        `Failed to spawn ${app.name}: ${err.message}`
      );
    });

    return {
      appKey: app.appKey,
      pid: child.pid ?? null,
      launchDir,
      executablePath: exePath,
      startedAt,
    };
  }

  stopAll(): void {
    for (const [, t] of this.verificationTimers) clearTimeout(t);
    this.verificationTimers.clear();
    for (const [, p] of this.runningProcs) {
      try {
        if (!p.killed && p.exitCode === null) p.kill();
      } catch {
        // ignore
      }
    }
    this.runningProcs.clear();
  }
}
