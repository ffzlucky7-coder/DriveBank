"use client";

import React, { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  Cloud,
  FolderOpen,
  Pause,
  Play,
  Sparkles,
  X,
} from "lucide-react";
import {
  AppleSprings,
  CapsuleProgress,
} from "@/components/apple/LiquidPrimitives";
import { formatBytes, formatEta, formatSpeed, formatTransferPhaseLabel } from "@/lib/format";
import { useTransferStore } from "./TransferStoreProvider";

export function TransferIsland({
  onOpenTransferCenter,
  onOpenDestinationPath,
}: {
  onOpenTransferCenter: () => void;
  onOpenDestinationPath?: (path: string) => void;
}) {
  const {
    transfers,
    activeTransfers,
    recentCompletedJob,
    dismissRecentCompleted,
    aggregateUploadBps,
    aggregateDownloadBps,
    streamConnected,
    islandExpanded,
    setIslandExpanded,
    pauseJob,
    resumeJob,
    cancelJob,
  } = useTransferStore();

  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!recentCompletedJob) return;
    const timer = setTimeout(() => dismissRecentCompleted(), 6500);
    return () => clearTimeout(timer);
  }, [dismissRecentCompleted, recentCompletedJob]);

  useEffect(() => {
    if (!islandExpanded) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setIslandExpanded(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [islandExpanded, setIslandExpanded]);

  const activeCount = activeTransfers.length;
  const totalBytesActive = activeTransfers.reduce((acc, t) => acc + Math.max(1, t.total_bytes), 0);
  const doneBytesActive = activeTransfers.reduce((acc, t) => acc + (t.transferred_bytes || 0), 0);
  const overallPct = activeCount > 0 ? Math.min(100, Math.round((doneBytesActive / totalBytesActive) * 100)) : 100;
  const hasAgentActive = activeTransfers.some((t) => Boolean(t.connector_id));
  const recentItems = (activeCount > 0 ? activeTransfers : transfers).slice(0, 6);

  const ringRadius = 8.5;
  const ringCirc = 2 * Math.PI * ringRadius;
  const strokeOffset = ringCirc - (overallPct / 100) * ringCirc;

  return (
    <div ref={wrapRef} className="app-no-drag relative z-40">
      <motion.button
        whileTap={{ scale: 0.965 }}
        transition={AppleSprings.tap}
        type="button"
        onClick={() => {
          dismissRecentCompleted();
          setIslandExpanded((v) => !v);
        }}
        aria-expanded={islandExpanded}
        aria-label="Transfer Island live status"
        className={`group flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs transition-all duration-200 ${
          activeCount > 0
            ? "border-[#0A84FF]/45 bg-[#111113] text-white shadow-[0_8px_24px_-4px_rgba(10,132,255,0.35)] dark:bg-[#1C1C1E]"
            : recentCompletedJob
            ? "border-[#30D158]/45 bg-[#30D158]/[0.14] text-[#167C32] shadow-sm dark:text-[#30D158]"
            : "border-black/[0.08] bg-white/80 text-[#111113] shadow-xs hover:bg-white dark:border-white/[0.12] dark:bg-[#1C1C1E]/85 dark:text-white dark:hover:bg-[#2C2C2E]"
        }`}
      >
        {activeCount > 0 ? (
          <>
            <svg className="h-5 w-5 -rotate-90" viewBox="0 0 22 22">
              <circle
                cx="11"
                cy="11"
                r={ringRadius}
                fill="none"
                stroke="rgba(255,255,255,0.22)"
                strokeWidth="2.4"
              />
              <circle
                cx="11"
                cy="11"
                r={ringRadius}
                fill="none"
                stroke="#0A84FF"
                strokeWidth="2.4"
                strokeDasharray={ringCirc}
                strokeDashoffset={strokeOffset}
                strokeLinecap="round"
              />
            </svg>
            <span className="font-semibold tabular-nums">
              {activeCount} {activeCount === 1 ? "Transfer" : "Transfers"}
            </span>
            {aggregateUploadBps > 0 && (
              <span className="inline-flex items-center gap-0.5 tabular-nums font-mono text-[11px] text-[#64D2FF]">
                <ArrowUp className="h-3 w-3" />
                {formatSpeed(aggregateUploadBps)}
              </span>
            )}
            {aggregateDownloadBps > 0 && (
              <span className="inline-flex items-center gap-0.5 tabular-nums font-mono text-[11px] text-[#30D158]">
                <ArrowDown className="h-3 w-3" />
                {formatSpeed(aggregateDownloadBps)}
              </span>
            )}
            {aggregateUploadBps === 0 && aggregateDownloadBps === 0 && (
              <span className="tabular-nums font-mono text-[11px] text-[#AEAEB2]">{overallPct}%</span>
            )}
            {hasAgentActive && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#0A84FF]/30 px-2 py-0.5 text-[10px] font-semibold text-[#A8D5FF]">
                <Sparkles className="h-2.5 w-2.5" />
                Agent
              </span>
            )}
          </>
        ) : recentCompletedJob ? (
          <>
            <CheckCircle2 className="h-4 w-4 text-[#30D158]" />
            <span className="max-w-[180px] truncate font-semibold">
              Verified: {recentCompletedJob.filename}
            </span>
          </>
        ) : (
          <>
            <span
              className={`h-2 w-2 rounded-full ${
                streamConnected
                  ? "bg-[#30D158] shadow-[0_0_8px_rgba(48,209,88,0.65)]"
                  : "bg-[#FF9F0A]"
              }`}
            />
            <span className="font-semibold">
              {transfers.length > 0 ? "Transfers Ready" : "Cloud Ready"}
            </span>
          </>
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 opacity-65 transition-transform duration-200 ease-spring ${
            islandExpanded ? "rotate-180" : ""
          }`}
        />
      </motion.button>

      <AnimatePresence>
        {islandExpanded && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -6 }}
            transition={AppleSprings.menuOpen}
            style={{ transformOrigin: "top right" }}
            className="db-glass-panel absolute right-0 top-11 w-[430px] max-w-[92vw] rounded-[26px] p-4"
          >
            <div className="mb-3 flex items-center justify-between border-b border-black/[0.06] pb-2.5 dark:border-white/[0.08]">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold text-[#111113] dark:text-white">
                  <span>Transfer Island</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      streamConnected
                        ? "bg-[#30D158]/15 text-[#1C8B3A] dark:text-[#30D158]"
                        : "bg-[#FF9F0A]/15 text-[#B36B00] dark:text-[#FF9F0A]"
                    }`}
                  >
                    {streamConnected ? "Live Stream" : "Reconnecting"}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-3 tabular-nums text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                  <span className="inline-flex items-center gap-1">
                    <ArrowUp className="h-3 w-3 text-[#0A84FF]" />
                    {formatSpeed(aggregateUploadBps)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ArrowDown className="h-3 w-3 text-[#30D158]" />
                    {formatSpeed(aggregateDownloadBps)}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIslandExpanded(false);
                  onOpenTransferCenter();
                }}
                className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-[#0A84FF] transition hover:bg-[#0A84FF]/10"
              >
                Transfer Center →
              </button>
            </div>

            {recentItems.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                No active or recent transfers. Drag files into File Explorer or upload from an authorized AI agent to watch live progress here.
              </div>
            ) : (
              <div className="max-h-80 space-y-2 overflow-y-auto pr-0.5">
                {recentItems.map((job) => {
                  const isRunning =
                    job.status !== "completed" &&
                    job.status !== "failed" &&
                    job.status !== "canceled" &&
                    job.status !== "paused" &&
                    job.status !== "stalled";
                  const isPausedOrStalled = job.status === "paused" || job.status === "stalled" || Boolean(job.is_stalled);
                  const isPhysicalDest = job.destination_type === "PHYSICAL_PROVIDER_FOLDER";

                  return (
                    <div
                      key={job.id}
                      className="rounded-[18px] border border-black/[0.06] bg-black/[0.025] p-3 text-xs dark:border-white/[0.08] dark:bg-white/[0.04]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-semibold text-[#111113] dark:text-white">{job.filename}</span>
                            {job.connector_id && (
                              <span className="shrink-0 rounded-full bg-[#0A84FF]/[0.14] px-2 py-0.5 text-[10px] font-semibold text-[#0A84FF]">
                                {job.connector_name || "Agent"}
                              </span>
                            )}
                            {isPhysicalDest && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-black/[0.06] px-2 py-0.5 text-[10px] font-medium text-[#545458] dark:bg-white/[0.08] dark:text-[#D1D1D6]">
                                <Cloud className="h-2.5 w-2.5 text-[#0A84FF]" />
                                Physical Drive
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                            <span>{formatTransferPhaseLabel(job.phase || job.status)}</span>
                            <span>•</span>
                            <span className="tabular-nums">
                              {formatBytes(job.transferred_bytes)} / {formatBytes(job.total_bytes)}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {job.status === "completed" && (
                            <>
                              <CheckCircle2 className="h-4 w-4 text-[#30D158]" aria-label="SHA-256 Verified" />
                              {job.destination_path && onOpenDestinationPath && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIslandExpanded(false);
                                    onOpenDestinationPath(job.destination_path!);
                                  }}
                                  title="Open destination folder"
                                  className="rounded-full p-1 text-[#0A84FF] transition hover:bg-[#0A84FF]/[0.12]"
                                >
                                  <FolderOpen className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </>
                          )}
                          {isRunning && job.job_type === "upload" && (
                            <button
                              type="button"
                              onClick={() => void pauseJob(job.id)}
                              title="Pause upload"
                              className="rounded-full p-1 text-[#6E6E73] transition hover:bg-black/[0.06] hover:text-black dark:text-[#8E8E93] dark:hover:bg-white/[0.1] dark:hover:text-white"
                            >
                              <Pause className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {isPausedOrStalled && job.status !== "completed" && (
                            <button
                              type="button"
                              onClick={() => void resumeJob(job.id)}
                              title="Resume from confirmed offset"
                              className="rounded-full p-1 text-[#0A84FF] transition hover:bg-[#0A84FF]/[0.12]"
                            >
                              <Play className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {(isRunning || isPausedOrStalled) && job.status !== "completed" && (
                            <button
                              type="button"
                              onClick={() => void cancelJob(job.id)}
                              title="Cancel & release reservation"
                              className="rounded-full p-1 text-[#FF453A] transition hover:bg-[#FF453A]/[0.12]"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <CapsuleProgress
                        className="mt-2"
                        percent={job.progress_percent || 0}
                        tone={
                          job.status === "completed"
                            ? "green"
                            : job.status === "failed"
                            ? "red"
                            : isPausedOrStalled
                            ? "orange"
                            : "blue"
                        }
                      />

                      {(isRunning || isPausedOrStalled) && (
                        <div className="mt-1.5 flex items-center justify-between tabular-nums text-[10px] text-[#6E6E73] dark:text-[#8E8E93]">
                          <span>
                            Drive confirmed: {formatBytes(job.provider_confirmed_bytes ?? 0)} ({job.provider_progress_percent ?? 0}%)
                          </span>
                          <span>
                            {!isPausedOrStalled && job.speed_bps > 0
                              ? `${formatSpeed(job.speed_bps)} • ETA ${formatEta(job.eta_seconds)}`
                              : "Awaiting stream data"}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
