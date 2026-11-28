"use client";

import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { formatBytes, formatSpeed } from "@/lib/format";

export interface DesktopUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  channel: "stable" | "beta";
  updateAvailable: boolean;
  ed25519Verified: boolean;
  codeSigned: boolean;
  releaseNotes: string[];
  smartscreenDisclosure: string;
  installerUrl?: string;
  installerFilename?: string;
  installerSizeBytes?: number;
  installerSha256?: string;
  ed25519SignatureB64?: string;
  releasePageUrl?: string;
  autoInstallAllowed: boolean;
}

export interface DesktopUpdateProgress {
  phase: "idle" | "downloading" | "verifying" | "ready_to_install" | "deferred_active_transfers" | "error";
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBps: number;
  message?: string;
}

interface UpdateDialogProps {
  info: DesktopUpdateInfo;
  progress: DesktopUpdateProgress | null;
  hasActiveTransfers: boolean;
  onStartUpdate: () => void;
  onInstallReadyUpdate?: () => void;
  onRemindLater: () => void;
}

export function UpdateDialog({
  info,
  progress,
  hasActiveTransfers,
  onStartUpdate,
  onInstallReadyUpdate,
  onRemindLater,
}: UpdateDialogProps) {
  const isDownloading = progress?.phase === "downloading" || progress?.phase === "verifying";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm"
      onClick={onRemindLater}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="db-glass-panel db-animate-modal w-full max-w-lg rounded-3xl p-6 text-xs"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-glacier-500/15 text-glacier-500 dark:text-glacier-300">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-display text-base font-extrabold text-ink dark:text-white">
                  DriveBank {info.latestVersion} Available
                </h3>
                <span className="rounded-full bg-glacier-500/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-glacier-600 dark:text-glacier-300">
                  {info.channel}
                </span>
              </div>
              <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                Installed version: <span className="font-mono">{info.currentVersion}</span> → New:{" "}
                <span className="font-mono font-semibold text-ink dark:text-slate-200">{info.latestVersion}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onRemindLater}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-crystal hover:text-ink dark:hover:bg-night-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Cryptographic Verification Badge */}
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/80 bg-crystal/75 px-3.5 py-2.5 dark:border-slate-800 dark:bg-night-900/70">
          {info.ed25519Verified ? (
            <>
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                Ed25519 Release Signature & SHA-256 Verified
              </span>
            </>
          ) : (
            <>
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              <span className="font-semibold text-amber-700 dark:text-amber-300">
                Unsigned Manifest — Auto-Install Blocked (Manual Verification Only)
              </span>
            </>
          )}
          {info.installerSizeBytes ? (
            <span className="ml-auto tabular-nums text-[11px] text-slate-500">
              {formatBytes(info.installerSizeBytes)}
            </span>
          ) : null}
        </div>

        {/* Release Notes */}
        {info.releaseNotes.length > 0 && (
          <div className="mt-4">
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              What’s New
            </div>
            <ul className="max-h-36 list-disc space-y-1 overflow-y-auto rounded-2xl border border-slate-200/75 bg-white/80 py-2.5 pl-7 pr-4 text-slate-600 dark:border-slate-800 dark:bg-night-900/60 dark:text-slate-300">
              {info.releaseNotes.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
        )}

        {hasActiveTransfers && (
          <div className="mt-3 rounded-2xl border border-amber-300/70 bg-amber-50/90 px-3.5 py-2.5 text-[11px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200">
            Active file transfers are running. DriveBank will download and verify the update in the background without interrupting your active transfers.
          </div>
        )}

        {/* Download Progress */}
        {progress && progress.phase !== "idle" && (
          <div className="mt-4 space-y-1.5 rounded-2xl border border-slate-200/80 bg-crystal/80 p-3.5 dark:border-slate-800 dark:bg-night-900/75">
            <div className="flex items-center justify-between tabular-nums">
              <span className="font-semibold text-ink dark:text-white">
                {progress.phase === "verifying"
                  ? "Verifying SHA-256 & Ed25519 signature…"
                  : progress.phase === "ready_to_install"
                  ? "Update verified and ready to install"
                  : progress.phase === "error"
                  ? "Update verification failed"
                  : `Downloading update (${progress.percent}%)`}
              </span>
              {progress.speedBps > 0 && (
                <span className="font-mono text-[11px] text-glacier-600 dark:text-glacier-300">
                  {formatSpeed(progress.speedBps)}
                </span>
              )}
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className={`h-full transition-all duration-200 ${
                  progress.phase === "error"
                    ? "bg-red-500"
                    : progress.phase === "ready_to_install"
                    ? "bg-emerald-500"
                    : "bg-glacier-500"
                }`}
                style={{ width: `${Math.min(100, progress.percent)}%` }}
              />
            </div>
            <div className="flex justify-between tabular-nums text-[11px] text-slate-500">
              <span>
                {formatBytes(progress.downloadedBytes)} / {formatBytes(progress.totalBytes)}
              </span>
              {progress.message && <span>{progress.message}</span>}
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          {info.releasePageUrl ? (
            <a
              href={info.releasePageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-glacier-600 hover:underline dark:text-glacier-300"
            >
              View Release Notes <ExternalLink className="h-3 w-3" />
            </a>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button type="button" onClick={onRemindLater} className="db-btn-secondary">
              Remind Me Later
            </button>
            {progress?.phase === "ready_to_install" && onInstallReadyUpdate ? (
              <button
                type="button"
                disabled={hasActiveTransfers}
                onClick={onInstallReadyUpdate}
                className="db-btn-primary"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {hasActiveTransfers ? "Waiting for Active Transfers…" : "Restart & Install"}
              </button>
            ) : (
              <button
                type="button"
                disabled={!info.autoInstallAllowed || isDownloading}
                onClick={onStartUpdate}
                className="db-btn-primary"
              >
                <Download className="h-3.5 w-3.5" />
                {isDownloading ? "Downloading…" : "Update Now"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
