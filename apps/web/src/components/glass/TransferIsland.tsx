"use client";

import React, { useEffect, useRef } from "react";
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
      <button
        type="button"
        onClick={() => {
          dismissRecentCompleted();
          setIslandExpanded((v) => !v);
        }}
        aria-expanded={islandExpanded}
        aria-label="Transfer Island live status"
        className={`group flex items-center gap-2.5 rounded-full border px-3.5 py-1.5 text-xs transition-all duration-200 ease-spring ${
          activeCount > 0
            ? "border-glacier-500/40 bg-ink text-white shadow-island dark:border-glacier-400/45 dark:bg-night-800 dark:shadow-island-dark"
            : recentCompletedJob
            ? "border-emerald-400/50 bg-emerald-500/12 text-emerald-800 shadow-sm dark:border-emerald-400/40 dark:bg-emerald-950/60 dark:text-emerald-200"
            : "border-slate-200/95 bg-white/90 text-ink shadow-xs hover:bg-white dark:border-slate-700/85 dark:bg-night-800/95 dark:text-slate-100"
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
                stroke="#78A9FF"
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
              <span className="inline-flex items-center gap-0.5 tabular-nums font-mono text-[11px] text-glacier-300">
                <ArrowUp className="h-3 w-3" />
                {formatSpeed(aggregateUploadBps)}
              </span>
            )}
            {aggregateDownloadBps > 0 && (
              <span className="inline-flex items-center gap-0.5 tabular-nums font-mono text-[11px] text-emerald-300">
                <ArrowDown className="h-3 w-3" />
                {formatSpeed(aggregateDownloadBps)}
              </span>
            )}
            {aggregateUploadBps === 0 && aggregateDownloadBps === 0 && (
              <span className="tabular-nums font-mono text-[11px] text-slate-300">{overallPct}%</span>
            )}
            {hasAgentActive && (
              <span className="inline-flex items-center gap-1 rounded-full bg-glacier-500/35 px-2 py-0.5 text-[10px] font-semibold text-sky-100">
                <Sparkles className="h-2.5 w-2.5" />
                Agent
              </span>
            )}
          </>
        ) : recentCompletedJob ? (
          <>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            <span className="max-w-[180px] truncate font-semibold">
              Verified: {recentCompletedJob.filename}
            </span>
          </>
        ) : (
          <>
            <span
              className={`h-2 w-2 rounded-full ${
                streamConnected
                  ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                  : "bg-amber-400"
              }`}
            />
            <span className="font-semibold text-ink dark:text-slate-200">
              {transfers.length > 0 ? "Transfers Ready" : "Cloud Ready"}
            </span>
          </>
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 opacity-70 transition-transform duration-200 ease-spring ${
            islandExpanded ? "rotate-180" : ""
          }`}
        />
      </button>

      {islandExpanded && (
        <div className="db-glass-panel db-animate-modal absolute right-0 top-11 w-[430px] max-w-[92vw] rounded-3xl p-4 shadow-island dark:shadow-island-dark">
          <div className="mb-3 flex items-center justify-between border-b border-slate-200/75 pb-2.5 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold text-ink dark:text-white">
                <span>Transfer Island</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    streamConnected
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {streamConnected ? "Live Stream" : "Reconnecting"}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-3 tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <ArrowUp className="h-3 w-3 text-glacier-500" />
                  {formatSpeed(aggregateUploadBps)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <ArrowDown className="h-3 w-3 text-emerald-500" />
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
              className="rounded-xl px-2.5 py-1 text-[11px] font-semibold text-glacier-600 hover:bg-glacier-50 dark:text-glacier-300 dark:hover:bg-night-700"
            >
              Transfer Center →
            </button>
          </div>

          {recentItems.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No active or recent transfers. Drag files into File Explorer or upload from an authorized AI agent to watch live progress here.
            </div>
          ) : (
            <div className="max-h-80 space-y-2.5 overflow-y-auto pr-0.5">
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
                    className="rounded-2xl border border-slate-200/80 bg-white/85 p-3 text-xs dark:border-slate-700/75 dark:bg-night-900/80"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-semibold text-ink dark:text-white">{job.filename}</span>
                          {job.connector_id && (
                            <span className="shrink-0 rounded-md bg-glacier-500/14 px-1.5 py-0.5 text-[10px] font-semibold text-glacier-600 dark:text-glacier-300">
                              {job.connector_name || "Agent"}
                            </span>
                          )}
                          {isPhysicalDest && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-night-700 dark:text-slate-300">
                              <Cloud className="h-2.5 w-2.5 text-glacier-500" />
                              Physical Drive
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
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
                            <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-label="SHA-256 Verified" />
                            {job.destination_path && onOpenDestinationPath && (
                              <button
                                type="button"
                                onClick={() => {
                                  setIslandExpanded(false);
                                  onOpenDestinationPath(job.destination_path!);
                                }}
                                title="Open destination folder"
                                className="rounded-lg p-1 text-glacier-600 hover:bg-glacier-50 dark:text-glacier-300 dark:hover:bg-night-700"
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
                            className="rounded-lg p-1 text-slate-500 hover:bg-crystal hover:text-ink dark:hover:bg-night-700"
                          >
                            <Pause className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {isPausedOrStalled && job.status !== "completed" && (
                          <button
                            type="button"
                            onClick={() => void resumeJob(job.id)}
                            title="Resume from confirmed offset"
                            className="rounded-lg p-1 text-glacier-600 hover:bg-glacier-50 dark:text-glacier-300 dark:hover:bg-night-700"
                          >
                            <Play className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {(isRunning || isPausedOrStalled) && job.status !== "completed" && (
                          <button
                            type="button"
                            onClick={() => void cancelJob(job.id)}
                            title="Cancel & release reservation"
                            className="rounded-lg p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/85 dark:bg-slate-800">
                      <div
                        className={`h-full transition-all duration-300 ${
                          job.status === "completed"
                            ? "bg-emerald-500"
                            : job.status === "failed"
                            ? "bg-red-500"
                            : isPausedOrStalled
                            ? "bg-amber-500"
                            : "bg-glacier-500"
                        }`}
                        style={{ width: `${Math.min(100, job.progress_percent || 0)}%` }}
                      />
                    </div>

                    {(isRunning || isPausedOrStalled) && (
                      <div className="mt-1.5 flex items-center justify-between tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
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
        </div>
      )}
    </div>
  );
}
