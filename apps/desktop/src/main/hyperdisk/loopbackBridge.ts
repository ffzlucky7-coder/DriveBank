import crypto from "node:crypto";
import fs from "node:fs";
import { Worker } from "node:worker_threads";
import { getLoopbackWorkerSource } from "./loopbackBridgeWorkerSource";

export interface LoopbackBridgeRemoteTarget {
  mode: "remote";
  serverUrl: string;
  authorizedVirtualPath: string;
  hyperdiskToken: string;
  deviceId: string;
}

export interface LoopbackBridgeSimCloudTarget {
  mode: "simcloud";
  rootDir: string;
  latencyMs?: number;
  bandwidthMbps?: number;
}

export type LoopbackTargetConfig = LoopbackBridgeRemoteTarget | LoopbackBridgeSimCloudTarget;

export interface LoopbackBridgeMetrics {
  listening: boolean;
  baseUrl: string | null;
  mode: "remote" | "simcloud" | null;
  upstreamBytesRead: number;
  upstreamBytesWritten: number;
  activeForegroundReads: number;
  requestCount: number;
  errorCount: number;
  lastError: string | null;
}

/**
 * Dedicated worker-thread localhost WebDAV bridge so blocking Windows Win32/WinFsp
 * I/O from the main thread never deadlocks HTTP loopback responses to rclone.
 */
export class HyperDiskLoopbackBridge {
  private worker: Worker | null = null;
  readonly bridgeUsername = "hyperdisk";
  readonly bridgePassword: string;
  private target: LoopbackTargetConfig | null = null;
  private metrics: LoopbackBridgeMetrics = {
    listening: false,
    baseUrl: null,
    mode: null,
    upstreamBytesRead: 0,
    upstreamBytesWritten: 0,
    activeForegroundReads: 0,
    requestCount: 0,
    errorCount: 0,
    lastError: null,
  };
  private foregroundListeners = new Set<(activeCount: number) => void>();

  constructor(bridgePassword?: string) {
    this.bridgePassword = bridgePassword || crypto.randomBytes(24).toString("hex");
  }

  onForegroundReadsChanged(listener: (activeCount: number) => void): () => void {
    this.foregroundListeners.add(listener);
    return () => this.foregroundListeners.delete(listener);
  }

  private emitForegroundChange(count: number): void {
    for (const fn of this.foregroundListeners) {
      try {
        fn(count);
      } catch {
        // ignore listener failure
      }
    }
  }

  setTarget(target: LoopbackTargetConfig): void {
    this.target = target;
    this.metrics.mode = target.mode;
    if (target.mode === "simcloud") {
      fs.mkdirSync(target.rootDir, { recursive: true });
    }
    if (this.worker) {
      this.worker.postMessage({ type: "setTarget", target });
    }
  }

  getMetrics(): LoopbackBridgeMetrics {
    return { ...this.metrics };
  }

  getLoopbackUrl(): string | null {
    return this.metrics.baseUrl;
  }

  async start(target: LoopbackTargetConfig, preferredPort = 0): Promise<string> {
    this.setTarget(target);
    if (this.worker && this.metrics.listening && this.metrics.baseUrl) {
      return this.metrics.baseUrl;
    }

    const script = getLoopbackWorkerSource();
    const w = new Worker(script, {
      eval: true,
      workerData: {
        bridgeUsername: this.bridgeUsername,
        bridgePassword: this.bridgePassword,
        preferredPort,
        target,
      },
    });
    this.worker = w;

    return await new Promise<string>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("Loopback WebDAV worker timed out on startup."));
        }
      }, 10_000);

      w.on("message", (msg: { type?: string; baseUrl?: string; metrics?: LoopbackBridgeMetrics; activeCount?: number }) => {
        if (msg.type === "metrics" && msg.metrics) {
          this.metrics = msg.metrics;
        } else if (msg.type === "foreground" && typeof msg.activeCount === "number") {
          this.metrics.activeForegroundReads = msg.activeCount;
          this.emitForegroundChange(msg.activeCount);
        } else if (msg.type === "started" && msg.baseUrl && !settled) {
          settled = true;
          clearTimeout(timer);
          this.metrics.baseUrl = msg.baseUrl;
          this.metrics.listening = true;
          resolve(msg.baseUrl);
        }
      });

      w.on("error", (err) => {
        this.metrics.lastError = err.message;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });

      w.on("exit", () => {
        if (this.worker === w) {
          this.worker = null;
          this.metrics.listening = false;
          this.metrics.baseUrl = null;
        }
      });
    });
  }

  async stop(): Promise<void> {
    const w = this.worker;
    if (!w) return;
    this.worker = null;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        void w.terminate().finally(resolve);
      }, 1500);
      w.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
      w.postMessage({ type: "stop" });
    });
    this.metrics.listening = false;
    this.metrics.baseUrl = null;
  }
}
