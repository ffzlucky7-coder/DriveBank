"use client";

import React, { useState } from "react";
import type {
  HyperDiskAppEntryDTO,
  HyperDiskCacheLimitPreset,
  HyperDiskExecutionMode,
  HyperDiskSnapshotDTO,
} from "@drivebank/shared";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FolderOpen,
  HardDrive,
  Layers,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import {
  compatibilityMeta,
  DesktopHyperDiskBridge,
  executionModeLabel,
  formatBytes,
  HyperDiskInstallPayload,
} from "./hyperdiskBridge";

export function HyperDiskHomeTab({
  snap,
  busy,
  onAuthorizeOnce,
  onMount,
  onUnmount,
  onOpenExplorer,
  onGoTab,
}: {
  snap: HyperDiskSnapshotDTO;
  busy: string | null;
  onAuthorizeOnce: () => Promise<void>;
  onMount: () => Promise<void>;
  onUnmount: () => Promise<void>;
  onOpenExplorer: (p?: string) => Promise<void>;
  onGoTab: (tab: string) => void;
}) {
  const { mount, cache } = snap;
  const isMounted = mount.state === "mounted";
  const savedTotal = Math.max(
    cache.netSavedBytes,
    snap.apps.reduce((acc, a) => acc + a.cloudOnlySavedBytes, 0)
  );

  return (
    <div className="space-y-5">
      <div className="db-glass-panel rounded-3xl p-6 border border-white/25 dark:border-white/10">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium bg-sky-500/15 text-sky-600 dark:text-sky-300 border border-sky-500/25">
              <HardDrive className="w-3.5 h-3.5" />
              Cloud-Backed Application Volume · Local Execution (CPU / GPU / RAM)
            </div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
              {mount.volumeLabel || "HyperDisk X"} ({mount.driveLetter})
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
              Stream installed software, portable tools, and creative libraries from your DriveBank pool with
              NTFS sparse caching, zero-repeated-Google login, and predictive range streaming while preserving Z: Drive.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {!mount.hasCredential && (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void onAuthorizeOnce()}
                className="db-btn-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-medium"
              >
                <ShieldCheck className="w-4 h-4" />
                {busy === "provision" ? "Authorizing..." : "Authorize HyperDisk Once"}
              </button>
            )}
            {isMounted ? (
              <>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void onOpenExplorer(mount.mountPath)}
                  className="db-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-medium"
                >
                  <FolderOpen className="w-4 h-4" />
                  Open {mount.driveLetter}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void onUnmount()}
                  className="px-4 py-2.5 rounded-2xl text-sm font-medium bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 transition"
                >
                  {busy === "unmount" ? "Draining & Unmounting..." : "Safely Unmount"}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={Boolean(busy) || !mount.winfspInstalled}
                onClick={() => void onMount()}
                className="db-btn-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-medium disabled:opacity-50"
              >
                <Zap className="w-4 h-4" />
                {busy === "mount" ? "Mounting WinFsp..." : `Mount ${mount.driveLetter}`}
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          <div className="db-glass-card rounded-2xl p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Volume Status</div>
            <div className="mt-1 flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  isMounted ? "bg-emerald-500" : mount.state === "recovering" ? "bg-amber-500" : "bg-slate-400"
                }`}
              />
              <span className="text-lg font-semibold text-slate-900 dark:text-white capitalize">
                {mount.state}
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {mount.rcloneVersion || "rclone unavailable"} · WinFsp {mount.winfspVersion || (mount.winfspInstalled ? "Ready" : "Missing")}
            </div>
          </div>

          <div className="db-glass-card rounded-2xl p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Pooled Cloud Capacity</div>
            <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
              {mount.poolStatus ? formatBytes(mount.poolStatus.available_bytes) : "Authorize to check"}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {mount.poolStatus
                ? `${mount.poolStatus.healthy_accounts_count}/${mount.poolStatus.connected_accounts_count} healthy accounts`
                : "Scoped path: " + snap.settings.authorizedVirtualPath}
            </div>
          </div>

          <div className="db-glass-card rounded-2xl p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">NTFS Sparse Cache Used</div>
            <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
              {formatBytes(cache.physicalCacheBytes)} / {formatBytes(cache.cacheLimitBytes)}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {cache.volumeRoot} ({cache.volumeFileSystem}) · {cache.cachedFileCount} cached file(s)
            </div>
          </div>

          <div className="db-glass-card rounded-2xl p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">SSD Space Saved & Sync</div>
            <div className="mt-1 text-lg font-semibold text-emerald-600 dark:text-emerald-300 tabular-nums">
              {formatBytes(savedTotal)}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {mount.isWriteBackIdle
                ? "Write-back idle & cloud synced"
                : `${mount.dirtyFilesCount} dirty file(s) uploading (${formatBytes(mount.pendingUploadBytes)})`}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="db-glass-card rounded-3xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Quick Actions</h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {mount.hasCredential ? `Token ${mount.credentialPrefix}` : "Not provisioned"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onGoTab("install")}
              className="db-btn-secondary flex items-center gap-2 px-3.5 py-2.5 rounded-2xl text-xs font-medium"
            >
              <Download className="w-4 h-4 text-sky-500" />
              Install Software to {mount.driveLetter}
            </button>
            <button
              type="button"
              onClick={() => onGoTab("library")}
              className="db-btn-secondary flex items-center gap-2 px-3.5 py-2.5 rounded-2xl text-xs font-medium"
            >
              <Layers className="w-4 h-4 text-indigo-500" />
              Application Library ({snap.apps.length})
            </button>
            <button
              type="button"
              onClick={() => onGoTab("prepare")}
              className="db-btn-secondary flex items-center gap-2 px-3.5 py-2.5 rounded-2xl text-xs font-medium"
            >
              <Sparkles className="w-4 h-4 text-amber-500" />
              Optimize & Prepare
            </button>
            <button
              type="button"
              onClick={() => onGoTab("space")}
              className="db-btn-secondary flex items-center gap-2 px-3.5 py-2.5 rounded-2xl text-xs font-medium"
            >
              <Database className="w-4 h-4 text-emerald-500" />
              Disk Space Analyzer
            </button>
          </div>
        </div>

        <div className="db-glass-card rounded-3xl p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-2.5">Engine Activity & Recovery Log</h3>
          <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs font-mono text-slate-600 dark:text-slate-300">
            {snap.diagnosticsNotes.length === 0 ? (
              <div className="text-slate-400">No recent HyperDisk events recorded yet.</div>
            ) : (
              snap.diagnosticsNotes.map((n, idx) => (
                <div key={idx} className="py-0.5 border-b border-slate-200/40 dark:border-white/5 last:border-0">
                  {n}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function HyperDiskLibraryTab({
  snap,
  busy,
  onLaunch,
  onPrepare,
  onSwitchMode,
  onAnalyzeCompat,
  onUninstall,
  onGoInstall,
}: {
  snap: HyperDiskSnapshotDTO;
  busy: string | null;
  onLaunch: (appKey: string) => Promise<void>;
  onPrepare: (appKey: string) => Promise<void>;
  onSwitchMode: (appKey: string, mode: HyperDiskExecutionMode) => Promise<void>;
  onAnalyzeCompat: (appKey: string) => Promise<void>;
  onUninstall: (appKey: string, deleteCloud: boolean) => Promise<void>;
  onGoInstall: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">HyperDisk Application Library</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Installed software and creative asset packs mapped under {snap.mount.driveLetter}\Applications
          </p>
        </div>
        <button
          type="button"
          onClick={onGoInstall}
          className="db-btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-medium"
        >
          <Download className="w-3.5 h-3.5" />
          Install New App
        </button>
      </div>

      {snap.apps.length === 0 ? (
        <div className="db-glass-card rounded-3xl p-8 text-center space-y-2">
          <Layers className="w-8 h-8 mx-auto text-slate-400" />
          <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
            No applications registered on HyperDisk X yet
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Use Install Manager (HyperInstall) to install a Windows installer (.exe/.msi) or portable folder directly into cloud storage.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5">
          {snap.apps.map((app) => {
            const c = compatibilityMeta(app.compatibility);
            return (
              <div key={app.appKey} className="db-glass-card rounded-3xl p-5 space-y-3">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white">{app.name}</h3>
                      <span className={`text-[11px] px-2.5 py-0.5 rounded-full border font-medium ${c.tone}`}>
                        {c.label}
                      </span>
                      <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-slate-500/10 text-slate-700 dark:text-slate-300 border border-slate-500/20">
                        {executionModeLabel(app.executionMode)}
                      </span>
                      {app.verified60sCloudDirect && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                          60s Verified
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono break-all">
                      {app.installPath} · Cloud {app.virtualPath}
                      {app.peArchitecture ? ` · PE ${app.peArchitecture}` : ""}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {app.executableRelPath && (
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => void onLaunch(app.appKey)}
                        className="db-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Launch
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => void onPrepare(app.appKey)}
                      className="db-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Prepare
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => void onAnalyzeCompat(app.appKey)}
                      className="db-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Scan PE
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="rounded-2xl bg-white/45 dark:bg-white/5 px-3 py-2">
                    <div className="text-slate-500 dark:text-slate-400">Cloud Size</div>
                    <div className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      {formatBytes(app.logicalBytes)}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-white/45 dark:bg-white/5 px-3 py-2">
                    <div className="text-slate-500 dark:text-slate-400">Local SSD Used</div>
                    <div className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      {formatBytes(app.localDiskUsedBytes)}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-white/45 dark:bg-white/5 px-3 py-2">
                    <div className="text-slate-500 dark:text-slate-400">Saved on SSD</div>
                    <div className="font-semibold text-emerald-600 dark:text-emerald-300 tabular-nums">
                      {formatBytes(app.cloudOnlySavedBytes)}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-white/45 dark:bg-white/5 px-3 py-2">
                    <div className="text-slate-500 dark:text-slate-400">Last Run Status</div>
                    <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {app.lastLaunchStatus || "Ready"}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/50 dark:border-white/10">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">Execution Mode:</span>
                    {(["hybrid_optimized", "cloud_direct", "full_local"] as HyperDiskExecutionMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={Boolean(busy) || app.executionMode === m}
                        onClick={() => void onSwitchMode(app.appKey, m)}
                        className={`px-2.5 py-1 rounded-xl text-[11px] font-medium border transition ${
                          app.executionMode === m
                            ? "bg-sky-500/20 border-sky-500/40 text-sky-700 dark:text-sky-200"
                            : "bg-white/40 dark:bg-white/5 border-slate-300/40 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-white/70"
                        }`}
                      >
                        {executionModeLabel(m)}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void onUninstall(app.appKey, false)}
                    className="inline-flex items-center gap-1 text-xs text-rose-600 dark:text-rose-300 hover:underline"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove Locally
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function HyperDiskInstallTab({
  snap,
  bridge,
  busy,
  onInstall,
}: {
  snap: HyperDiskSnapshotDTO;
  bridge: DesktopHyperDiskBridge;
  busy: string | null;
  onInstall: (payload: HyperDiskInstallPayload) => Promise<void>;
}) {
  const [sourceKind, setSourceKind] = useState<"installer" | "portable_folder">("installer");
  const [sourcePath, setSourcePath] = useState("");
  const [appName, setAppName] = useState("");
  const [targetFolder, setTargetFolder] = useState("");
  const [category, setCategory] = useState<HyperDiskAppEntryDTO["category"]>("application");
  const [preferredMode, setPreferredMode] = useState<HyperDiskExecutionMode>("hybrid_optimized");
  const [argsText, setArgsText] = useState("");

  const handleBrowse = async () => {
    const picked = await bridge.pickInstallSource(sourceKind);
    if (picked) {
      setSourcePath(picked);
      if (!appName) {
        const base = picked.split(/[\\/]/).pop()?.replace(/\.(exe|msi)$/i, "") || "MyApp";
        setAppName(base);
        setTargetFolder(base);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourcePath.trim() || !appName.trim()) return;
    const parsedArgs = argsText
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    await onInstall({
      appName: appName.trim(),
      sourcePath: sourcePath.trim(),
      sourceKind,
      targetFolderName: targetFolder.trim() || appName.trim(),
      category,
      preferredMode,
      installerArgs: parsedArgs.length > 0 ? parsedArgs : undefined,
    });
  };

  return (
    <div className="space-y-4">
      <div className="db-glass-card rounded-3xl p-6 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">HyperInstall Manager</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Execute genuine Windows installers (.exe/.msi) or import portable folders directly into{" "}
            <code className="font-mono">{snap.mount.mountPath}Applications\</code> with write-back cloud sync verification.
          </p>
        </div>

        {snap.mount.state !== "mounted" && (
          <div className="rounded-2xl p-3 bg-amber-500/15 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Mount HyperDisk X ({snap.mount.driveLetter}) on the Home tab before running HyperInstall.
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Installation Source Type</label>
            <select
              value={sourceKind}
              onChange={(e) => setSourceKind(e.target.value as "installer" | "portable_folder")}
              className="w-full rounded-2xl px-3 py-2 text-sm bg-white/65 dark:bg-zinc-900/60 border border-slate-300/50 dark:border-white/10"
            >
              <option value="installer">Windows Installer (.exe / .msi)</option>
              <option value="portable_folder">Portable Application / Creative Folder</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Source Path</label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={sourcePath}
                onChange={(e) => setSourcePath(e.target.value)}
                placeholder={sourceKind === "installer" ? "C:\\Downloads\\AppSetup.exe" : "C:\\Apps\\PortableTool"}
                className="flex-1 rounded-2xl px-3 py-2 text-sm bg-white/65 dark:bg-zinc-900/60 border border-slate-300/50 dark:border-white/10"
              />
              <button type="button" onClick={() => void handleBrowse()} className="db-btn-secondary px-3 py-2 rounded-2xl text-xs">
                Browse
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Application Name</label>
            <input
              type="text"
              required
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
              placeholder="e.g. Blender Portable"
              className="w-full rounded-2xl px-3 py-2 text-sm bg-white/65 dark:bg-zinc-900/60 border border-slate-300/50 dark:border-white/10"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Target Folder inside {snap.mount.driveLetter}\Applications
            </label>
            <input
              type="text"
              value={targetFolder}
              onChange={(e) => setTargetFolder(e.target.value)}
              placeholder="Blender"
              className="w-full rounded-2xl px-3 py-2 text-sm bg-white/65 dark:bg-zinc-900/60 border border-slate-300/50 dark:border-white/10"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Workload Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as HyperDiskAppEntryDTO["category"])}
              className="w-full rounded-2xl px-3 py-2 text-sm bg-white/65 dark:bg-zinc-900/60 border border-slate-300/50 dark:border-white/10"
            >
              <option value="application">Desktop Application</option>
              <option value="portable_tool">Portable Utility / SDK</option>
              <option value="creative_assets">Creative Asset Library</option>
              <option value="custom">Custom Directory</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Initial Execution Mode</label>
            <select
              value={preferredMode}
              onChange={(e) => setPreferredMode(e.target.value as HyperDiskExecutionMode)}
              className="w-full rounded-2xl px-3 py-2 text-sm bg-white/65 dark:bg-zinc-900/60 border border-slate-300/50 dark:border-white/10"
            >
              <option value="hybrid_optimized">Hybrid Optimized (Recommended)</option>
              <option value="cloud_direct">Cloud Direct (Streamed Sparse Cache)</option>
              <option value="full_local">Full Local + Cloud Backup</option>
            </select>
          </div>

          {sourceKind === "installer" && (
            <div className="md:col-span-2 space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Optional Silent / Custom Installer Arguments (leave blank for interactive installer UI)
              </label>
              <input
                type="text"
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                placeholder={`/S /D=${snap.mount.mountPath}Applications\\MyApp`}
                className="w-full rounded-2xl px-3 py-2 text-sm font-mono bg-white/65 dark:bg-zinc-900/60 border border-slate-300/50 dark:border-white/10"
              />
            </div>
          )}

          <div className="md:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={Boolean(busy) || snap.mount.state !== "mounted"}
              className="db-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl text-sm font-medium disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              {busy === "install" ? "Installing & Syncing to Cloud..." : "Start HyperInstall"}
            </button>
          </div>
        </form>
      </div>

      <div className="db-glass-card rounded-3xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Install & Upload Pipeline History</h3>
        {snap.installTasks.length === 0 ? (
          <div className="text-xs text-slate-500">No HyperInstall tasks executed yet.</div>
        ) : (
          <div className="space-y-3">
            {snap.installTasks.map((t) => (
              <div key={t.id} className="rounded-2xl p-4 bg-white/50 dark:bg-white/5 border border-slate-200/50 dark:border-white/10 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium text-sm text-slate-900 dark:text-white">{t.appName}</div>
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-300 uppercase tracking-wide">
                    {t.status.replace(/_/g, " ")}
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Files: {t.filesWritten} · Written: {formatBytes(t.bytesWritten)} · Cloud Synced:{" "}
                  {formatBytes(t.bytesSynced)} · Dirty remaining: {t.dirtyFilesRemaining}
                </div>
                {t.errorMessage && <div className="text-xs text-rose-500">{t.errorMessage}</div>}
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 max-h-24 overflow-y-auto space-y-0.5">
                  {t.logs.slice(-6).map((l, idx) => (
                    <div key={idx}>{l}</div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function HyperDiskPrepareTab({
  snap,
  busy,
  onPrepare,
  onPrepareAndLaunch,
}: {
  snap: HyperDiskSnapshotDTO;
  busy: string | null;
  onPrepare: (appKey: string) => Promise<void>;
  onPrepareAndLaunch: (appKey: string) => Promise<void>;
}) {
  const prog = snap.prepareProgress;
  return (
    <div className="space-y-4">
      <div className="db-glass-card rounded-3xl p-6 space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Optimize & Prepare</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Pre-warms learned first-60-second startup slices plus core binaries (.exe/.dll/configs) into sparse cache and pins them against eviction.
        </p>

        {prog && prog.stage !== "idle" && (
          <div className="rounded-2xl p-4 bg-sky-500/10 border border-sky-500/25 space-y-2">
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="text-slate-800 dark:text-white">
                {prog.appKey} · {prog.stage.toUpperCase()}
              </span>
              <span className="tabular-nums text-sky-600 dark:text-sky-300">{prog.percent}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-white/40 dark:bg-white/10 overflow-hidden">
              <div className="h-full bg-sky-500 transition-all" style={{ width: `${prog.percent}%` }} />
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              {formatBytes(prog.bytesPrepared)} / {formatBytes(prog.bytesTotal)}
              {prog.etaSeconds !== null && prog.etaSeconds !== undefined ? ` · ETA ${prog.etaSeconds}s` : ""}
              {prog.activeFile ? ` · ${prog.activeFile}` : ""}
            </div>
            {prog.message && <div className="text-xs text-slate-600 dark:text-slate-300">{prog.message}</div>}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {snap.apps.map((app) => (
          <div key={app.appKey} className="db-glass-card rounded-3xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">{app.name}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Last Prepared: {app.lastPrepareAt ? new Date(app.lastPrepareAt).toLocaleString() : "Never"}
                </div>
              </div>
              <CheckCircle2 className={`w-5 h-5 ${app.lastPrepareAt ? "text-emerald-500" : "text-slate-400"}`} />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void onPrepare(app.appKey)}
                className="db-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-medium"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Optimize & Prepare
              </button>
              {app.executableRelPath && (
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void onPrepareAndLaunch(app.appKey)}
                  className="db-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-medium"
                >
                  <Play className="w-3.5 h-3.5" />
                  Prepare & Launch
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function HyperDiskSmartCacheTab({
  snap,
  bridge,
  busy,
  onUpdateSettings,
  onEvictCache,
}: {
  snap: HyperDiskSnapshotDTO;
  bridge: DesktopHyperDiskBridge;
  busy: string | null;
  onUpdateSettings: (patch: Partial<HyperDiskSnapshotDTO["settings"]>) => Promise<void>;
  onEvictCache: () => Promise<void>;
}) {
  const { cache, settings, volumes } = snap;
  const presets: HyperDiskCacheLimitPreset[] = ["10gb", "20gb", "30gb", "40gb", "50gb", "100gb", "custom"];

  const handleBrowseCacheDir = async () => {
    const dir = await bridge.pickCacheFolder();
    if (dir) await onUpdateSettings({ cacheDir: dir });
  };

  return (
    <div className="space-y-4">
      {cache.safetyGuardTripped && (
        <div className="rounded-3xl p-4 bg-rose-500/15 border border-rose-500/35 text-xs text-rose-700 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            <strong>Disk Safety Guard Active:</strong> {cache.safetyGuardReason}
          </span>
        </div>
      )}

      <div className="db-glass-card rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">NTFS Sparse Smart Cache</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Uses Win32 <code className="font-mono">GetCompressedFileSizeW</code> + <code className="font-mono">vfsMeta</code> for exact physical SSD measurement.
            </p>
          </div>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void onEvictCache()}
            className="db-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs font-medium"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Evict Clean Non-Pinned Cache
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">Physical SSD Used</div>
            <div className="text-base font-semibold text-slate-900 dark:text-white tabular-nums">
              {formatBytes(cache.physicalCacheBytes)}
            </div>
          </div>
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">Logical Referenced</div>
            <div className="text-base font-semibold text-slate-900 dark:text-white tabular-nums">
              {formatBytes(cache.logicalReferencedBytes)}
            </div>
          </div>
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">Sparse Savings</div>
            <div className="text-base font-semibold text-emerald-600 dark:text-emerald-300 tabular-nums">
              {formatBytes(cache.netSavedBytes)}
            </div>
          </div>
          <div className="rounded-2xl bg-white/50 dark:bg-white/5 p-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">Pinned / Dirty</div>
            <div className="text-base font-semibold text-slate-900 dark:text-white tabular-nums">
              {cache.pinnedFileCount} pinned · {cache.dirtyFileCount} dirty
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Cache Directory (NTFS Sparse Only)</label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={settings.cacheDir}
                className="flex-1 rounded-2xl px-3 py-2 text-xs font-mono bg-white/60 dark:bg-zinc-900/60 border border-slate-300/40 dark:border-white/10"
              />
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void handleBrowseCacheDir()}
                className="db-btn-secondary px-3 py-2 rounded-2xl text-xs"
              >
                Change
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Cache Size Cap Preset</label>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void onUpdateSettings({ cacheLimitPreset: p })}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition ${
                    settings.cacheLimitPreset === p
                      ? "bg-sky-500/20 border-sky-500/40 text-sky-700 dark:text-sky-200"
                      : "bg-white/45 dark:bg-white/5 border-slate-300/40 dark:border-white/10 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {p.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-2 pt-2">
          <div className="text-xs font-medium text-slate-600 dark:text-slate-300">Detected Windows Volumes</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {volumes.map((v) => (
              <button
                key={v.rootPath}
                type="button"
                disabled={!v.isHealthyCacheTarget || Boolean(busy)}
                onClick={() => void onUpdateSettings({ cacheDir: `${v.rootPath}DriveBankHyperDiskCache` })}
                className={`text-left rounded-2xl p-3 border transition ${
                  v.isHealthyCacheTarget
                    ? "bg-white/50 dark:bg-white/5 border-slate-300/40 dark:border-white/10 hover:border-sky-500/40"
                    : "opacity-60 bg-rose-500/5 border-rose-500/20 cursor-not-allowed"
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
                  <span>
                    {v.rootPath} ({v.volumeLabel || "Disk"})
                  </span>
                  <span>{v.fileSystem}</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                  {formatBytes(v.freeBytes)} free / {formatBytes(v.totalBytes)}
                </div>
                {v.rejectReason && <div className="text-[11px] text-rose-500 mt-0.5">{v.rejectReason}</div>}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="db-glass-card rounded-3xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Top Cached Files & Sparseness</h3>
        {cache.topCachedFiles.length === 0 ? (
          <div className="text-xs text-slate-500">No cached VFS entries on disk yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200/50 dark:border-white/10">
                <tr>
                  <th className="py-2 pr-3">File Path</th>
                  <th className="py-2 pr-3">Logical</th>
                  <th className="py-2 pr-3">Physical SSD</th>
                  <th className="py-2 pr-3">Sparse Saved</th>
                  <th className="py-2">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/40 dark:divide-white/5 tabular-nums">
                {cache.topCachedFiles.map((f) => (
                  <tr key={f.relPath}>
                    <td className="py-2 pr-3 font-mono text-[11px] max-w-xs truncate">{f.relPath}</td>
                    <td className="py-2 pr-3">{formatBytes(f.logicalBytes)}</td>
                    <td className="py-2 pr-3">{formatBytes(f.physicalBytes)}</td>
                    <td className="py-2 pr-3 text-emerald-600 dark:text-emerald-300">{f.sparsenessPercent}%</td>
                    <td className="py-2">
                      {f.isDirty ? "Dirty (Uploading)" : f.isPinned ? "Pinned" : "Clean"}
                    </td>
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
