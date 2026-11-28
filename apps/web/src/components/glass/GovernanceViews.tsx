"use client";

import React, { useState } from "react";
import {
  Bell,
  Cloud,
  Copy,
  FolderLock,
  FolderOpen,
  HardDrive,
  KeyRound,
  Layers,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
} from "lucide-react";
import { ALL_CONNECTOR_PERMISSIONS } from "@drivebank/shared";
import type { DriveBankClient } from "@drivebank/sdk";
import type {
  AllocationPolicy,
  GoogleAccountDTO,
  MuseConnectorDTO,
  MuseProjectDTO,
  NotificationPreferencesDTO,
  StorageSummary,
} from "@drivebank/shared";
import { formatBytes, formatRelativeDate } from "@/lib/format";
import {
  loadNotificationPrefs,
  playDriveBankSound,
  saveNotificationPrefs,
} from "@/lib/sound";
import type { AppearanceMode } from "./OnboardingWizard";
import type { DesktopBridgeHandle, DesktopStateSnapshot } from "./SyncAndDriveView";

export function AccountsPoolView({
  client,
  accounts,
  onConnectOAuth,
  onRefresh,
  onOpenSyncDrive,
  hasDesktopDrive,
}: {
  client: DriveBankClient;
  accounts: GoogleAccountDTO[];
  onConnectOAuth: (mode: "read_only" | "read_write", reauthId?: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenSyncDrive: () => void;
  hasDesktopDrive: boolean;
}) {
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="db-glass-card flex flex-wrap items-center justify-between gap-4 rounded-3xl p-6">
        <div>
          <h1 className="db-title-page">Google Drive Accounts</h1>
          <p className="mt-1 max-w-2xl text-xs text-slate-500 dark:text-slate-400">
            Connect independent Google Drive accounts via OAuth 2.0 + PKCE. Existing Drive folders are indexed automatically so you can browse them directly or share specific physical folders with AI agents.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasDesktopDrive && (
            <button type="button" onClick={onOpenSyncDrive} className="db-btn-secondary">
              <HardDrive className="h-3.5 w-3.5 text-glacier-500" />
              Windows Z: Drive
            </button>
          )}
          <button type="button" onClick={() => void onConnectOAuth("read_only")} className="db-btn-secondary">
            <Plus className="h-3.5 w-3.5" />
            Add Read-Only
          </button>
          <button type="button" onClick={() => void onConnectOAuth("read_write")} className="db-btn-primary">
            <Cloud className="h-3.5 w-3.5" />
            Connect Google Drive
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {accounts.map((a) => (
          <div key={a.id} className="db-glass-card rounded-3xl p-5 text-xs">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-sm font-bold text-ink dark:text-white">{a.display_name}</div>
                <div className="text-slate-500">{a.email}</div>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  a.status === "healthy"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                }`}
              >
                {a.status}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-crystal/80 p-3.5 tabular-nums dark:bg-night-900/75">
              <div>
                <div className="text-[10px] text-slate-400">Verified Quota</div>
                <div className="mt-0.5 font-bold text-ink dark:text-white">
                  {a.quota_known ? formatBytes(a.limit_bytes) : "Unknown"}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Used</div>
                <div className="mt-0.5 font-bold text-ink dark:text-white">{formatBytes(a.usage_bytes)}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Net Free</div>
                <div className="mt-0.5 font-bold text-emerald-600 dark:text-emerald-400">
                  {formatBytes(a.available_bytes)}
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap justify-between gap-2 text-[11px] text-slate-500">
              <span>
                Mode: <strong>{a.access_mode === "read_write" ? "Read & Write" : "Read-Only"}</strong>
              </span>
              <span>
                Priority: <strong>{a.priority}</strong>
              </span>
              <span>
                Reserve: <strong>{formatBytes(a.reserve_bytes)}</strong>
              </span>
              <span>
                Indexed: <strong>{a.indexed_files_count}</strong>
              </span>
            </div>

            <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200/75 pt-3.5 dark:border-slate-800">
              <button
                type="button"
                onClick={async () => {
                  await client.syncGoogleAccount(a.id);
                  await onRefresh();
                }}
                className="db-btn-secondary"
              >
                <RefreshCw className="h-3 w-3" /> Sync Folders
              </button>
              <button
                type="button"
                onClick={async () => {
                  await client.updateGoogleAccount(a.id, {
                    access_mode: a.access_mode === "read_write" ? "read_only" : "read_write",
                  });
                  await onRefresh();
                }}
                className="db-btn-secondary"
              >
                {a.access_mode === "read_write" ? "Set Read-Only" : "Set Read-Write"}
              </button>
              <button
                type="button"
                onClick={() => void onConnectOAuth(a.access_mode, a.id)}
                className="db-btn-secondary"
              >
                Reauthorize
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (window.confirm(`Disconnect ${a.email}? Cloud files on Google Drive will not be deleted.`)) {
                    await client.disconnectGoogleAccount(a.id);
                    await onRefresh();
                  }
                }}
                className="rounded-xl border border-red-200 px-3 py-1.5 font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:hover:bg-red-950/50"
              >
                Disconnect
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MuseConnectorsView({
  client,
  accounts,
  connectors,
  setConnectors,
  onOpenFolderPath,
  onRefresh,
  onBanner,
}: {
  client: DriveBankClient;
  accounts: GoogleAccountDTO[];
  connectors: MuseConnectorDTO[];
  setConnectors: (c: MuseConnectorDTO[]) => void;
  onOpenFolderPath?: (p: string) => void;
  onRefresh: () => Promise<void>;
  onBanner: (kind: "info" | "error" | "success", text: string) => void;
}) {
  const [name, setName] = useState("Muse Studio Connector");
  const [workspace, setWorkspace] = useState("Studio-01");
  const [agentKind, setAgentKind] = useState<"muse" | "agent">("muse");
  const [mode, setMode] = useState<"universal" | "mcp" | "rest" | "sdk_cli">("universal");
  const [readOnly, setReadOnly] = useState(false);
  const [allowAllDrives, setAllowAllDrives] = useState(false);
  const [allowCrossWorkspace, setAllowCrossWorkspace] = useState(false);
  const [perms, setPerms] = useState<Set<string>>(new Set(ALL_CONNECTOR_PERMISSIONS));
  const [secretModal, setSecretModal] = useState<{
    token: string;
    warning: string;
    setup: Record<string, unknown>;
  } | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await client.createConnector({
        name,
        workspace_slug: workspace,
        integration_type: mode,
        agent_kind: agentKind,
        permissions: Array.from(perms),
        read_only_mode: readOnly,
        allow_all_drives: allowAllDrives,
        allow_cross_workspace: allowCrossWorkspace,
        expires_in_days: 90,
      });
      setSecretModal({
        token: res.scoped_credential_once,
        warning: res.security_warning,
        setup: res.setup,
      });
      setConnectors(await client.listConnectors());
      await onRefresh();
    } catch (err) {
      onBanner("error", err instanceof Error ? err.message : "Failed to create connector");
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <form onSubmit={handleCreate} className="db-glass-card rounded-3xl p-6 text-xs">
        <h1 className="db-title-page">Muse & AI Agent Connectors</h1>
        <p className="mt-1 text-slate-500 dark:text-slate-400">
          Issue least-privilege credentials (`dbk_muse_…` or `dbk_agent_…`) for Remote Streamable HTTP MCP (27 V3 tools), REST API, Python SDK, TypeScript SDK, or CLI. Grant granular access to specific existing Google Drive folders via File Explorer → <strong>Grant agent access</strong>.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-5">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-500">Connector Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="db-input w-full" required />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-500">Workspace Slug</label>
            <input
              value={workspace}
              onChange={(e) => setWorkspace(e.target.value)}
              className="db-input w-full font-mono"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-500">Agent Type</label>
            <select
              value={agentKind}
              onChange={(e) => setAgentKind(e.target.value as "muse" | "agent")}
              className="db-input w-full"
            >
              <option value="muse">Meta Muse (dbk_muse_)</option>
              <option value="agent">Generic AI Agent (dbk_agent_)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-500">Protocol Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as typeof mode)}
              className="db-input w-full"
            >
              <option value="universal">Universal (MCP + REST + SDK)</option>
              <option value="mcp">Remote MCP Only</option>
              <option value="rest">REST API Only</option>
              <option value="sdk_cli">SDK & CLI</option>
            </select>
          </div>
          <div className="flex items-end gap-3">
            <label className="flex items-center gap-1.5 pb-2 font-medium">
              <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
              Read-Only
            </label>
            <button type="submit" className="db-btn-primary flex-1">
              <KeyRound className="h-3.5 w-3.5" />
              Issue Token
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between rounded-2xl border border-slate-200/80 bg-crystal/75 px-4 py-2.5 dark:border-slate-700 dark:bg-night-900/70">
            <div>
              <div className="font-bold text-ink dark:text-white">Full Connected Google Drives Access</div>
              <div className="text-[11px] text-slate-500">
                Leave OFF for least-privilege per-folder grants, or enable to expose all connected drives.
              </div>
            </div>
            <input
              type="checkbox"
              checked={allowAllDrives}
              onChange={(e) => setAllowAllDrives(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-glacier-500"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-2xl border border-slate-200/80 bg-crystal/75 px-4 py-2.5 dark:border-slate-700 dark:bg-night-900/70">
            <div>
              <div className="font-bold text-ink dark:text-white">Cross-Workspace Access</div>
              <div className="text-[11px] text-slate-500">
                Allow browsing and sharing across other `/DriveBank/Projects/*` workspaces.
              </div>
            </div>
            <input
              type="checkbox"
              checked={allowCrossWorkspace}
              onChange={(e) => setAllowCrossWorkspace(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-glacier-500"
            />
          </label>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {ALL_CONNECTOR_PERMISSIONS.map((p) => (
            <label
              key={p}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-crystal/70 px-2 py-1 font-mono text-[10px] dark:border-slate-700 dark:bg-night-900"
            >
              <input
                type="checkbox"
                checked={perms.has(p)}
                onChange={(e) => {
                  const next = new Set(perms);
                  if (e.target.checked) next.add(p);
                  else next.delete(p);
                  setPerms(next);
                }}
              />
              {p}
            </label>
          ))}
        </div>
      </form>

      {secretModal && (
        <div className="db-glass-panel rounded-3xl border-2 border-glacier-500 p-6 text-xs">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-display text-sm font-bold text-glacier-600 dark:text-glacier-300">
              Scoped Agent Credential (Displayed Once)
            </span>
            <button type="button" onClick={() => setSecretModal(null)} className="db-btn-secondary">
              Done
            </button>
          </div>
          <p className="mb-3 text-slate-500">{secretModal.warning}</p>
          <div className="mb-3 flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 font-mono dark:border-slate-700 dark:bg-night-950">
            <span className="flex-1 break-all">{secretModal.token}</span>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(secretModal.token)}
              className="db-btn-primary"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy
            </button>
          </div>
          <pre className="max-h-60 overflow-auto rounded-2xl bg-night-950 p-4 font-mono text-[11px] text-slate-200">
            {JSON.stringify(secretModal.setup, null, 2)}
          </pre>
        </div>
      )}

      <div className="space-y-5">
        {connectors.map((c) => (
          <div key={c.id} className="db-glass-card rounded-3xl p-6 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-display text-base font-bold text-ink dark:text-white">{c.name}</div>
                <div className="font-mono text-[11px] text-slate-500">
                  {c.credential_prefix} • workspace: {c.workspace_slug}
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  c.status === "active"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-red-500/15 text-red-700"
                }`}
              >
                {c.status}
              </span>
            </div>

            {c.status === "active" && (
              <div className="mt-4 space-y-3 rounded-2xl border border-slate-200/75 bg-crystal/75 p-4 dark:border-slate-800 dark:bg-night-900/65">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Policy Controls (Live Effect)
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await client.updateConnector(c.id, { allow_all_drives: !c.allow_all_drives });
                      setConnectors(await client.listConnectors());
                      onBanner(
                        "success",
                        `${c.name}: All Connected Drives access ${!c.allow_all_drives ? "ENABLED" : "DISABLED"}.`
                      );
                    }}
                    className={`rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                      c.allow_all_drives
                        ? "bg-glacier-500 text-white shadow-xs"
                        : "border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-night-800 dark:text-slate-300"
                    }`}
                  >
                    All Connected Drives: {c.allow_all_drives ? "ON" : "OFF"}
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      await client.updateConnector(c.id, { allow_cross_workspace: !c.allow_cross_workspace });
                      setConnectors(await client.listConnectors());
                    }}
                    className={`rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                      c.allow_cross_workspace
                        ? "bg-emerald-500 text-white shadow-xs"
                        : "border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-night-800 dark:text-slate-300"
                    }`}
                  >
                    Cross-Workspace: {c.allow_cross_workspace ? "ON" : "OFF"}
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      await client.updateConnector(c.id, { read_only_mode: !c.read_only_mode });
                      setConnectors(await client.listConnectors());
                    }}
                    className={`rounded-xl px-3 py-1.5 text-[11px] font-semibold transition ${
                      c.read_only_mode
                        ? "bg-amber-500/20 text-amber-800 dark:text-amber-300"
                        : "border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-night-800 dark:text-slate-300"
                    }`}
                  >
                    Read-Only: {c.read_only_mode ? "ON" : "OFF"}
                  </button>
                </div>

                {!c.allow_all_drives && accounts.length > 0 && (
                  <div className="pt-1">
                    <div className="mb-1 text-[10px] font-semibold text-slate-400">
                      Whole-account access (optional):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {accounts.map((a) => {
                        const allowedSet = new Set(c.allowed_account_ids || []);
                        const activeAcct = allowedSet.has(a.id);
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={async () => {
                              const nextIds = new Set(allowedSet);
                              if (activeAcct) nextIds.delete(a.id);
                              else nextIds.add(a.id);
                              await client.updateConnector(c.id, { allowed_account_ids: Array.from(nextIds) });
                              setConnectors(await client.listConnectors());
                            }}
                            className={`rounded-lg px-2.5 py-1 font-mono text-[10px] font-semibold transition ${
                              activeAcct
                                ? "bg-glacier-500/20 text-glacier-700 dark:text-glacier-300"
                                : "border border-slate-200/80 bg-white/75 text-slate-500 dark:border-slate-700 dark:bg-night-800"
                            }`}
                          >
                            {activeAcct ? "✓ " : "+ "}
                            {a.email}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* AUTHORIZED FOLDERS SECTION (Section 09 Mandatory) */}
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <FolderLock className="h-3.5 w-3.5 text-glacier-500" />
                  Authorized Folders ({c.authorized_folders?.length ?? 0})
                </span>
                {onOpenFolderPath && (
                  <button
                    type="button"
                    onClick={() => onOpenFolderPath("/DriveBank/All Drives")}
                    className="text-[11px] font-semibold text-glacier-600 hover:underline dark:text-glacier-300"
                  >
                    + Grant Existing Drive Folder in Explorer
                  </button>
                )}
              </div>

              {!c.authorized_folders || c.authorized_folders.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 px-4 py-3 text-[11px] text-slate-500 dark:border-slate-700/80 dark:text-slate-400">
                  No folder-specific grants assigned. Right-click any existing Google Drive folder in File Explorer and select <strong>Grant agent access</strong>.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-slate-200/80 dark:border-slate-800">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-crystal/85 text-[10px] font-bold uppercase text-slate-500 dark:bg-night-900">
                      <tr>
                        <th className="px-3.5 py-2">Folder</th>
                        <th className="px-3.5 py-2">Provider Account</th>
                        <th className="px-3.5 py-2">Folder ID</th>
                        <th className="px-3.5 py-2">Capabilities</th>
                        <th className="px-3.5 py-2">Granted / Last Activity</th>
                        <th className="px-3.5 py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white/80 dark:divide-slate-800 dark:bg-night-900/40">
                      {c.authorized_folders.map((fg) => (
                        <tr key={fg.grant_id}>
                          <td className="px-3.5 py-2.5 font-semibold text-ink dark:text-white">
                            <div className="flex items-center gap-1.5">
                              {fg.destination_type === "PHYSICAL_PROVIDER_FOLDER" ? (
                                <Cloud className="h-3.5 w-3.5 text-glacier-500" />
                              ) : (
                                <Layers className="h-3.5 w-3.5 text-emerald-500" />
                              )}
                              <span>{fg.folder_name}</span>
                            </div>
                            <div className="font-mono text-[10px] font-normal text-slate-400">{fg.virtual_path}</div>
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-300">
                            {fg.provider_account_alias || "Pooled Storage"}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-[10px] text-slate-500">
                            {fg.folder_id}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {fg.capabilities.map((cap) => (
                                <span
                                  key={cap}
                                  className="rounded bg-crystal px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-night-800 dark:text-slate-300"
                                >
                                  {cap}
                                </span>
                              ))}
                              {fg.recursive && (
                                <span className="rounded bg-glacier-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-glacier-600 dark:text-glacier-300">
                                  recursive
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 tabular-nums text-slate-500">
                            <div>{formatRelativeDate(fg.granted_at)}</div>
                            <div className="text-[10px] text-slate-400">
                              Active: {formatRelativeDate(fg.last_activity_at)}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={async () => {
                                await client.revokeConnectorAuthorizedFolder(c.id, fg.folder_id);
                                setConnectors(await client.listConnectors());
                                onBanner("info", `Revoked '${c.name}' access to '${fg.folder_name}'.`);
                              }}
                              className="rounded-lg border border-red-200 px-2.5 py-1 font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:hover:bg-red-950/50"
                            >
                              Revoke
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/75 pt-3.5 dark:border-slate-800">
              <span className="tabular-nums text-[11px] text-slate-500">
                Transferred: {formatBytes(c.bytes_transferred_total)} / {formatBytes(c.transfer_budget_bytes)}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const setup = await client.getConnectorSetupGuide(c.id);
                    setSecretModal({
                      token: "<STORED_IN_SECURE_VAULT>",
                      warning: "Integration snippets for this connector (rotate credential to generate a new secret).",
                      setup,
                    });
                  }}
                  className="db-btn-secondary"
                >
                  Setup Guide
                </button>
                {c.status === "active" && (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        const rot = await client.rotateConnector(c.id);
                        setSecretModal({
                          token: rot.scoped_credential_once,
                          warning: "Rotated credential. Update your agent's secret store.",
                          setup: rot.setup,
                        });
                        setConnectors(await client.listConnectors());
                      }}
                      className="db-btn-secondary"
                    >
                      Rotate
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await client.revokeConnector(c.id);
                        setConnectors(await client.listConnectors());
                      }}
                      className="rounded-xl border border-red-200 px-2.5 py-1 font-semibold text-red-600 hover:bg-red-50"
                    >
                      Revoke Connector
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MuseProjectsView({
  client,
  projects,
  setProjects,
  onOpenFolderPath,
  onRefresh,
  onBanner,
}: {
  client: DriveBankClient;
  projects: MuseProjectDTO[];
  setProjects: (p: MuseProjectDTO[]) => void;
  onOpenFolderPath: (p: string) => void;
  onRefresh: () => Promise<void>;
  onBanner: (kind: "info" | "error" | "success", text: string) => void;
}) {
  const [name, setName] = useState("");
  const [workspace, setWorkspace] = useState("Studio-01");
  const [rep, setRep] = useState(false);
  const [manifestJson, setManifestJson] = useState<Record<string, unknown> | null>(null);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <h1 className="db-title-page">Persistent Projects</h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Pooled multi-account project workspaces with immutable SHA-256 manifest snapshots for ephemeral cloud VMs.
        </p>
      </div>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          try {
            await client.createProject({
              name: name.trim(),
              workspace_slug: workspace.trim() || "Studio-01",
              replication_enabled: rep,
            });
            setName("");
            setProjects(await client.listProjects());
            await onRefresh();
            onBanner("success", "Created persistent project workspace.");
          } catch (err) {
            onBanner("error", err instanceof Error ? err.message : "Failed to create project");
          }
        }}
        className="db-glass-card flex flex-wrap items-end gap-3 rounded-3xl p-6 text-xs"
      >
        <div className="min-w-[220px] flex-1">
          <label className="mb-1 block text-[11px] font-semibold text-slate-500">Project Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Season-01-Production"
            className="db-input w-full"
            required
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-slate-500">Workspace Slug</label>
          <input value={workspace} onChange={(e) => setWorkspace(e.target.value)} className="db-input font-mono" required />
        </div>
        <label className="flex items-center gap-2 pb-2 font-medium">
          <input type="checkbox" checked={rep} onChange={(e) => setRep(e.target.checked)} />
          Cross-Account Replication
        </label>
        <button type="submit" className="db-btn-primary">
          Create Project
        </button>
      </form>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {projects.map((p) => (
          <div key={p.id} className="db-glass-card rounded-3xl p-5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-display text-base font-bold text-ink dark:text-white">{p.name}</span>
              <span className="rounded-lg bg-crystal px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-night-800 dark:text-slate-300">
                {p.workspace_slug}
              </span>
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-400">{p.virtual_path}</div>
            <div className="mt-3 flex justify-between tabular-nums text-slate-600 dark:text-slate-300">
              <span>
                {p.file_count} files • {formatBytes(p.total_bytes)}
              </span>
              <span>Manifest: {p.latest_manifest_version ? `v${p.latest_manifest_version}` : "None"}</span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200/75 pt-3 dark:border-slate-800">
              <button type="button" onClick={() => onOpenFolderPath(p.virtual_path)} className="db-btn-primary">
                <FolderOpen className="h-3.5 w-3.5" />
                Open in Explorer
              </button>
              <button
                type="button"
                onClick={async () => {
                  await client.saveProjectManifest(p.id);
                  setProjects(await client.listProjects());
                  onBanner("success", `Saved manifest snapshot for ${p.name}`);
                }}
                className="db-btn-secondary"
              >
                Snapshot Manifest
              </button>
              {p.latest_manifest_version && (
                <button
                  type="button"
                  onClick={async () => {
                    const m = await client.getProjectManifest(p.id);
                    setManifestJson(m as unknown as Record<string, unknown>);
                  }}
                  className="db-btn-secondary"
                >
                  View JSON
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {manifestJson && (
        <div className="db-glass-card rounded-3xl p-5 text-xs">
          <div className="mb-2 flex items-center justify-between font-bold">
            <span>Verified Project Manifest</span>
            <button type="button" onClick={() => setManifestJson(null)} className="db-btn-secondary">
              Close
            </button>
          </div>
          <pre className="max-h-80 overflow-auto rounded-2xl bg-night-950 p-4 font-mono text-[11px] text-slate-200">
            {JSON.stringify(manifestJson, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

export function RecycleBinView({
  client,
  trashItems,
  setTrashItems,
  onRefresh,
}: {
  client: DriveBankClient;
  trashItems: Awaited<ReturnType<DriveBankClient["listTrash"]>>;
  setTrashItems: (items: Awaited<ReturnType<DriveBankClient["listTrash"]>>) => void;
  onRefresh: () => Promise<void>;
}) {
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div>
        <h1 className="db-title-page">Recycle Bin</h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Deleted items remain safely restorable for 30 days unless permanently purged by an administrator.
        </p>
      </div>

      <div className="db-glass-card overflow-hidden rounded-3xl">
        {trashItems.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-400">Recycle Bin is empty.</div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {trashItems.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 text-xs">
                <div>
                  <div className="font-bold text-ink dark:text-white">{item.item_name}</div>
                  <div className="font-mono text-[11px] text-slate-400">
                    {item.original_path} • {formatBytes(item.size_bytes)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {item.virtual_file_id && (
                    <button
                      type="button"
                      onClick={async () => {
                        await client.restoreFile(item.virtual_file_id!);
                        setTrashItems(await client.listTrash());
                        await onRefresh();
                      }}
                      className="db-btn-secondary"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      if (window.confirm(`Permanently delete '${item.item_name}'?`)) {
                        await client.permanentDeleteTrash(item.id);
                        setTrashItems(await client.listTrash());
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-red-200 px-3 py-1.5 font-semibold text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Purge
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function SecurityCenterView({
  client,
  sessions,
  setSessions,
  auditEvents,
  onBanner,
}: {
  client: DriveBankClient;
  sessions: Awaited<ReturnType<DriveBankClient["listSessions"]>>;
  setSessions: (s: Awaited<ReturnType<DriveBankClient["listSessions"]>>) => void;
  auditEvents: Array<Record<string, unknown>>;
  onBanner: (kind: "info" | "error" | "success", text: string) => void;
}) {
  const [mfaEnrollData, setMfaEnrollData] = useState<{ secret: string; provisioning_uri: string } | null>(null);
  const [code, setCode] = useState("");

  return (
    <div className="mx-auto max-w-6xl space-y-6 text-xs">
      <div>
        <h1 className="db-title-page">Security & Audit Vault</h1>
        <p className="mt-1 text-slate-500 dark:text-slate-400">
          Administrator TOTP 2FA, active session governance, and tamper-evident SHA-256 hash-chained security logs.
        </p>
      </div>

      <div className="db-glass-card rounded-3xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 text-glacier-500" />
            <div>
              <h3 className="text-sm font-bold text-ink dark:text-white">Administrator TOTP 2FA</h3>
              <p className="text-slate-500">Protect administrative sign-in with RFC 6238 TOTP verification.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={async () => setMfaEnrollData(await client.enrollMfa())}
            className="db-btn-primary"
          >
            Enroll Authenticator
          </button>
        </div>
        {mfaEnrollData && (
          <div className="mt-4 space-y-2 rounded-2xl border border-slate-200/80 bg-crystal p-4 dark:border-slate-700 dark:bg-night-900">
            <div>
              Secret: <code className="font-mono font-bold">{mfaEnrollData.secret}</code>
            </div>
            <div className="flex gap-2 pt-1">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="6-digit code"
                className="db-input font-mono"
              />
              <button
                type="button"
                onClick={async () => {
                  await client.verifyMfa(code);
                  setMfaEnrollData(null);
                  onBanner("success", "TOTP MFA verified and active.");
                }}
                className="db-btn-primary"
              >
                Verify
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="db-glass-card rounded-3xl p-6">
        <h3 className="mb-3 text-sm font-bold text-ink dark:text-white">Authorized Sessions</h3>
        <div className="space-y-2">
          {sessions.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between rounded-2xl border border-slate-200/75 bg-crystal/75 px-4 py-3 dark:border-slate-800 dark:bg-night-900/65"
            >
              <div>
                <span className="font-semibold text-ink dark:text-white">{s.device_name || "Session"}</span>{" "}
                {s.is_current && (
                  <span className="ml-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Current
                  </span>
                )}
                <div className="text-[11px] text-slate-400">
                  IP {s.ip_address || "local"} • Last seen {formatRelativeDate(s.last_seen_at)}
                </div>
              </div>
              {!s.is_current && (
                <button
                  type="button"
                  onClick={async () => {
                    await client.revokeSession(s.id);
                    setSessions(await client.listSessions());
                  }}
                  className="text-red-600 hover:underline"
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="db-glass-card rounded-3xl p-6">
        <h3 className="mb-3 text-sm font-bold text-ink dark:text-white">
          Tamper-Evident Security Audit Chain (Preserved Across Activity Clears)
        </h3>
        <div className="max-h-80 space-y-1.5 overflow-y-auto font-mono text-[11px]">
          {auditEvents.map((ev) => (
            <div
              key={String(ev.id)}
              className="rounded-xl border border-slate-200/70 bg-crystal/65 px-3.5 py-2 dark:border-slate-800 dark:bg-night-900/60"
            >
              <span className="font-bold text-glacier-600 dark:text-glacier-300">{String(ev.event_type)}</span> •{" "}
              actor={String(ev.actor_label)} • outcome={String(ev.outcome)} • sha={String(ev.event_hash).slice(0, 14)}…
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function SettingsAboutView({
  client,
  summary,
  settingsData,
  setSettingsData,
  appearanceMode,
  onChangeAppearance,
  reducedTransparency,
  onToggleReducedTransparency,
  desktopBridge,
  desktopState,
  onReloadDesktopState,
  onCheckDesktopUpdates,
  onRefresh,
  onBanner,
}: {
  client: DriveBankClient;
  summary: StorageSummary | null;
  settingsData: Record<string, unknown> | null;
  setSettingsData: (d: Record<string, unknown>) => void;
  appearanceMode: AppearanceMode;
  onChangeAppearance: (m: AppearanceMode) => void;
  reducedTransparency: boolean;
  onToggleReducedTransparency: () => void;
  desktopBridge?: DesktopBridgeHandle;
  desktopState?: DesktopStateSnapshot | null;
  onReloadDesktopState?: () => Promise<void>;
  onCheckDesktopUpdates?: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onBanner: (kind: "info" | "error" | "success", text: string) => void;
}) {
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferencesDTO>(() => loadNotificationPrefs());

  const currentPolicy =
    ((settingsData?.default_allocation_policy as { policy?: AllocationPolicy } | undefined)?.policy) ||
    summary?.default_allocation_policy ||
    "max_available";

  const updateNotif = (patch: Partial<NotificationPreferencesDTO>) => {
    const next = { ...notifPrefs, ...patch };
    setNotifPrefs(next);
    saveNotificationPrefs(next);
    void client.updateSettings({ notification_preferences: next }).catch(() => {});
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 text-xs">
      <div>
        <h1 className="db-title-page">Settings & Preferences</h1>
        <p className="mt-1 text-slate-500 dark:text-slate-400">
          Appearance, crystal notification chimes, storage allocation policy, Windows shell integration, and updates.
        </p>
      </div>

      {/* Appearance & Allocation */}
      <div className="db-glass-card space-y-5 rounded-3xl p-6">
        <h3 className="font-display text-base font-bold text-ink dark:text-white">
          Appearance & Storage Allocation
        </h3>

        <div>
          <label className="mb-2 block font-semibold text-ink dark:text-slate-200">Color Theme</label>
          <div className="grid grid-cols-3 gap-2.5">
            {(
              [
                ["system", "System", Sparkles],
                ["light", "Cloud Crystal", Sun],
                ["dark", "Midnight Glass", Moon],
              ] as const
            ).map(([mode, label, Icon]) => (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeAppearance(mode)}
                className={`flex items-center justify-center gap-2 rounded-2xl border py-3 font-semibold transition ${
                  appearanceMode === mode
                    ? "border-glacier-500 bg-glacier-500 text-white shadow-xs"
                    : "border-slate-200/85 bg-crystal/70 text-ink dark:border-slate-800 dark:bg-night-900/65 dark:text-slate-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleReducedTransparency}
          className="flex w-full items-center justify-between rounded-2xl border border-slate-200/85 bg-crystal/75 p-4 text-left dark:border-slate-800 dark:bg-night-900/65"
        >
          <div>
            <div className="font-bold text-ink dark:text-white">Reduced Transparency</div>
            <div className="text-[11px] text-slate-500">
              {reducedTransparency ? "High-contrast opaque surfaces enabled" : "Layered Liquid Glass translucency enabled"}
            </div>
          </div>
          <span className="rounded-xl bg-glacier-500/15 px-3 py-1 font-semibold text-glacier-600 dark:text-glacier-300">
            {reducedTransparency ? "On" : "Off"}
          </span>
        </button>

        <div>
          <label className="mb-1.5 block font-semibold text-ink dark:text-slate-200">
            Default Pooled Allocation Policy (for Virtual Pooled Folders)
          </label>
          <select
            value={currentPolicy}
            onChange={async (e) => {
              const updated = await client.updateSettings({ default_allocation_policy: e.target.value });
              setSettingsData(updated);
              await onRefresh();
              onBanner("success", `Updated default allocation policy to ${e.target.value}`);
            }}
            className="db-input w-full"
          >
            <option value="max_available">Maximum Net Available Capacity</option>
            <option value="balanced">Balanced Utilization (%)</option>
            <option value="round_robin">Round Robin</option>
            <option value="priority">Account Priority Tier</option>
            <option value="project_affinity">Project Affinity</option>
            <option value="dedicated_account">Dedicated Workspace Account</option>
            <option value="file_type_affinity">MIME File-Type Affinity</option>
          </select>
        </div>
      </div>

      {/* Notifications & Sound Assets (Section 20 Mandatory) */}
      <div className="db-glass-card space-y-4 rounded-3xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="h-5 w-5 text-glacier-500" />
            <div>
              <h3 className="font-display text-base font-bold text-ink dark:text-white">
                Notifications & Crystal Sound Chimes
              </h3>
              <p className="text-slate-500">
                Original Apache-2.0 polyphonic glass chimes with deduplication across reconnects.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => playDriveBankSound("upload-complete", { forceTest: true })}
            className="db-btn-secondary"
          >
            <Volume2 className="h-3.5 w-3.5 text-glacier-500" />
            Play Test Sound
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {[
            { label: "Enable notification sounds", key: "soundsEnabled" as const },
            { label: "Windows desktop notifications", key: "desktopNotificationsEnabled" as const },
            { label: "Upload complete chime", key: "uploadCompleteSound" as const },
            { label: "Download complete chime", key: "downloadCompleteSound" as const },
            { label: "SHA-256 verification chime", key: "verificationSound" as const },
            { label: "Transfer failure alert", key: "failureSound" as const },
            { label: "Muse & AI agent notifications", key: "museNotificationsEnabled" as const },
            { label: "Large transfers only (>= 50 MB)", key: "largeTransfersOnly" as const },
            { label: "Quiet / Do Not Disturb mode", key: "quietMode" as const },
          ].map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-center justify-between rounded-2xl border border-slate-200/80 bg-crystal/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-night-900/65"
            >
              <span className="font-medium text-ink dark:text-slate-200">{item.label}</span>
              <input
                type="checkbox"
                checked={Boolean(notifPrefs[item.key])}
                onChange={(e) => updateNotif({ [item.key]: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-glacier-500"
              />
            </label>
          ))}
        </div>

        <div className="flex items-center gap-4 rounded-2xl border border-slate-200/80 bg-crystal/70 px-4 py-3 dark:border-slate-800 dark:bg-night-900/65">
          <span className="font-semibold text-ink dark:text-slate-200">Chime Volume</span>
          <input
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            value={notifPrefs.volume}
            onChange={(e) => updateNotif({ volume: Number(e.target.value) })}
            className="flex-1 accent-glacier-500"
          />
          <span className="w-10 text-right tabular-nums font-mono">{Math.round(notifPrefs.volume * 100)}%</span>
        </div>
      </div>

      {/* Native Windows Shell & Auto-Updates */}
      {desktopBridge && desktopState && (
        <div className="db-glass-card space-y-4 rounded-3xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display text-base font-bold text-ink dark:text-white">
              Windows 10/11 Desktop & Software Updates
            </h3>
            {onCheckDesktopUpdates && (
              <button type="button" onClick={() => void onCheckDesktopUpdates()} className="db-btn-primary">
                <RefreshCw className="h-3.5 w-3.5" />
                Check for Updates
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="flex items-center gap-2.5 rounded-2xl border border-slate-200/80 bg-crystal/70 px-3.5 py-2.5 font-medium dark:border-slate-800 dark:bg-night-900/65">
              <input
                type="checkbox"
                checked={desktopState.config.minimizeToTray}
                onChange={async (e) => {
                  await desktopBridge.updatePreferences({ minimizeToTray: e.target.checked });
                  await onReloadDesktopState?.();
                }}
              />
              Minimize to System Tray on close
            </label>
            <label className="flex items-center gap-2.5 rounded-2xl border border-slate-200/80 bg-crystal/70 px-3.5 py-2.5 font-medium dark:border-slate-800 dark:bg-night-900/65">
              <input
                type="checkbox"
                checked={desktopState.config.launchAtStartup}
                onChange={async (e) => {
                  await desktopBridge.updatePreferences({ launchAtStartup: e.target.checked });
                  await onReloadDesktopState?.();
                }}
              />
              Launch at Windows sign-in
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-crystal/80 p-3.5 dark:bg-night-900/65">
            <div>
              <div className="text-[10px] text-slate-400">Default Download Directory</div>
              <div className="font-mono text-ink dark:text-slate-200">{desktopState.config.downloadDir}</div>
            </div>
            <button
              type="button"
              onClick={async () => {
                await desktopBridge.pickDownloadDir();
                await onReloadDesktopState?.();
              }}
              className="db-btn-secondary"
            >
              Change Folder
            </button>
          </div>
        </div>
      )}

      {/* About Card */}
      <div className="db-glass-card rounded-3xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-ink dark:text-white">
              DriveBank V3.0.0 — Liquid Glass Open Source Edition
            </h3>
            <p className="mt-1 text-slate-500">
              Apache License 2.0 • Physical & Pooled Google Drive Routing • 27-Tool MCP & SDKs • Ed25519 Signed Auto-Updates
            </p>
          </div>
          <span className="rounded-full bg-glacier-500/15 px-3.5 py-1 font-mono font-bold text-glacier-600 dark:text-glacier-300">
            v3.0.0
          </span>
        </div>
      </div>
    </div>
  );
}
