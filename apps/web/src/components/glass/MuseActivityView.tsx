"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { DriveBankClient } from "@drivebank/sdk";
import type { MuseActivityResponse } from "@drivebank/shared";
import {
  AppleFolderEmblem,
  CapsuleButton,
  CapsuleProgress,
  GlassCheckbox,
  GlassModal,
} from "@/components/apple/LiquidPrimitives";
import {
  cleanupConnectorsSmart,
  deleteConnectorSmart,
  formatBytes,
  formatRelativeDate,
  formatSpeed,
  formatTransferPhaseLabel,
  isTempProbeConnectorName,
  loadHiddenConnectorIds,
} from "@/lib/format";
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

  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearScope, setClearScope] = useState<ActivityClearScope>("all_finished");
  const [clearConnTarget, setClearConnTarget] = useState<string>("");
  const [afterDate, setAfterDate] = useState<string>("");
  const [beforeDate, setBeforeDate] = useState<string>("");
  const [includeTransfers, setIncludeTransfers] = useState<boolean>(true);
  const [retentionInput, setRetentionInput] = useState<number>(retentionDays);
  const [clearing, setClearing] = useState<boolean>(false);
  const [hiddenConnectorIds, setHiddenConnectorIds] = useState<Set<string>>(() => loadHiddenConnectorIds());
  const [confirmConnAction, setConfirmConnAction] = useState<
    | { kind: "single"; id: string; name: string }
    | { kind: "cleanup" }
    | null
  >(null);
  const [connBusy, setConnBusy] = useState<boolean>(false);

  useEffect(() => {
    const syncHidden = () => setHiddenConnectorIds(loadHiddenConnectorIds());
    window.addEventListener("drivebank:hidden-connectors-changed", syncHidden);
    return () => window.removeEventListener("drivebank:hidden-connectors-changed", syncHidden);
  }, []);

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
  const visibleConnectors = (activity?.connectors || []).filter((c) => !hiddenConnectorIds.has(c.id));
  const tempProbeConnectors = visibleConnectors.filter((c) => isTempProbeConnectorName(c.name));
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
      {/* Floating Apple Large Title Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#BF5AF2]/[0.12] px-2.5 py-0.5 text-[11px] font-semibold text-[#9B3CD4] dark:text-[#D17BFA]">
            <Sparkles className="h-3 w-3" />
            AI &amp; Muse Workspace Activity
          </div>
          <h1 className="db-title-page mt-1.5">Muse &amp; Agent Activity</h1>
          <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            Live visibility into connected Muse workspaces, authenticated AI agents, authorized folder uploads, and MCP tool operations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-4 rounded-full border border-black/[0.08] bg-white/60 px-4 py-1.5 tabular-nums text-xs backdrop-blur-md dark:border-white/[0.12] dark:bg-white/[0.06]">
            <span className="inline-flex items-center gap-1 font-semibold">
              <ArrowUp className="h-3.5 w-3.5 text-[#0A84FF]" />
              {formatSpeed(Math.max(activity?.aggregate_upload_speed_bps ?? 0, aggregateUploadBps))}
            </span>
            <span className="inline-flex items-center gap-1 font-semibold">
              <ArrowDown className="h-3.5 w-3.5 text-[#30D158]" />
              {formatSpeed(Math.max(activity?.aggregate_download_speed_bps ?? 0, aggregateDownloadBps))}
            </span>
          </div>

          <select
            aria-label="Filter Muse connector"
            value={selectedConnectorId}
            onChange={(e) => setSelectedConnectorId(e.target.value)}
            className="db-input rounded-full px-3 py-1.5"
          >
            <option value="">All Connectors</option>
            {visibleConnectors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.workspace_slug})
              </option>
            ))}
          </select>

          {tempProbeConnectors.length > 0 && (
            <CapsuleButton
              type="button"
              variant="secondary"
              onClick={() => setConfirmConnAction({ kind: "cleanup" })}
              className="text-[#FF453A] hover:bg-[#FF453A]/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clean Temp Probes ({tempProbeConnectors.length})
            </CapsuleButton>
          )}

          <CapsuleButton
            type="button"
            variant="secondary"
            onClick={openClearModal}
            className="hover:text-[#FF453A]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {selectedEventIds.size > 0 ? `Clear Selected (${selectedEventIds.size})` : "Clear Activity"}
          </CapsuleButton>

          <CapsuleButton type="button" variant="secondary" onClick={() => void loadActivity()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </CapsuleButton>
        </div>
      </div>

      {/* Connector Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {visibleConnectors.map((conn) => (
          <div key={conn.id} className="db-glass-card rounded-[26px] p-5 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-display text-sm font-bold text-[#111113] dark:text-white">{conn.name}</div>
                <div className="mt-0.5 font-mono text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                  Workspace: {conn.workspace_slug} • {conn.slug}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    conn.connection_state === "live"
                      ? "bg-[#30D158]/15 text-[#1C8B3A] dark:text-[#30D158]"
                      : "bg-black/[0.06] text-[#545458] dark:bg-white/[0.09] dark:text-[#AEAEB2]"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      conn.connection_state === "live" ? "bg-[#30D158]" : "bg-[#8E8E93]"
                    }`}
                  />
                  {conn.connection_state === "live" ? "Live Active" : "Standby"}
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmConnAction({ kind: "single", id: conn.id, name: conn.name })}
                  title={`Delete ${conn.name}`}
                  aria-label={`Delete ${conn.name}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#8E8E93] transition hover:bg-[#FF453A]/[0.12] hover:text-[#FF453A]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-[18px] border border-black/[0.06] bg-black/[0.025] p-3.5 tabular-nums dark:border-white/[0.08] dark:bg-white/[0.04]">
              <div>
                <div className="text-[10px] text-[#8E8E93]">Transferred</div>
                <div className="mt-0.5 font-bold text-[#111113] dark:text-white">
                  {formatBytes(conn.bytes_transferred_total)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#8E8E93]">Active Streams</div>
                <div className="mt-0.5 font-bold text-[#111113] dark:text-white">{conn.active_transfers_count}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#8E8E93]">Last Activity</div>
                <div className="mt-0.5 font-semibold text-[#111113] dark:text-white">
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
                    className="inline-flex items-center gap-2 rounded-full border border-black/[0.08] bg-black/[0.03] px-3 py-1.5 text-[11px] font-semibold text-[#0A84FF] transition hover:border-[#0A84FF]/45 hover:bg-[#0A84FF]/10 dark:border-white/[0.1] dark:bg-white/[0.05]"
                  >
                    <AppleFolderEmblem size="sm" variant="system" className="!h-3.5 !w-4" />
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
        <div className="db-glass-card rounded-[28px] p-5">
          <h4 className="mb-3 font-display text-base font-bold text-[#111113] dark:text-white">
            Agent Transfers ({museActiveJobs.length} live)
          </h4>
          <div className="space-y-2.5">
            {(museActiveJobs.length > 0 ? museActiveJobs : activity?.recent_transfers || []).slice(0, 8).map((t) => (
              <div
                key={t.id}
                className="rounded-[18px] border border-black/[0.06] bg-black/[0.025] p-3.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.04]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-[#111113] dark:text-white">{t.filename}</span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0A84FF]">
                    {t.verification_status === "verified" && <CheckCircle2 className="h-3.5 w-3.5 text-[#30D158]" />}
                    {formatTransferPhaseLabel(t.phase || t.status)}
                  </span>
                </div>
                <CapsuleProgress
                  className="mt-2"
                  percent={t.progress_percent || 0}
                  tone={t.status === "completed" ? "green" : "blue"}
                />
                <div className="mt-1.5 flex justify-between tabular-nums text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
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
              <div className="py-8 text-center text-xs text-[#8E8E93]">
                No agent transfers in visible history.
              </div>
            )}
          </div>
        </div>

        <div className="db-glass-card rounded-[28px] p-5">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="font-display text-base font-bold text-[#111113] dark:text-white">
              Agent &amp; MCP Activity Feed
            </h4>
            {operations.length > 0 && (
              <span className="text-[11px] text-[#8E8E93]">{operations.length} visible</span>
            )}
          </div>

          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {operations.map((op) => {
              const checked = selectedEventIds.has(op.id);
              return (
                <div
                  key={op.id}
                  className="flex items-start justify-between gap-3 rounded-[18px] border border-black/[0.06] bg-black/[0.025] px-3.5 py-2.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.04]"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <div className="pt-0.5">
                      <GlassCheckbox
                        checked={checked}
                        onChange={(nextVal) => {
                          const next = new Set(selectedEventIds);
                          if (nextVal) next.add(op.id);
                          else next.delete(op.id);
                          setSelectedEventIds(next);
                        }}
                        ariaLabel={`Select event ${op.action}`}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#111113] dark:text-white">
                        <Activity className="h-3.5 w-3.5 text-[#0A84FF]" />
                        <span>{op.action}</span>
                        <span className="text-[11px] font-normal text-[#6E6E73] dark:text-[#8E8E93]">by {op.actor_label}</span>
                        {op.workspace_slug && (
                          <span className="rounded-full bg-black/[0.06] px-2 py-0.5 font-mono text-[10px] text-[#545458] dark:bg-white/[0.1] dark:text-[#D1D1D6]">
                            {op.workspace_slug}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                        {JSON.stringify(op.details)}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 tabular-nums text-[10px] text-[#8E8E93]">
                    {formatRelativeDate(op.created_at)}
                  </span>
                </div>
              );
            })}
            {!operations.length && (
              <div className="py-8 text-center text-xs text-[#8E8E93]">
                Visible activity feed is clear. New MCP &amp; SDK calls appear here in real time.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Liquid Glass Clear Muse Activity Dialog */}
      <GlassModal open={clearModalOpen} onClose={() => setClearModalOpen(false)} maxWidthClass="max-w-md">
        <form onSubmit={handleConfirmClearActivity} className="text-xs">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-bold text-[#111113] dark:text-white">
                Clear Muse &amp; agent activity?
              </h3>
              <p className="mt-1 text-[#6E6E73] dark:text-[#8E8E93]">
                Removes finished events from this activity feed across web and desktop sessions. Active connectors, credentials, folder grants, cloud files, manifests, and security audit logs remain untouched.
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
                <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Connector</label>
                <select
                  value={clearConnTarget}
                  onChange={(e) => setClearConnTarget(e.target.value)}
                  className="db-input w-full"
                  required
                >
                  <option value="">Select connector…</option>
                  {visibleConnectors.map((c) => (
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
                  <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">From Date</label>
                  <input
                    type="date"
                    value={afterDate}
                    onChange={(e) => setAfterDate(e.target.value)}
                    className="db-input w-full"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Through Date</label>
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
              <label className="flex items-center gap-2.5 rounded-[18px] border border-black/[0.06] bg-black/[0.025] px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
                <GlassCheckbox checked={includeTransfers} onChange={setIncludeTransfers} />
                <span className="text-[#545458] dark:text-[#D1D1D6]">
                  Also clear finished agent transfers from this feed
                </span>
              </label>
            )}

            <div className="flex items-center justify-between rounded-[18px] border border-black/[0.06] bg-black/[0.025] px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
              <span className="text-[#545458] dark:text-[#D1D1D6]">Auto-retention preference</span>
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
              <span>Security Center hash-chained audit logs remain 100% preserved.</span>
            </div>
          </div>

          <div className="mt-5 flex justify-end gap-2">
            <CapsuleButton type="button" variant="secondary" onClick={() => setClearModalOpen(false)}>
              Cancel
            </CapsuleButton>
            <CapsuleButton type="submit" variant="destructive" disabled={clearing}>
              <Trash2 className="h-3.5 w-3.5" />
              {clearing ? "Clearing…" : "Clear activity"}
            </CapsuleButton>
          </div>
        </form>
      </GlassModal>

      <GlassModal
        open={Boolean(confirmConnAction)}
        onClose={() => !connBusy && setConfirmConnAction(null)}
        maxWidthClass="max-w-md"
      >
        {confirmConnAction && (
          <div className="space-y-4 text-xs">
            <h3 className="font-display text-lg font-bold text-[#111113] dark:text-white">
              {confirmConnAction.kind === "cleanup"
                ? "Clean Up Revoked & Temp Probes?"
                : `Delete '${confirmConnAction.name}'?`}
            </h3>
            <p className="leading-relaxed text-[#6E6E73] dark:text-[#8E8E93]">
              {confirmConnAction.kind === "cleanup"
                ? `This will permanently revoke and remove ${tempProbeConnectors.length} temporary probe / revoked agent connector(s) from your workspace.`
                : "This immediately revokes all scoped credentials for this connector and removes it from Agent Activity and Agent Connectors."}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <CapsuleButton
                type="button"
                variant="secondary"
                disabled={connBusy}
                onClick={() => setConfirmConnAction(null)}
              >
                Cancel
              </CapsuleButton>
              <CapsuleButton
                type="button"
                variant="destructive"
                disabled={connBusy}
                onClick={async () => {
                  setConnBusy(true);
                  try {
                    if (confirmConnAction.kind === "cleanup") {
                      const res = await cleanupConnectorsSmart(client, visibleConnectors);
                      onBanner?.(
                        "success",
                        res.fallback
                          ? `Revoked & cleared ${res.count} temp/revoked connector(s) from workspace view.`
                          : `Permanently removed ${res.count} temp/revoked connector(s).`
                      );
                    } else {
                      const res = await deleteConnectorSmart(client, confirmConnAction.id);
                      if (selectedConnectorId === confirmConnAction.id) {
                        setSelectedConnectorId("");
                      }
                      onBanner?.(
                        "success",
                        res.mode === "deleted"
                          ? `Deleted connector '${confirmConnAction.name}'.`
                          : `Revoked & removed '${confirmConnAction.name}' from workspace view.`
                      );
                    }
                    setConfirmConnAction(null);
                    await loadActivity();
                  } catch (err) {
                    onBanner?.("error", err instanceof Error ? err.message : "Failed to remove connector");
                  } finally {
                    setConnBusy(false);
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {connBusy
                  ? "Removing…"
                  : confirmConnAction.kind === "cleanup"
                  ? "Clean Up Now"
                  : "Delete Connector"}
              </CapsuleButton>
            </div>
          </div>
        )}
      </GlassModal>
    </div>
  );
}
