"use client";

import React from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Cloud,
  Film,
  FolderOpen,
  HardDrive,
  Layers,
  PackageCheck,
  Sparkles,
} from "lucide-react";
import type { GoogleAccountDTO, MuseActivityResponse, StorageSummary } from "@drivebank/shared";
import { formatBytes, formatRelativeDate, formatSpeed } from "@/lib/format";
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
  { label: "All Connected Drives", path: "/DriveBank/All Drives", subtitle: "Browse & share existing Drive folders", icon: Cloud },
  { label: "Muse & AI Projects", path: "/DriveBank/Projects", subtitle: "Persistent agent workspaces", icon: Sparkles },
  { label: "Deliverables & Exports", path: "/DriveBank/Exports", subtitle: "Packaged archives & masters", icon: PackageCheck },
  { label: "Media & Renders", path: "/DriveBank/Video Renders", subtitle: "High-bitrate video & assets", icon: Film },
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
  const primaryConnector = museActivity?.connectors?.[0] ?? null;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Headline */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="db-title-page">Workspace Overview</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            All your drives. One intelligent workspace.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigateModule("explorer")}
          className="db-btn-primary px-4 py-2.5"
        >
          <FolderOpen className="h-4 w-4" />
          Open File Explorer
        </button>
      </div>

      {degradedAccounts.length > 0 && (
        <div className="flex items-center justify-between rounded-2xl border border-amber-300/70 bg-amber-50/90 px-5 py-3.5 text-xs text-amber-950 shadow-xs dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>{degradedAccounts.length} Google Drive account(s)</strong> need reauthorization ({degradedAccounts.map((d) => d.email).join(", ")}).
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigateModule("accounts")}
            className="rounded-xl bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700"
          >
            Review Drives
          </button>
        </div>
      )}

      {/* Hero Row: Storage Crystal + AI Workspace Card */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="db-glass-card rounded-3xl p-6 sm:p-7 xl:col-span-7">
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
                    className="text-ice dark:text-night-700"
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
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Free</span>
                  <span className="font-display tabular-nums text-lg font-extrabold text-ink dark:text-white">
                    {formatBytes(availableBytes)}
                  </span>
                  <span className="tabular-nums text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {usedPctDisplay}% used
                  </span>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-glacier-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-glacier-600 dark:text-glacier-300">
                    <Layers className="h-3 w-3" />
                    Unified Storage Pool
                  </div>
                  <div className="db-hero-metric mt-2">{formatBytes(totalBytes)}</div>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    Verified across {summary?.healthy_accounts_count ?? 0} healthy Google Drive{" "}
                    {(summary?.healthy_accounts_count ?? 0) === 1 ? "account" : "accounts"}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 pt-1 text-xs">
                  <div>
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-glacier-500" />
                    <span className="text-slate-500 dark:text-slate-400">Used: </span>
                    <strong className="tabular-nums font-semibold text-ink dark:text-white">{formatBytes(usedBytes)}</strong>
                  </div>
                  <div>
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-emerald-500" />
                    <span className="text-slate-500 dark:text-slate-400">Available: </span>
                    <strong className="tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                      {formatBytes(availableBytes)}
                    </strong>
                  </div>
                  <div>
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-amber-400" />
                    <span className="text-slate-500 dark:text-slate-400">Reserved: </span>
                    <strong className="tabular-nums font-semibold text-ink dark:text-white">
                      {formatBytes(pendingReserved)}
                    </strong>
                  </div>
                  <div>
                    <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-slate-400" />
                    <span className="text-slate-500 dark:text-slate-400">Indexed: </span>
                    <strong className="tabular-nums font-semibold text-ink dark:text-white">
                      {summary?.total_indexed_files ?? 0} files
                    </strong>
                  </div>
                </div>
              </div>
            </div>

            {/* Clean Live Transfer Pill Card */}
            <div className="w-full rounded-2xl border border-slate-200/80 bg-crystal/80 p-4 sm:w-52 dark:border-slate-800 dark:bg-night-900/75">
              <div className="mb-2.5 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <span>Live Activity</span>
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <span className={`h-1.5 w-1.5 rounded-full ${streamConnected ? "bg-emerald-500" : "bg-amber-500"}`} />
                  {streamConnected ? "Connected" : "Syncing"}
                </span>
              </div>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                    <ArrowUp className="h-3.5 w-3.5 text-glacier-500" /> Upload
                  </span>
                  <span className="tabular-nums font-mono font-bold text-ink dark:text-white">
                    {formatSpeed(aggregateUploadBps)}
                  </span>
                </div>
                <div className="border-t border-slate-200/70 pt-2.5 dark:border-slate-800">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                      <ArrowDown className="h-3.5 w-3.5 text-emerald-500" /> Download
                    </span>
                    <span className="tabular-nums font-mono font-bold text-ink dark:text-white">
                      {formatSpeed(aggregateDownloadBps)}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateModule("transfers")}
                  className="mt-1 flex w-full items-center justify-between rounded-xl bg-white px-3 py-1.5 text-[11px] font-semibold text-glacier-600 shadow-xs hover:bg-crystal dark:bg-night-800 dark:text-glacier-300"
                >
                  <span>{activeTransfers.length} active transfer(s)</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* AI & Muse Integration Spotlight */}
        <div className="db-glass-card flex flex-col justify-between rounded-3xl p-6 sm:p-7 xl:col-span-5">
          <div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300">
                <Sparkles className="h-3 w-3" />
                Muse & AI Agent Hub
              </span>
              <button
                type="button"
                onClick={() => onNavigateModule("muse")}
                className="text-xs font-semibold text-glacier-600 hover:underline dark:text-glacier-300"
              >
                Activity Feed →
              </button>
            </div>

            {primaryConnector ? (
              <div className="mt-4 space-y-3.5">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-display text-lg font-bold text-ink dark:text-white">
                      {primaryConnector.name}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Workspace <span className="font-mono font-semibold">{primaryConnector.workspace_slug}</span>
                      {primaryConnector.current_project ? ` • ${primaryConnector.current_project}` : ""}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      primaryConnector.connection_state === "live"
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-slate-200/75 text-slate-700 dark:bg-night-700 dark:text-slate-300"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        primaryConnector.connection_state === "live" ? "bg-emerald-500" : "bg-slate-400"
                      }`}
                    />
                    {primaryConnector.connection_state === "live" ? "Active" : "Ready"}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200/75 bg-crystal/75 p-3.5 text-xs dark:border-slate-800 dark:bg-night-900/65">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Agent Volume</div>
                    <div className="mt-0.5 tabular-nums text-sm font-bold text-ink dark:text-white">
                      {formatBytes(primaryConnector.bytes_transferred_total)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Last Activity</div>
                    <div className="mt-0.5 tabular-nums text-xs font-semibold text-ink dark:text-white">
                      {formatRelativeDate(primaryConnector.last_activity_at)}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-2xl border border-dashed border-slate-300/80 p-5 text-xs text-slate-500 dark:border-slate-700">
                Create a scoped connector in <strong>Agent Connectors</strong> to let Muse or any MCP/SDK agent upload directly into authorized Google Drive folders.
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/75 pt-3.5 text-xs dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400">
              {summary?.active_connectors_count ?? 0} active connector(s)
            </span>
            <button
              type="button"
              onClick={() => onNavigateModule("connectors")}
              className="font-semibold text-glacier-600 hover:underline dark:text-glacier-300"
            >
              Manage Folder Grants →
            </button>
          </div>
        </div>
      </div>

      {/* Quick Spaces */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="db-heading-section">Quick Destinations</h2>
          <button
            type="button"
            onClick={() => onNavigateModule("explorer")}
            className="text-xs font-semibold text-glacier-600 hover:underline dark:text-glacier-300"
          >
            Browse All Folders →
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {QUICK_SPACES.map((qf) => {
            const Icon = qf.icon;
            return (
              <button
                key={qf.path}
                type="button"
                onClick={() => onOpenFolderPath(qf.path)}
                className="db-glass-card group flex items-center gap-3.5 rounded-2xl p-4 text-left hover:-translate-y-0.5 hover:border-glacier-500/45"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-glacier-500/12 text-glacier-600 transition-colors group-hover:bg-glacier-500 group-hover:text-white dark:text-glacier-300">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-ink dark:text-white">{qf.label}</div>
                  <div className="truncate text-xs text-slate-500 dark:text-slate-400">{qf.subtitle}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Connected Google Accounts & Persistent Projects */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="db-glass-card rounded-3xl p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="db-heading-section">Connected Google Drives</h2>
            <button
              type="button"
              onClick={() => onNavigateModule("accounts")}
              className="text-xs font-semibold text-glacier-600 hover:underline dark:text-glacier-300"
            >
              Manage Drives →
            </button>
          </div>
          {accounts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-slate-700">
              No Google Drive accounts connected yet. Connect accounts via OAuth 2.0 to aggregate storage.
            </div>
          ) : (
            <div className="space-y-3">
              {accounts.slice(0, 5).map((acct) => {
                const pct =
                  acct.quota_known && acct.limit_bytes
                    ? Math.min(100, Math.round((acct.usage_bytes / acct.limit_bytes) * 100))
                    : 0;
                return (
                  <div
                    key={acct.id}
                    className="rounded-2xl border border-slate-200/75 bg-crystal/70 p-3.5 text-xs dark:border-slate-800 dark:bg-night-900/65"
                  >
                    <div className="mb-1.5 flex items-center justify-between">
                      <div className="flex items-center gap-2 font-semibold text-ink dark:text-white">
                        <Cloud className="h-4 w-4 text-glacier-500" />
                        <span>{acct.display_name}</span>
                        <span className="text-[11px] font-normal text-slate-500">({acct.email})</span>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        {acct.access_mode === "read_write" ? "Read & Write" : "Read-Only"}
                      </span>
                    </div>
                    <div className="mb-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-glacier-500"
                        style={{ width: `${Math.max(pct, acct.usage_bytes > 0 ? 1 : 0)}%` }}
                      />
                    </div>
                    <div className="flex justify-between tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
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

        <div className="db-glass-card rounded-3xl p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="db-heading-section">Active Workspaces & Projects</h2>
            <button
              type="button"
              onClick={() => onNavigateModule("projects")}
              className="text-xs font-semibold text-glacier-600 hover:underline dark:text-glacier-300"
            >
              All Projects →
            </button>
          </div>
          {!summary?.project_distribution?.length ? (
            <div className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-slate-700">
              No projects created yet. Create a persistent workspace or right-click any existing Google Drive folder to share it with an AI agent.
            </div>
          ) : (
            <div className="space-y-2.5">
              {summary.project_distribution.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onOpenFolderPath(`/DriveBank/Projects/${p.workspace_slug}/${p.name}`)}
                  className="flex w-full items-center justify-between rounded-2xl border border-slate-200/75 bg-crystal/70 px-4 py-3 text-left text-xs transition hover:border-glacier-500/45 dark:border-slate-800 dark:bg-night-900/65"
                >
                  <div>
                    <div className="font-bold text-ink dark:text-white">{p.name}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Workspace <span className="font-mono">{p.workspace_slug}</span> • {p.file_count} verified file(s)
                    </div>
                  </div>
                  <div className="tabular-nums font-mono text-xs font-bold text-glacier-600 dark:text-glacier-300">
                    {formatBytes(p.total_bytes)}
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
