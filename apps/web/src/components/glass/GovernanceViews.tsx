"use client";

import React, { useEffect, useState } from "react";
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
import {
  AppleFolderEmblem,
  CapsuleButton,
  GlassCheckbox,
  GlassModal,
  IconTile,
  InsetGroup,
  IosSwitch,
  PillSegmentedControl,
} from "@/components/apple/LiquidPrimitives";
import {
  cleanupConnectorsSmart,
  deleteConnectorSmart,
  formatBytes,
  formatRelativeDate,
  isRouteMissingError,
  isTempProbeConnectorName,
  loadHiddenConnectorIds,
} from "@/lib/format";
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
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="db-title-page">Google Drive Accounts</h1>
          <p className="mt-1 max-w-2xl text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            Connect independent Google Drive accounts via OAuth 2.0 + PKCE. Existing Drive folders are indexed automatically so you can browse them directly or share specific physical folders with AI agents.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasDesktopDrive && (
            <CapsuleButton type="button" variant="secondary" onClick={onOpenSyncDrive}>
              <HardDrive className="h-3.5 w-3.5 text-[#0A84FF]" />
              Windows Z: Drive
            </CapsuleButton>
          )}
          <CapsuleButton type="button" variant="secondary" onClick={() => void onConnectOAuth("read_only")}>
            <Plus className="h-3.5 w-3.5" />
            Add Read-Only
          </CapsuleButton>
          <CapsuleButton type="button" variant="primary" onClick={() => void onConnectOAuth("read_write")}>
            <Cloud className="h-3.5 w-3.5" />
            Connect Google Drive
          </CapsuleButton>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {accounts.map((a) => (
          <div key={a.id} className="db-glass-card rounded-[26px] p-5 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-3">
                <IconTile tone="cyan" size="md">
                  <Cloud className="h-4 w-4" />
                </IconTile>
                <div>
                  <div className="font-display text-sm font-bold text-[#111113] dark:text-white">{a.display_name}</div>
                  <div className="text-[#6E6E73] dark:text-[#8E8E93]">{a.email}</div>
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  a.status === "healthy"
                    ? "bg-[#30D158]/15 text-[#1C8B3A] dark:text-[#30D158]"
                    : "bg-[#FF9F0A]/15 text-[#B36B00] dark:text-[#FF9F0A]"
                }`}
              >
                {a.status}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-[18px] border border-black/[0.06] bg-black/[0.025] p-3.5 tabular-nums dark:border-white/[0.08] dark:bg-white/[0.04]">
              <div>
                <div className="text-[10px] text-[#8E8E93]">Verified Quota</div>
                <div className="mt-0.5 font-bold text-[#111113] dark:text-white">
                  {a.quota_known ? formatBytes(a.limit_bytes) : "Unknown"}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#8E8E93]">Used</div>
                <div className="mt-0.5 font-bold text-[#111113] dark:text-white">{formatBytes(a.usage_bytes)}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#8E8E93]">Net Free</div>
                <div className="mt-0.5 font-bold text-[#1C8B3A] dark:text-[#30D158]">
                  {formatBytes(a.available_bytes)}
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap justify-between gap-2 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
              <span>
                Mode: <strong className="text-[#111113] dark:text-white">{a.access_mode === "read_write" ? "Read & Write" : "Read-Only"}</strong>
              </span>
              <span>
                Priority: <strong className="text-[#111113] dark:text-white">{a.priority}</strong>
              </span>
              <span>
                Reserve: <strong className="text-[#111113] dark:text-white">{formatBytes(a.reserve_bytes)}</strong>
              </span>
              <span>
                Indexed: <strong className="text-[#111113] dark:text-white">{a.indexed_files_count}</strong>
              </span>
            </div>

            <div className="mt-4 flex flex-wrap gap-2 border-t border-black/[0.06] pt-3.5 dark:border-white/[0.08]">
              <CapsuleButton
                type="button"
                variant="secondary"
                onClick={async () => {
                  await client.syncGoogleAccount(a.id);
                  await onRefresh();
                }}
              >
                <RefreshCw className="h-3 w-3" /> Sync Folders
              </CapsuleButton>
              <CapsuleButton
                type="button"
                variant="secondary"
                onClick={async () => {
                  await client.updateGoogleAccount(a.id, {
                    access_mode: a.access_mode === "read_write" ? "read_only" : "read_write",
                  });
                  await onRefresh();
                }}
              >
                {a.access_mode === "read_write" ? "Set Read-Only" : "Set Read-Write"}
              </CapsuleButton>
              <CapsuleButton
                type="button"
                variant="secondary"
                onClick={() => void onConnectOAuth(a.access_mode, a.id)}
              >
                Reauthorize
              </CapsuleButton>
              <CapsuleButton
                type="button"
                variant="secondary"
                onClick={async () => {
                  if (window.confirm(`Disconnect ${a.email}? Cloud files on Google Drive will not be deleted.`)) {
                    await client.disconnectGoogleAccount(a.id);
                    await onRefresh();
                  }
                }}
                className="text-[#FF453A] hover:bg-[#FF453A]/10"
              >
                Disconnect
              </CapsuleButton>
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
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => loadHiddenConnectorIds());
  const [confirmConnModal, setConfirmConnModal] = useState<
    | { kind: "single"; connector: MuseConnectorDTO }
    | { kind: "cleanup" }
    | null
  >(null);
  const [connActionBusy, setConnActionBusy] = useState(false);

  useEffect(() => {
    const syncHidden = () => setHiddenIds(loadHiddenConnectorIds());
    window.addEventListener("drivebank:hidden-connectors-changed", syncHidden);
    return () => window.removeEventListener("drivebank:hidden-connectors-changed", syncHidden);
  }, []);

  const visibleConnectors = connectors.filter((c) => !hiddenIds.has(c.id));
  const cleanableCount = visibleConnectors.filter(
    (c) => c.status === "revoked" || isTempProbeConnectorName(c.name)
  ).length;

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
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="db-title-page">Agent Connectors</h1>
          <p className="mt-1 max-w-3xl text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            Issue least-privilege credentials (<code>dbk_muse_…</code> or <code>dbk_agent_…</code>) for Remote Streamable HTTP MCP (27 V3 tools), REST API, SDKs, or CLI.
          </p>
        </div>
        {cleanableCount > 0 && (
          <CapsuleButton
            type="button"
            variant="destructive"
            onClick={() => setConfirmConnModal({ kind: "cleanup" })}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clean Up Temp &amp; Revoked ({cleanableCount})
          </CapsuleButton>
        )}
      </div>

      <form onSubmit={handleCreate} className="db-glass-card rounded-[28px] p-6 text-xs">
        <div className="font-display text-sm font-bold text-[#111113] dark:text-white">
          Issue New Scoped Credential
        </div>
        <p className="mt-0.5 text-[#6E6E73] dark:text-[#8E8E93]">
          Grant granular access to specific existing Google Drive folders via File Explorer → <strong>Grant agent access</strong>.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-5">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Connector Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="db-input w-full" required />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Workspace Slug</label>
            <input
              value={workspace}
              onChange={(e) => setWorkspace(e.target.value)}
              className="db-input w-full font-mono"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Agent Type</label>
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
            <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Protocol Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as typeof mode)}
              className="db-input w-full"
            >
              <option value="universal">Universal (MCP + REST + SDK)</option>
              <option value="mcp">Remote MCP Only</option>
              <option value="rest">REST API Only</option>
              <option value="sdk_cli">SDK &amp; CLI</option>
            </select>
          </div>
          <div className="flex items-end gap-3">
            <label className="flex items-center gap-2 pb-2 font-medium text-[#111113] dark:text-white">
              <GlassCheckbox checked={readOnly} onChange={setReadOnly} />
              Read-Only
            </label>
            <CapsuleButton type="submit" variant="primary" className="flex-1">
              <KeyRound className="h-3.5 w-3.5" />
              Issue Token
            </CapsuleButton>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-3 rounded-[20px] border border-black/[0.06] bg-black/[0.025] px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div>
              <div className="font-semibold text-[#111113] dark:text-white">Full Connected Google Drives Access</div>
              <div className="text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                Leave OFF for least-privilege per-folder grants, or enable to expose all connected drives.
              </div>
            </div>
            <IosSwitch checked={allowAllDrives} onChange={setAllowAllDrives} tone="blue" ariaLabel="Full drives access" />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-[20px] border border-black/[0.06] bg-black/[0.025] px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div>
              <div className="font-semibold text-[#111113] dark:text-white">Cross-Workspace Access</div>
              <div className="text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                Allow browsing and sharing across other <code>/DriveBank/Projects/*</code> workspaces.
              </div>
            </div>
            <IosSwitch checked={allowCrossWorkspace} onChange={setAllowCrossWorkspace} ariaLabel="Cross workspace access" />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {ALL_CONNECTOR_PERMISSIONS.map((p) => {
            const active = perms.has(p);
            return (
              <button
                key={p}
                type="button"
                onClick={() => {
                  const next = new Set(perms);
                  if (active) next.delete(p);
                  else next.add(p);
                  setPerms(next);
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-medium transition ${
                  active
                    ? "border-[#0A84FF]/35 bg-[#0A84FF]/[0.12] text-[#0A84FF]"
                    : "border-black/[0.08] bg-black/[0.02] text-[#6E6E73] dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-[#8E8E93]"
                }`}
              >
                {p}
              </button>
            );
          })}
        </div>
      </form>

      {secretModal && (
        <div className="db-glass-panel rounded-[28px] border border-[#0A84FF]/50 p-6 text-xs">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-display text-sm font-bold text-[#0A84FF]">
              Scoped Agent Credential (Displayed Once)
            </span>
            <CapsuleButton type="button" variant="secondary" onClick={() => setSecretModal(null)}>
              Done
            </CapsuleButton>
          </div>
          <p className="mb-3 text-[#6E6E73] dark:text-[#8E8E93]">{secretModal.warning}</p>
          <div className="mb-3 flex items-center gap-2 rounded-[18px] border border-black/[0.08] bg-black/[0.03] p-3 font-mono dark:border-white/[0.1] dark:bg-[#0B0B0D]">
            <span className="flex-1 break-all text-[#111113] dark:text-white">{secretModal.token}</span>
            <CapsuleButton
              type="button"
              variant="primary"
              onClick={() => void navigator.clipboard.writeText(secretModal.token)}
            >
              <Copy className="h-3.5 w-3.5" />
              Copy
            </CapsuleButton>
          </div>
          <pre className="max-h-60 overflow-auto rounded-[18px] bg-[#111113] p-4 font-mono text-[11px] text-[#E5E5EA] dark:bg-[#0B0B0D]">
            {JSON.stringify(secretModal.setup, null, 2)}
          </pre>
        </div>
      )}

      <div className="space-y-5">
        {visibleConnectors.map((c) => (
          <div key={c.id} className="db-glass-card rounded-[28px] p-6 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-display text-base font-bold text-[#111113] dark:text-white">{c.name}</div>
                <div className="font-mono text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                  {c.credential_prefix} • workspace: {c.workspace_slug}
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  c.status === "active"
                    ? "bg-[#30D158]/15 text-[#1C8B3A] dark:text-[#30D158]"
                    : "bg-[#FF453A]/15 text-[#C62828] dark:text-[#FF8A80]"
                }`}
              >
                {c.status}
              </span>
            </div>

            {c.status === "active" && (
              <div className="mt-4 space-y-3 rounded-[20px] border border-black/[0.06] bg-black/[0.025] p-4 dark:border-white/[0.08] dark:bg-white/[0.035]">
                <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
                  Policy Controls (Live Effect)
                </div>
                <div className="flex flex-wrap gap-2">
                  <CapsuleButton
                    type="button"
                    variant={c.allow_all_drives ? "primary" : "secondary"}
                    onClick={async () => {
                      await client.updateConnector(c.id, { allow_all_drives: !c.allow_all_drives });
                      setConnectors(await client.listConnectors());
                      onBanner(
                        "success",
                        `${c.name}: All Connected Drives access ${!c.allow_all_drives ? "ENABLED" : "DISABLED"}.`
                      );
                    }}
                    className="text-[11px]"
                  >
                    All Connected Drives: {c.allow_all_drives ? "ON" : "OFF"}
                  </CapsuleButton>

                  <CapsuleButton
                    type="button"
                    variant={c.allow_cross_workspace ? "primary" : "secondary"}
                    onClick={async () => {
                      await client.updateConnector(c.id, { allow_cross_workspace: !c.allow_cross_workspace });
                      setConnectors(await client.listConnectors());
                    }}
                    className="text-[11px]"
                  >
                    Cross-Workspace: {c.allow_cross_workspace ? "ON" : "OFF"}
                  </CapsuleButton>

                  <CapsuleButton
                    type="button"
                    variant="secondary"
                    onClick={async () => {
                      await client.updateConnector(c.id, { read_only_mode: !c.read_only_mode });
                      setConnectors(await client.listConnectors());
                    }}
                    className={`text-[11px] ${c.read_only_mode ? "!border-[#FF9F0A]/40 !bg-[#FF9F0A]/[0.12] !text-[#B36B00] dark:!text-[#FF9F0A]" : ""}`}
                  >
                    Read-Only: {c.read_only_mode ? "ON" : "OFF"}
                  </CapsuleButton>
                </div>

                {!c.allow_all_drives && accounts.length > 0 && (
                  <div className="pt-1">
                    <div className="mb-1.5 text-[10px] font-semibold text-[#8E8E93]">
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
                            className={`rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold transition ${
                              activeAcct
                                ? "bg-[#0A84FF]/15 text-[#0A84FF]"
                                : "border border-black/[0.08] bg-black/[0.025] text-[#6E6E73] dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#8E8E93]"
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

            {/* AUTHORIZED FOLDERS SECTION */}
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
                  <FolderLock className="h-3.5 w-3.5 text-[#0A84FF]" />
                  Authorized Folders ({c.authorized_folders?.length ?? 0})
                </span>
                {onOpenFolderPath && (
                  <button
                    type="button"
                    onClick={() => onOpenFolderPath("/DriveBank/All Drives")}
                    className="text-[11px] font-semibold text-[#0A84FF] hover:underline"
                  >
                    + Grant Existing Drive Folder in Explorer
                  </button>
                )}
              </div>

              {!c.authorized_folders || c.authorized_folders.length === 0 ? (
                <div className="rounded-[18px] border border-dashed border-black/[0.12] px-4 py-3 text-[11px] text-[#6E6E73] dark:border-white/[0.14] dark:text-[#8E8E93]">
                  No folder-specific grants assigned. Right-click any existing Google Drive folder in File Explorer and select <strong>Grant agent access</strong>.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-[18px] border border-black/[0.07] dark:border-white/[0.09]">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-black/[0.03] text-[10px] font-semibold uppercase tracking-wider text-[#8E8E93] dark:bg-white/[0.04]">
                      <tr>
                        <th className="px-3.5 py-2.5">Folder</th>
                        <th className="px-3.5 py-2.5">Provider Account</th>
                        <th className="px-3.5 py-2.5">Folder ID</th>
                        <th className="px-3.5 py-2.5">Capabilities</th>
                        <th className="px-3.5 py-2.5">Granted / Activity</th>
                        <th className="px-3.5 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                      {c.authorized_folders.map((fg) => (
                        <tr key={fg.grant_id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                          <td className="px-3.5 py-2.5 font-semibold text-[#111113] dark:text-white">
                            <div className="flex items-center gap-2">
                              <AppleFolderEmblem
                                size="sm"
                                variant={fg.destination_type === "PHYSICAL_PROVIDER_FOLDER" ? "physical" : "pooled"}
                                className="!h-4 !w-[18px]"
                              />
                              <span>{fg.folder_name}</span>
                            </div>
                            <div className="font-mono text-[10px] font-normal text-[#8E8E93]">{fg.virtual_path}</div>
                          </td>
                          <td className="px-3.5 py-2.5 text-[#545458] dark:text-[#D1D1D6]">
                            {fg.provider_account_alias || "Pooled Storage"}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-[10px] text-[#6E6E73] dark:text-[#8E8E93]">
                            {fg.folder_id}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {fg.capabilities.map((cap) => (
                                <span
                                  key={cap}
                                  className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] font-semibold text-[#545458] dark:bg-white/[0.08] dark:text-[#D1D1D6]"
                                >
                                  {cap}
                                </span>
                              ))}
                              {fg.recursive && (
                                <span className="rounded-full bg-[#0A84FF]/[0.12] px-2 py-0.5 text-[10px] font-semibold text-[#0A84FF]">
                                  recursive
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 tabular-nums text-[#6E6E73] dark:text-[#8E8E93]">
                            <div>{formatRelativeDate(fg.granted_at)}</div>
                            <div className="text-[10px] text-[#8E8E93]">
                              Active: {formatRelativeDate(fg.last_activity_at)}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <CapsuleButton
                              type="button"
                              variant="secondary"
                              onClick={async () => {
                                await client.revokeConnectorAuthorizedFolder(c.id, fg.folder_id);
                                setConnectors(await client.listConnectors());
                                onBanner("info", `Revoked '${c.name}' access to '${fg.folder_name}'.`);
                              }}
                              className="px-2.5 py-1 text-[11px] text-[#FF453A] hover:bg-[#FF453A]/10"
                            >
                              Revoke
                            </CapsuleButton>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-3.5 dark:border-white/[0.08]">
              <span className="tabular-nums text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                Transferred: {formatBytes(c.bytes_transferred_total)} / {formatBytes(c.transfer_budget_bytes)}
              </span>
              <div className="flex gap-2">
                <CapsuleButton
                  type="button"
                  variant="secondary"
                  onClick={async () => {
                    const setup = await client.getConnectorSetupGuide(c.id);
                    setSecretModal({
                      token: "<STORED_IN_SECURE_VAULT>",
                      warning: "Integration snippets for this connector (rotate credential to generate a new secret).",
                      setup,
                    });
                  }}
                >
                  Setup Guide
                </CapsuleButton>
                {c.status === "active" && (
                  <>
                    <CapsuleButton
                      type="button"
                      variant="secondary"
                      onClick={async () => {
                        const rot = await client.rotateConnector(c.id);
                        setSecretModal({
                          token: rot.scoped_credential_once,
                          warning: "Rotated credential. Update your agent's secret store.",
                          setup: rot.setup,
                        });
                        setConnectors(await client.listConnectors());
                      }}
                    >
                      Rotate
                    </CapsuleButton>
                    <CapsuleButton
                      type="button"
                      variant="secondary"
                      onClick={async () => {
                        await client.revokeConnector(c.id);
                        setConnectors(await client.listConnectors());
                      }}
                      className="text-[#FF453A] hover:bg-[#FF453A]/10"
                    >
                      Revoke Connector
                    </CapsuleButton>
                  </>
                )}
                <CapsuleButton
                  type="button"
                  variant="destructive"
                  onClick={() => setConfirmConnModal({ kind: "single", connector: c })}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </CapsuleButton>
              </div>
            </div>
          </div>
        ))}
      </div>

      <GlassModal
        open={Boolean(confirmConnModal)}
        onClose={() => !connActionBusy && setConfirmConnModal(null)}
        maxWidthClass="max-w-md"
      >
        {confirmConnModal && (
          <div className="space-y-4 text-xs">
            <h3 className="font-display text-lg font-bold text-[#111113] dark:text-white">
              {confirmConnModal.kind === "cleanup"
                ? "Clean Up Revoked & Temp Probes?"
                : `Delete '${confirmConnModal.connector.name}'?`}
            </h3>
            <p className="leading-relaxed text-[#6E6E73] dark:text-[#8E8E93]">
              {confirmConnModal.kind === "cleanup"
                ? `This will revoke and remove ${cleanableCount} temporary probe and revoked connector(s) cleanly.`
                : "This immediately invalidates any active tokens, cleans up folder grants, and removes the connector."}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <CapsuleButton
                type="button"
                variant="secondary"
                disabled={connActionBusy}
                onClick={() => setConfirmConnModal(null)}
              >
                Cancel
              </CapsuleButton>
              <CapsuleButton
                type="button"
                variant="destructive"
                disabled={connActionBusy}
                onClick={async () => {
                  setConnActionBusy(true);
                  try {
                    if (confirmConnModal.kind === "cleanup") {
                      const res = await cleanupConnectorsSmart(client, visibleConnectors);
                      onBanner(
                        "success",
                        res.fallback
                          ? `Revoked & hid ${res.count} temp/revoked connector(s).`
                          : `Permanently removed ${res.count} temp/revoked connector(s).`
                      );
                    } else {
                      const target = confirmConnModal.connector;
                      const res = await deleteConnectorSmart(client, target.id);
                      onBanner(
                        "success",
                        res.mode === "deleted"
                          ? `Deleted connector '${target.name}'.`
                          : `Revoked & removed '${target.name}' from workspace view.`
                      );
                    }
                    setConfirmConnModal(null);
                    setConnectors(await client.listConnectors());
                    await onRefresh();
                  } catch (err) {
                    onBanner("error", err instanceof Error ? err.message : "Failed to delete connector");
                  } finally {
                    setConnActionBusy(false);
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {connActionBusy
                  ? "Removing…"
                  : confirmConnModal.kind === "cleanup"
                  ? "Clean Up Now"
                  : "Delete Permanently"}
              </CapsuleButton>
            </div>
          </div>
        )}
      </GlassModal>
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
        <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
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
        className="db-glass-card flex flex-wrap items-end gap-3 rounded-[28px] p-6 text-xs"
      >
        <div className="min-w-[220px] flex-1">
          <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Project Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Season-01-Production"
            className="db-input w-full"
            required
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Workspace Slug</label>
          <input value={workspace} onChange={(e) => setWorkspace(e.target.value)} className="db-input font-mono" required />
        </div>
        <label className="flex items-center gap-2 pb-2 font-medium text-[#111113] dark:text-white">
          <GlassCheckbox checked={rep} onChange={setRep} />
          Cross-Account Replication
        </label>
        <CapsuleButton type="submit" variant="primary">
          Create Project
        </CapsuleButton>
      </form>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {projects.map((p) => (
          <div key={p.id} className="db-glass-card rounded-[26px] p-5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <AppleFolderEmblem size="md" variant="system" />
                <div>
                  <span className="font-display text-base font-bold text-[#111113] dark:text-white">{p.name}</span>
                  <div className="font-mono text-[11px] text-[#8E8E93]">{p.virtual_path}</div>
                </div>
              </div>
              <span className="rounded-full bg-black/[0.06] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#545458] dark:bg-white/[0.1] dark:text-[#D1D1D6]">
                {p.workspace_slug}
              </span>
            </div>
            <div className="mt-3 flex justify-between tabular-nums text-[#6E6E73] dark:text-[#8E8E93]">
              <span>
                {p.file_count} files • {formatBytes(p.total_bytes)}
              </span>
              <span>Manifest: {p.latest_manifest_version ? `v${p.latest_manifest_version}` : "None"}</span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
              <CapsuleButton type="button" variant="primary" onClick={() => onOpenFolderPath(p.virtual_path)}>
                <FolderOpen className="h-3.5 w-3.5" />
                Open in Explorer
              </CapsuleButton>
              <CapsuleButton
                type="button"
                variant="secondary"
                onClick={async () => {
                  await client.saveProjectManifest(p.id);
                  setProjects(await client.listProjects());
                  onBanner("success", `Saved manifest snapshot for ${p.name}`);
                }}
              >
                Snapshot Manifest
              </CapsuleButton>
              {p.latest_manifest_version && (
                <CapsuleButton
                  type="button"
                  variant="secondary"
                  onClick={async () => {
                    const m = await client.getProjectManifest(p.id);
                    setManifestJson(m as unknown as Record<string, unknown>);
                  }}
                >
                  View JSON
                </CapsuleButton>
              )}
            </div>
          </div>
        ))}
      </div>

      {manifestJson && (
        <div className="db-glass-card rounded-[28px] p-5 text-xs">
          <div className="mb-2 flex items-center justify-between font-bold text-[#111113] dark:text-white">
            <span>Verified Project Manifest</span>
            <CapsuleButton type="button" variant="secondary" onClick={() => setManifestJson(null)}>
              Close
            </CapsuleButton>
          </div>
          <pre className="max-h-80 overflow-auto rounded-[18px] bg-[#111113] p-4 font-mono text-[11px] text-[#E5E5EA] dark:bg-[#0B0B0D]">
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
  onBanner,
}: {
  client: DriveBankClient;
  trashItems: Awaited<ReturnType<DriveBankClient["listTrash"]>>;
  setTrashItems: (items: Awaited<ReturnType<DriveBankClient["listTrash"]>>) => void;
  onRefresh: () => Promise<void>;
  onBanner?: (kind: "info" | "error" | "success", text: string) => void;
}) {
  type TrashRow = Awaited<ReturnType<DriveBankClient["listTrash"]>>[number];
  const [confirmTrashModal, setConfirmTrashModal] = useState<
    | { kind: "single"; item: TrashRow }
    | { kind: "empty" }
    | null
  >(null);
  const [busyTrash, setBusyTrash] = useState(false);

  const handleConfirmPermanentDelete = async () => {
    if (!confirmTrashModal) return;
    setBusyTrash(true);
    try {
      if (confirmTrashModal.kind === "empty") {
        let deletedCount = trashItems.length;
        try {
          const res = await client.emptyTrash();
          deletedCount = res.deleted_count ?? trashItems.length;
        } catch (err) {
          if (!isRouteMissingError(err)) throw err;
          let count = 0;
          for (const item of trashItems) {
            await client.permanentDeleteTrash(item.id, true);
            count += 1;
          }
          deletedCount = count;
        }
        setConfirmTrashModal(null);
        setTrashItems(await client.listTrash());
        await onRefresh();
        onBanner?.("success", `Permanently emptied ${deletedCount} item(s) from Recycle Bin.`);
      } else {
        const target = confirmTrashModal.item;
        await client.permanentDeleteTrash(target.id, true);
        setConfirmTrashModal(null);
        setTrashItems(await client.listTrash());
        await onRefresh();
        onBanner?.("success", `Permanently deleted '${target.item_name}'.`);
      }
    } catch (err) {
      onBanner?.("error", err instanceof Error ? err.message : "Failed to permanently delete item(s).");
    } finally {
      setBusyTrash(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="db-title-page">Recycle Bin</h1>
          <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
            Deleted items remain safely restorable for 30 days unless permanently purged by an administrator.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CapsuleButton
            type="button"
            variant="secondary"
            disabled={busyTrash}
            onClick={async () => {
              try {
                setTrashItems(await client.listTrash());
                await onRefresh();
              } catch (err) {
                onBanner?.("error", err instanceof Error ? err.message : "Failed to refresh Recycle Bin");
              }
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </CapsuleButton>
          {trashItems.length > 0 && (
            <CapsuleButton
              type="button"
              variant="destructive"
              disabled={busyTrash}
              onClick={() => setConfirmTrashModal({ kind: "empty" })}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete All Permanently ({trashItems.length})
            </CapsuleButton>
          )}
        </div>
      </div>

      <div className="db-glass-card overflow-hidden rounded-[28px]">
        {trashItems.length === 0 ? (
          <div className="p-12 text-center text-xs text-[#8E8E93]">Recycle Bin is empty.</div>
        ) : (
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
            {trashItems.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 text-xs">
                <div>
                  <div className="font-semibold text-[#111113] dark:text-white">{item.item_name}</div>
                  <div className="font-mono text-[11px] text-[#8E8E93]">
                    {item.original_path} • {formatBytes(item.size_bytes)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {item.virtual_file_id && (
                    <CapsuleButton
                      type="button"
                      variant="secondary"
                      disabled={busyTrash}
                      onClick={async () => {
                        try {
                          await client.restoreFile(item.virtual_file_id!);
                          setTrashItems(await client.listTrash());
                          await onRefresh();
                          onBanner?.("success", `Restored '${item.item_name}'.`);
                        } catch (err) {
                          onBanner?.("error", err instanceof Error ? err.message : `Restore failed for '${item.item_name}'`);
                        }
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </CapsuleButton>
                  )}
                  <CapsuleButton
                    type="button"
                    variant="destructive"
                    disabled={busyTrash}
                    onClick={() => setConfirmTrashModal({ kind: "single", item })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Permanently
                  </CapsuleButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <GlassModal
        open={Boolean(confirmTrashModal)}
        onClose={() => !busyTrash && setConfirmTrashModal(null)}
        maxWidthClass="max-w-md"
      >
        {confirmTrashModal && (
          <div className="space-y-4 text-xs">
            <h3 className="font-display text-lg font-bold text-[#111113] dark:text-white">
              {confirmTrashModal.kind === "empty"
                ? "Empty Recycle Bin Permanently?"
                : `Permanently Delete '${confirmTrashModal.item.item_name}'?`}
            </h3>
            <p className="leading-relaxed text-[#6E6E73] dark:text-[#8E8E93]">
              {confirmTrashModal.kind === "empty"
                ? `This will permanently purge all ${trashItems.length} trashed item(s) across Google Drive and metadata. This action cannot be undone.`
                : "This permanently removes the file or folder from DriveBank and Google Drive. This cannot be undone."}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <CapsuleButton
                type="button"
                variant="secondary"
                disabled={busyTrash}
                onClick={() => setConfirmTrashModal(null)}
              >
                Cancel
              </CapsuleButton>
              <CapsuleButton
                type="button"
                variant="destructive"
                disabled={busyTrash}
                onClick={() => void handleConfirmPermanentDelete()}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {busyTrash
                  ? "Deleting…"
                  : confirmTrashModal.kind === "empty"
                  ? "Delete All Permanently"
                  : "Delete Permanently"}
              </CapsuleButton>
            </div>
          </div>
        )}
      </GlassModal>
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
        <h1 className="db-title-page">Security &amp; Audit Vault</h1>
        <p className="mt-1 text-[#6E6E73] dark:text-[#8E8E93]">
          Administrator TOTP 2FA, active session governance, and tamper-evident SHA-256 hash-chained security logs.
        </p>
      </div>

      <div className="db-glass-card rounded-[28px] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <IconTile tone="blue" size="md">
              <ShieldCheck className="h-4 w-4" />
            </IconTile>
            <div>
              <h3 className="font-display text-sm font-bold text-[#111113] dark:text-white">Administrator TOTP 2FA</h3>
              <p className="text-[#6E6E73] dark:text-[#8E8E93]">
                Protect administrative sign-in with RFC 6238 TOTP verification.
              </p>
            </div>
          </div>
          <CapsuleButton
            type="button"
            variant="primary"
            onClick={async () => setMfaEnrollData(await client.enrollMfa())}
          >
            Enroll Authenticator
          </CapsuleButton>
        </div>
        {mfaEnrollData && (
          <div className="mt-4 space-y-2 rounded-[18px] border border-black/[0.08] bg-black/[0.03] p-4 dark:border-white/[0.1] dark:bg-white/[0.04]">
            <div>
              Secret: <code className="font-mono font-bold text-[#0A84FF]">{mfaEnrollData.secret}</code>
            </div>
            <div className="flex gap-2 pt-1">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="6-digit code"
                className="db-input font-mono"
              />
              <CapsuleButton
                type="button"
                variant="primary"
                onClick={async () => {
                  await client.verifyMfa(code);
                  setMfaEnrollData(null);
                  onBanner("success", "TOTP MFA verified and active.");
                }}
              >
                Verify
              </CapsuleButton>
            </div>
          </div>
        )}
      </div>

      <div className="db-glass-card rounded-[28px] p-6">
        <h3 className="mb-3 font-display text-sm font-bold text-[#111113] dark:text-white">Authorized Sessions</h3>
        <div className="apple-inset-group overflow-hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
          {sessions.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between px-4 py-3.5"
            >
              <div>
                <span className="font-semibold text-[#111113] dark:text-white">{s.device_name || "Session"}</span>{" "}
                {s.is_current && (
                  <span className="ml-1 rounded-full bg-[#30D158]/15 px-2 py-0.5 text-[10px] font-semibold text-[#1C8B3A] dark:text-[#30D158]">
                    Current
                  </span>
                )}
                <div className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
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
                  className="font-semibold text-[#FF453A] hover:underline"
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="db-glass-card rounded-[28px] p-6">
        <h3 className="mb-3 font-display text-sm font-bold text-[#111113] dark:text-white">
          Tamper-Evident Security Audit Chain (Preserved Across Activity Clears)
        </h3>
        <div className="max-h-80 space-y-1.5 overflow-y-auto font-mono text-[11px]">
          {auditEvents.map((ev) => (
            <div
              key={String(ev.id)}
              className="rounded-[14px] border border-black/[0.06] bg-black/[0.025] px-3.5 py-2 dark:border-white/[0.08] dark:bg-white/[0.04]"
            >
              <span className="font-bold text-[#0A84FF]">{String(ev.event_type)}</span> •{" "}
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
        <h1 className="db-title-page">Settings &amp; Preferences</h1>
        <p className="mt-1 text-[#6E6E73] dark:text-[#8E8E93]">
          Appearance, crystal notification chimes, storage allocation policy, Windows shell integration, and updates.
        </p>
      </div>

      {/* Appearance & Allocation */}
      <InsetGroup title="Appearance & Storage">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div>
            <div className="font-semibold text-[#111113] dark:text-white">Color Theme</div>
            <div className="text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
              Follow macOS/Windows system theme or force Daylight / Obsidian OLED
            </div>
          </div>
          <PillSegmentedControl<AppearanceMode>
            layoutGroupId="settingsAppearanceMode"
            value={appearanceMode}
            onChange={onChangeAppearance}
            options={[
              { id: "system", label: "Auto", icon: <Sparkles className="h-3.5 w-3.5" /> },
              { id: "light", label: "Light", icon: <Sun className="h-3.5 w-3.5" /> },
              { id: "dark", label: "OLED Dark", icon: <Moon className="h-3.5 w-3.5" /> },
            ]}
          />
        </div>

        <div className="flex items-center justify-between gap-3 px-4 py-3.5">
          <div>
            <div className="font-semibold text-[#111113] dark:text-white">Reduced Transparency</div>
            <div className="text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
              {reducedTransparency ? "High-contrast opaque surfaces enabled" : "Layered Liquid Glass translucency enabled"}
            </div>
          </div>
          <IosSwitch
            checked={reducedTransparency}
            onChange={() => onToggleReducedTransparency()}
            tone="blue"
            ariaLabel="Toggle Reduced Transparency"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div>
            <div className="font-semibold text-[#111113] dark:text-white">Default Pooled Allocation Policy</div>
            <div className="text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
              Applies when storing files inside Virtual Pooled Folders
            </div>
          </div>
          <select
            value={currentPolicy}
            onChange={async (e) => {
              const updated = await client.updateSettings({ default_allocation_policy: e.target.value });
              setSettingsData(updated);
              await onRefresh();
              onBanner("success", `Updated default allocation policy to ${e.target.value}`);
            }}
            className="db-input"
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
      </InsetGroup>

      {/* Notifications & Sound Assets */}
      <div className="db-glass-card space-y-4 rounded-[28px] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <IconTile tone="purple" size="md">
              <Bell className="h-4 w-4" />
            </IconTile>
            <div>
              <h3 className="font-display text-base font-bold text-[#111113] dark:text-white">
                Notifications &amp; Crystal Sound Chimes
              </h3>
              <p className="text-[#6E6E73] dark:text-[#8E8E93]">
                Original Apache-2.0 polyphonic glass chimes with deduplication across reconnects.
              </p>
            </div>
          </div>

          <CapsuleButton
            type="button"
            variant="secondary"
            onClick={() => playDriveBankSound("upload-complete", { forceTest: true })}
          >
            <Volume2 className="h-3.5 w-3.5 text-[#0A84FF]" />
            Play Test Sound
          </CapsuleButton>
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
            <div
              key={item.key}
              className="flex items-center justify-between gap-3 rounded-[18px] border border-black/[0.06] bg-black/[0.025] px-4 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.035]"
            >
              <span className="font-medium text-[#111113] dark:text-white">{item.label}</span>
              <IosSwitch
                checked={Boolean(notifPrefs[item.key])}
                onChange={(next) => updateNotif({ [item.key]: next })}
                ariaLabel={item.label}
              />
            </div>
          ))}
        </div>

        <div className="flex items-center gap-4 rounded-[18px] border border-black/[0.06] bg-black/[0.025] px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.035]">
          <span className="font-semibold text-[#111113] dark:text-white">Chime Volume</span>
          <input
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            value={notifPrefs.volume}
            onChange={(e) => updateNotif({ volume: Number(e.target.value) })}
            className="flex-1 accent-[#0A84FF]"
          />
          <span className="w-10 text-right tabular-nums font-mono text-[#111113] dark:text-white">
            {Math.round(notifPrefs.volume * 100)}%
          </span>
        </div>
      </div>

      {/* Native Windows Shell & Auto-Updates */}
      {desktopBridge && desktopState && (
        <div className="db-glass-card space-y-4 rounded-[28px] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display text-base font-bold text-[#111113] dark:text-white">
              Windows 10/11 Desktop &amp; Software Updates
            </h3>
            {onCheckDesktopUpdates && (
              <CapsuleButton type="button" variant="primary" onClick={() => void onCheckDesktopUpdates()}>
                <RefreshCw className="h-3.5 w-3.5" />
                Check for Updates
              </CapsuleButton>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-[18px] border border-black/[0.06] bg-black/[0.025] px-4 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.035]">
              <span className="font-medium text-[#111113] dark:text-white">Minimize to System Tray on close</span>
              <IosSwitch
                checked={desktopState.config.minimizeToTray}
                onChange={async (next) => {
                  await desktopBridge.updatePreferences({ minimizeToTray: next });
                  await onReloadDesktopState?.();
                }}
                ariaLabel="Minimize to System Tray"
              />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-[18px] border border-black/[0.06] bg-black/[0.025] px-4 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.035]">
              <span className="font-medium text-[#111113] dark:text-white">Launch at Windows sign-in</span>
              <IosSwitch
                checked={desktopState.config.launchAtStartup}
                onChange={async (next) => {
                  await desktopBridge.updatePreferences({ launchAtStartup: next });
                  await onReloadDesktopState?.();
                }}
                ariaLabel="Launch at startup"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[18px] border border-black/[0.06] bg-black/[0.025] p-3.5 dark:border-white/[0.08] dark:bg-white/[0.035]">
            <div>
              <div className="text-[10px] text-[#8E8E93]">Default Download Directory</div>
              <div className="font-mono text-[#111113] dark:text-[#E5E5EA]">{desktopState.config.downloadDir}</div>
            </div>
            <CapsuleButton
              type="button"
              variant="secondary"
              onClick={async () => {
                await desktopBridge.pickDownloadDir();
                await onReloadDesktopState?.();
              }}
            >
              Change Folder
            </CapsuleButton>
          </div>
        </div>
      )}

      {/* About Card */}
      <div className="db-glass-card rounded-[28px] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-[#111113] dark:text-white">
              DriveBank V3.0.0 — Apple Liquid Glass Edition
            </h3>
            <p className="mt-1 text-[#6E6E73] dark:text-[#8E8E93]">
              Apache License 2.0 • Physical &amp; Pooled Google Drive Routing • 27-Tool MCP &amp; SDKs • Ed25519 Signed Auto-Updates
            </p>
          </div>
          <span className="rounded-full bg-[#0A84FF]/[0.14] px-3.5 py-1 font-mono font-bold text-[#0A84FF]">
            v3.0.0
          </span>
        </div>
      </div>
    </div>
  );
}
