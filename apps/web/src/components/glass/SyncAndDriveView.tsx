"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  FolderSync,
  HardDrive,
  Laptop,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import type { GoogleAccountDTO } from "@drivebank/shared";
import { formatRelativeDate } from "@/lib/format";
import type { DesktopUpdateInfo, DesktopUpdateProgress } from "./UpdateDialog";

export interface DesktopStateSnapshot {
  version: string;
  platform: string;
  arch: string;
  isPortable?: boolean;
  config: {
    serverUrl: string;
    downloadDir: string;
    minimizeToTray: boolean;
    launchAtStartup: boolean;
    preferredDriveLetter: string;
    updateChannel?: "stable" | "beta";
    autoCheckUpdates?: boolean;
    syncRules: Array<{
      id: string;
      localPath: string;
      remotePath: string;
      mode: string;
      realtime: boolean;
      lastSyncAt?: string | null;
    }>;
  };
  hasDpapiToken: boolean;
  transfers: Array<{
    id: string;
    kind?: string;
    filename: string;
    transferredBytes: number;
    providerConfirmedBytes?: number;
    speedBps?: number;
    totalBytes: number;
    status: string;
    error?: string;
  }>;
  virtualDrive: {
    mounted: boolean;
    driveLetter: string;
    backendMode: string;
    winfspInstalled: boolean;
    rcloneInstalled?: boolean;
    webClientServiceRunning: boolean;
    localBridgeUrl?: string;
    message: string;
  };
}

export interface DesktopBridgeHandle {
  isDesktop: boolean;
  getState: () => Promise<DesktopStateSnapshot>;
  setTheme?: (dark: boolean) => Promise<unknown>;
  saveSession: (p: { serverUrl?: string; token?: string }) => Promise<unknown>;
  readToken: () => Promise<{ token: string; serverUrl: string }>;
  updatePreferences: (p: {
    minimizeToTray?: boolean;
    launchAtStartup?: boolean;
    preferredDriveLetter?: string;
    updateChannel?: "stable" | "beta";
    autoCheckUpdates?: boolean;
  }) => Promise<unknown>;
  pickDownloadDir: () => Promise<string | null>;
  pickAndUploadFiles: (remoteFolderPath: string) => Promise<unknown[]>;
  downloadFileToDisk?: (p: { fileId: string; filename: string; totalBytes: number }) => Promise<unknown>;
  addSyncRule: (p: { remotePath: string; mode: string; realtime: boolean }) => Promise<unknown>;
  removeSyncRule?: (ruleId: string) => Promise<unknown>;
  runSyncRule: (p: { ruleId: string; dryRun: boolean }) => Promise<{ actions: Array<{ action: string; filename: string }> }>;
  mountDrive: (letter: string) => Promise<{ mounted: boolean; message: string }>;
  unmountDrive: (letter: string) => Promise<{ mounted: boolean; message: string }>;
  openDriveExplorer?: () => Promise<unknown>;
  showNotification?: (p: { title: string; body: string }) => Promise<unknown>;
  checkUpdates: (channel?: "stable" | "beta") => Promise<DesktopUpdateInfo>;
  downloadAndInstallUpdate?: (info: DesktopUpdateInfo) => Promise<{ status: string; message?: string }>;
  installReadyUpdate?: () => Promise<{ status: string; message?: string }>;
  getDiagnostics?: () => Promise<Record<string, unknown>>;
  onStateUpdated?: (cb: (state: DesktopStateSnapshot) => void) => () => void;
  onUpdateProgress?: (cb: (progress: DesktopUpdateProgress) => void) => () => void;
  onUpdateAvailable?: (cb: (info: DesktopUpdateInfo) => void) => () => void;
}

export function SyncAndDriveView({
  accounts,
  desktopBridge,
  desktopState,
  onReloadDesktopState,
  onSyncAccount,
  onBanner,
}: {
  accounts: GoogleAccountDTO[];
  desktopBridge?: DesktopBridgeHandle;
  desktopState?: DesktopStateSnapshot | null;
  onReloadDesktopState?: () => Promise<void>;
  onSyncAccount: (accountId: string) => Promise<void>;
  onBanner: (kind: "info" | "error" | "success", text: string) => void;
}) {
  const [syncRemotePath, setSyncRemotePath] = useState("/DriveBank/Projects/Studio-Sync");
  const [syncMode, setSyncMode] = useState("two-way");
  const [busyDrive, setBusyDrive] = useState(false);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="db-title-page">Sync & Windows Virtual Drive</h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Mount your unified Google Drive pool as a native Windows drive letter and mirror local folders with SHA-256 verification.
        </p>
      </div>

      {desktopBridge && desktopState ? (
        <>
          {/* Native Windows Virtual Drive Z: Hero Card */}
          <div className="db-glass-card rounded-3xl p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-glacier-500 text-white shadow-sm">
                  <HardDrive className="h-6 w-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-extrabold text-ink dark:text-white">
                      Windows Explorer Virtual Drive ({desktopState.virtualDrive.driveLetter})
                    </h3>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        desktopState.virtualDrive.mounted
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-slate-200/80 text-slate-600 dark:bg-night-700 dark:text-slate-300"
                      }`}
                    >
                      {desktopState.virtualDrive.mounted ? "Mounted" : "Unmounted"}
                    </span>
                  </div>
                  <p className="mt-1 max-w-xl text-xs text-slate-500 dark:text-slate-400">
                    {desktopState.virtualDrive.message}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-500">
                    <span className="rounded-lg bg-crystal px-2 py-0.5 dark:bg-night-900">
                      WinFsp Driver: {desktopState.virtualDrive.winfspInstalled ? "Ready" : "WebDAV Fallback Ready"}
                    </span>
                    <span className="rounded-lg bg-crystal px-2 py-0.5 dark:bg-night-900">
                      DPAPI Vault: {desktopState.hasDpapiToken ? "Encrypted & Active" : "Standby"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Preferred drive letter"
                  value={desktopState.config.preferredDriveLetter}
                  onChange={async (e) => {
                    await desktopBridge.updatePreferences({ preferredDriveLetter: e.target.value });
                    await onReloadDesktopState?.();
                  }}
                  className="db-input"
                >
                  {["Z", "Y", "X", "W", "V", "M"].map((ltr) => (
                    <option key={ltr} value={ltr}>
                      Drive {ltr}:
                    </option>
                  ))}
                </select>

                {!desktopState.virtualDrive.mounted ? (
                  <button
                    type="button"
                    disabled={busyDrive}
                    onClick={async () => {
                      setBusyDrive(true);
                      try {
                        const res = await desktopBridge.mountDrive(desktopState.config.preferredDriveLetter);
                        onBanner("success", res.message);
                        await onReloadDesktopState?.();
                      } catch (err) {
                        onBanner("error", err instanceof Error ? err.message : "Mount failed");
                      } finally {
                        setBusyDrive(false);
                      }
                    }}
                    className="db-btn-primary"
                  >
                    <HardDrive className="h-3.5 w-3.5" />
                    {busyDrive ? "Mounting..." : `Mount DriveBank (${desktopState.config.preferredDriveLetter}:)`}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void desktopBridge.openDriveExplorer?.()}
                      className="db-btn-secondary"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open in Explorer
                    </button>
                    <button
                      type="button"
                      disabled={busyDrive}
                      onClick={async () => {
                        setBusyDrive(true);
                        try {
                          const res = await desktopBridge.unmountDrive(desktopState.config.preferredDriveLetter);
                          onBanner("info", res.message);
                          await onReloadDesktopState?.();
                        } finally {
                          setBusyDrive(false);
                        }
                      }}
                      className="rounded-xl border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:hover:bg-red-950/50"
                    >
                      Unmount {desktopState.virtualDrive.driveLetter}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Automatic Windows Folder Synchronization */}
          <div className="db-glass-card rounded-3xl p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-ink dark:text-white">Automatic Windows Folder Synchronization</h3>
                <p className="text-xs text-slate-500">
                  Conflict-safe local-to-DriveBank folder mirroring with streaming SHA-256 comparison.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={syncRemotePath}
                  onChange={(e) => setSyncRemotePath(e.target.value)}
                  className="db-input w-64 font-mono"
                  placeholder="/DriveBank/Projects/Studio-Sync"
                />
                <select
                  value={syncMode}
                  onChange={(e) => setSyncMode(e.target.value)}
                  className="db-input"
                >
                  <option value="two-way">Two-Way Sync</option>
                  <option value="upload-only">Upload-Only</option>
                  <option value="download-only">Download-Only</option>
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    await desktopBridge.addSyncRule({ remotePath: syncRemotePath, mode: syncMode, realtime: true });
                    await onReloadDesktopState?.();
                    onBanner("success", "Added Windows folder sync rule.");
                  }}
                  className="db-btn-primary"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Select Local Folder
                </button>
              </div>
            </div>

            {desktopState.config.syncRules.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400 dark:border-slate-800">
                No local Windows folders paired yet. Click <strong>Select Local Folder</strong> to keep a local project directory synced with DriveBank.
              </div>
            ) : (
              <div className="space-y-2.5">
                {desktopState.config.syncRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-crystal/75 px-4 py-3 text-xs dark:border-slate-800 dark:bg-night-900/60"
                  >
                    <div>
                      <div className="font-semibold text-ink dark:text-white">
                        {rule.localPath} <span className="text-glacier-500">↔</span>{" "}
                        <span className="font-mono">{rule.remotePath}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        Mode: {rule.mode} • Last synced: {formatRelativeDate(rule.lastSyncAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          const pre = await desktopBridge.runSyncRule({ ruleId: rule.id, dryRun: true });
                          onBanner("info", `Dry-run preview: ${pre.actions.length} pending file action(s).`);
                        }}
                        className="db-btn-secondary"
                      >
                        Dry-Run
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const out = await desktopBridge.runSyncRule({ ruleId: rule.id, dryRun: false });
                          await onReloadDesktopState?.();
                          onBanner("success", `Synchronized ${out.actions.length} file(s).`);
                        }}
                        className="db-btn-primary"
                      >
                        <Play className="h-3 w-3" />
                        Sync Now
                      </button>
                      {desktopBridge.removeSyncRule && (
                        <button
                          type="button"
                          onClick={async () => {
                            await desktopBridge.removeSyncRule!(rule.id);
                            await onReloadDesktopState?.();
                          }}
                          className="rounded-xl p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          title="Remove sync rule"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="db-glass-card rounded-3xl p-6">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-glacier-500/10 text-glacier-600 dark:text-sky-300">
              <Laptop className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-ink dark:text-white">
                Windows Virtual Drive (Z:) & Native Folder Sync
              </h3>
              <p className="mt-1 max-w-2xl text-xs text-slate-500 dark:text-slate-400">
                Open <strong>DriveBank Desktop V3</strong> on Windows 10/11 to mount your unified Google Drive pool directly as <code>DriveBank (Z:)</code> in Windows File Explorer with DPAPI-encrypted credentials and automatic background folder sync.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Cloud Provider Delta-Sync Cursors */}
      <div className="db-glass-card rounded-3xl p-6">
        <div className="mb-4 flex items-center gap-2">
          <FolderSync className="h-4 w-4 text-glacier-500" />
          <h3 className="text-sm font-bold text-ink dark:text-white">Google Drive Incremental Indexer Status</h3>
        </div>
        <div className="space-y-2.5">
          {accounts.map((a) => (
            <div
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/75 bg-crystal/75 px-4 py-3 text-xs dark:border-slate-800 dark:bg-night-900/60"
            >
              <div>
                <div className="flex items-center gap-2 font-semibold text-ink dark:text-white">
                  <span>{a.email}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    {a.sync_state}
                  </span>
                </div>
                <div className="mt-0.5 tabular-nums text-[11px] text-slate-500">
                  {a.indexed_files_count} indexed files • Last synced {formatRelativeDate(a.last_sync_at)}
                </div>
              </div>
              <button type="button" onClick={() => void onSyncAccount(a.id)} className="db-btn-secondary">
                <RefreshCw className="h-3.5 w-3.5" />
                Trigger Delta Sync
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
