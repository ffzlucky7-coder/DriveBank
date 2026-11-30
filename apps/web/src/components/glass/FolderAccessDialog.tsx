"use client";

import React, { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  Cloud,
  FolderLock,
  Layers,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { DriveBankClient } from "@drivebank/sdk";
import type { FolderGrantDTO, MuseConnectorDTO, VirtualFolderDTO } from "@drivebank/shared";
import { formatRelativeDate } from "@/lib/format";
import {
  AppleSprings,
  CapsuleButton,
  IconTile,
  InsetGroup,
  IosSwitch,
} from "@/components/apple/LiquidPrimitives";

interface FolderAccessDialogProps {
  client: DriveBankClient;
  folder: VirtualFolderDTO;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onBanner: (kind: "info" | "error" | "success", text: string) => void;
}

export function FolderAccessDialog({
  client,
  folder,
  onClose,
  onUpdated,
  onBanner,
}: FolderAccessDialogProps) {
  const [connectors, setConnectors] = useState<MuseConnectorDTO[]>([]);
  const [grants, setGrants] = useState<FolderGrantDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [selectedConnectorId, setSelectedConnectorId] = useState("");
  const [canRead, setCanRead] = useState(true);
  const [canUpload, setCanUpload] = useState(true);
  const [canCreateSubfolders, setCanCreateSubfolders] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [canRename, setCanRename] = useState(false);
  const [canMove, setCanMove] = useState(false);
  const [canTrash, setCanTrash] = useState(false);
  const [canDelete, setCanDelete] = useState(false);
  const [canRestore, setCanRestore] = useState(false);
  const [recursive, setRecursive] = useState(true);

  const isPhysical = folder.destination_type === "PHYSICAL_PROVIDER_FOLDER" || Boolean(folder.google_account_id);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const [connList, grantRes] = await Promise.all([
        client.listConnectors(),
        client.listFolderGrants(folder.id),
      ]);
      const activeConns = connList.filter((c) => c.status === "active");
      setConnectors(activeConns);
      setGrants(grantRes.grants);
      if (activeConns.length > 0 && !selectedConnectorId) {
        setSelectedConnectorId(activeConns[0].id);
      }
    } catch (err) {
      onBanner("error", err instanceof Error ? err.message : "Failed to load folder permissions");
    } finally {
      setLoading(false);
    }
  }, [client, folder.id, onBanner, selectedConnectorId]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    const existing = grants.find((g) => g.connector_id === selectedConnectorId);
    if (existing) {
      setCanRead(existing.can_read);
      setCanUpload(existing.can_upload);
      setCanCreateSubfolders(existing.can_create_subfolders);
      setCanEdit(Boolean(existing.can_edit));
      setCanRename(existing.can_rename);
      setCanMove(existing.can_move);
      setCanTrash(existing.can_trash);
      setCanDelete(Boolean(existing.can_delete));
      setCanRestore(existing.can_restore);
      setRecursive(existing.recursive);
    } else {
      setCanRead(true);
      setCanUpload(true);
      setCanCreateSubfolders(false);
      setCanEdit(false);
      setCanRename(false);
      setCanMove(false);
      setCanTrash(false);
      setCanDelete(false);
      setCanRestore(false);
      setRecursive(true);
    }
  }, [grants, selectedConnectorId]);

  const applyPreset = (preset: "read_only" | "collaborate" | "full") => {
    if (preset === "read_only") {
      setCanRead(true);
      setCanUpload(false);
      setCanCreateSubfolders(false);
      setCanEdit(false);
      setCanRename(false);
      setCanMove(false);
      setCanTrash(false);
      setCanDelete(false);
      setCanRestore(false);
    } else if (preset === "collaborate") {
      setCanRead(true);
      setCanUpload(true);
      setCanCreateSubfolders(true);
      setCanEdit(true);
      setCanRename(true);
      setCanMove(false);
      setCanTrash(true);
      setCanDelete(false);
      setCanRestore(true);
    } else {
      setCanRead(true);
      setCanUpload(true);
      setCanCreateSubfolders(true);
      setCanEdit(true);
      setCanRename(true);
      setCanMove(true);
      setCanTrash(true);
      setCanDelete(true);
      setCanRestore(true);
      setRecursive(true);
    }
  };

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConnectorId) return;
    setSaving(true);
    try {
      const updated = await client.upsertFolderGrant(folder.id, {
        connector_id: selectedConnectorId,
        can_read: canRead,
        can_upload: canUpload,
        can_create_subfolders: canCreateSubfolders,
        can_edit: canEdit,
        can_rename: canRename,
        can_move: canMove,
        can_trash: canTrash,
        can_delete: canDelete,
        can_restore: canRestore,
        recursive,
      });
      setGrants(updated.grants);
      await onUpdated();
      onBanner("success", `Updated agent access permissions for '${folder.name}'.`);
    } catch (err) {
      onBanner("error", err instanceof Error ? err.message : "Failed to grant folder access");
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async (connectorId: string, connectorName: string) => {
    try {
      await client.revokeFolderGrant(folder.id, connectorId);
      setGrants((prev) => prev.filter((g) => g.connector_id !== connectorId));
      await onUpdated();
      onBanner("info", `Revoked '${connectorName}' access to '${folder.name}'.`);
    } catch (err) {
      onBanner("error", err instanceof Error ? err.message : "Failed to revoke folder access");
    }
  };

  const toggles = [
    { label: "Read & browse", desc: "List files & download contents", val: canRead, set: setCanRead },
    { label: "Create & upload files", desc: isPhysical ? "Writes straight to this Google Drive folder" : "Streams into workspace", val: canUpload, set: setCanUpload },
    { label: "Edit existing files", desc: "Update code & text in-place (no Drive duplicates)", val: canEdit, set: setCanEdit },
    { label: "Create subfolders", desc: isPhysical ? "Creates real Google Drive subfolders" : "Creates virtual subfolders", val: canCreateSubfolders, set: setCanCreateSubfolders },
    { label: "Rename files", desc: "Rename files in Drive & VFS", val: canRename, set: setCanRename },
    { label: "Move files", desc: "Reassign parent folder in Drive", val: canMove, set: setCanMove },
    { label: "Move to Recycle Bin", desc: "Recoverable trash-first removal", val: canTrash, set: setCanTrash },
    { label: "Permanent delete", desc: "Irreversibly purge files from Google Drive", val: canDelete, set: setCanDelete },
    { label: "Restore from Trash", desc: "Recover trashed items back to Drive", val: canRestore, set: setCanRestore },
    { label: "Recursive child folders", desc: "Apply automatically to nested folders", val: recursive, set: setRecursive },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={AppleSprings.sheetEase}
        onClick={(e) => e.stopPropagation()}
        className="db-glass-panel max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[28px] p-6 text-xs"
      >
        <div className="flex items-start justify-between gap-4 border-b border-black/[0.08] pb-4 dark:border-white/[0.1]">
          <div className="flex items-start gap-3.5">
            <IconTile tone="blue" size="lg">
              <FolderLock className="h-5 w-5" />
            </IconTile>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold text-black dark:text-white">
                  Grant Agent Access
                </h3>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                    isPhysical
                      ? "bg-[#0A84FF]/[0.12] text-[#0A84FF]"
                      : "bg-[#30D158]/[0.14] text-[#1E9E43] dark:text-[#30D158]"
                  }`}
                >
                  {isPhysical ? <Cloud className="h-3 w-3" /> : <Layers className="h-3 w-3" />}
                  {isPhysical ? "Physical Google Drive Folder" : "Virtual Pooled Folder"}
                </span>
              </div>
              <p className="mt-1 font-mono text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                {folder.virtual_path}
              </p>
              {folder.account_email && (
                <p className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                  Account: <strong className="text-black dark:text-white">{folder.account_email}</strong> — edits &amp; deletes sync live with Google Drive.
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#6E6E73] transition hover:bg-black/[0.06] hover:text-black dark:text-[#8E8E93] dark:hover:bg-white/[0.1] dark:hover:text-white"
            aria-label="Close permissions dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Active Grants */}
        <div className="mt-4">
          {loading ? (
            <div className="apple-inset-group p-4 text-center text-[#6E6E73] dark:text-[#8E8E93]">
              Loading authorized connectors…
            </div>
          ) : grants.length === 0 ? (
            <div className="apple-inset-group border-dashed p-4 text-center text-[#6E6E73] dark:text-[#8E8E93]">
              No connector has explicit folder-level access yet. Select a connector below to configure capabilities.
            </div>
          ) : (
            <InsetGroup title={`Active Folder Grants (${grants.length})`}>
              {grants.map((g) => {
                const badges = [
                  g.can_read && "Read",
                  g.can_upload && "Create/Upload",
                  g.can_edit && "Edit",
                  g.can_create_subfolders && "Subfolders",
                  g.can_rename && "Rename",
                  g.can_move && "Move",
                  g.can_trash && "Trash",
                  g.can_delete && "Delete",
                  g.can_restore && "Restore",
                ].filter(Boolean) as string[];

                return (
                  <div
                    key={g.grant_id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Sparkles className="h-3.5 w-3.5 text-[#0A84FF]" />
                        <span className="font-semibold text-black dark:text-white">{g.connector_name}</span>
                        {g.recursive && (
                          <span className="rounded-full bg-[#0A84FF]/[0.12] px-2 py-0.5 text-[10px] font-semibold text-[#0A84FF]">
                            Recursive
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {badges.map((b) => (
                          <span
                            key={b}
                            className="rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-medium text-[#6E6E73] shadow-xs dark:bg-[#2C2C2E] dark:text-[#AEAEB2]"
                          >
                            {b}
                          </span>
                        ))}
                      </div>
                      <div className="mt-1 text-[10px] text-[#AEAEB2] dark:text-[#636366]">
                        Granted {formatRelativeDate(g.granted_at)}
                        {g.last_activity_at ? ` • Used ${formatRelativeDate(g.last_activity_at)}` : ""}
                      </div>
                    </div>

                    <CapsuleButton
                      type="button"
                      variant="ghost"
                      onClick={() => void handleRevoke(g.connector_id, g.connector_name)}
                      className="text-[#FF453A] hover:bg-[#FF453A]/10 hover:text-[#FF453A]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Revoke
                    </CapsuleButton>
                  </div>
                );
              })}
            </InsetGroup>
          )}
        </div>

        {/* Form */}
        <form onSubmit={handleGrant} className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#8E8E93]">
              Muse / Agent Connector
            </label>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => applyPreset("read_only")}
                className="rounded-full border border-black/[0.08] bg-black/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#6E6E73] hover:text-black dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#AEAEB2] dark:hover:text-white"
              >
                Read-Only
              </button>
              <button
                type="button"
                onClick={() => applyPreset("collaborate")}
                className="rounded-full border border-black/[0.08] bg-black/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#6E6E73] hover:text-black dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#AEAEB2] dark:hover:text-white"
              >
                Create &amp; Edit
              </button>
              <button
                type="button"
                onClick={() => applyPreset("full")}
                className="rounded-full bg-[#0A84FF]/[0.12] px-2.5 py-1 text-[11px] font-semibold text-[#0A84FF] hover:bg-[#0A84FF]/20"
              >
                Full Agent Control
              </button>
            </div>
          </div>

          {connectors.length === 0 ? (
            <div className="rounded-2xl bg-[#FF9F0A]/[0.12] p-3 text-[#B36A00] dark:text-[#FF9F0A]">
              No active connectors found. Create one in <strong>Agent Connectors</strong> first.
            </div>
          ) : (
            <select
              value={selectedConnectorId}
              onChange={(e) => setSelectedConnectorId(e.target.value)}
              className="db-input w-full"
            >
              {connectors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.workspace_slug})
                </option>
              ))}
            </select>
          )}

          <InsetGroup
            title="Capabilities"
            footer="Granted permissions strictly enforce folder scope and respect Google Drive file-level write capabilities."
          >
            {toggles.map((opt) => (
              <div key={opt.label} className="flex items-center justify-between gap-4 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="font-semibold text-black dark:text-white">{opt.label}</div>
                  <div className="text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">{opt.desc}</div>
                </div>
                <IosSwitch
                  checked={opt.val}
                  onChange={opt.set}
                  tone={opt.label === "Permanent delete" ? "blue" : "green"}
                  ariaLabel={opt.label}
                />
              </div>
            ))}
          </InsetGroup>

          <div className="flex items-center justify-between gap-2 pt-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[#30D158]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Audit-logged per token
            </span>
            <div className="flex items-center gap-2">
              <CapsuleButton type="button" variant="secondary" onClick={onClose}>
                Cancel
              </CapsuleButton>
              <CapsuleButton
                type="submit"
                variant="primary"
                disabled={saving || connectors.length === 0}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {saving ? "Saving…" : "Save Folder Access"}
              </CapsuleButton>
            </div>
          </div>
        </form>
      </motion.div>
    </div>
  );
}
