"use client";

import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Film,
  FolderOpen,
  Layers,
  PackageCheck,
  Sparkles,
} from "lucide-react";
import type { GoogleAccountDTO, MuseActivityResponse, StorageSummary } from "@drivebank/shared";
import {
  AppleFolderEmblem,
  AppleSprings,
  CapsuleButton,
  CapsuleProgress,
  IconTile,
} from "@/components/apple/LiquidPrimitives";
import {
  formatBytes,
  formatRelativeDate,
  formatSpeed,
  loadHiddenConnectorIds,
} from "@/lib/format";
import { useTransferStore } from "./TransferStoreProvider";

interface OverviewProps {
  summary:
    | (StorageSummary & {
        project_distribution?: Array<{
          id: string;
          name: string;
          workspace_slug: string;
          total_bytes: number;
          file_count: number;
        }>;
      })
    | null;
  accounts: GoogleAccountDTO[];
  museActivity: MuseActivityResponse | null;
  onNavigateModule: (mod: string) => void;
  onOpenFolderPath: (virtualPath: string) => void;
}

const QUICK_SPACES = [
  { label: "All Connected Drives", path: "/DriveBank/All Drives", subtitle: "Browse & share existing Drive folders", icon: Cloud, tone: "cyan" as const },
  { label: "Muse & AI Projects", path: "/DriveBank/Projects", subtitle: "Persistent agent workspaces", icon: Sparkles, tone: "purple" as const },
  { label: "Deliverables & Exports", path: "/DriveBank/Exports", subtitle: "Packaged archives & masters", icon: PackageCheck, tone: "blue" as const },
  { label: "Media & Renders", path: "/DriveBank/Video Renders", subtitle: "High-bitrate video & assets", icon: Film, tone: "orange" as const },
];

export function OverviewView({
  summary,
  accounts,
  museActivity,
  onNavigateModule,
  onOpenFolderPath,
}: OverviewProps) {
  const { activeTransfers, aggregateUploadBps, aggregateDownloadBps, streamConnected } = useTransferStore();

  const totalBytes = summary?.verified_aggregate_bytes ?? 0;
  const usedBytes = summary?.used_bytes ?? 0;
  const availableBytes = summary?.available_bytes ?? 0;
  const pendingReserved = summary?.pending_upload_reservations_bytes ?? 0;

  const usedRatio = totalBytes > 0 ? Math.min(1, usedBytes / totalBytes) : 0;
  const reservedRatio = totalBytes > 0 ? Math.min(1 - usedRatio, pendingReserved / totalBytes) : 0;
  const usedPctDisplay =
    totalBytes > 0 ? ((usedBytes / totalBytes) * 100).toFixed(usedBytes > 0 && usedRatio < 0.01 ? 2 : 1) : "0.0";

  const radius = 66;
  const circ = 2 * Math.PI * radius;
  const usedArc = Math.max(usedBytes > 0 ? 5 : 0, usedRatio * circ);
  const reservedArc = reservedRatio * circ;

  const degradedAccounts = accounts.filter((a) => a.status !== "healthy" || a.oauth_status !== "authorized");
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => loadHiddenConnectorIds());
  useEffect(() => {
    const syncHidden = () => setHiddenIds(loadHiddenConnectorIds());
    window.addEventListener("drivebank:hidden-connectors-changed", syncHidden);
    return () => window.removeEventListener("drivebank:hidden-connectors-changed", syncHidden);
  }, []);
  const visibleConnectors = (museActivity?.connectors || []).filter((c) => !hiddenIds.has(c.id));
  const primaryConnector = visibleConnectors[0] ?? null;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Headline */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="db-title-page">Workspace Overview</h1>
          <p className="mt-1 text-sm text-[#6E6E73] dark:text-[#8E8E93]">
            All your drives. One intelligent workspace.
          </p>
        </div>

        <CapsuleButton
          type="button"
          variant="primary"
          onClick={() => onNavigateModule("explorer")}
          className="px-4 py-2.5"
        >
          <FolderOpen className="h-4 w-4" />
          Open File Explorer
        </CapsuleButton>
      </div>

      {degradedAccounts.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 px-5 py-3.5 text-xs text-[#8A5300] dark:text-[#FFD48A]">
          <div className="flex items-center gap-3">
            <IconTile tone="orange" size="sm">
              <AlertTriangle className="h-3.5 w-3.5" />
            </IconTile>
            <span>
              <strong>{degradedAccounts.length} Google Drive account(s)</strong> need reauthorization ({degradedAccounts.map((d) => d.email).join(", ")}).
            </span>
          </div>
          <CapsuleButton
            type="button"
            variant="primary"
            onClick={() => onNavigateModule("accounts")}
            className="px-3.5 py-1.5 text-xs"
          >
            Review Drives
          </CapsuleButton>
        </div>
      )}

      {/* Hero Row: Storage Crystal + AI Workspace Card */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="db-glass-card rounded-[28px] p-6 sm:p-7 xl:col-span-7">
          <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
            <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
              <div className="relative flex h-40 w-40 shrink-0 items-center justify-center">
                <svg className="h-40 w-40 -rotate-90" viewBox="0 0 164 164">
                  <circle
                    cx="82"
                    cy="82"
                    r={radius}
                    fill="none"
                    stroke="currentColor"
                    className="text-black/[0.07] dark:text-white/[0.09]"
                    strokeWidth="13"
                  />
                  {reservedArc > 0 && (
                    <circle
                      cx="82"
                      cy="82"
                      r={radius}
                      fill="none"
                      stroke="#FF9F0A"
                      strokeWidth="13"
                      strokeDasharray={`${usedArc + reservedArc} ${circ}`}
                      strokeLinecap="round"
                    />
                  )}
                  <circle
                    cx="82"
                    cy="82"
                    r={radius}
                    fill="none"
                    stroke="#0A84FF"
                    strokeWidth="13"
                    strokeDasharray={`${usedArc} ${circ}`}
                    strokeLinecap="round"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">Free</span>
                  <span className="font-display tabular-nums text-lg font-bold text-[#111113] dark:text-white">
                    {formatBytes(availableBytes)}
                  </span>
                  <span className="tabular-nums text-[11px] font-medium text-[#6E6E73] dark:text-[#8E8E93]">
                    {usedPctDisplay}% used
                  </span>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-[#0A84FF]/[0.12] px-2.5 py-0.5 text-[11px] font-semibold text-[#0A84FF]">
                    <Layers className="h-3 w-3" />
                    Unified Storage Pool
                  </div>
                  <div className="db-hero-metric mt-2">{formatBytes(totalBytes)}</div>
                  <p className="mt-1.5 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                    Verified across {summary?.healthy_accounts_count ?? 0} healthy Google Drive{" "}
                    {(summary?.healthy_accounts_count ?? 0) === 1 ? "account" : "accounts"}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 pt-1 text-xs">
                  <div>
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[#0A84FF]" />
                    <span className="text-[#6E6E73] dark:text-[#8E8E93]">Used: </span>
                    <strong className="tabular-nums font-semibold text-[#111113] dark:text-white">{formatBytes(usedBytes)}</strong>
                  </div>
                  <div>
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[#30D158]" />
                    <span className="text-[#6E6E73] dark:text-[#8E8E93]">Available: </span>
                    <strong className="tabular-nums font-semibold text-[#1C8B3A] dark:text-[#30D158]">
                      {formatBytes(availableBytes)}
                    </strong>
                  </div>
                  <div>
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[#FF9F0A]" />
                    <span className="text-[#6E6E73] dark:text-[#8E8E93]">Reserved: </span>
                    <strong className="tabular-nums font-semibold text-[#111113] dark:text-white">
                      {formatBytes(pendingReserved)}
                    </strong>
                  </div>
                  <div>
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[#8E8E93]" />
                    <span className="text-[#6E6E73] dark:text-[#8E8E93]">Indexed: </span>
                    <strong className="tabular-nums font-semibold text-[#111113] dark:text-white">
                      {summary?.total_indexed_files ?? 0} files
                    </strong>
                  </div>
                </div>
              </div>
            </div>

            {/* Live Transfer Inset Pill */}
            <div className="w-full rounded-[22px] border border-black/[0.06] bg-black/[0.03] p-4 sm:w-52 dark:border-white/[0.08] dark:bg-white/[0.04]">
              <div className="mb-2.5 flex items-center justify-between text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">
                <span>Live Activity</span>
                <span className={`inline-flex items-center gap-1 ${streamConnected ? "text-[#30D158]" : "text-[#FF9F0A]"}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${streamConnected ? "bg-[#30D158]" : "bg-[#FF9F0A]"}`} />
                  {streamConnected ? "Connected" : "Syncing"}
                </span>
              </div>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 text-[#545458] dark:text-[#D1D1D6]">
                    <ArrowUp className="h-3.5 w-3.5 text-[#0A84FF]" /> Upload
                  </span>
                  <span className="tabular-nums font-mono font-bold text-[#111113] dark:text-white">
                    {formatSpeed(aggregateUploadBps)}
                  </span>
                </div>
                <div className="border-t border-black/[0.06] pt-2.5 dark:border-white/[0.08]">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1 text-[#545458] dark:text-[#D1D1D6]">
                      <ArrowDown className="h-3.5 w-3.5 text-[#30D158]" /> Download
                    </span>
                    <span className="tabular-nums font-mono font-bold text-[#111113] dark:text-white">
                      {formatSpeed(aggregateDownloadBps)}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateModule("transfers")}
                  className="mt-1 flex w-full items-center justify-between rounded-full border border-black/[0.06] bg-white/85 px-3 py-1.5 text-[11px] font-semibold text-[#0A84FF] shadow-xs transition hover:bg-white dark:border-white/[0.08] dark:bg-[#2C2C2E] dark:hover:bg-[#3A3A3C]"
                >
                  <span>{activeTransfers.length} active transfer(s)</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* AI & Muse Integration Spotlight */}
        <div className="db-glass-card flex flex-col justify-between rounded-[28px] p-6 sm:p-7 xl:col-span-5">
          <div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#BF5AF2]/[0.12] px-2.5 py-0.5 text-[11px] font-semibold text-[#9B3CD4] dark:text-[#D17BFA]">
                <Sparkles className="h-3 w-3" />
                Muse &amp; AI Agent Hub
              </span>
              <button
                type="button"
                onClick={() => onNavigateModule("muse")}
                className="text-xs font-semibold text-[#0A84FF] hover:underline"
              >
                Activity Feed →
              </button>
            </div>

            {primaryConnector ? (
              <div className="mt-4 space-y-3.5">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-display text-lg font-bold text-[#111113] dark:text-white">
                      {primaryConnector.name}
                    </h3>
                    <p className="text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                      Workspace <span className="font-mono font-semibold">{primaryConnector.workspace_slug}</span>
                      {primaryConnector.current_project ? ` • ${primaryConnector.current_project}` : ""}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      primaryConnector.connection_state === "live"
                        ? "bg-[#30D158]/15 text-[#1C8B3A] dark:text-[#30D158]"
                        : "bg-black/[0.06] text-[#545458] dark:bg-white/[0.1] dark:text-[#D1D1D6]"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        primaryConnector.connection_state === "live" ? "bg-[#30D158]" : "bg-[#8E8E93]"
                      }`}
                    />
                    {primaryConnector.connection_state === "live" ? "Active" : "Ready"}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 rounded-[20px] border border-black/[0.06] bg-black/[0.03] p-3.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.04]">
                  <div>
                    <div className="text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">Agent Volume</div>
                    <div className="mt-0.5 tabular-nums text-sm font-bold text-[#111113] dark:text-white">
                      {formatBytes(primaryConnector.bytes_transferred_total)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">Last Activity</div>
                    <div className="mt-0.5 tabular-nums text-xs font-semibold text-[#111113] dark:text-white">
                      {formatRelativeDate(primaryConnector.last_activity_at)}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-[20px] border border-dashed border-black/[0.12] p-5 text-xs text-[#6E6E73] dark:border-white/[0.14] dark:text-[#8E8E93]">
                Create a scoped connector in <strong>Agent Connectors</strong> to let Muse or any MCP/SDK agent upload directly into authorized Google Drive folders.
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-3.5 text-xs dark:border-white/[0.08]">
            <span className="text-[#6E6E73] dark:text-[#8E8E93]">
              {summary?.active_connectors_count ?? 0} active connector(s)
            </span>
            <button
              type="button"
              onClick={() => onNavigateModule("connectors")}
              className="font-semibold text-[#0A84FF] hover:underline"
            >
              Manage Folder Grants →
            </button>
          </div>
        </div>
      </div>

      {/* Quick Destinations */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="db-heading-section">Quick Destinations</h2>
          <button
            type="button"
            onClick={() => onNavigateModule("explorer")}
            className="text-xs font-semibold text-[#0A84FF] hover:underline"
          >
            Browse All Folders →
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {QUICK_SPACES.map((qf) => {
            const Icon = qf.icon;
            return (
              <motion.button
                key={qf.path}
                type="button"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.98 }}
                transition={AppleSprings.tap}
                onClick={() => onOpenFolderPath(qf.path)}
                className="db-glass-card group flex items-center gap-3.5 rounded-[22px] p-4 text-left hover:border-[#0A84FF]/35"
              >
                <IconTile tone={qf.tone} size="lg">
                  <Icon className="h-5 w-5" />
                </IconTile>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-[#111113] dark:text-white">{qf.label}</div>
                  <div className="truncate text-xs text-[#6E6E73] dark:text-[#8E8E93]">{qf.subtitle}</div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#AEAEB2] transition group-hover:translate-x-0.5 group-hover:text-[#0A84FF] dark:text-[#636366]" />
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* Connected Google Accounts & Persistent Projects */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="db-glass-card rounded-[28px] p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="db-heading-section">Connected Google Drives</h2>
            <button
              type="button"
              onClick={() => onNavigateModule("accounts")}
              className="text-xs font-semibold text-[#0A84FF] hover:underline"
            >
              Manage Drives →
            </button>
          </div>
          {accounts.length === 0 ? (
            <div className="rounded-[20px] border border-dashed border-black/[0.12] p-6 text-center text-xs text-[#6E6E73] dark:border-white/[0.14] dark:text-[#8E8E93]">
              No Google Drive accounts connected yet. Connect accounts via OAuth 2.0 to aggregate storage.
            </div>
          ) : (
            <div className="apple-inset-group overflow-hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
              {accounts.slice(0, 5).map((acct) => {
                const pct =
                  acct.quota_known && acct.limit_bytes
                    ? Math.min(100, Math.round((acct.usage_bytes / acct.limit_bytes) * 100))
                    : 0;
                return (
                  <div key={acct.id} className="p-3.5 text-xs">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2 font-semibold text-[#111113] dark:text-white">
                        <Cloud className="h-4 w-4 shrink-0 text-[#0A84FF]" />
                        <span className="truncate">{acct.display_name}</span>
                        <span className="truncate text-[11px] font-normal text-[#6E6E73] dark:text-[#8E8E93]">
                          ({acct.email})
                        </span>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#30D158]/15 px-2 py-0.5 text-[10px] font-semibold text-[#1C8B3A] dark:text-[#30D158]">
                        <CheckCircle2 className="h-3 w-3" />
                        {acct.access_mode === "read_write" ? "Read & Write" : "Read-Only"}
                      </span>
                    </div>
                    <CapsuleProgress
                      className="mb-1.5"
                      percent={Math.max(pct, acct.usage_bytes > 0 ? 1 : 0)}
                      tone="blue"
                    />
                    <div className="flex justify-between tabular-nums text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                      <span>{formatBytes(acct.usage_bytes)} used</span>
                      <span>
                        {acct.quota_known
                          ? `${formatBytes(acct.available_bytes)} free of ${formatBytes(acct.limit_bytes)}`
                          : "Enterprise Quota"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="db-glass-card rounded-[28px] p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="db-heading-section">Active Workspaces &amp; Projects</h2>
            <button
              type="button"
              onClick={() => onNavigateModule("projects")}
              className="text-xs font-semibold text-[#0A84FF] hover:underline"
            >
              All Projects →
            </button>
          </div>
          {!summary?.project_distribution?.length ? (
            <div className="rounded-[20px] border border-dashed border-black/[0.12] p-6 text-center text-xs text-[#6E6E73] dark:border-white/[0.14] dark:text-[#8E8E93]">
              No projects created yet. Create a persistent workspace or right-click any existing Google Drive folder to share it with an AI agent.
            </div>
          ) : (
            <div className="apple-inset-group overflow-hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
              {summary.project_distribution.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onOpenFolderPath(`/DriveBank/Projects/${p.workspace_slug}/${p.name}`)}
                  className="group flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-xs transition hover:bg-black/[0.03] dark:hover:bg-white/[0.045]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <AppleFolderEmblem size="sm" variant="system" />
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#111113] dark:text-white">{p.name}</div>
                      <div className="mt-0.5 truncate text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                        Workspace <span className="font-mono">{p.workspace_slug}</span> • {p.file_count} verified file(s)
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="tabular-nums font-mono text-xs font-bold text-[#0A84FF]">
                      {formatBytes(p.total_bytes)}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-[#AEAEB2] transition group-hover:translate-x-0.5 group-hover:text-[#0A84FF] dark:text-[#636366]" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
