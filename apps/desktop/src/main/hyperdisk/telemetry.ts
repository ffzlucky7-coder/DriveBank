import fs from "node:fs";
import type { HyperDiskTelemetrySampleDTO, HyperDiskTelemetrySnapshotDTO } from "@drivebank/shared";

interface InFlightRead {
  tsMs: number;
  tsIso: string;
  relPath: string;
  offset: number;
  size: number;
  cacheHit: boolean | null;
}

export interface ParsedTelemetryEvent {
  relPath: string;
  offset: number;
  size: number;
  cacheHit: boolean;
  latencyMs: number;
  source: "app" | "prefetch";
  ts: string;
}

const READ_AT_START_RE = /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+DEBUG\s*:\s*(.+?):\s*_readAt:\s*size=(\d+),\s*off=(\d+)/;
const CACHE_LOOKUP_RE = /DEBUG\s*:\s*(.+?):\s*vfs cache:\s*looking for range=\{Pos:(\d+)\s+Size:(\d+)\}.*?present\s+(true|false)/i;
const READ_AT_DONE_RE = /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+DEBUG\s*:\s*(.+?):\s*>\s*_readAt:\s*n=(\d+),\s*err=/;

function parseRcloneTimestamp(raw: string): number {
  const isoLike = raw.replace(/\//g, "-").replace(" ", "T");
  const ms = Date.parse(isoLike);
  return Number.isFinite(ms) ? ms : Date.now();
}

function normalizePathKey(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
}

/**
 * Rotation-safe tailer + parser for rclone VFS `-vv` debug logs + Prefetch read attribution.
 */
export class HyperDiskTelemetryEngine {
  private logPath: string | null = null;
  private fileOffset = 0;
  private partialLine = "";
  private pollTimer: NodeJS.Timeout | null = null;

  private readonly pendingReadsByFile = new Map<string, InFlightRead[]>();
  private readonly prefetchReservations = new Map<string, Array<{ start: number; end: number; expiresMs: number }>>();

  private appReadsCount = 0;
  private prefetchReadsCount = 0;
  private cacheHitsCount = 0;
  private cacheMissesCount = 0;
  private readonly latenciesMs: number[] = [];
  private readonly recentAppBytes: Array<{ tsMs: number; bytes: number }> = [];
  private readonly recentPrefetchBytes: Array<{ tsMs: number; bytes: number }> = [];
  private readonly recentSamples: HyperDiskTelemetrySampleDTO[] = [];
  private readonly readListeners = new Set<(ev: ParsedTelemetryEvent) => void>();

  private cpuPercent: number | null = null;
  private ramUsedMb: number | null = null;
  private ramTotalMb: number | null = null;
  private gpuSummary: string | null = null;

  onReadCompleted(listener: (ev: ParsedTelemetryEvent) => void): () => void {
    this.readListeners.add(listener);
    return () => this.readListeners.delete(listener);
  }

  attachLogFile(logPath: string): void {
    this.logPath = logPath;
    this.fileOffset = 0;
    this.partialLine = "";
    this.pendingReadsByFile.clear();
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => this.pollOnce(), 600);
    }
  }

  detach(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.logPath = null;
  }

  registerPrefetchRead(relPath: string, offset: number, size: number, ttlMs = 30_000): void {
    const key = normalizePathKey(relPath);
    const list = this.prefetchReservations.get(key) || [];
    const now = Date.now();
    const cleaned = list.filter((r) => r.expiresMs > now);
    cleaned.push({ start: offset, end: offset + Math.max(0, size), expiresMs: now + ttlMs });
    this.prefetchReservations.set(key, cleaned);
  }

  updateHardwareMetrics(metrics: {
    cpuPercent: number | null;
    ramUsedMb: number | null;
    ramTotalMb: number | null;
    gpuSummary: string | null;
  }): void {
    this.cpuPercent = metrics.cpuPercent;
    this.ramUsedMb = metrics.ramUsedMb;
    this.ramTotalMb = metrics.ramTotalMb;
    this.gpuSummary = metrics.gpuSummary;
  }

  private isAttributedToPrefetch(relPath: string, offset: number, size: number): boolean {
    const key = normalizePathKey(relPath);
    const list = this.prefetchReservations.get(key);
    if (!list || list.length === 0) return false;
    const now = Date.now();
    const readEnd = offset + Math.max(1, size);
    const active: Array<{ start: number; end: number; expiresMs: number }> = [];
    let matched = false;
    for (const r of list) {
      if (r.expiresMs <= now) continue;
      if (!matched && offset < r.end && readEnd > r.start) {
        matched = true;
      } else {
        active.push(r);
      }
    }
    this.prefetchReservations.set(key, active);
    return matched;
  }

  pollOnce(): void {
    if (!this.logPath || !fs.existsSync(this.logPath)) return;
    try {
      const st = fs.statSync(this.logPath);
      if (st.size < this.fileOffset) {
        // Log rotated/truncated
        this.fileOffset = 0;
        this.partialLine = "";
      }
      if (st.size === this.fileOffset) return;
      const toRead = Math.min(st.size - this.fileOffset, 1024 * 1024);
      const fd = fs.openSync(this.logPath, "r");
      let text = "";
      try {
        const buf = Buffer.allocUnsafe(toRead);
        const bytesRead = fs.readSync(fd, buf, 0, toRead, this.fileOffset);
        this.fileOffset += bytesRead;
        text = this.partialLine + buf.subarray(0, bytesRead).toString("utf8");
      } finally {
        fs.closeSync(fd);
      }
      const lines = text.split(/\r?\n/);
      this.partialLine = lines.pop() ?? "";
      for (const line of lines) {
        this.ingestLine(line);
      }
    } catch {
      // transient share violation during log rotation
    }
  }

  ingestLine(line: string): void {
    if (!line) return;
    const startMatch = READ_AT_START_RE.exec(line);
    if (startMatch) {
      const relPath = startMatch[2].trim();
      const size = Number(startMatch[3]);
      const offset = Number(startMatch[4]);
      const tsMs = parseRcloneTimestamp(startMatch[1]);
      const key = normalizePathKey(relPath);
      const q = this.pendingReadsByFile.get(key) || [];
      q.push({
        tsMs,
        tsIso: new Date(tsMs).toISOString(),
        relPath,
        offset,
        size,
        cacheHit: null,
      });
      if (q.length > 64) q.shift();
      this.pendingReadsByFile.set(key, q);
      return;
    }

    const cacheMatch = CACHE_LOOKUP_RE.exec(line);
    if (cacheMatch) {
      const relPath = cacheMatch[1].trim();
      const pos = Number(cacheMatch[2]);
      const present = cacheMatch[4].toLowerCase() === "true";
      const key = normalizePathKey(relPath);
      const q = this.pendingReadsByFile.get(key);
      if (q && q.length > 0) {
        const match =
          [...q].reverse().find((r) => pos >= r.offset && pos <= r.offset + r.size) || q[q.length - 1];
        if (match && match.cacheHit === null) {
          match.cacheHit = present;
        }
      }
      return;
    }

    const doneMatch = READ_AT_DONE_RE.exec(line);
    if (doneMatch) {
      const relPath = doneMatch[2].trim();
      const nBytes = Number(doneMatch[3]);
      const doneMs = parseRcloneTimestamp(doneMatch[1]);
      const key = normalizePathKey(relPath);
      const q = this.pendingReadsByFile.get(key);
      if (!q || q.length === 0) return;
      const inflight = q.shift()!;
      const latencyMs = Math.max(0.1, Number((doneMs - inflight.tsMs).toFixed(2)));
      const cacheHit = inflight.cacheHit ?? latencyMs < 5;
      const source: "app" | "prefetch" = this.isAttributedToPrefetch(relPath, inflight.offset, inflight.size)
        ? "prefetch"
        : "app";

      const now = Date.now();
      if (source === "prefetch") {
        this.prefetchReadsCount += 1;
        this.recentPrefetchBytes.push({ tsMs: now, bytes: nBytes });
      } else {
        this.appReadsCount += 1;
        this.recentAppBytes.push({ tsMs: now, bytes: nBytes });
        if (cacheHit) this.cacheHitsCount += 1;
        else this.cacheMissesCount += 1;
        this.latenciesMs.push(latencyMs);
        if (this.latenciesMs.length > 500) this.latenciesMs.shift();
      }

      const ev: ParsedTelemetryEvent = {
        relPath: inflight.relPath,
        offset: inflight.offset,
        size: nBytes > 0 ? nBytes : inflight.size,
        cacheHit,
        latencyMs,
        source,
        ts: inflight.tsIso,
      };
      this.recentSamples.unshift(ev);
      if (this.recentSamples.length > 60) this.recentSamples.pop();

      for (const fn of this.readListeners) {
        try {
          fn(ev);
        } catch {
          // ignore
        }
      }
    }
  }

  private percentile(sorted: number[], p: number): number | null {
    if (sorted.length === 0) return null;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(2));
  }

  private rollingMbps(buckets: Array<{ tsMs: number; bytes: number }>): number | null {
    const cutoff = Date.now() - 5000;
    while (buckets.length > 0 && buckets[0].tsMs < cutoff) buckets.shift();
    if (buckets.length === 0) return this.logPath ? 0 : null;
    const totalBytes = buckets.reduce((acc, b) => acc + b.bytes, 0);
    return Number(((totalBytes * 8) / (5 * 1_000_000)).toFixed(2));
  }

  getSnapshot(extra: {
    p0Paused: boolean;
    prefetchQueueDepth: number;
    prefetchAccuracyPercent: number | null;
    prefetchAutoDisabled: boolean;
  }): HyperDiskTelemetrySnapshotDTO {
    this.pollOnce();
    const totalAppLookups = this.cacheHitsCount + this.cacheMissesCount;
    const sorted = [...this.latenciesMs].sort((a, b) => a - b);
    return {
      telemetryEnabled: Boolean(this.logPath),
      logPath: this.logPath,
      sampledAt: new Date().toISOString(),
      appReadsCount: this.appReadsCount,
      prefetchReadsCount: this.prefetchReadsCount,
      cacheHitsCount: this.cacheHitsCount,
      cacheMissesCount: this.cacheMissesCount,
      cacheHitRatioPercent: totalAppLookups > 0 ? Number(((this.cacheHitsCount / totalAppLookups) * 100).toFixed(1)) : null,
      p50ReadLatencyMs: this.percentile(sorted, 50),
      p95ReadLatencyMs: this.percentile(sorted, 95),
      p99ReadLatencyMs: this.percentile(sorted, 99),
      liveBandwidthMbps: this.rollingMbps(this.recentAppBytes),
      prefetchBandwidthMbps: this.rollingMbps(this.recentPrefetchBytes),
      p0Paused: extra.p0Paused,
      prefetchQueueDepth: extra.prefetchQueueDepth,
      prefetchAccuracyPercent: extra.prefetchAccuracyPercent,
      prefetchAutoDisabled: extra.prefetchAutoDisabled,
      cpuPercent: this.cpuPercent,
      ramUsedMb: this.ramUsedMb,
      ramTotalMb: this.ramTotalMb,
      gpuSummary: this.gpuSummary,
      recentSamples: [...this.recentSamples],
    };
  }
}
