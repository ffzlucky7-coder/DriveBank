"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Cpu,
  Download,
  Gauge,
  RefreshCw,
  Zap,
} from "lucide-react";
import type { DriveBankClient } from "@drivebank/sdk";
import type { BenchmarkResultDTO, PerformanceTelemetryDTO } from "@drivebank/shared";
import { CapsuleButton, IconTile } from "@/components/apple/LiquidPrimitives";
import { formatBytes, formatSpeed } from "@/lib/format";
import type { DesktopBridgeHandle } from "./SyncAndDriveView";
import { useTransferStore } from "./TransferStoreProvider";

export function DiagnosticsPerformanceView({
  client,
  desktopBridge,
  onBanner,
}: {
  client: DriveBankClient;
  desktopBridge?: DesktopBridgeHandle;
  onBanner: (kind: "info" | "error" | "success", text: string) => void;
}) {
  const { aggregateUploadBps, aggregateDownloadBps, activeTransfers } = useTransferStore();
  const [perf, setPerf] = useState<PerformanceTelemetryDTO | null>(null);
  const [diag, setDiag] = useState<Record<string, unknown> | null>(null);
  const [desktopDiag, setDesktopDiag] = useState<Record<string, unknown> | null>(null);
  const [benchSizeMb, setBenchSizeMb] = useState<number>(16);
  const [benchRunning, setBenchRunning] = useState(false);
  const [benchResult, setBenchResult] = useState<BenchmarkResultDTO | null>(null);

  const loadTelemetry = useCallback(async (retryOnErr = true) => {
    try {
      const [p, d] = await Promise.all([client.getPerformanceTelemetry(), client.getDiagnostics()]);
      setPerf(p);
      setDiag(d);
      if (desktopBridge?.getDiagnostics) {
        const dd = await desktopBridge.getDiagnostics();
        setDesktopDiag(dd);
      }
    } catch {
      if (retryOnErr) {
        setTimeout(() => void loadTelemetry(false), 900);
      }
    }
  }, [client, desktopBridge]);

  useEffect(() => {
    void loadTelemetry();
    const timer = setInterval(() => void loadTelemetry(), 5000);
    return () => clearInterval(timer);
  }, [loadTelemetry]);

  const handleRunBenchmark = async () => {
    setBenchRunning(true);
    try {
      const res = await client.runControlledBenchmark(benchSizeMb);
      setBenchResult(res);
      onBanner(
        "success",
        `Live Google Drive benchmark complete: ${res.upload_speed_mbps} MiB/s upload, ${res.download_speed_mbps} MiB/s download (probe cleaned up).`
      );
      await loadTelemetry();
    } catch (err) {
      onBanner("error", err instanceof Error ? err.message : "Live benchmark failed");
    } finally {
      setBenchRunning(false);
    }
  };

  const handleExportBundle = () => {
    const bundle = {
      exported_at: new Date().toISOString(),
      performance: perf,
      last_benchmark: benchResult,
      cloud_diagnostics: diag,
      desktop_diagnostics: desktopDiag,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `drivebank-v3-diagnostics-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="db-title-page">Diagnostics &amp; Performance</h1>
          <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            Live throughput pipeline telemetry, host resource pressure, and verified cloud transfer diagnostics.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <CapsuleButton type="button" variant="secondary" onClick={() => void loadTelemetry()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </CapsuleButton>
          <CapsuleButton type="button" variant="primary" onClick={handleExportBundle}>
            <Download className="h-3.5 w-3.5" />
            Export Sanitized Bundle
          </CapsuleButton>
        </div>
      </div>

      {/* Bottleneck Classifier Hero */}
      <div className="db-glass-card flex flex-wrap items-center justify-between gap-4 rounded-[28px] p-6">
        <div className="flex items-start gap-4">
          <IconTile tone="blue" size="lg">
            <Gauge className="h-5 w-5" />
          </IconTile>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-bold text-[#111113] dark:text-white">
                {perf?.bottleneck.label || "Evaluating Turbo Pipeline…"}
              </h3>
              {perf?.bottleneck.code && (
                <span className="rounded-full bg-black/[0.06] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#545458] dark:bg-white/[0.1] dark:text-[#D1D1D6]">
                  {perf.bottleneck.code}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
              {perf?.bottleneck.detail || "Inspecting persistent HTTP pool, Caddy stream rules, and VM resources."}
            </p>
          </div>
        </div>
      </div>

      {/* Live Resource & Latency Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="db-glass-card rounded-[22px] p-4">
          <div className="flex items-center justify-between text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            <span>Cloud VM CPU &amp; RAM</span>
            <Cpu className="h-4 w-4 text-[#0A84FF]" />
          </div>
          <div className="mt-1.5 font-display tabular-nums text-xl font-bold text-[#111113] dark:text-white">
            {perf ? `${perf.host.cpu_percent}% CPU` : "—"}
          </div>
          <div className="mt-0.5 tabular-nums text-[11px] text-[#8E8E93]">
            RAM {perf?.host.system_used_percent ?? 0}% ({perf?.host.system_available_mb ?? 0} MB free)
          </div>
        </div>

        <div className="db-glass-card rounded-[22px] p-4">
          <div className="flex items-center justify-between text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            <span>DB &amp; Redis Stream Latency</span>
            <Activity className="h-4 w-4 text-[#30D158]" />
          </div>
          <div className="mt-1.5 font-display tabular-nums text-xl font-bold text-[#111113] dark:text-white">
            {perf ? `${perf.latencies.database_query_ms} ms` : "—"}
          </div>
          <div className="mt-0.5 tabular-nums text-[11px] text-[#8E8E93]">
            Redis: {perf?.latencies.redis_ping_ms != null ? `${perf.latencies.redis_ping_ms} ms` : "In-Memory"} •{" "}
            {perf?.throughput.sse_subscribers_count ?? 0} SSE client(s)
          </div>
        </div>

        <div className="db-glass-card rounded-[22px] p-4">
          <div className="text-xs text-[#6E6E73] dark:text-[#8E8E93]">Active Stream Throughput</div>
          <div className="mt-1.5 font-display tabular-nums text-xl font-bold text-[#111113] dark:text-white">
            {formatSpeed(
              Math.max(
                (perf?.throughput.upload_speed_bps ?? 0) + (perf?.throughput.download_speed_bps ?? 0),
                aggregateUploadBps + aggregateDownloadBps
              )
            )}
          </div>
          <div className="mt-0.5 tabular-nums text-[11px] text-[#8E8E93]">
            {Math.max(perf?.throughput.active_uploads_count ?? 0, activeTransfers.filter((t) => t.job_type === "upload").length)} up •{" "}
            {Math.max(perf?.throughput.active_downloads_count ?? 0, activeTransfers.filter((t) => t.job_type === "download").length)} down •{" "}
            {perf?.throughput.recent_retry_count ?? 0} retries
          </div>
        </div>

        <div className="db-glass-card rounded-[22px] p-4">
          <div className="text-xs text-[#6E6E73] dark:text-[#8E8E93]">Zero-Staging Buffer Footprint</div>
          <div className="mt-1.5 font-display tabular-nums text-xl font-bold text-[#111113] dark:text-white">
            {formatBytes(perf?.storage_buffers.staging_bytes ?? 0)}
          </div>
          <div className="mt-0.5 tabular-nums text-[11px] text-[#8E8E93]">
            Adaptive chunks: {perf?.storage_buffers.adaptive_chunk_small_mb ?? 16}–
            {perf?.storage_buffers.adaptive_chunk_large_mb ?? 32} MiB
          </div>
        </div>
      </div>

      {/* Controlled Live Google Drive Speed Benchmark */}
      <div className="db-glass-card rounded-[28px] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-sm font-bold text-[#111113] dark:text-white">
              Controlled Cloud-to-Google-Drive Speed Benchmark
            </h3>
            <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
              Streams incompressible random bytes directly to your connected Google Drive, verifies SHA-256 on download, and immediately deletes the probe file.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="Benchmark payload size"
              value={benchSizeMb}
              onChange={(e) => setBenchSizeMb(Number(e.target.value))}
              className="db-input rounded-full px-3 py-1.5"
            >
              <option value={8}>8 MiB Probe</option>
              <option value={16}>16 MiB Probe</option>
              <option value={32}>32 MiB Probe</option>
            </select>
            <CapsuleButton
              type="button"
              variant="primary"
              disabled={benchRunning}
              onClick={() => void handleRunBenchmark()}
            >
              <Zap className="h-3.5 w-3.5" />
              {benchRunning ? "Running Live Probe…" : "Run Live Benchmark"}
            </CapsuleButton>
          </div>
        </div>

        {benchResult && (
          <div className="mt-4 grid grid-cols-2 gap-3 rounded-[20px] border border-black/[0.06] bg-black/[0.03] p-4 tabular-nums text-xs sm:grid-cols-5 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div>
              <div className="text-[10px] text-[#8E8E93]">Upload Speed</div>
              <div className="mt-0.5 text-sm font-bold text-[#0A84FF]">
                {benchResult.upload_speed_mbps} MiB/s
              </div>
              <div className="text-[10px] text-[#8E8E93]">{benchResult.upload_duration_seconds}s</div>
            </div>
            <div>
              <div className="text-[10px] text-[#8E8E93]">Download Speed</div>
              <div className="mt-0.5 text-sm font-bold text-[#30D158]">
                {benchResult.download_speed_mbps} MiB/s
              </div>
              <div className="text-[10px] text-[#8E8E93]">TTFB {benchResult.download_ttfb_ms} ms</div>
            </div>
            <div>
              <div className="text-[10px] text-[#8E8E93]">Session Init</div>
              <div className="mt-0.5 text-sm font-bold text-[#111113] dark:text-white">
                {benchResult.upload_init_latency_ms} ms
              </div>
              <div className="text-[10px] text-[#8E8E93]">Chunk {formatBytes(benchResult.chunk_size_bytes)}</div>
            </div>
            <div>
              <div className="text-[10px] text-[#8E8E93]">Target Account</div>
              <div className="mt-0.5 truncate font-semibold text-[#111113] dark:text-white">{benchResult.account_email}</div>
            </div>
            <div>
              <div className="text-[10px] text-[#8E8E93]">Integrity &amp; Cleanup</div>
              <div className="mt-0.5 inline-flex items-center gap-1 font-semibold text-[#30D158]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {benchResult.sha256_verified ? "SHA-256 OK • Cleaned" : "Mismatch"}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Sanitized Raw Telemetry Inspector */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="db-glass-card rounded-[28px] p-5">
          <h4 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
            Cloud Infrastructure Snapshot (Redacted)
          </h4>
          <pre className="max-h-80 overflow-auto rounded-[20px] border border-black/[0.06] bg-[#111113] p-4 font-mono text-[11px] text-[#E5E5EA] dark:border-white/[0.08] dark:bg-[#0B0B0D]">
            {JSON.stringify(diag, null, 2)}
          </pre>
        </div>

        <div className="db-glass-card rounded-[28px] p-5">
          <h4 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
            {desktopDiag ? "Windows Desktop Process & Runtime Log" : "Live Pipeline Telemetry"}
          </h4>
          <pre className="max-h-80 overflow-auto rounded-[20px] border border-black/[0.06] bg-[#111113] p-4 font-mono text-[11px] text-[#E5E5EA] dark:border-white/[0.08] dark:bg-[#0B0B0D]">
            {JSON.stringify(desktopDiag || perf, null, 2)}
          </pre>
        </div>
      </div>
    </div>
  );
}
