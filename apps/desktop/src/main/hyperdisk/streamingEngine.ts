import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type {
  HyperDiskAppEntryDTO,
  HyperDiskPrepareProgressDTO,
  HyperDiskSettingsDTO,
} from "@drivebank/shared";
import { HyperDiskCacheManager } from "./cacheManager";
import { HyperDiskProfileStore, StartupRangeSample } from "./profileStore";
import { HyperDiskTelemetryEngine, ParsedTelemetryEvent } from "./telemetry";

export interface PrefetchJob {
  id: string;
  appKey: string;
  priority: 1 | 2 | 3 | 4; // P0 is foreground I/O (pauses background); P1 critical -> P4 idle sequential
  relPosix: string;
  offset: number;
  size: number;
  enqueuedAtMs: number;
}

const PREFETCH_TTL_MS = 30_000;
const MIN_DISPATCH_FOR_ACCURACY_GATE = 50;
const ACCURACY_AUTO_DISABLE_THRESHOLD = 0.15;

/**
 * Predictive Streaming Engine:
 * - Learns first-60s startup reads, Markov file-to-file transitions, and sequential 1 MiB strides.
 * - Executes P1..P4 range prefetches through the mounted VFS or local loopback WebDAV bridge.
 * - Pauses background prefetch immediately when foreground interactive P0 reads are active.
 * - Measures prefetch hit accuracy and auto-disables predictors if accuracy < 15% after 50+ prefetches.
 */
export class PredictiveStreamingEngine {
  private readonly queue: PrefetchJob[] = [];
  private readonly inQueueKeys = new Set<string>();
  private readonly recentlyPrefetched = new Map<string, Array<{ start: number; end: number; ts: number; hitCounted: boolean }>>();
  private readonly lastFileByApp = new Map<string, string>();
  private readonly strideStateByFile = new Map<string, { lastOffset: number; lastSize: number; count: number }>();

  private activeTrainingApp: { appKey: string; mountRelPrefix: string; startedAtMs: number; samples: StartupRangeSample[] } | null = null;
  private p0ForegroundActive = 0;
  private safetyPaused = false;
  private autoDisabled = false;
  private totalDispatched = 0;
  private totalHits = 0;
  private workerTimer: NodeJS.Timeout | null = null;
  private inFlightDispatch = false;
  private prepareProgress: HyperDiskPrepareProgressDTO | null = null;

  constructor(
    private readonly profiles: HyperDiskProfileStore,
    private readonly telemetry: HyperDiskTelemetryEngine,
    private readonly cache: HyperDiskCacheManager
  ) {
    this.telemetry.onReadCompleted((ev) => this.handleReadEvent(ev));
  }

  start(
    getContext: () => {
      mountRoot: string | null;
      loopbackUrl: string | null;
      bridgeUsername: string;
      bridgePassword: string;
      settings: HyperDiskSettingsDTO;
    }
  ): void {
    if (this.workerTimer) return;
    this.workerTimer = setInterval(() => {
      void this.tickDispatch(getContext());
    }, 150);
  }

  stop(): void {
    if (this.workerTimer) {
      clearInterval(this.workerTimer);
      this.workerTimer = null;
    }
    this.queue.length = 0;
    this.inQueueKeys.clear();
  }

  setP0ForegroundCount(count: number): void {
    this.p0ForegroundActive = Math.max(0, count);
  }

  setSafetyPaused(paused: boolean): void {
    this.safetyPaused = paused;
  }

  getPrepareProgress(): HyperDiskPrepareProgressDTO | null {
    return this.prepareProgress ? { ...this.prepareProgress } : null;
  }

  getStats(): {
    p0Paused: boolean;
    queueDepth: number;
    accuracyPercent: number | null;
    autoDisabled: boolean;
  } {
    const acc =
      this.totalDispatched >= 10
        ? Number(((this.totalHits / Math.max(1, this.totalDispatched)) * 100).toFixed(1))
        : null;
    return {
      p0Paused: this.p0ForegroundActive > 0,
      queueDepth: this.queue.length,
      accuracyPercent: acc,
      autoDisabled: this.autoDisabled,
    };
  }

  beginAppLaunchSession(appKey: string, appRelPrefix: string): void {
    const normPrefix = appRelPrefix.replace(/\\/g, "/").replace(/^\/+/, "");
    this.activeTrainingApp = {
      appKey,
      mountRelPrefix: normPrefix,
      startedAtMs: Date.now(),
      samples: [],
    };
    const prof = this.profiles.getOrCreate(appKey);
    if (prof.startupRanges.length > 0 && !this.autoDisabled) {
      // Immediate Startup Stream JIT (P1 -> P2)
      for (const s of prof.startupRanges.slice(0, 80)) {
        this.enqueue({
          appKey,
          priority: s.orderIndex < 15 ? 1 : 2,
          relPosix: s.relPath,
          offset: s.offset,
          size: Math.min(2 * 1024 * 1024, Math.max(64 * 1024, s.size)),
        });
      }
    }
  }

  finishAppLaunchTraining(): void {
    if (!this.activeTrainingApp) return;
    if (this.activeTrainingApp.samples.length > 0) {
      this.profiles.recordStartupSequence(this.activeTrainingApp.appKey, this.activeTrainingApp.samples);
    }
    this.activeTrainingApp = null;
  }

  enqueue(job: Omit<PrefetchJob, "id" | "enqueuedAtMs">): void {
    const normPath = job.relPosix.replace(/\\/g, "/").replace(/^\/+/, "");
    const alignedOffset = Math.max(0, Math.floor(job.offset / (256 * 1024)) * (256 * 1024));
    const key = `${normPath}:${alignedOffset}:${job.size}`;
    if (this.inQueueKeys.has(key) || this.queue.length >= 250) return;

    this.inQueueKeys.add(key);
    this.queue.push({
      ...job,
      relPosix: normPath,
      offset: alignedOffset,
      id: key,
      enqueuedAtMs: Date.now(),
    });
    this.queue.sort((a, b) => a.priority - b.priority || a.enqueuedAtMs - b.enqueuedAtMs);
  }

  private handleReadEvent(ev: ParsedTelemetryEvent): void {
    if (ev.source === "prefetch") return;

    const norm = ev.relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const normLower = norm.toLowerCase();

    // Check prefetch hit attribution
    const hits = this.recentlyPrefetched.get(normLower);
    if (hits && hits.length > 0) {
      const now = Date.now();
      const readEnd = ev.offset + ev.size;
      for (const h of hits) {
        if (now - h.ts > PREFETCH_TTL_MS || h.hitCounted) continue;
        if (ev.offset < h.end && readEnd > h.start) {
          h.hitCounted = true;
          this.totalHits += 1;
          if (this.activeTrainingApp) {
            this.profiles.recordPrefetchOutcome(this.activeTrainingApp.appKey, 0, 1);
          }
          break;
        }
      }
    }

    // Record startup window samples during first 60s of app launch
    if (this.activeTrainingApp) {
      const elapsed = Date.now() - this.activeTrainingApp.startedAtMs;
      const matchApp = normLower.startsWith(this.activeTrainingApp.mountRelPrefix.toLowerCase());
      if (matchApp && elapsed <= 60_000 && this.activeTrainingApp.samples.length < 400) {
        this.activeTrainingApp.samples.push({
          relPath: norm,
          offset: ev.offset,
          size: ev.size,
          orderIndex: this.activeTrainingApp.samples.length,
        });
      } else if (elapsed > 60_000) {
        this.finishAppLaunchTraining();
      }
    }

    if (this.autoDisabled) return;

    // Sequential 1 MiB stride detection
    const stride = this.strideStateByFile.get(normLower);
    if (stride && ev.offset >= stride.lastOffset && ev.offset <= stride.lastOffset + stride.lastSize + 64 * 1024) {
      stride.count += 1;
      stride.lastOffset = ev.offset;
      stride.lastSize = ev.size;
      if (stride.count >= 2 && this.activeTrainingApp) {
        this.enqueue({
          appKey: this.activeTrainingApp.appKey,
          priority: 4,
          relPosix: norm,
          offset: ev.offset + ev.size,
          size: 1024 * 1024,
        });
      }
    } else {
      this.strideStateByFile.set(normLower, { lastOffset: ev.offset, lastSize: ev.size, count: 1 });
    }

    // Markov next-file transition learning & prediction
    if (this.activeTrainingApp && normLower.startsWith(this.activeTrainingApp.mountRelPrefix.toLowerCase())) {
      const appKey = this.activeTrainingApp.appKey;
      const prevFile = this.lastFileByApp.get(appKey);
      if (prevFile && prevFile !== norm) {
        this.profiles.recordFileTransition(appKey, prevFile, norm);
        const preds = this.profiles.predictNextFiles(appKey, norm, 2);
        for (const p of preds) {
          this.enqueue({
            appKey,
            priority: 3,
            relPosix: p.relPath,
            offset: 0,
            size: 1024 * 1024,
          });
        }
      }
      this.lastFileByApp.set(appKey, norm);
    }
  }

  private async tickDispatch(ctx: {
    mountRoot: string | null;
    loopbackUrl: string | null;
    bridgeUsername: string;
    bridgePassword: string;
    settings: HyperDiskSettingsDTO;
  }): Promise<void> {
    if (this.inFlightDispatch || this.queue.length === 0) return;
    if (!ctx.settings.predictiveStreamingEnabled || this.autoDisabled || this.safetyPaused) return;
    if (this.p0ForegroundActive > 0) return; // Strict P0 priority yield
    if (!ctx.mountRoot && !ctx.loopbackUrl) return;

    const job = this.queue.shift();
    if (!job) return;
    this.inQueueKeys.delete(job.id);
    this.inFlightDispatch = true;

    try {
      this.telemetry.registerPrefetchRead(job.relPosix, job.offset, job.size, PREFETCH_TTL_MS);
      const ok = await this.warmRange(ctx, job.relPosix, job.offset, job.size);
      if (ok) {
        this.totalDispatched += 1;
        this.profiles.recordPrefetchOutcome(job.appKey, 1, 0);
        const key = job.relPosix.toLowerCase();
        const arr = this.recentlyPrefetched.get(key) || [];
        arr.push({ start: job.offset, end: job.offset + job.size, ts: Date.now(), hitCounted: false });
        if (arr.length > 40) arr.shift();
        this.recentlyPrefetched.set(key, arr);

        if (this.totalDispatched >= MIN_DISPATCH_FOR_ACCURACY_GATE) {
          const ratio = this.totalHits / this.totalDispatched;
          if (ratio < ACCURACY_AUTO_DISABLE_THRESHOLD) {
            this.autoDisabled = true;
          }
        }
      }
    } finally {
      this.inFlightDispatch = false;
    }
  }

  private async warmRange(
    ctx: {
      mountRoot: string | null;
      loopbackUrl: string | null;
      bridgeUsername: string;
      bridgePassword: string;
    },
    relPosix: string,
    offset: number,
    size: number
  ): Promise<boolean> {
    // Prefer reading directly through the WinFsp mount so rclone populates the NTFS sparse VFS cache naturally!
    if (ctx.mountRoot) {
      const mountFile = path.join(ctx.mountRoot, ...relPosix.split("/").filter(Boolean));
      try {
        if (fs.existsSync(mountFile)) {
          const st = fs.statSync(mountFile);
          if (st.isFile() && offset < st.size) {
            const len = Math.min(size, st.size - offset);
            const fd = fs.openSync(mountFile, "r");
            try {
              const buf = Buffer.allocUnsafe(len);
              fs.readSync(fd, buf, 0, len, offset);
            } finally {
              fs.closeSync(fd);
            }
            return true;
          }
        }
      } catch {
        return false;
      }
    }

    if (ctx.loopbackUrl) {
      const encodedPath = relPosix
        .split("/")
        .filter(Boolean)
        .map(encodeURIComponent)
        .join("/");
      const u = new URL(`/${encodedPath}`, ctx.loopbackUrl);
      const auth = Buffer.from(`${ctx.bridgeUsername}:${ctx.bridgePassword}`, "utf8").toString("base64");
      return await new Promise<boolean>((resolve) => {
        const req = http.request(
          {
            hostname: u.hostname,
            port: u.port,
            path: u.pathname,
            method: "GET",
            headers: {
              Authorization: `Basic ${auth}`,
              Range: `bytes=${offset}-${offset + size - 1}`,
              "X-HyperDisk-Prefetch": "1",
            },
            timeout: 8000,
          },
          (res) => {
            res.resume();
            res.on("end", () => resolve((res.statusCode || 500) < 400));
          }
        );
        req.on("error", () => resolve(false));
        req.on("timeout", () => {
          req.destroy();
          resolve(false);
        });
        req.end();
      });
    }

    return false;
  }

  /**
   * Optimize & Prepare workflow: warms startup ranges + core binaries (.exe/.dll/.cfg)
   * on the NTFS sparse cache and pins them via PinKeeper, reporting live progress.
   */
  async prepareApplication(options: {
    app: HyperDiskAppEntryDTO;
    mountRoot: string;
    loopbackUrl: string | null;
    bridgeUsername: string;
    bridgePassword: string;
    onProgress: (p: HyperDiskPrepareProgressDTO) => void;
  }): Promise<HyperDiskPrepareProgressDTO> {
    const appDir = options.app.installPath;
    const relPrefix = options.app.virtualPath
      .replace(/^\/DriveBank\/HyperDisk\/?/i, "")
      .replace(/^\/+/, "");

    const emit = (patch: Partial<HyperDiskPrepareProgressDTO>): HyperDiskPrepareProgressDTO => {
      const next: HyperDiskPrepareProgressDTO = {
        appKey: options.app.appKey,
        stage: "analyzing",
        percent: 0,
        bytesPrepared: 0,
        bytesTotal: 0,
        ...(this.prepareProgress || {}),
        ...patch,
      };
      this.prepareProgress = next;
      options.onProgress(next);
      return next;
    };

    emit({ stage: "analyzing", percent: 5, message: `Scanning startup working set for ${options.app.name}...` });

    const prof = this.profiles.getOrCreate(options.app.appKey);
    const targets: Array<{ relPosix: string; offset: number; size: number; pin: boolean }> = [];
    const seen = new Set<string>();

    // 1. Learned startup trace first
    for (const s of prof.startupRanges) {
      const key = `${s.relPath}:${s.offset}`;
      if (!seen.has(key)) {
        seen.add(key);
        targets.push({ relPosix: s.relPath, offset: s.offset, size: Math.min(2 * 1024 * 1024, Math.max(65536, s.size)), pin: true });
      }
    }

    // 2. Scan core executable, DLLs, manifests, configs (up to 64 MiB header/runtime slice)
    const walkRuntime = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkRuntime(full);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          const st = fs.statSync(full);
          const relInside = path.relative(appDir, full).split(path.sep).join("/");
          const relFromRoot = relPrefix ? `${relPrefix}/${relInside}` : relInside;
          const isHotExt = [".exe", ".dll", ".json", ".ini", ".cfg", ".toml", ".yaml", ".manifest", ".config", ".pak", ".bin"].includes(ext);
          if (isHotExt || st.size <= 4 * 1024 * 1024) {
            const warmSize = ext === ".exe" || ext === ".dll" || st.size <= 8 * 1024 * 1024 ? st.size : Math.min(st.size, 2 * 1024 * 1024);
            const key = `${relFromRoot}:0`;
            if (!seen.has(key) && warmSize > 0) {
              seen.add(key);
              targets.push({
                relPosix: relFromRoot,
                offset: 0,
                size: warmSize,
                pin: [".exe", ".dll", ".json", ".ini", ".cfg", ".manifest", ".config"].includes(ext),
              });
            }
          }
        }
      }
    };
    walkRuntime(appDir);

    const bytesTotal = targets.reduce((acc, t) => acc + t.size, 0);
    let bytesPrepared = 0;
    const pinPaths: string[] = [];
    const startMs = Date.now();

    emit({
      stage: "prefetching",
      percent: 10,
      bytesPrepared: 0,
      bytesTotal,
      message: `Prefetching ${targets.length} startup & runtime slice(s)...`,
    });

    for (const t of targets) {
      if (this.safetyPaused) {
        return emit({
          stage: "failed",
          message: "Paused by Disk Safety Guard (SSD headroom threshold reached).",
        });
      }
      this.telemetry.registerPrefetchRead(t.relPosix, t.offset, t.size, 60_000);
      await this.warmRange(
        {
          mountRoot: options.mountRoot,
          loopbackUrl: options.loopbackUrl,
          bridgeUsername: options.bridgeUsername,
          bridgePassword: options.bridgePassword,
        },
        t.relPosix,
        t.offset,
        t.size
      );
      if (t.pin) pinPaths.push(t.relPosix);
      bytesPrepared += t.size;
      const elapsedSec = Math.max(0.1, (Date.now() - startMs) / 1000);
      const speedBps = bytesPrepared / elapsedSec;
      const etaSeconds = speedBps > 0 ? Math.max(0, Math.round((bytesTotal - bytesPrepared) / speedBps)) : null;
      emit({
        stage: "prefetching",
        percent: bytesTotal > 0 ? Math.min(90, 10 + Math.round((bytesPrepared / bytesTotal) * 80)) : 90,
        bytesPrepared,
        bytesTotal,
        activeFile: t.relPosix,
        etaSeconds,
      });
    }

    emit({ stage: "pinning", percent: 94, message: `Pinning ${pinPaths.length} critical runtime file(s)...` });
    this.cache.pinAppFiles(options.app.appKey, pinPaths);

    return emit({
      stage: "ready",
      percent: 100,
      bytesPrepared: bytesTotal,
      bytesTotal,
      activeFile: null,
      etaSeconds: 0,
      message: `Prepared ${pinPaths.length} pinned runtime files cleanly.`,
    });
  }
}
