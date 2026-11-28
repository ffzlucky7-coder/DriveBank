"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { DriveBankClient } from "@drivebank/sdk";
import type { MuseActivityResponse } from "@drivebank/shared";
import { formatBytes, formatRelativeDate, formatSpeed, formatTransferPhaseLabel } from "@/lib/format";
import { useTransferStore } from "./TransferStoreProvider";

type ActivityClearScope = "all_finished" | "connector" | "selected" | "date_range";

export function MuseActivityView({
  client,
  onOpenFolderPath,
  retentionDays = 30,
  onSaveRetentionDays,
  onBanner,
}: {
  client: DriveBankClient;
  onOpenFolderPath: (p: string) => void;
  retentionDays?: number;
  onSaveRetentionDays?: (days: number) => Promise<void>;
  onBanner?: (kind: "info" | "error" | "success", text: string) => void;
}) {
  const { musePulseCount, activeTransfers, aggregateUploadBps, aggregateDownloadBps } = useTransferStore();
  const [activity, setActivity] = useState<MuseActivityResponse | null>(null);
  const [selectedConnectorId, setSelectedConnectorId] = useState<string>("");
  const [selectedEventIds, setSelectedEventIds] = useState<Set<string>>(new Set());

  // Liquid Glass Clear Muse Activity Modal (Section 06)
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearScope, setClearScope] = useState<ActivityClearScope>("all_finished");
  const [clearConnTarget, setClearConnTarget] = useState<string>("");
  const [afterDate, setAfterDate] = useState<string>("");
  const [beforeDate, setBeforeDate] = useState<string>("");
  const [includeTransfers, setIncludeTransfers] = useState<boolean>(true);
  const [retentionInput, setRetentionInput] = useState<number>(retentionDays);
  const [clearing, setClearing] = useState<boolean>(false);

  const loadActivity = useCallback(
    async (retryOnErr = true) => {
      try {
        const res = await client.getMuseActivity(selectedConnectorId || undefined);
        setActivity(res);
      } catch {
        if (retryOnErr) {
          setTimeout(() => void loadActivity(false), 900);
        }
      }
    },
    [client, selectedConnectorId]
  );

  useEffect(() => {
    void loadActivity();
  }, [loadActivity, musePulseCount, activeTransfers.length]);

  const museActiveJobs = activeTransfers.filter((t) => Boolean(t.connector_id));
  const operations = activity?.recent_operations || [];

  const openClearModal = () => {
    if (selectedEventIds.size > 0) {
      setClearScope("selected");
    } else if (selectedConnectorId) {
      setClearScope("connector");
      setClearConnTarget(selectedConnectorId);
    } else {
      setClearScope("all_finished");
    }
    setRetentionInput(retentionDays);
    setClearModalOpen(true);
  };

  const handleConfirmClearActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    setClearing(true);
    try {
      const res = await client.clearMuseActivityAdvanced({
        connector_id: clearScope === "connector" ? clearConnTarget || null : null,
        event_ids: clearScope === "selected" ? Array.from(selectedEventIds) : undefined,
        after: clearScope === "date_range" && afterDate ? new Date(`${afterDate}T00:00:00Z`).toISOString() : null,
        before: clearScope === "date_range" && beforeDate ? new Date(`${beforeDate}T23:59:59Z`).toISOString() : null,
        include_transfers: clearScope === "selected" ? false : includeTransfers,
      });

      if (onSaveRetentionDays && retentionInput !== retentionDays) {
        await onSaveRetentionDays(retentionInput);
      } else if (retentionInput !== retentionDays) {
        await client.updateSettings({ muse_activity_retention_days: retentionInput }).catch(() => {});
      }

      setSelectedEventIds(new Set());
      setClearModalOpen(false);
      await loadActivity();
      onBanner?.(
        "success",
        `Cleared ${res.cleared_operations} activity event(s)${
          res.cleared_transfers ? ` and ${res.cleared_transfers} finished transfer(s)` : ""
        }.`
      );
    } catch (err) {
      onBanner?.("error", err instanceof Error ? err.message : "Failed to clear Muse activity");
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header Toolbar */}
      <div className="db-glass-card flex flex-wrap items-center justify-between gap-4 rounded-3xl p-6">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-glacier-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-glacier-600 dark:text-glacier-300">
            <Sparkles className="h-3 w-3" />
            AI & Muse Workspace Activity
          </div>
          <h1 className="db-title-page mt-1.5">Muse & Agent Activity</h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Live visibility into connected Muse workspaces, authenticated AI agents, authorized folder uploads, and MCP tool operations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-4 rounded-2xl border border-slate-200/85 bg-crystal/85 px-4 py-2 tabular-nums text-xs dark:border-slate-800 dark:bg-night-900/75">
            <span className="inline-flex items-center gap-1 font-semibold">
              <ArrowUp className="h-3.5 w-3.5 text-glacier-500" />
              {formatSpeed(Math.max(activity?.aggregate_upload_speed_bps ?? 0, aggregateUploadBps))}
            </span>
            <span className="inline-flex items-center gap-1 font-semibold">
              <ArrowDown className="h-3.5 w-3.5 text-emerald-500" />
              {formatSpeed(Math.max(activity?.aggregate_download_speed_bps ?? 0, aggregateDownloadBps))}
            </span>
          </div>

          <select
            aria-label="Filter Muse connector"
            value={selectedConnectorId}
            onChange={(e) => setSelectedConnectorId(e.target.value)}
            className="db-input"
          >
            <option value="">All Connectors</option>
            {(activity?.connectors || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.workspace_slug})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={openClearModal}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/95 bg-white/95 px-3.5 py-2 text-xs font-semibold text-ink shadow-xs transition hover:border-red-200 hover:bg-red-50/70 hover:text-red-600 dark:border-slate-700 dark:bg-night-800 dark:text-slate-100 dark:hover:border-red-900/50 dark:hover:bg-red-950/40 dark:hover:text-red-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {selectedEventIds.size > 0 ? `Clear Selected (${selectedEventIds.size})` : "Clear Activity"}
          </button>

          <button type="button" onClick={() => void loadActivity()} className="db-btn-secondary py-2">
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Connector Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {(activity?.connectors || []).map((conn) => (
          <div key={conn.id} className="db-glass-card rounded-3xl p-5 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-ink dark:text-white">{conn.name}</div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                  Workspace: {conn.workspace_slug} • {conn.slug}
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  conn.connection_state === "live"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-slate-200/80 text-slate-600 dark:bg-night-700 dark:text-slate-300"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    conn.connection_state === "live" ? "bg-emerald-500" : "bg-slate-400"
                  }`}
                />
                {conn.connection_state === "live" ? "Live Active" : "Standby"}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-crystal/80 p-3.5 tabular-nums dark:bg-night-900/75">
              <div>
                <div className="text-[10px] text-slate-400">Transferred</div>
                <div className="mt-0.5 font-bold text-ink dark:text-white">
                  {formatBytes(conn.bytes_transferred_total)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Active Streams</div>
                <div className="mt-0.5 font-bold text-ink dark:text-white">{conn.active_transfers_count}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Last Activity</div>
                <div className="mt-0.5 font-semibold text-ink dark:text-white">
                  {formatRelativeDate(conn.last_activity_at)}
                </div>
              </div>
            </div>

            {conn.projects.length > 0 && (
              <div className="mt-3.5 flex flex-wrap gap-2">
                {conn.projects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpenFolderPath(`/DriveBank/Projects/${conn.workspace_slug}/${p.name}`)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/85 bg-white/85 px-3 py-1.5 text-[11px] font-semibold text-glacier-600 hover:border-glacier-500/45 dark:border-slate-700 dark:bg-night-800 dark:text-glacier-300"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    {p.name} ({p.file_count} files • {formatBytes(p.total_bytes)})
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Live Transfers + Chronological MCP Operation Feed */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="db-glass-card rounded-3xl p-5">
          <h4 className="mb-3 font-display text-base font-bold text-ink dark:text-white">
            Agent Transfers ({museActiveJobs.length} live)
          </h4>
          <div className="space-y-2.5">
            {(museActiveJobs.length > 0 ? museActiveJobs : activity?.recent_transfers || []).slice(0, 8).map((t) => (
              <div
                key={t.id}
                className="rounded-2xl border border-slate-200/75 bg-crystal/75 p-3.5 text-xs dark:border-slate-800 dark:bg-night-900/65"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-bold text-ink dark:text-white">{t.filename}</span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-glacier-600 dark:text-glacier-300">
                    {t.verification_status === "verified" && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                    {formatTransferPhaseLabel(t.phase || t.status)}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className={`h-full ${t.status === "completed" ? "bg-emerald-500" : "bg-glacier-500"}`}
                    style={{ width: `${Math.min(100, t.progress_percent || 0)}%` }}
                  />
                </div>
                <div className="mt-1.5 flex justify-between tabular-nums text-[11px] text-slate-500">
                  <span>
                    {formatBytes(t.transferred_bytes)} / {formatBytes(t.total_bytes)}
                  </span>
                  <span>
                    {!t.is_stalled && t.speed_bps > 0 ? formatSpeed(t.speed_bps) : formatRelativeDate(t.updated_at)}
                  </span>
                </div>
              </div>
            ))}
            {!activity?.recent_transfers?.length && museActiveJobs.length === 0 && (
              <div className="py-8 text-center text-xs text-slate-400">
                No agent transfers in visible history.
              </div>
            )}
          </div>
        </div>

        <div className="db-glass-card rounded-3xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="font-display text-base font-bold text-ink dark:text-white">
              Agent & MCP Activity Feed
            </h4>
            {operations.length > 0 && (
              <span className="text-[11px] text-slate-400">{operations.length} visible</span>
            )}
          </div>

          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {operations.map((op) => {
              const checked = selectedEventIds.has(op.id);
              return (
                <div
                  key={op.id}
                  className="flex items-start justify-between gap-3 rounded-2xl border border-slate-200/75 bg-crystal/75 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-night-900/65"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = new Set(selectedEventIds);
                        if (checked) next.delete(op.id);
                        else next.add(op.id);
                        setSelectedEventIds(next);
                      }}
                      aria-label={`Select event ${op.action}`}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-glacier-500"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-ink dark:text-white">
                        <Activity className="h-3.5 w-3.5 text-glacier-500" />
                        <span>{op.action}</span>
                        <span className="text-[11px] font-normal text-slate-500">by {op.actor_label}</span>
                        {op.workspace_slug && (
                          <span className="rounded bg-white/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-night-800 dark:text-slate-300">
                            {op.workspace_slug}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                        {JSON.stringify(op.details)}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 tabular-nums text-[10px] text-slate-400">
                    {formatRelativeDate(op.created_at)}
                  </span>
                </div>
              );
            })}
            {!operations.length && (
              <div className="py-8 text-center text-xs text-slate-400">
                Visible activity feed is clear. New MCP & SDK calls appear here in real time.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Liquid Glass Clear Muse Activity Dialog (Section 06) */}
      {clearModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm"
          onClick={() => setClearModalOpen(false)}
        >
          <form
            onSubmit={handleConfirmClearActivity}
            onClick={(e) => e.stopPropagation()}
            className="db-glass-panel db-animate-modal w-full max-w-md rounded-3xl p-6 text-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-extrabold text-ink dark:text-white">
                  Clear Muse & agent activity?
                </h3>
                <p className="mt-1 text-slate-500 dark:text-slate-400">
                  Removes finished events from this activity feed across web and desktop sessions. Active connectors, credentials, folder grants, cloud files, manifests, and security audit logs remain untouched.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setClearModalOpen(false)}
                className="rounded-xl p-1 text-slate-400 hover:bg-crystal hover:text-ink dark:hover:bg-night-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Activity Scope
                </label>
                <select
                  value={clearScope}
                  onChange={(e) => setClearScope(e.target.value as ActivityClearScope)}
                  className="db-input w-full"
                >
                  <option value="all_finished">All visible finished activity</option>
                  <option value="connector">Activity for a selected connector</option>
                  {selectedEventIds.size > 0 && (
                    <option value="selected">Selected activity events ({selectedEventIds.size})</option>
                  )}
                  <option value="date_range">Activity within a date range</option>
                </select>
              </div>

              {clearScope === "connector" && (
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-500">Connector</label>
                  <select
                    value={clearConnTarget}
                    onChange={(e) => setClearConnTarget(e.target.value)}
                    className="db-input w-full"
                    required
                  >
                    <option value="">Select connector…</option>
                    {(activity?.connectors || []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.workspace_slug})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {clearScope === "date_range" && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-500">From Date</label>
                    <input
                      type="date"
                      value={afterDate}
                      onChange={(e) => setAfterDate(e.target.value)}
                      className="db-input w-full"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-500">Through Date</label>
                    <input
                      type="date"
                      value={beforeDate}
                      onChange={(e) => setBeforeDate(e.target.value)}
                      className="db-input w-full"
                    />
                  </div>
                </div>
              )}

              {clearScope !== "selected" && (
                <label className="flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-crystal/65 px-3 py-2.5 dark:border-slate-800 dark:bg-night-900/60">
                  <input
                    type="checkbox"
                    checked={includeTransfers}
                    onChange={(e) => setIncludeTransfers(e.target.checked)}
                    className="h-4 w-4 rounded text-glacier-500"
                  />
                  <span className="text-slate-600 dark:text-slate-300">
                    Also clear finished agent transfers from this feed
                  </span>
                </label>
              )}

              <div className="flex items-center justify-between rounded-2xl border border-slate-200/80 bg-crystal/65 px-3 py-2.5 dark:border-slate-800 dark:bg-night-900/60">
                <span className="text-slate-600 dark:text-slate-300">Auto-retention preference</span>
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

              <div className="flex items-center gap-2 text-[11px] text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>Security Center hash-chained audit logs remain 100% preserved.</span>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setClearModalOpen(false)} className="db-btn-secondary">
                Cancel
              </button>
              <button
                type="submit"
                disabled={clearing}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm transition hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {clearing ? "Clearing…" : "Clear activity"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
