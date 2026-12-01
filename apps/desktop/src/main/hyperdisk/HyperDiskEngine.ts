import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import type {
  HyperDiskAppEntryDTO,
  HyperDiskCacheStatsDTO,
  HyperDiskExecutionMode,
  HyperDiskMountHealthDTO,
  HyperDiskPoolStatusDTO,
  HyperDiskPrepareProgressDTO,
  HyperDiskProvisionResponseDTO,
  HyperDiskSettingsDTO,
  HyperDiskSnapshotDTO,
  HyperDiskSpaceAnalysisDTO,
  HyperDiskVolumeCandidateDTO,
} from "@drivebank/shared";
import { HyperDiskCacheManager, selectHealthyDefaultCacheDir } from "./cacheManager";
import { analyzeApplicationCompatibility } from "./compatibility";
import { HyperDiskExecutionModeManager } from "./executionModes";
import { HyperDiskStateStore, PersistedHyperDiskState } from "./hyperdiskVault";
import { HyperInstallManager, InstallRequest } from "./hyperInstall";
import { HyperDiskLauncher } from "./launcher";
import { HyperDiskLoopbackBridge, LoopbackTargetConfig } from "./loopbackBridge";
import { HyperDiskMountSupervisor } from "./mountSupervisor";
import { HyperDiskProfileStore } from "./profileStore";
import { redactHyperDiskText } from "./redactor";
import { PredictiveStreamingEngine } from "./streamingEngine";
import { HyperDiskTelemetryEngine } from "./telemetry";
import { WindowsNativeBridge } from "./win32Bridge";

export interface HyperDiskEngineOptions {
  stateDir?: string;
  rcPort?: number;
  loopbackPort?: number;
}

export class HyperDiskEngine {
  readonly store: HyperDiskStateStore;
  readonly win32: WindowsNativeBridge;
  readonly loopback: HyperDiskLoopbackBridge;
  readonly mountSup: HyperDiskMountSupervisor;
  readonly cacheMgr: HyperDiskCacheManager;
  readonly profiles: HyperDiskProfileStore;
  readonly telemetry: HyperDiskTelemetryEngine;
  readonly streaming: PredictiveStreamingEngine;
  readonly modeMgr: HyperDiskExecutionModeManager;
  readonly launcher: HyperDiskLauncher;
  readonly hyperInstall: HyperInstallManager;

  private state: PersistedHyperDiskState;
  private volumesCache: HyperDiskVolumeCandidateDTO[] = [];
  private poolStatus: HyperDiskPoolStatusDTO | null = null;
  private lastCacheStats: HyperDiskCacheStatsDTO | null = null;
  private lastSpaceAnalysis: HyperDiskSpaceAnalysisDTO | null = null;
  private diagnosticsNotes: string[] = [];
  private rcloneVersion: string | null = null;
  private rclonePath: string | null = null;
  private envProbeCache = {
    winfspInstalled: false,
    winfspVersion: null as string | null,
    developerModeEnabled: false,
    canCreateFileSymlinks: false,
    canCreateJunctions: true,
    vcRedist2015x64Installed: false,
    vcRedist2015x86Installed: false,
    cpuPercent: null as number | null,
    ramUsedMb: null as number | null,
    ramTotalMb: null as number | null,
    gpuSummary: null as string | null,
  };
  private rcPort: number;
  private loopbackPort: number;
  private monitorTimer: NodeJS.Timeout | null = null;
  private mountState: HyperDiskMountHealthDTO["state"] = "unmounted";
  private readonly snapshotListeners = new Set<(snap: HyperDiskSnapshotDTO) => void>();
  private simCloudOverride: LoopbackTargetConfig | null = null;

  constructor(opts: HyperDiskEngineOptions = {}) {
    this.store = new HyperDiskStateStore(opts.stateDir);
    this.state = this.store.load();
    this.win32 = new WindowsNativeBridge(path.join(this.store.stateDir, "probe"));
    this.loopback = new HyperDiskLoopbackBridge();
    this.mountSup = new HyperDiskMountSupervisor();
    this.cacheMgr = new HyperDiskCacheManager(this.store.stateDir, this.win32);
    this.profiles = new HyperDiskProfileStore(this.store.stateDir);
    this.telemetry = new HyperDiskTelemetryEngine();
    this.streaming = new PredictiveStreamingEngine(this.profiles, this.telemetry, this.cacheMgr);
    this.modeMgr = new HyperDiskExecutionModeManager(this.store.stateDir, this.win32);
    this.launcher = new HyperDiskLauncher(this.modeMgr, this.streaming, this.win32);
    this.hyperInstall = new HyperInstallManager(this.mountSup, this.cacheMgr, this.modeMgr, this.profiles);
    this.rcPort = opts.rcPort ?? 55792;
    this.loopbackPort = opts.loopbackPort ?? 0;

    this.loopback.onForegroundReadsChanged((count) => {
      this.streaming.setP0ForegroundCount(count);
    });
    this.mountSup.onUnexpectedExit((_code, reason) => {
      this.mountState = "recovering";
      this.pushDiagnosticNote(reason);
      this.emitSnapshotSoon();
    });
    this.mountSup.onReconnected((attempt) => {
      this.mountState = "mounted";
      this.pushDiagnosticNote(`HyperDisk mount recovered cleanly on attempt ${attempt}.`);
      this.emitSnapshotSoon();
    });
  }

  onSnapshotChanged(listener: (snap: HyperDiskSnapshotDTO) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => this.snapshotListeners.delete(listener);
  }

  private pushDiagnosticNote(msg: string): void {
    const clean = `[${new Date().toISOString().slice(11, 19)}] ${redactHyperDiskText(msg)}`;
    this.diagnosticsNotes.unshift(clean);
    if (this.diagnosticsNotes.length > 40) this.diagnosticsNotes.pop();
  }

  private emitSnapshotSoon(): void {
    if (this.snapshotListeners.size === 0) return;
    void this.getSnapshot().then((snap) => {
      for (const fn of this.snapshotListeners) {
        try {
          fn(snap);
        } catch {
          // ignore
        }
      }
    });
  }

  setSimCloudTargetForTests(target: LoopbackTargetConfig | null): void {
    this.simCloudOverride = target;
  }

  async initialize(): Promise<void> {
    this.volumesCache = await this.win32.probeVolumes().catch(() => []);
    this.envProbeCache = await this.win32.inspectSystemEnvironment().catch(() => this.envProbeCache);

    // Choose healthiest NTFS volume on first initialization if default dir was on non-optimal drive or empty
    const currentValid = this.cacheMgr.ensureCacheDirHealthy(this.state.settings.cacheDir, this.volumesCache);
    if (!currentValid.ok || !fs.existsSync(path.join(this.state.settings.cacheDir, "vfs"))) {
      const preferred = selectHealthyDefaultCacheDir(this.volumesCache, this.state.settings.cacheDir);
      if (preferred !== this.state.settings.cacheDir) {
        this.state.settings.cacheDir = preferred;
        this.store.save(this.state);
      }
      this.cacheMgr.ensureCacheDirHealthy(this.state.settings.cacheDir, this.volumesCache);
    }

    const rc = await this.mountSup.discoverRclone().catch(() => null);
    if (rc) {
      this.rclonePath = rc.path;
      this.rcloneVersion = rc.version;
    }

    const adopted = await this.mountSup.tryAdoptExistingMount(this.store.stateDir).catch(() => null);
    if (adopted) {
      this.mountState = "mounted";
      this.telemetry.attachLogFile(adopted.logFilePath);
      this.pushDiagnosticNote(`Adopted active HyperDisk mount on ${adopted.driveLetter} (PID ${adopted.pid}).`);
    } else if (this.state.settings.mountAtStartup && (this.store.readCredentialToken(this.state) || this.simCloudOverride)) {
      await this.mount().catch((err) => {
        this.pushDiagnosticNote(`Auto-mount at startup deferred: ${err instanceof Error ? err.message : String(err)}`);
      });
    }

    this.streaming.start(() => ({
      mountRoot: this.getMountRootPath(),
      loopbackUrl: this.loopback.getLoopbackUrl(),
      bridgeUsername: this.loopback.bridgeUsername,
      bridgePassword: this.loopback.bridgePassword,
      settings: this.state.settings,
    }));

    if (!this.monitorTimer) {
      this.monitorTimer = setInterval(() => {
        void this.backgroundTick();
      }, 4000);
    }
  }

  private async backgroundTick(): Promise<void> {
    try {
      this.envProbeCache = await this.win32.inspectSystemEnvironment();
      this.telemetry.updateHardwareMetrics({
        cpuPercent: this.envProbeCache.cpuPercent,
        ramUsedMb: this.envProbeCache.ramUsedMb,
        ramTotalMb: this.envProbeCache.ramTotalMb,
        gpuSummary: this.envProbeCache.gpuSummary,
      });

      const cacheRes = await this.cacheMgr.inspectCache(
        this.state.settings,
        this.mountSup.getRemoteName(),
        this.volumesCache
      );
      this.lastCacheStats = cacheRes.stats;
      this.streaming.setSafetyPaused(cacheRes.stats.safetyGuardTripped);

      if (cacheRes.stats.physicalCacheBytes > cacheRes.stats.cacheLimitBytes) {
        const ev = await this.cacheMgr.evictSafeEntries({
          settings: this.state.settings,
          remoteName: this.mountSup.getRemoteName(),
          volumes: this.volumesCache,
          forgetFn: (rel) => this.mountSup.forgetVfsPath(rel),
        });
        if (ev.evictedCount > 0) {
          this.pushDiagnosticNote(
            `DiskSafetyGuard evicted ${ev.evictedCount} clean sparse file(s) freeing ${(ev.freedBytes / (1024 * 1024)).toFixed(1)} MiB.`
          );
        }
      }

      if (this.mountSup.isMounted()) {
        this.mountState = "mounted";
      } else if (this.mountState === "mounted") {
        this.mountState = "recovering";
      }
      this.emitSnapshotSoon();
    } catch {
      // background tick non-fatal
    }
  }

  getMountRootPath(): string | null {
    if (!this.mountSup.isMounted()) return null;
    const ch = this.state.settings.driveLetter.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1) || "H";
    const root = `${ch}:\\`;
    return fs.existsSync(root) ? root : null;
  }

  updateSettings(patch: Partial<HyperDiskSettingsDTO>): HyperDiskSettingsDTO {
    const next = { ...this.state.settings, ...patch };
    if (patch.cacheDir && patch.cacheDir !== this.state.settings.cacheDir) {
      const check = this.cacheMgr.ensureCacheDirHealthy(patch.cacheDir, this.volumesCache);
      if (!check.ok) {
        throw new Error(check.reason || "Invalid HyperDisk cache directory.");
      }
    }
    this.state.settings = next;
    this.store.save(this.state);
    this.emitSnapshotSoon();
    return { ...this.state.settings };
  }

  hasStoredCredential(): boolean {
    return Boolean(this.store.readCredentialToken(this.state) && this.state.credentialMeta?.serverUrl);
  }

  getStoredServerUrl(): string | null {
    return this.state.credentialMeta?.serverUrl || null;
  }

  /**
   * Zero-repeated-Google-login flow: exchanges existing DriveBank admin session token once
   * for an independently scoped, expiring, revocable `dbk_hd_*` workstation credential.
   */
  async provisionCredentialFromSession(serverUrl: string, sessionAccessToken: string): Promise<{
    credentialPrefix: string;
    expiresAt: string;
    authorizedVirtualPath: string;
  }> {
    if (!serverUrl || !sessionAccessToken) {
      throw new Error("DriveBank server URL and active authenticated session are required.");
    }
    const cleanUrl = serverUrl.replace(/\/$/, "");
    const payload = JSON.stringify({
      device_id: this.state.settings.deviceId,
      device_name: this.state.settings.deviceName,
      authorized_virtual_path: this.state.settings.authorizedVirtualPath || "/DriveBank/HyperDisk",
      mount_drive_letter: this.state.settings.driveLetter || "H:",
      allow_write: true,
      expires_in_days: 30,
      rotate_existing: true,
    });

    let data: HyperDiskProvisionResponseDTO;
    try {
      data = await this.httpJson<HyperDiskProvisionResponseDTO>(
        `${cleanUrl}/api/v1/hyperdisk/credentials/provision-local`,
        "POST",
        {
          Authorization: `Bearer ${sessionAccessToken}`,
          "Content-Type": "application/json",
        },
        payload
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("HTTP 404") || msg.includes("HTTP 405")) {
        const health = await this.httpJson<{ version?: string; capabilities?: Record<string, boolean> }>(
          `${cleanUrl}/health`,
          "GET",
          {}
        ).catch(() => null);
        if (health && health.capabilities?.hyperdisk_x !== true) {
          throw new Error(
            `Connected server (${cleanUrl}) is running DriveBank v${health.version || "unknown"} without HyperDisk X API routes (/api/v1/hyperdisk/*). Upgrade the backend server to v3.1.1+.`
          );
        }
      }
      throw err;
    }

    this.state = this.store.saveCredential(this.state, {
      token: data.token,
      credentialId: data.credential.id,
      credentialPrefix: data.credential.credential_prefix,
      expiresAt: data.credential.expires_at,
      authorizedVirtualPath: data.credential.authorized_virtual_path,
      serverUrl: cleanUrl,
      deviceId: this.state.settings.deviceId,
      deviceName: this.state.settings.deviceName,
    });

    if (this.loopback.getLoopbackUrl()) {
      this.loopback.setTarget({
        mode: "remote",
        serverUrl: cleanUrl,
        authorizedVirtualPath: data.credential.authorized_virtual_path,
        hyperdiskToken: data.token,
        deviceId: this.state.settings.deviceId,
      });
    }

    await this.refreshPoolStatus().catch(() => null);
    this.pushDiagnosticNote(
      `Provisioned scoped workstation HyperDisk credential (${data.credential.credential_prefix}) without additional Google login.`
    );
    this.emitSnapshotSoon();
    return {
      credentialPrefix: data.credential.credential_prefix,
      expiresAt: data.credential.expires_at,
      authorizedVirtualPath: data.credential.authorized_virtual_path,
    };
  }

  async refreshPoolStatus(): Promise<HyperDiskPoolStatusDTO | null> {
    const token = this.store.readCredentialToken(this.state);
    const meta = this.state.credentialMeta;
    if (!token || !meta?.serverUrl) return this.poolStatus;
    try {
      const res = await this.httpJson<HyperDiskPoolStatusDTO>(
        `${meta.serverUrl.replace(/\/$/, "")}/api/v1/hyperdisk/pool-status`,
        "GET",
        {
          Authorization: `Bearer ${token}`,
          "X-HyperDisk-Device-Id": meta.deviceId,
        }
      );
      this.poolStatus = res;
      return res;
    } catch {
      return this.poolStatus;
    }
  }

  async mountWithSession(input?: { serverUrl?: string | null; token?: string | null }): Promise<HyperDiskMountHealthDTO> {
    if (!this.simCloudOverride) {
      const cleanReqUrl = input?.serverUrl ? input.serverUrl.replace(/\/$/, "") : null;
      const storedUrl = this.getStoredServerUrl()?.replace(/\/$/, "") || null;
      const needsProvision = !this.hasStoredCredential() || Boolean(cleanReqUrl && storedUrl && cleanReqUrl !== storedUrl);
      if (needsProvision) {
        if (cleanReqUrl && input?.token) {
          await this.provisionCredentialFromSession(cleanReqUrl, input.token);
        } else if (!this.hasStoredCredential()) {
          this.mountState = "unmounted";
          this.emitSnapshotSoon();
          throw new Error("Sign in to your DriveBank server first, then click Mount H:.");
        }
      }
    }
    return this.mount();
  }

  async mount(): Promise<HyperDiskMountHealthDTO> {
    this.mountState = "starting";
    this.emitSnapshotSoon();

    this.volumesCache = await this.win32.probeVolumes().catch(() => []);
    this.envProbeCache = await this.win32.inspectSystemEnvironment().catch(() => this.envProbeCache);
    if (process.platform === "win32" && !this.envProbeCache.winfspInstalled) {
      this.mountState = "unmounted";
      this.emitSnapshotSoon();
      throw new Error("WinFsp runtime is not installed. Install WinFsp before mounting HyperDisk X.");
    }

    const cacheHealth = this.cacheMgr.ensureCacheDirHealthy(this.state.settings.cacheDir, this.volumesCache);
    if (!cacheHealth.ok) {
      this.mountState = "unmounted";
      this.emitSnapshotSoon();
      throw new Error(cacheHealth.reason || "Cache target directory failed NTFS sparse safety check.");
    }

    let target: LoopbackTargetConfig;
    if (this.simCloudOverride) {
      target = this.simCloudOverride;
    } else {
      const token = this.store.readCredentialToken(this.state);
      const meta = this.state.credentialMeta;
      if (!token || !meta?.serverUrl) {
        this.mountState = "unmounted";
        this.emitSnapshotSoon();
        throw new Error(
          "Sign in to your DriveBank server or click Authorize HyperDisk Once before mounting H:."
        );
      }
      target = {
        mode: "remote",
        serverUrl: meta.serverUrl,
        authorizedVirtualPath: meta.authorizedVirtualPath || this.state.settings.authorizedVirtualPath,
        hyperdiskToken: token,
        deviceId: meta.deviceId || this.state.settings.deviceId,
      };
    }

    try {
      const loopbackUrl = await this.loopback.start(target, this.loopbackPort);
      const logPath = path.join(this.store.stateDir, "logs", "hyperdisk-vfs.log");
      const launchRes = await this.mountSup.mount({
        driveLetter: this.state.settings.driveLetter,
        volumeLabel: this.state.settings.volumeLabel || "HyperDisk X",
        cacheDir: this.state.settings.cacheDir,
        loopbackUrl,
        bridgeUsername: this.loopback.bridgeUsername,
        bridgePassword: this.loopback.bridgePassword,
        adaptiveProfile: this.state.settings.adaptiveProfile,
        bandwidthTargetMbps: this.state.settings.bandwidthTargetMbps,
        logFilePath: logPath,
        rcPort: this.rcPort,
        stateDir: this.store.stateDir,
      });

      this.rclonePath = launchRes.rclone.path;
      this.rcloneVersion = launchRes.rclone.version;
      this.telemetry.attachLogFile(logPath);
      this.state.settings.enabled = true;
      this.store.save(this.state);
      this.mountState = "mounted";

      const ch = this.state.settings.driveLetter.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1) || "H";
      const mountBase = this.resolveHyperDiskMountBase(`${ch}:\\`);
      try {
        fs.mkdirSync(path.join(mountBase, "Applications"), { recursive: true });
      } catch {
        // virtual root might already reflect Applications
      }

      await this.refreshPoolStatus().catch(() => null);
      this.pushDiagnosticNote(
        `Mounted HyperDisk X on ${ch}: via ${launchRes.rclone.version} + WinFsp (${this.envProbeCache.winfspVersion || "detected"}).`
      );
      this.emitSnapshotSoon();
      return (await this.getSnapshot()).mount;
    } catch (err) {
      this.mountState = "error";
      const msg = err instanceof Error ? err.message : String(err);
      this.pushDiagnosticNote(`Mount failed: ${msg}`);
      this.emitSnapshotSoon();
      throw err;
    }
  }

  async unmount(force = false): Promise<HyperDiskMountHealthDTO> {
    await this.mountSup.unmount({ force, maxWaitDirtyMs: force ? 0 : 12_000 });
    this.telemetry.detach();
    await this.loopback.stop();
    this.state.settings.enabled = false;
    this.store.save(this.state);
    this.mountState = "unmounted";
    this.pushDiagnosticNote("HyperDisk X unmounted safely after write-back drain.");
    this.emitSnapshotSoon();
    return (await this.getSnapshot()).mount;
  }

  async notifySystemResume(): Promise<void> {
    await this.mountSup.notifySystemResume();
    this.emitSnapshotSoon();
  }

  private resolveHyperDiskMountBase(mountRoot: string): string {
    const authPath = (this.state.settings.authorizedVirtualPath || "/DriveBank/HyperDisk").replace(/\/+$/, "").toLowerCase();
    if (authPath.endsWith("/hyperdisk")) {
      return mountRoot;
    }
    return path.join(mountRoot, "HyperDisk");
  }

  async installApplication(req: InstallRequest): Promise<HyperDiskAppEntryDTO> {
    const mountRoot = this.getMountRootPath();
    if (!mountRoot) {
      throw new Error("HyperDisk X drive is not mounted.");
    }
    const hdSub = this.resolveHyperDiskMountBase(mountRoot);
    const { app } = await this.hyperInstall.runInstall({
      req,
      settings: this.state.settings,
      mountRoot: hdSub,
      envProbe: this.envProbeCache,
      inspectCacheFn: () =>
        this.cacheMgr.inspectCache(this.state.settings, this.mountSup.getRemoteName(), this.volumesCache),
      onTaskProgress: (t) => {
        const idx = this.state.installTasks.findIndex((x) => x.id === t.id);
        if (idx >= 0) this.state.installTasks[idx] = t;
        else this.state.installTasks.unshift(t);
        if (this.state.installTasks.length > 20) this.state.installTasks.length = 20;
        this.store.save(this.state);
        this.emitSnapshotSoon();
      },
      onAppRegistered: async (entry, manifestJson) => {
        const sha = await this.syncManifestRemote(entry, manifestJson);
        entry.manifestSha256 = sha || crypto.createHash("sha256").update(JSON.stringify(manifestJson)).digest("hex");
        const existingIdx = this.state.apps.findIndex((a) => a.appKey === entry.appKey);
        if (existingIdx >= 0) this.state.apps[existingIdx] = entry;
        else this.state.apps.unshift(entry);
        this.store.save(this.state);
        this.emitSnapshotSoon();
        return entry.manifestSha256;
      },
    });
    return app;
  }

  private async syncManifestRemote(app: HyperDiskAppEntryDTO, manifestJson: Record<string, unknown>): Promise<string | null> {
    const token = this.store.readCredentialToken(this.state);
    const meta = this.state.credentialMeta;
    if (!token || !meta?.serverUrl) return null;
    try {
      const resp = await this.httpJson<{ manifest_sha256: string }>(
        `${meta.serverUrl.replace(/\/$/, "")}/api/v1/hyperdisk/applications/sync-manifest`,
        "POST",
        {
          Authorization: `Bearer ${token}`,
          "X-HyperDisk-Device-Id": meta.deviceId,
          "Content-Type": "application/json",
        },
        JSON.stringify({
          app_key: app.appKey,
          name: app.name,
          virtual_path: app.virtualPath,
          executable_rel_path: app.executableRelPath,
          execution_mode: app.executionMode,
          compatibility_level: app.compatibility,
          logical_bytes: app.logicalBytes,
          install_status: app.installStatus,
          manifest_json: manifestJson,
        })
      );
      return resp.manifest_sha256;
    } catch {
      return null;
    }
  }

  async prepareApplication(appKey: string): Promise<HyperDiskPrepareProgressDTO> {
    const app = this.state.apps.find((a) => a.appKey === appKey);
    if (!app) throw new Error(`Application '${appKey}' not found.`);
    const mountRoot = this.getMountRootPath();
    if (!mountRoot) throw new Error("HyperDisk X drive must be mounted before Prepare.");
    const hdSub = this.resolveHyperDiskMountBase(mountRoot);

    const result = await this.streaming.prepareApplication({
      app,
      mountRoot: hdSub,
      loopbackUrl: this.loopback.getLoopbackUrl(),
      bridgeUsername: this.loopback.bridgeUsername,
      bridgePassword: this.loopback.bridgePassword,
      onProgress: () => this.emitSnapshotSoon(),
    });

    if (result.stage === "ready") {
      app.lastPrepareAt = new Date().toISOString();
      this.store.save(this.state);
    }
    this.emitSnapshotSoon();
    return result;
  }

  async launchApplication(appKey: string, args?: string[]) {
    const app = this.state.apps.find((a) => a.appKey === appKey);
    if (!app) throw new Error(`Application '${appKey}' not found.`);
    const report = await this.launcher.launchApp({
      app,
      settings: this.state.settings,
      args,
      onAppUpdated: (key, patch, note) => {
        const target = this.state.apps.find((a) => a.appKey === key);
        if (target) {
          Object.assign(target, patch);
          this.store.save(this.state);
        }
        if (note) this.pushDiagnosticNote(note);
        this.emitSnapshotSoon();
      },
    });
    this.emitSnapshotSoon();
    return report;
  }

  async switchAppExecutionMode(appKey: string, targetMode: HyperDiskExecutionMode): Promise<HyperDiskAppEntryDTO> {
    const app = this.state.apps.find((a) => a.appKey === appKey);
    if (!app) throw new Error(`Application '${appKey}' not found.`);
    if (targetMode === "cloud_direct" && !this.state.settings.experimentalCloudDirectEnabled && !app.verified60sCloudDirect) {
      throw new Error(
        "Enable 'Experimental Cloud Direct' in Settings or verify 60s launch before switching to Cloud Direct."
      );
    }
    const cacheInfo = await this.cacheMgr.inspectCache(
      this.state.settings,
      this.mountSup.getRemoteName(),
      this.volumesCache
    );
    const relPrefix = app.virtualPath.replace(/^\/DriveBank\/HyperDisk\/?/i, "").replace(/^\/+/, "").toLowerCase();
    const dirtyCount = cacheInfo.items.filter((i) => i.relPosix.toLowerCase().startsWith(relPrefix) && i.isDirty).length;

    const res = await this.modeMgr.applyExecutionMode({
      appKey,
      targetMode,
      cloudMountAppDir: app.installPath,
      envProbe: this.envProbeCache,
      hasDirtyUnsyncedFiles: dirtyCount > 0,
    });
    app.executionMode = res.mode;
    if (targetMode === "cloud_direct") {
      const phys = cacheInfo.items
        .filter((i) => i.relPosix.toLowerCase().startsWith(relPrefix))
        .reduce((a, b) => a + b.physicalBytes, 0);
      app.localDiskUsedBytes = phys;
    } else {
      app.localDiskUsedBytes = res.localRuntimeBytes;
    }
    app.cloudOnlySavedBytes = Math.max(0, app.logicalBytes - app.localDiskUsedBytes);
    this.store.save(this.state);
    for (const w of res.warnings) this.pushDiagnosticNote(w);
    this.emitSnapshotSoon();
    return app;
  }

  async analyzeCompatibilityForApp(appKey: string): Promise<HyperDiskAppEntryDTO> {
    const app = this.state.apps.find((a) => a.appKey === appKey);
    if (!app) throw new Error(`Application '${appKey}' not found.`);
    const res = analyzeApplicationCompatibility(app.installPath, this.envProbeCache, app);
    app.compatibility = res.compatibility;
    app.compatibilityReasons = res.reasons;
    app.peArchitecture = res.peArchitecture;
    app.missingDependencies = res.missingDependencies;
    if (!app.executableRelPath && res.executableRelPath) {
      app.executableRelPath = res.executableRelPath;
    }
    this.store.save(this.state);
    this.emitSnapshotSoon();
    return app;
  }

  async evictCache(targetLimitBytes?: number): Promise<{ evictedCount: number; freedBytes: number; skippedDirtyCount: number }> {
    const res = await this.cacheMgr.evictSafeEntries({
      settings: this.state.settings,
      remoteName: this.mountSup.getRemoteName(),
      volumes: this.volumesCache,
      forgetFn: (rel) => this.mountSup.forgetVfsPath(rel),
      targetMaxBytes: targetLimitBytes,
    });
    this.pushDiagnosticNote(
      `Manual cache eviction removed ${res.evictedCount} clean entry(ies), reclaimed ${(res.freedBytes / (1024 * 1024)).toFixed(2)} MiB.`
    );
    this.emitSnapshotSoon();
    return res;
  }

  async reclaimAppLocalSpace(appKey: string): Promise<{ evictedCount: number; freedBytes: number }> {
    const app = this.state.apps.find((a) => a.appKey === appKey);
    if (!app) throw new Error(`Application '${appKey}' not found.`);
    const analysis = await this.analyzeDiskSpace();
    const row = analysis.applications.find((r) => r.appKey === appKey);
    if (!row || !row.verifiedSynced) {
      throw new Error(row?.blockReason || "Cannot reclaim local SSD space until cloud verification completes cleanly.");
    }
    const relPrefix = app.virtualPath.replace(/^\/DriveBank\/HyperDisk\/?/i, "").replace(/^\/+/, "");
    const ev = await this.cacheMgr.evictSafeEntries({
      settings: this.state.settings,
      remoteName: this.mountSup.getRemoteName(),
      volumes: this.volumesCache,
      forgetFn: (rel) => this.mountSup.forgetVfsPath(rel),
      pathPrefix: relPrefix,
      includePinned: true,
    });
    if (ev.skippedDirtyCount > 0) {
      throw new Error(`Aborted partial reclaim: ${ev.skippedDirtyCount} dirty file(s) still require upload.`);
    }
    this.cacheMgr.unpinApp(appKey);
    app.localDiskUsedBytes = Math.max(0, app.localDiskUsedBytes - ev.freedBytes);
    app.cloudOnlySavedBytes = Math.max(0, app.logicalBytes - app.localDiskUsedBytes);
    this.store.save(this.state);
    this.pushDiagnosticNote(`Reclaimed ${(ev.freedBytes / (1024 * 1024)).toFixed(2)} MiB for ${app.name}; cloud copy preserved.`);
    this.emitSnapshotSoon();
    return { evictedCount: ev.evictedCount, freedBytes: ev.freedBytes };
  }

  async uninstallApp(appKey: string, deleteCloudCopy = false): Promise<void> {
    const idx = this.state.apps.findIndex((a) => a.appKey === appKey);
    if (idx < 0) throw new Error(`Application '${appKey}' not found.`);
    const app = this.state.apps[idx];
    if (this.launcher.isRunning(appKey)) {
      throw new Error(`Stop ${app.name} before uninstalling.`);
    }

    await this.switchAppExecutionMode(appKey, "cloud_direct").catch(() => undefined);
    this.cacheMgr.unpinApp(appKey);

    if (deleteCloudCopy && fs.existsSync(app.installPath)) {
      fs.rmSync(app.installPath, { recursive: true, force: true });
      await this.mountSup.waitForWriteBackDrain(15_000, 1000).catch(() => undefined);
    }

    const relPrefix = app.virtualPath.replace(/^\/DriveBank\/HyperDisk\/?/i, "").replace(/^\/+/, "");
    await this.cacheMgr.evictSafeEntries({
      settings: this.state.settings,
      remoteName: this.mountSup.getRemoteName(),
      volumes: this.volumesCache,
      forgetFn: (rel) => this.mountSup.forgetVfsPath(rel),
      pathPrefix: relPrefix,
      includePinned: true,
    });

    this.state.apps.splice(idx, 1);
    this.store.save(this.state);
    this.pushDiagnosticNote(
      `Uninstalled ${app.name} locally${deleteCloudCopy ? " and removed cloud folder" : " (cloud backup kept intact)"}.`
    );
    this.emitSnapshotSoon();
  }

  async analyzeDiskSpace(): Promise<HyperDiskSpaceAnalysisDTO> {
    const analysis = await this.hyperInstall.analyzeSpace({
      apps: this.state.apps,
      inspectCacheFn: () =>
        this.cacheMgr.inspectCache(this.state.settings, this.mountSup.getRemoteName(), this.volumesCache),
    });
    this.lastSpaceAnalysis = analysis;
    return analysis;
  }

  async getSnapshot(): Promise<HyperDiskSnapshotDTO> {
    if (this.volumesCache.length === 0) {
      this.volumesCache = await this.win32.probeVolumes().catch(() => []);
    }
    const cacheInfo = await this.cacheMgr.inspectCache(
      this.state.settings,
      this.mountSup.getRemoteName(),
      this.volumesCache
    );
    this.lastCacheStats = cacheInfo.stats;
    this.streaming.setSafetyPaused(cacheInfo.stats.safetyGuardTripped);

    const vfsStats = await this.mountSup.getVfsStats();
    const st = this.streaming.getStats();
    const telem = this.telemetry.getSnapshot({
      p0Paused: st.p0Paused,
      prefetchQueueDepth: st.queueDepth,
      prefetchAccuracyPercent: st.accuracyPercent,
      prefetchAutoDisabled: st.autoDisabled,
    });

    const dirtyCount =
      cacheInfo.stats.dirtyFileCount +
      Number(vfsStats?.diskCache?.uploadsInProgress || 0) +
      Number(vfsStats?.diskCache?.uploadsQueued || 0);

    const mount: HyperDiskMountHealthDTO = {
      state: this.mountSup.isMounted() ? "mounted" : this.mountState,
      driveLetter: this.state.settings.driveLetter,
      volumeLabel: this.state.settings.volumeLabel,
      mountPath: `${this.state.settings.driveLetter.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1) || "H"}:\\`,
      webdavLoopbackUrl: this.loopback.getLoopbackUrl(),
      rcUrl: this.mountSup.getRcUrl(),
      rclonePath: this.rclonePath,
      rcloneVersion: this.rcloneVersion,
      winfspInstalled: this.envProbeCache.winfspInstalled,
      winfspVersion: this.envProbeCache.winfspVersion,
      developerModeEnabled: this.envProbeCache.developerModeEnabled,
      canCreateFileSymlinks: this.envProbeCache.canCreateFileSymlinks,
      canCreateJunctions: this.envProbeCache.canCreateJunctions,
      mountedSince: this.mountSup.getMountedSince(),
      reconnectCount: this.mountSup.getReconnectCount(),
      lastError: this.mountSup.getLastError() || this.loopback.getMetrics().lastError,
      hasCredential: Boolean(this.store.readCredentialToken(this.state)),
      credentialPrefix: this.state.credentialMeta?.credentialPrefix || null,
      credentialExpiresAt: this.state.credentialMeta?.expiresAt || null,
      dirtyFilesCount: dirtyCount,
      pendingUploadBytes: cacheInfo.items.filter((i) => i.isDirty).reduce((a, b) => a + b.physicalBytes, 0),
      isWriteBackIdle: dirtyCount === 0,
      poolStatus: this.poolStatus,
    };

    return {
      settings: { ...this.state.settings },
      mount,
      cache: cacheInfo.stats,
      telemetry: telem,
      apps: [...this.state.apps],
      installTasks: [...this.state.installTasks],
      prepareProgress: this.streaming.getPrepareProgress(),
      volumes: [...this.volumesCache],
      spaceAnalysis: this.lastSpaceAnalysis,
      diagnosticsNotes: [...this.diagnosticsNotes],
    };
  }

  async shutdown(): Promise<void> {
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
    this.streaming.stop();
    this.launcher.stopAll();
    if (this.mountSup.isMounted()) {
      await this.mountSup.unmount({ force: false, maxWaitDirtyMs: 8000 }).catch(async () => {
        await this.mountSup.unmount({ force: true, maxWaitDirtyMs: 0 });
      });
    }
    this.telemetry.detach();
    await this.loopback.stop();
    this.win32.dispose();
  }

  private httpJson<T>(
    urlStr: string,
    method: string,
    headers: Record<string, string>,
    body?: string
  ): Promise<T> {
    const parsed = new URL(urlStr);
    const mod = parsed.protocol === "https:" ? https : http;
    return new Promise((resolve, reject) => {
      const req = mod.request(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
          path: parsed.pathname + parsed.search,
          method,
          headers: {
            ...headers,
            ...(body ? { "Content-Length": String(Buffer.byteLength(body, "utf8")) } : {}),
          },
          timeout: 15_000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const raw = Buffer.concat(chunks).toString("utf8");
            if ((res.statusCode || 500) >= 400) {
              reject(new Error(`HTTP ${res.statusCode}: ${raw}`));
              return;
            }
            try {
              resolve(JSON.parse(raw) as T);
            } catch (err) {
              reject(err);
            }
          });
        }
      );
      req.on("error", reject);
      req.on("timeout", () => {
        req.destroy(new Error(`Request timed out: ${method} ${parsed.pathname}`));
      });
      if (body) req.write(body, "utf8");
      req.end();
    });
  }
}
