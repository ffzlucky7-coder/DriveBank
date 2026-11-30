"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Layers,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import type { DriveBankClient } from "@drivebank/sdk";
import type { MuseConnectorDTO, TransferJobDTO } from "@drivebank/shared";
import {
  CapsuleButton,
  GlassCheckbox,
  GlassModal,
  PillSegmentedControl,
} from "@/components/apple/LiquidPrimitives";
import { formatBytes, formatEta, formatRelativeDate, formatSpeed, formatTransferPhaseLabel } from "@/lib/format";
import { useTransferStore } from "./TransferStoreProvider";

type FilterGroup = "all" | "active" | "paused" | "completed" | "failed" | "canceled";
type ClearScopeMode = "all_finished" | "completed" | "failed" | "canceled" | "selected" | "connector" | "date_range";

export function TransferCenterView({
  client,
  connectors = [],
  pendingReservationsBytes,
  retentionDays = 30,
  onSaveRetentionDays,
  onBanner,
}: {
  client?: DriveBankClient;
  connectors?: MuseConnectorDTO[];
  pendingReservationsBytes: number;
  retentionDays?: number;
  onSaveRetentionDays?: (days: number) => Promise<void>;
  onBanner?: (kind: "info" | "error" | "success", text: string) => void;
}) {
  const {
    transfers,
    activeTransfers,
    aggregateUploadBps,
    aggregateDownloadBps,
    streamConnected,
    refreshTransfers,
    pauseJob,
    resumeJob,
    cancelJob,
    clearHistoryAdvanced,
    deleteTransferRecord,
  } = useTransferStore();

  const [filter, setFilter] = useState<FilterGroup>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearMode, setClearMode] = useState<ClearScopeMode>("all_finished");
  const [clearConnectorId, setClearConnectorId] = useState<string>("");
  const [clearAfterDate, setClearAfterDate] = useState<string>("");
  const [clearBeforeDate, setClearBeforeDate] = useState<string>("");
  const [includeStalled, setIncludeStalled] = useState<boolean>(false);
  const [retentionInput, setRetentionInput] = useState<number>(retentionDays);
  const [clearing, setClearing] = useState<boolean>(false);

  const finishedTransfers = useMemo(
    () => transfers.filter((j) => ["completed", "failed", "canceled", "stalled", "paused"].includes(j.status)),
    [transfers]
  );

  const filtered = useMemo(() => {
    return transfers.filter((j) => {
      if (filter === "all") return true;
      if (filter === "active") {
        return [
          "queued",
          "preparing",
          "waiting_for_client",
          "receiving",
          "uploading_to_google_drive",
          "downloading",
          "retrying",
          "verifying",
          "active",
        ].includes(j.status);
      }
      if (filter === "paused") return j.status === "paused" || j.status === "stalled";
      return j.status === filter;
    });
  }, [filter, transfers]);

  const openClearDialog = () => {
    if (selectedIds.size > 0) setClearMode("selected");
    else if (filter === "completed") setClearMode("completed");
    else if (filter === "failed") setClearMode("failed");
    else if (filter === "canceled") setClearMode("canceled");
    else setClearMode("all_finished");
    setRetentionInput(retentionDays);
    setClearModalOpen(true);
  };

  const handleConfirmClearHistory = async (e: React.FormEvent) => {
    e.preventDefault();
    setClearing(true);
    try {
      let statusParam: string | null = null;
      let jobIdsParam: string[] | undefined = undefined;
      let connParam: string | null = null;
      let afterIso: string | null = null;
      let beforeIso: string | null = null;

      if (clearMode === "completed" || clearMode === "failed" || clearMode === "canceled") {
        statusParam = clearMode;
      } else if (clearMode === "selected") {
        jobIdsParam = Array.from(selectedIds);
      } else if (clearMode === "connector") {
        connParam = clearConnectorId || null;
      } else if (clearMode === "date_range") {
        if (clearAfterDate) afterIso = new Date(`${clearAfterDate}T00:00:00Z`).toISOString();
        if (clearBeforeDate) beforeIso = new Date(`${clearBeforeDate}T23:59:59Z`).toISOString();
      }

      const clearedCount = await clearHistoryAdvanced({
        status: statusParam,
        job_ids: jobIdsParam,
        connector_id: connParam,
        after: afterIso,
        before: beforeIso,
        include_stalled: includeStalled,
      });

      if (onSaveRetentionDays && retentionInput !== retentionDays) {
        await onSaveRetentionDays(retentionInput);
      } else if (client && retentionInput !== retentionDays) {
        await client.updateSettings({ transfer_history_retention_days: retentionInput }).catch(() => {});
      }

      setSelectedIds(new Set());
      setClearModalOpen(false);
      onBanner?.("success", `Cleared ${clearedCount} finished transfer record(s) from activity view.`);
    } catch (err) {
      onBanner?.("error", err instanceof Error ? err.message : "Failed to clear transfer history");
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="db-title-page">Transfer Center</h1>
          <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            Real-time streaming uploads and downloads with byte-confirmed resumable recovery and SHA-256 verification.
          </p>
        </div>
      </div>

      {/* Live Telemetry Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="db-glass-card rounded-[22px] p-4">
          <div className="flex items-center justify-between text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            <span>Upload Speed</span>
            <ArrowUp className="h-4 w-4 text-[#0A84FF]" />
          </div>
          <div className="mt-1.5 font-display tabular-nums text-2xl font-bold text-[#111113] dark:text-white">
            {formatSpeed(aggregateUploadBps)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#8E8E93]">Live verified stream</div>
        </div>

        <div className="db-glass-card rounded-[22px] p-4">
          <div className="flex items-center justify-between text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            <span>Download Speed</span>
            <ArrowDown className="h-4 w-4 text-[#30D158]" />
          </div>
          <div className="mt-1.5 font-display tabular-nums text-2xl font-bold text-[#111113] dark:text-white">
            {formatSpeed(aggregateDownloadBps)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#8E8E93]">HTTP Range resumable</div>
        </div>

        <div className="db-glass-card rounded-[22px] p-4">
          <div className="flex items-center justify-between text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            <span>Active Transfers</span>
            <span className={`h-2 w-2 rounded-full ${streamConnected ? "bg-[#30D158]" : "bg-[#FF9F0A]"}`} />
          </div>
          <div className="mt-1.5 font-display tabular-nums text-2xl font-bold text-[#111113] dark:text-white">
            {activeTransfers.length}
          </div>
          <div className="mt-0.5 text-[11px] text-[#8E8E93]">
            {streamConnected ? "Live event stream connected" : "Reconnecting stream…"}
          </div>
        </div>

        <div className="db-glass-card rounded-[22px] p-4">
          <div className="text-xs text-[#6E6E73] dark:text-[#8E8E93]">Reserved Quota</div>
          <div className="mt-1.5 font-display tabular-nums text-2xl font-bold text-[#111113] dark:text-white">
            {formatBytes(pendingReservationsBytes)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#8E8E93]">Released automatically on finish</div>
        </div>
      </div>

      {/* Main Toolbar: Segmented Filter + Clear History + Sync */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillSegmentedControl<FilterGroup>
          layoutGroupId="transferFilterTabs"
          value={filter}
          onChange={setFilter}
          className="flex-wrap"
          options={[
            { id: "all", label: "All" },
            { id: "active", label: "Active" },
            { id: "paused", label: "Paused" },
            { id: "completed", label: "Completed" },
            { id: "failed", label: "Failed" },
            { id: "canceled", label: "Canceled" },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          <CapsuleButton
            type="button"
            variant="secondary"
            onClick={openClearDialog}
            disabled={finishedTransfers.length === 0 && selectedIds.size === 0}
            className="hover:text-[#FF453A]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {selectedIds.size > 0 ? `Clear Selected (${selectedIds.size})` : "Clear History"}
          </CapsuleButton>

          <CapsuleButton type="button" variant="secondary" onClick={() => void refreshTransfers()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </CapsuleButton>
        </div>
      </div>

      {/* Transfers List */}
      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className="db-glass-card rounded-[28px] p-10 text-center text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            No transfer records in this view.
          </div>
        ) : (
          filtered.map((job) => {
            const isSelectable = ["completed", "failed", "canceled", "stalled", "paused"].includes(job.status);
            return (
              <TransferRowCard
                key={job.id}
                job={job}
                selectable={isSelectable}
                selected={selectedIds.has(job.id)}
                onToggleSelect={() => {
                  const next = new Set(selectedIds);
                  if (next.has(job.id)) next.delete(job.id);
                  else next.add(job.id);
                  setSelectedIds(next);
                }}
                expanded={expandedId === job.id}
                onToggleExpand={() => setExpandedId(expandedId === job.id ? null : job.id)}
                onPause={() => void pauseJob(job.id)}
                onResume={() => void resumeJob(job.id)}
                onCancel={() => void cancelJob(job.id)}
                onDeleteRecord={() => void deleteTransferRecord(job.id)}
              />
            );
          })
        )}
      </div>

      {/* Liquid Glass Clear Transfer History Dialog */}
      <GlassModal open={clearModalOpen} onClose={() => setClearModalOpen(false)} maxWidthClass="max-w-md">
        <form onSubmit={handleConfirmClearHistory} className="text-xs">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-bold text-[#111113] dark:text-white">
                Clear transfer history?
              </h3>
              <p className="mt-1 text-[#6E6E73] dark:text-[#8E8E93]">
                This removes finished transfers from your activity view. Your cloud files, project manifests, active uploads/downloads, and security audit records will not be deleted.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setClearModalOpen(false)}
              className="rounded-full p-1 text-[#8E8E93] transition hover:bg-black/[0.06] hover:text-black dark:hover:bg-white/[0.1] dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
                Scope to Clear
              </label>
              <select
                value={clearMode}
                onChange={(e) => setClearMode(e.target.value as ClearScopeMode)}
                className="db-input w-full"
              >
                <option value="all_finished">All finished transfers ({finishedTransfers.length})</option>
                <option value="completed">Completed transfers only</option>
                <option value="failed">Failed transfers only</option>
                <option value="canceled">Canceled transfers only</option>
                {selectedIds.size > 0 && (
                  <option value="selected">Selected transfer records ({selectedIds.size})</option>
                )}
                <option value="connector">Transfers for a specific connector</option>
                <option value="date_range">Transfers within a date range</option>
              </select>
            </div>

            {clearMode === "connector" && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">
                  Authorized Connector
                </label>
                <select
                  value={clearConnectorId}
                  onChange={(e) => setClearConnectorId(e.target.value)}
                  className="db-input w-full"
                  required
                >
                  <option value="">Select connector…</option>
                  {connectors.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.workspace_slug})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {clearMode === "date_range" && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">From Date</label>
                  <input
                    type="date"
                    value={clearAfterDate}
                    onChange={(e) => setClearAfterDate(e.target.value)}
                    className="db-input w-full"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Through Date</label>
                  <input
                    type="date"
                    value={clearBeforeDate}
                    onChange={(e) => setClearBeforeDate(e.target.value)}
                    className="db-input w-full"
                  />
                </div>
              </div>
            )}

            <label className="flex items-center gap-2.5 rounded-[18px] border border-black/[0.06] bg-black/[0.025] px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
              <GlassCheckbox checked={includeStalled} onChange={setIncludeStalled} />
              <span className="text-[#545458] dark:text-[#D1D1D6]">
                Also hide inactive paused / stalled entries
              </span>
            </label>

            <div className="flex items-center justify-between rounded-[18px] border border-black/[0.06] bg-black/[0.025] px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
              <span className="text-[#545458] dark:text-[#D1D1D6]">Auto-clear visible history after</span>
              <select
                value={retentionInput}
                onChange={(e) => setRetentionInput(Number(e.target.value))}
                className="db-input py-1"
              >
                <option value={7}>7 days</option>
                <option value={14}>14 days</option>
                <option value={30}>30 days</option>
                <option value={90}>90 days</option>
                <option value={0}>Keep until cleared</option>
              </select>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-[#1C8B3A] dark:text-[#30D158]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>Idempotency records &amp; active resumable sessions remain protected.</span>
            </div>
          </div>

          <div className="mt-5 flex justify-end gap-2">
            <CapsuleButton type="button" variant="secondary" onClick={() => setClearModalOpen(false)}>
              Cancel
            </CapsuleButton>
            <CapsuleButton type="submit" variant="destructive" disabled={clearing}>
              <Trash2 className="h-3.5 w-3.5" />
              {clearing ? "Clearing…" : "Clear history"}
            </CapsuleButton>
          </div>
        </form>
      </GlassModal>
    </div>
  );
}

function TransferRowCard({
  job,
  selectable,
  selected,
  onToggleSelect,
  expanded,
  onToggleExpand,
  onPause,
  onResume,
  onCancel,
  onDeleteRecord,
}: {
  job: TransferJobDTO;
  selectable: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  expanded: boolean;
  onToggleExpand: () => void;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
  onDeleteRecord: () => void;
}) {
  const isRunning = [
    "queued",
    "preparing",
    "waiting_for_client",
    "receiving",
    "uploading_to_google_drive",
    "downloading",
    "retrying",
    "verifying",
    "active",
  ].includes(job.status);
  const isResumable = job.status === "paused" || job.status === "stalled" || Boolean(job.is_stalled);
  const hasNoRecentProgress = isRunning && job.speed_bps === 0 && (job.seconds_since_progress ?? 0) >= 12;

  const statusBadgeCls =
    job.status === "completed"
      ? "bg-[#30D158]/15 text-[#1C8B3A] dark:text-[#30D158]"
      : job.status === "failed"
      ? "bg-[#FF453A]/15 text-[#C62828] dark:text-[#FF8A80]"
      : job.status === "canceled"
      ? "bg-black/[0.06] text-[#6E6E73] dark:bg-white/[0.09] dark:text-[#8E8E93]"
      : isResumable || hasNoRecentProgress
      ? "bg-[#FF9F0A]/15 text-[#B36B00] dark:text-[#FF9F0A]"
      : "bg-[#0A84FF]/[0.14] text-[#0A84FF]";

  const isPhysicalDest = job.destination_type === "PHYSICAL_PROVIDER_FOLDER";

  return (
    <div className="db-glass-card overflow-hidden rounded-[22px] p-4 text-xs transition">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {selectable ? (
            <GlassCheckbox
              checked={selected}
              onChange={onToggleSelect}
              ariaLabel={`Select ${job.filename}`}
            />
          ) : (
            <span className="w-[18px]" />
          )}

          <button
            type="button"
            onClick={onToggleExpand}
            className="rounded-full p-1 text-[#8E8E93] transition hover:bg-black/[0.06] hover:text-black dark:hover:bg-white/[0.1] dark:hover:text-white"
            aria-label="Toggle transfer details"
          >
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-sm font-semibold text-[#111113] dark:text-white">{job.filename}</span>
              <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${statusBadgeCls}`}>
                {hasNoRecentProgress ? "Waiting for Stream" : formatTransferPhaseLabel(job.phase || job.status)}
              </span>
              {job.connector_id && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#BF5AF2]/[0.12] px-2 py-0.5 text-[10px] font-semibold text-[#9B3CD4] dark:text-[#D17BFA]">
                  <Sparkles className="h-2.5 w-2.5" />
                  {job.connector_name || "Agent"}
                </span>
              )}
              {job.destination_type && (
                <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] font-semibold text-[#545458] dark:bg-white/[0.08] dark:text-[#D1D1D6]">
                  {isPhysicalDest ? <Cloud className="h-2.5 w-2.5 text-[#0A84FF]" /> : <Layers className="h-2.5 w-2.5 text-[#30D158]" />}
                  {isPhysicalDest ? "Physical Folder" : "Pooled"}
                </span>
              )}
              {job.verification_status === "verified" && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1C8B3A] dark:text-[#30D158]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  SHA-256 Verified
                </span>
              )}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
              <span>{job.phase_detail || job.job_type}</span>
              {job.destination_path && (
                <>
                  <span>•</span>
                  <span className="font-mono">{job.destination_path}</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right Speed / Bytes / Controls */}
        <div className="flex items-center gap-4">
          <div className="text-right tabular-nums">
            <div className="font-semibold text-[#111113] dark:text-white">
              {formatBytes(job.transferred_bytes)} / {formatBytes(job.total_bytes)}{" "}
              <span className="text-[#8E8E93]">({job.progress_percent}%)</span>
            </div>
            <div className="text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
              {isRunning && !isResumable && job.speed_bps > 0
                ? `${formatSpeed(job.speed_bps)} • ETA ${formatEta(job.eta_seconds)}`
                : isResumable || hasNoRecentProgress
                ? job.last_measured_speed_bps
                  ? `Paused • Last ${formatSpeed(job.last_measured_speed_bps)}`
                  : "Awaiting byte progress"
                : job.average_speed_bps && job.average_speed_bps > 0
                ? `Avg ${formatSpeed(job.average_speed_bps)}`
                : formatRelativeDate(job.updated_at)}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {isRunning && !isResumable && job.job_type === "upload" && (
              <CapsuleButton type="button" variant="secondary" onClick={onPause} className="px-2.5 py-1.5" title="Pause">
                <Pause className="h-3.5 w-3.5" />
              </CapsuleButton>
            )}
            {(isResumable || hasNoRecentProgress) && job.status !== "completed" && (
              <CapsuleButton type="button" variant="primary" onClick={onResume} className="px-2.5 py-1.5" title="Resume">
                <Play className="h-3.5 w-3.5" />
                Resume
              </CapsuleButton>
            )}
            {(isRunning || isResumable) && job.status !== "completed" && (
              <CapsuleButton
                type="button"
                variant="secondary"
                onClick={onCancel}
                className="px-2.5 py-1.5 text-[#FF453A] hover:bg-[#FF453A]/10"
              >
                <XCircle className="h-3.5 w-3.5" />
                Cancel
              </CapsuleButton>
            )}
            {!isRunning && (
              <button
                type="button"
                onClick={onDeleteRecord}
                title="Remove from history view"
                className="rounded-full p-2 text-[#8E8E93] transition hover:bg-[#FF453A]/[0.12] hover:text-[#FF453A]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="mt-3 space-y-1">
        <div className="relative h-2 w-full overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/[0.1]">
          <div
            className="absolute inset-y-0 left-0 bg-[#0A84FF]/35 transition-all duration-300"
            style={{ width: `${Math.min(100, job.progress_percent || 0)}%` }}
          />
          <div
            className={`absolute inset-y-0 left-0 rounded-full transition-all duration-300 ${
              job.status === "completed"
                ? "bg-[#30D158]"
                : job.status === "failed"
                ? "bg-[#FF453A]"
                : isResumable || hasNoRecentProgress
                ? "bg-[#FF9F0A]"
                : "bg-[#0A84FF]"
            }`}
            style={{
              width: `${Math.min(
                100,
                job.job_type === "download"
                  ? job.progress_percent
                  : job.provider_progress_percent ?? job.progress_percent
              )}%`,
            }}
          />
        </div>
        {(job.failure_reason || job.stall_reason) && (
          <div className="flex items-center gap-1.5 pt-1 text-[11px] font-medium text-[#B36B00] dark:text-[#FF9F0A]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{job.failure_reason || job.stall_reason}</span>
          </div>
        )}
      </div>

      {expanded && (
        <div className="mt-3 grid grid-cols-1 gap-3 rounded-[18px] border border-black/[0.06] bg-black/[0.025] p-3.5 font-mono text-[11px] sm:grid-cols-3 dark:border-white/[0.08] dark:bg-white/[0.04]">
          <div>
            <div className="font-sans text-[10px] font-semibold uppercase text-[#8E8E93]">Transfer Job ID</div>
            <div className="break-all text-[#111113] dark:text-[#E5E5EA]">{job.id}</div>
          </div>
          <div>
            <div className="font-sans text-[10px] font-semibold uppercase text-[#8E8E93]">Byte Accounting</div>
            <div className="tabular-nums text-[#111113] dark:text-[#E5E5EA]">
              Received: {formatBytes(job.received_bytes ?? job.transferred_bytes)} | Confirmed:{" "}
              {formatBytes(job.provider_confirmed_bytes ?? job.transferred_bytes)}
            </div>
          </div>
          <div>
            <div className="font-sans text-[10px] font-semibold uppercase text-[#8E8E93]">Destination Account</div>
            <div className="text-[#111113] dark:text-[#E5E5EA]">
              {job.provider_account_email || "Pooled Allocation"} • Retries: {job.retry_count}
            </div>
          </div>
          <div className="sm:col-span-3">
            <div className="font-sans text-[10px] font-semibold uppercase text-[#8E8E93]">Verified SHA-256</div>
            <div className="break-all text-[#111113] dark:text-[#E5E5EA]">
              {job.verified_sha256 || job.expected_sha256 || "Verified on completion"}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
