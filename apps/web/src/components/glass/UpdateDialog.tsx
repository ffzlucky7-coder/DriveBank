"use client";

import React from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  AppleSprings,
  CapsuleButton,
  CapsuleProgress,
  IconTile,
} from "@/components/apple/LiquidPrimitives";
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
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-md dark:bg-black/65"
      onClick={onRemindLater}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.955, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={AppleSprings.sheetEase}
        onClick={(e) => e.stopPropagation()}
        className="db-glass-panel w-full max-w-lg rounded-[28px] p-6 text-xs"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <IconTile tone="blue" size="lg">
              <Sparkles className="h-5 w-5" />
            </IconTile>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-display text-base font-bold text-[#111113] dark:text-white">
                  DriveBank {info.latestVersion} Available
                </h3>
                <span className="rounded-full bg-[#0A84FF]/[0.14] px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-[#0A84FF]">
                  {info.channel}
                </span>
              </div>
              <p className="mt-0.5 text-[#6E6E73] dark:text-[#8E8E93]">
                Installed: <span className="font-mono">{info.currentVersion}</span> → Latest:{" "}
                <span className="font-mono font-semibold text-[#111113] dark:text-white">{info.latestVersion}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onRemindLater}
            className="rounded-full p-1.5 text-[#8E8E93] transition hover:bg-black/[0.06] hover:text-black dark:hover:bg-white/[0.1] dark:hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Cryptographic Verification Badge */}
        <div className="mt-4 flex flex-wrap items-center gap-2.5 rounded-[18px] border border-black/[0.07] bg-black/[0.03] px-3.5 py-2.5 dark:border-white/[0.09] dark:bg-white/[0.04]">
          {info.ed25519Verified ? (
            <>
              <ShieldCheck className="h-4 w-4 text-[#30D158]" />
              <span className="font-semibold text-[#1C8B3A] dark:text-[#30D158]">
                Ed25519 Release Signature &amp; SHA-256 Verified
              </span>
            </>
          ) : (
            <>
              <AlertTriangle className="h-4 w-4 text-[#FF9F0A]" />
              <span className="font-semibold text-[#B36B00] dark:text-[#FF9F0A]">
                Unsigned Manifest — Auto-Install Blocked (Manual Verification Only)
              </span>
            </>
          )}
          {info.installerSizeBytes ? (
            <span className="ml-auto tabular-nums text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
              {formatBytes(info.installerSizeBytes)}
            </span>
          ) : null}
        </div>

        {/* Release Notes */}
        {info.releaseNotes.length > 0 && (
          <div className="mt-4">
            <div className="mb-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
              What’s New
            </div>
            <ul className="max-h-36 list-disc space-y-1 overflow-y-auto rounded-[18px] border border-black/[0.07] bg-black/[0.025] py-2.5 pl-7 pr-4 text-[#545458] dark:border-white/[0.08] dark:bg-white/[0.035] dark:text-[#D1D1D6]">
              {info.releaseNotes.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
        )}

        {hasActiveTransfers && (
          <div className="mt-3 rounded-[16px] border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 px-3.5 py-2.5 text-[11px] text-[#8A5300] dark:text-[#FFD48A]">
            Active file transfers are running. DriveBank will download and verify the update in the background without interrupting your active transfers.
          </div>
        )}

        {/* Download Progress */}
        {progress && progress.phase !== "idle" && (
          <div className="mt-4 space-y-2 rounded-[18px] border border-black/[0.07] bg-black/[0.03] p-3.5 dark:border-white/[0.09] dark:bg-white/[0.04]">
            <div className="flex items-center justify-between tabular-nums">
              <span className="font-semibold text-[#111113] dark:text-white">
                {progress.phase === "verifying"
                  ? "Verifying SHA-256 & Ed25519 signature…"
                  : progress.phase === "ready_to_install"
                  ? "Update verified and ready to install"
                  : progress.phase === "error"
                  ? "Update verification failed"
                  : `Downloading update (${progress.percent}%)`}
              </span>
              {progress.speedBps > 0 && (
                <span className="font-mono text-[11px] font-semibold text-[#0A84FF]">
                  {formatSpeed(progress.speedBps)}
                </span>
              )}
            </div>
            <CapsuleProgress
              percent={progress.percent}
              tone={
                progress.phase === "error"
                  ? "red"
                  : progress.phase === "ready_to_install"
                  ? "green"
                  : "blue"
              }
              heightClass="h-2"
            />
            <div className="flex justify-between tabular-nums text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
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
              className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#0A84FF] hover:underline"
            >
              View Release Notes <ExternalLink className="h-3 w-3" />
            </a>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <CapsuleButton type="button" variant="secondary" onClick={onRemindLater}>
              Remind Me Later
            </CapsuleButton>
            {progress?.phase === "ready_to_install" && onInstallReadyUpdate ? (
              <CapsuleButton
                type="button"
                variant="primary"
                disabled={hasActiveTransfers}
                onClick={onInstallReadyUpdate}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {hasActiveTransfers ? "Waiting for Active Transfers…" : "Restart & Install"}
              </CapsuleButton>
            ) : (
              <CapsuleButton
                type="button"
                variant="primary"
                disabled={!info.autoInstallAllowed || isDownloading}
                onClick={onStartUpdate}
              >
                <Download className="h-3.5 w-3.5" />
                {isDownloading ? "Downloading…" : "Update Now"}
              </CapsuleButton>
            )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
