"use client";

import React from "react";
import type {
  HyperDiskAdaptiveProfile,
  HyperDiskSnapshotDTO,
} from "@drivebank/shared";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { compatibilityMeta, formatBytes } from "./hyperdiskBridge";

function fmtMetric(val: number | null | undefined, suffix = ""): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "Unavailable";
  return `${val}${suffix}`;
}

export function HyperDiskPerformanceTab({ snap }: { snap: HyperDiskSnapshotDTO }) {
  const { telemetry } = snap;
  return (
    <div className="space-y-4">
      <div className="db-glass-card rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Live Telemetry & Hardware Metrics</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Parsed directly from rclone VFS <code className="font-mono">-vv</code> debug logs and Windows CIM counters. Unavailable values remain explicitly unmarked.
            </p>
          </div>
          <span
            className={`text-xs px-3 py-1 rounded-full border ${
              telemetry.telemetryEnabled
                ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-300"
                : "bg-slate-500/10 border-slate-500/20 text-slate-500"
            }`}
          >
            {telemetry.telemetryEnabled ? "Telemetry Attached" : "Telemetry Disconnected"}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3.5">
            <div className="text-slate-500 dark:text-slate-400">Cache Hit Ratio</div>
            <div className="text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
              {fmtMetric(telemetry.cacheHitRatioPercent, "%")}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              {telemetry.cacheHitsCount} hits · {telemetry.cacheMissesCount} misses
            </div>
          </div>
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3.5">
            <div className="text-slate-500 dark:text-slate-400">Read Latency (p50 / p95 / p99)</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {fmtMetric(telemetry.p50ReadLatencyMs, "ms")} / {fmtMetric(telemetry.p95ReadLatencyMs, "ms")} /{" "}
              {fmtMetric(telemetry.p99ReadLatencyMs, "ms")}
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              {telemetry.appReadsCount} app reads · {telemetry.prefetchReadsCount} prefetch
            </div>
          </div>
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3.5">
            <div className="text-slate-500 dark:text-slate-400">Live Throughput (App / Prefetch)</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {fmtMetric(telemetry.liveBandwidthMbps, " Mbps")} / {fmtMetric(telemetry.prefetchBandwidthMbps, " Mbps")}
            </div>
            <div className="text-[11px] text-slate-500">
              {telemetry.p0Paused ? "P0 Active (Prefetch Paused)" : `Queue: ${telemetry.prefetchQueueDepth}`}
            </div>
          </div>
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3.5">
            <div className="text-slate-500 dark:text-slate-400">Local Host Execution</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
              CPU {fmtMetric(telemetry.cpuPercent, "%")} · RAM{" "}
              {telemetry.ramUsedMb !== null && telemetry.ramTotalMb !== null
                ? `${Math.round(telemetry.ramUsedMb / 1024)}/${Math.round(telemetry.ramTotalMb / 1024)} GiB`
                : "Unavailable"}
            </div>
            <div className="text-[11px] text-slate-500 truncate">{telemetry.gpuSummary || "GPU: Unavailable"}</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
          <div className="inline-flex items-center gap-1.5">
            <Cpu className="w-4 h-4 text-sky-500" />
            Predictor Accuracy: <strong className="tabular-nums">{fmtMetric(telemetry.prefetchAccuracyPercent, "%")}</strong>
          </div>
          {telemetry.prefetchAutoDisabled && (
            <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300">
              Predictor auto-disabled (&lt;15% accuracy)
            </span>
          )}
        </div>
      </div>

      <div className="db-glass-card rounded-3xl p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <Activity className="w-4 h-4 text-sky-500" />
          Recent VFS Read Samples
        </div>
        {telemetry.recentSamples.length === 0 ? (
          <div className="text-xs text-slate-500">No VFS reads sampled yet. Launch or browse a file on {snap.mount.driveLetter} while mounted.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200/50 dark:border-white/10">
                <tr>
                  <th className="py-1.5 pr-3">File</th>
                  <th className="py-1.5 pr-3">Offset</th>
                  <th className="py-1.5 pr-3">Size</th>
                  <th className="py-1.5 pr-3">Source</th>
                  <th className="py-1.5 pr-3">Result</th>
                  <th className="py-1.5">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/40 dark:divide-white/5 tabular-nums">
                {telemetry.recentSamples.slice(0, 20).map((s, i) => (
                  <tr key={i}>
                    <td className="py-1.5 pr-3 font-mono text-[11px] max-w-xs truncate">{s.relPath}</td>
                    <td className="py-1.5 pr-3">{formatBytes(s.offset)}</td>
                    <td className="py-1.5 pr-3">{formatBytes(s.size)}</td>
                    <td className="py-1.5 pr-3 capitalize">{s.source}</td>
                    <td className={`py-1.5 pr-3 ${s.cacheHit ? "text-emerald-600 dark:text-emerald-300" : "text-amber-600 dark:text-amber-300"}`}>
                      {s.cacheHit ? "Cache Hit" : "Cloud Range Fetch"}
                    </td>
                    <td className="py-1.5">{s.latencyMs} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function HyperDiskCompatibilityTab({
  snap,
  busy,
  onAnalyzeApp,
}: {
  snap: HyperDiskSnapshotDTO;
  busy: string | null;
  onAnalyzeApp: (appKey: string) => Promise<void>;
}) {
  const { mount, cache } = snap;
  return (
    <div className="space-y-4">
      <div className="db-glass-card rounded-3xl p-6 space-y-4">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Workstation & Filesystem Compatibility</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3.5 space-y-1">
            <div className="text-slate-500">WinFsp Runtime</div>
            <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              {mount.winfspInstalled ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <AlertTriangle className="w-4 h-4 text-rose-500" />}
              {mount.winfspInstalled ? mount.winfspVersion || "Installed" : "Not Found"}
            </div>
          </div>
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3.5 space-y-1">
            <div className="text-slate-500">NTFS Sparse Volume</div>
            <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              {cache.supportsSparseFiles ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <AlertTriangle className="w-4 h-4 text-rose-500" />}
              {cache.volumeRoot} ({cache.volumeFileSystem})
            </div>
          </div>
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3.5 space-y-1">
            <div className="text-slate-500">Hybrid Directory Junctions</div>
            <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              {mount.canCreateJunctions ? "Unprivileged Ready" : "Unsupported"}
            </div>
          </div>
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3.5 space-y-1">
            <div className="text-slate-500">Windows Developer Mode</div>
            <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              {mount.canCreateFileSymlinks ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-500" />
              )}
              {mount.canCreateFileSymlinks ? "Enabled (File Symlinks OK)" : "Off (Folder Junction Fallback Active)"}
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        {snap.apps.map((app) => {
          const meta = compatibilityMeta(app.compatibility);
          return (
            <div key={app.appKey} className="db-glass-card rounded-3xl p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">{app.name}</span>
                  <span className={`text-[11px] px-2.5 py-0.5 rounded-full border ${meta.tone}`}>{meta.label}</span>
                  {app.peArchitecture && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-500/10 text-slate-600 dark:text-slate-300">
                      PE: {app.peArchitecture}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void onAnalyzeApp(app.appKey)}
                  className="db-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Re-Scan
                </button>
              </div>
              <ul className="list-disc pl-5 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                {app.compatibilityReasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
              {app.missingDependencies.length > 0 && (
                <div className="text-xs text-amber-600 dark:text-amber-300">
                  Missing Host Runtimes: {app.missingDependencies.join(", ")}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function HyperDiskSpaceAnalyzerTab({
  snap,
  busy,
  onAnalyzeSpace,
  onReclaimApp,
}: {
  snap: HyperDiskSnapshotDTO;
  busy: string | null;
  onAnalyzeSpace: () => Promise<void>;
  onReclaimApp: (appKey: string) => Promise<void>;
}) {
  const analysis = snap.spaceAnalysis;
  return (
    <div className="space-y-4">
      <div className="db-glass-card rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Cloud-Backed Disk Space Analyzer</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Safely measures verified cloud-synced apps and blocks reclaiming any directory with dirty or unverified blocks.
          </p>
        </div>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void onAnalyzeSpace()}
          className="db-btn-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-medium"
        >
          <Database className="w-4 h-4" />
          {busy === "analyzeSpace" ? "Scanning..." : "Analyze Verified Space"}
        </button>
      </div>

      {analysis && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="db-glass-card rounded-2xl p-4">
              <div className="text-slate-500">Total Cloud App Footprint</div>
              <div className="text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
                {formatBytes(analysis.totalAppLogicalBytes)}
              </div>
            </div>
            <div className="db-glass-card rounded-2xl p-4">
              <div className="text-slate-500">Physical Local SSD Used</div>
              <div className="text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
                {formatBytes(analysis.totalPhysicalLocalBytes)}
              </div>
            </div>
            <div className="db-glass-card rounded-2xl p-4">
              <div className="text-slate-500">Verified Cloud Saved</div>
              <div className="text-lg font-semibold text-emerald-600 dark:text-emerald-300 tabular-nums">
                {formatBytes(analysis.totalVerifiedCloudSavedBytes)}
              </div>
            </div>
            <div className="db-glass-card rounded-2xl p-4">
              <div className="text-slate-500">Reclaimable Safely</div>
              <div className="text-lg font-semibold text-sky-600 dark:text-sky-300 tabular-nums">
                {formatBytes(analysis.reclaimableVerifiedBytes)}
              </div>
            </div>
          </div>

          <div className="db-glass-card rounded-3xl p-5 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-500 border-b border-slate-200/50 dark:border-white/10">
                <tr>
                  <th className="py-2 pr-3">Application</th>
                  <th className="py-2 pr-3">Logical</th>
                  <th className="py-2 pr-3">Local Used</th>
                  <th className="py-2 pr-3">Reclaimable</th>
                  <th className="py-2 pr-3">Verification</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/40 dark:divide-white/5 tabular-nums">
                {analysis.applications.map((row) => (
                  <tr key={row.appKey}>
                    <td className="py-2 pr-3 font-medium text-slate-900 dark:text-white">{row.name}</td>
                    <td className="py-2 pr-3">{formatBytes(row.logicalBytes)}</td>
                    <td className="py-2 pr-3">{formatBytes(row.physicalCacheBytes)}</td>
                    <td className="py-2 pr-3 text-sky-600 dark:text-sky-300">{formatBytes(row.reclaimableBytes)}</td>
                    <td className="py-2 pr-3">
                      {row.verifiedSynced ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-300">
                          <ShieldCheck className="w-3.5 h-3.5" /> Verified Clean
                        </span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-300">{row.blockReason}</span>
                      )}
                    </td>
                    <td className="py-2">
                      <button
                        type="button"
                        disabled={!row.verifiedSynced || row.reclaimableBytes === 0 || Boolean(busy)}
                        onClick={() => void onReclaimApp(row.appKey)}
                        className="db-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] disabled:opacity-45"
                      >
                        <Trash2 className="w-3 h-3" />
                        Reclaim
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function HyperDiskSettingsTab({
  snap,
  busy,
  onUpdateSettings,
  onReProvisionCredential,
}: {
  snap: HyperDiskSnapshotDTO;
  busy: string | null;
  onUpdateSettings: (patch: Partial<HyperDiskSnapshotDTO["settings"]>) => Promise<void>;
  onReProvisionCredential: () => Promise<void>;
}) {
  const s = snap.settings;
  const driveLetters = ["D:", "E:", "F:", "G:", "H:", "I:", "J:", "K:", "L:", "M:", "N:", "P:", "R:", "S:", "T:", "V:", "W:", "X:", "Y:"];

  return (
    <div className="space-y-4">
      <div className="db-glass-card rounded-3xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">HyperDisk X Configuration</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              DriveBank Z: remains completely independent. Credentials are bound to workstation ID{" "}
              <code className="font-mono">{s.deviceId}</code> via Windows DPAPI.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void onReProvisionCredential()}
            className="db-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-medium"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Rotate Scoped Credential
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="space-y-1">
            <label className="font-medium text-slate-600 dark:text-slate-300">HyperDisk Drive Letter</label>
            <select
              value={s.driveLetter}
              disabled={Boolean(busy)}
              onChange={(e) => void onUpdateSettings({ driveLetter: e.target.value })}
              className="w-full rounded-2xl px-3 py-2 bg-white/65 dark:bg-zinc-900/60 border border-slate-300/40 dark:border-white/10"
            >
              {driveLetters.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-600 dark:text-slate-300">Adaptive Network Profile</label>
            <select
              value={s.adaptiveProfile}
              disabled={Boolean(busy)}
              onChange={(e) => void onUpdateSettings({ adaptiveProfile: e.target.value as HyperDiskAdaptiveProfile })}
              className="w-full rounded-2xl px-3 py-2 bg-white/65 dark:bg-zinc-900/60 border border-slate-300/40 dark:border-white/10"
            >
              <option value="balanced">Balanced (4M chunk, 0 buffer, 6 streams)</option>
              <option value="low_bandwidth">Low Bandwidth (&lt;=30 Mbps · 2M chunk)</option>
              <option value="high_bandwidth">High Bandwidth (&gt;=150 Mbps · 8M chunk, 4M buffer)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-600 dark:text-slate-300">Authorized Cloud Root Path</label>
            <input
              type="text"
              value={s.authorizedVirtualPath}
              disabled={Boolean(busy)}
              onChange={(e) => void onUpdateSettings({ authorizedVirtualPath: e.target.value })}
              className="w-full rounded-2xl px-3 py-2 font-mono bg-white/65 dark:bg-zinc-900/60 border border-slate-300/40 dark:border-white/10"
            />
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-600 dark:text-slate-300">Safety Overrun Margin (%)</label>
            <input
              type="number"
              min={5}
              max={50}
              value={s.safetyOverrunMarginPercent}
              disabled={Boolean(busy)}
              onChange={(e) => void onUpdateSettings({ safetyOverrunMarginPercent: Number(e.target.value) || 10 })}
              className="w-full rounded-2xl px-3 py-2 bg-white/65 dark:bg-zinc-900/60 border border-slate-300/40 dark:border-white/10"
            />
          </div>
        </div>

        <div className="space-y-2.5 pt-2 border-t border-slate-200/50 dark:border-white/10 text-xs">
          <label className="flex items-center justify-between cursor-pointer">
            <span>Mount HyperDisk X automatically on DriveBank launch</span>
            <input
              type="checkbox"
              checked={s.mountAtStartup}
              onChange={(e) => void onUpdateSettings({ mountAtStartup: e.target.checked })}
              className="w-4 h-4 accent-sky-500"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <span>Enable Predictive Streaming (Startup + Markov + Sequential 1 MiB)</span>
            <input
              type="checkbox"
              checked={s.predictiveStreamingEnabled}
              onChange={(e) => void onUpdateSettings({ predictiveStreamingEnabled: e.target.checked })}
              className="w-4 h-4 accent-sky-500"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer text-amber-700 dark:text-amber-300">
            <span>
              Enable Experimental Cloud Direct Mode (bypasses 60s verification gate — Hybrid Optimized recommended)
            </span>
            <input
              type="checkbox"
              checked={s.experimentalCloudDirectEnabled}
              onChange={(e) => void onUpdateSettings({ experimentalCloudDirectEnabled: e.target.checked })}
              className="w-4 h-4 accent-amber-500"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
