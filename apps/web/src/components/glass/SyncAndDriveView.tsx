"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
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
import {
  AppleSprings,
  CapsuleButton,
  IconTile,
} from "@/components/apple/LiquidPrimitives";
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
  transferAction?: (p: { taskId: string; action: "pause" | "resume" | "cancel" }) => Promise<unknown>;
  cancelMatchingTransfer?: (p: { serverJobId?: string; filename?: string; remoteFileId?: string }) => Promise<unknown>;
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
        <h1 className="db-title-page">Sync &amp; Windows Virtual Drive</h1>
        <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
          Mount your unified Google Drive pool as a native Windows drive letter and mirror local folders with SHA-256 verification.
        </p>
      </div>

      {desktopBridge && desktopState ? (
        <>
          {/* Native Windows Virtual Drive Z: Hero Card */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={AppleSprings.glass}
            className="db-glass-card rounded-[28px] p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-4">
                <IconTile tone="blue" size="lg" className="!h-12 !w-12 !rounded-[16px]">
                  <HardDrive className="h-6 w-6" />
                </IconTile>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-base font-bold text-[#111113] dark:text-white">
                      Windows Explorer Virtual Drive ({desktopState.virtualDrive.driveLetter})
                    </h3>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        desktopState.virtualDrive.mounted
                          ? "bg-[#30D158]/15 text-[#1C8B3A] dark:text-[#30D158]"
                          : "bg-black/[0.06] text-[#6E6E73] dark:bg-white/[0.1] dark:text-[#AEAEB2]"
                      }`}
                    >
                      {desktopState.virtualDrive.mounted ? "Mounted" : "Unmounted"}
                    </span>
                  </div>
                  <p className="mt-1 max-w-xl text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                    {desktopState.virtualDrive.message}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                    <span className="rounded-full border border-black/[0.06] bg-black/[0.03] px-2.5 py-0.5 dark:border-white/[0.08] dark:bg-white/[0.05]">
                      WinFsp Driver: {desktopState.virtualDrive.winfspInstalled ? "Ready" : "WebDAV Fallback Ready"}
                    </span>
                    <span className="rounded-full border border-black/[0.06] bg-black/[0.03] px-2.5 py-0.5 dark:border-white/[0.08] dark:bg-white/[0.05]">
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
                  className="db-input rounded-full px-3 py-1.5"
                >
                  {["Z", "Y", "X", "W", "V", "M"].map((ltr) => (
                    <option key={ltr} value={ltr}>
                      Drive {ltr}:
                    </option>
                  ))}
                </select>

                {!desktopState.virtualDrive.mounted ? (
                  <CapsuleButton
                    type="button"
                    variant="primary"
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
                  >
                    <HardDrive className="h-3.5 w-3.5" />
                    {busyDrive ? "Mounting…" : `Mount DriveBank (${desktopState.config.preferredDriveLetter}:)`}
                  </CapsuleButton>
                ) : (
                  <>
                    <CapsuleButton
                      type="button"
                      variant="secondary"
                      onClick={() => void desktopBridge.openDriveExplorer?.()}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open in Explorer
                    </CapsuleButton>
                    <CapsuleButton
                      type="button"
                      variant="destructive"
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
                    >
                      Unmount {desktopState.virtualDrive.driveLetter}
                    </CapsuleButton>
                  </>
                )}
              </div>
            </div>
          </motion.div>

          {/* Automatic Windows Folder Synchronization */}
          <div className="db-glass-card rounded-[28px] p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-bold text-[#111113] dark:text-white">
                  Automatic Windows Folder Synchronization
                </h3>
                <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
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
                <CapsuleButton
                  type="button"
                  variant="primary"
                  onClick={async () => {
                    await desktopBridge.addSyncRule({ remotePath: syncRemotePath, mode: syncMode, realtime: true });
                    await onReloadDesktopState?.();
                    onBanner("success", "Added Windows folder sync rule.");
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Select Local Folder
                </CapsuleButton>
              </div>
            </div>

            {desktopState.config.syncRules.length === 0 ? (
              <div className="rounded-[20px] border border-dashed border-black/[0.12] p-6 text-center text-xs text-[#6E6E73] dark:border-white/[0.14] dark:text-[#8E8E93]">
                No local Windows folders paired yet. Click <strong>Select Local Folder</strong> to keep a local project directory synced with DriveBank.
              </div>
            ) : (
              <div className="apple-inset-group overflow-hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                {desktopState.config.syncRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-[#111113] dark:text-white">
                        {rule.localPath} <span className="text-[#0A84FF]">↔</span>{" "}
                        <span className="font-mono">{rule.remotePath}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                        Mode: {rule.mode} • Last synced: {formatRelativeDate(rule.lastSyncAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <CapsuleButton
                        type="button"
                        variant="secondary"
                        onClick={async () => {
                          const pre = await desktopBridge.runSyncRule({ ruleId: rule.id, dryRun: true });
                          onBanner("info", `Dry-run preview: ${pre.actions.length} pending file action(s).`);
                        }}
                      >
                        Dry-Run
                      </CapsuleButton>
                      <CapsuleButton
                        type="button"
                        variant="primary"
                        onClick={async () => {
                          const out = await desktopBridge.runSyncRule({ ruleId: rule.id, dryRun: false });
                          await onReloadDesktopState?.();
                          onBanner("success", `Synchronized ${out.actions.length} file(s).`);
                        }}
                      >
                        <Play className="h-3 w-3" />
                        Sync Now
                      </CapsuleButton>
                      {desktopBridge.removeSyncRule && (
                        <button
                          type="button"
                          onClick={async () => {
                            await desktopBridge.removeSyncRule!(rule.id);
                            await onReloadDesktopState?.();
                          }}
                          className="rounded-full p-2 text-[#8E8E93] transition hover:bg-[#FF453A]/[0.12] hover:text-[#FF453A]"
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
        <div className="db-glass-card rounded-[28px] p-6">
          <div className="flex items-start gap-4">
            <IconTile tone="blue" size="lg">
              <Laptop className="h-5 w-5" />
            </IconTile>
            <div>
              <h3 className="font-display text-base font-bold text-[#111113] dark:text-white">
                Windows Virtual Drive (Z:) &amp; Native Folder Sync
              </h3>
              <p className="mt-1 max-w-2xl text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                Open <strong>DriveBank Desktop V3</strong> on Windows 10/11 to mount your unified Google Drive pool directly as <code>DriveBank (Z:)</code> in Windows File Explorer with DPAPI-encrypted credentials and automatic background folder sync.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Cloud Provider Delta-Sync Cursors */}
      <div className="db-glass-card rounded-[28px] p-6">
        <div className="mb-4 flex items-center gap-2.5">
          <IconTile tone="cyan" size="sm">
            <FolderSync className="h-3.5 w-3.5" />
          </IconTile>
          <h3 className="font-display text-sm font-bold text-[#111113] dark:text-white">
            Google Drive Incremental Indexer Status
          </h3>
        </div>
        <div className="apple-inset-group overflow-hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
          {accounts.map((a) => (
            <div
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-xs"
            >
              <div>
                <div className="flex items-center gap-2 font-semibold text-[#111113] dark:text-white">
                  <span>{a.email}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#30D158]/15 px-2 py-0.5 text-[10px] font-semibold text-[#1C8B3A] dark:text-[#30D158]">
                    <CheckCircle2 className="h-3 w-3" />
                    {a.sync_state}
                  </span>
                </div>
                <div className="mt-0.5 tabular-nums text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                  {a.indexed_files_count} indexed files • Last synced {formatRelativeDate(a.last_sync_at)}
                </div>
              </div>
              <CapsuleButton type="button" variant="secondary" onClick={() => void onSyncAccount(a.id)}>
                <RefreshCw className="h-3.5 w-3.5" />
                Trigger Delta Sync
              </CapsuleButton>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
