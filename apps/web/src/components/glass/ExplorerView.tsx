"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Cloud,
  Columns3,
  Copy,
  Download,
  Edit3,
  Eye,
  File as FileIcon,
  FileArchive,
  FileCode,
  FilePlus2,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderLock,
  FolderPlus,
  FolderUp,
  Grid,
  HardDrive,
  Home,
  Image as ImageIcon,
  Layers,
  List,
  Music,
  PanelRight,
  Pencil,
  Plus,
  Scissors,
  Search,
  Share2,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { DriveBankClient } from "@drivebank/sdk";
import type { GoogleAccountDTO, VirtualFileDTO, VirtualFolderDTO } from "@drivebank/shared";
import { formatBytes, formatRelativeDate, formatSpeed } from "@/lib/format";
import { AppleSprings, CapsuleButton, IconTile, PillSegmentedControl } from "../apple/LiquidPrimitives";
import { FolderAccessDialog } from "./FolderAccessDialog";
import { useTransferStore } from "./TransferStoreProvider";

type SpecialExplorerMode = "folder" | "home" | "starred" | "recent" | "shared";
type SharedScope = "all" | "with_me" | "by_me";

function isEditableTextFile(vf: VirtualFileDTO): boolean {
  if (!vf.write_authorized || vf.is_google_native) return false;
  if (vf.size_bytes > 2 * 1024 * 1024) return false;
  const n = vf.name.toLowerCase();
  return (
    vf.mime_type.startsWith("text/") ||
    vf.mime_type.includes("json") ||
    vf.mime_type.includes("xml") ||
    [".md", ".txt", ".json", ".yaml", ".yml", ".py", ".ts", ".tsx", ".js", ".jsx", ".css", ".html", ".sql", ".sh", ".env", ".csv", ".toml"].some(
      (ext) => n.endsWith(ext)
    )
  );
}

interface ExplorerViewProps {
  client: DriveBankClient;
  accounts: GoogleAccountDTO[];
  folderTree: VirtualFolderDTO[];
  currentPath: string;
  setCurrentPath: (p: string) => void;
  listing: Awaited<ReturnType<DriveBankClient["listFolder"]>> | null;
  accountFilter: string;
  setAccountFilter: (v: string) => void;
  mimeFilter: string;
  setMimeFilter: (v: string) => void;
  sortBy: string;
  setSortBy: (v: string) => void;
  onRefresh: () => Promise<void>;
  onUploadBrowserFiles: (files: FileList | File[] | null, targetPathOverride?: string, targetFolderIdOverride?: string) => Promise<void>;
  onNativeDesktopUpload?: (remoteFolderPath: string) => Promise<void>;
  onDownloadFile: (vf: VirtualFileDTO) => Promise<void>;
  onNavigateModule?: (mod: string) => void;
  onBanner: (kind: "info" | "error" | "success", text: string) => void;
}

const VIRTUAL_ROW_HEIGHT = 56;
const OVERSCAN_ROWS = 10;

export function ExplorerView({
  client,
  accounts,
  folderTree,
  currentPath,
  setCurrentPath,
  listing,
  accountFilter,
  setAccountFilter,
  mimeFilter,
  setMimeFilter,
  sortBy,
  setSortBy,
  onRefresh,
  onUploadBrowserFiles,
  onNativeDesktopUpload,
  onDownloadFile,
  onNavigateModule,
  onBanner,
}: ExplorerViewProps) {
  const { activeTransfers } = useTransferStore();

  const [specialMode, setSpecialMode] = useState<SpecialExplorerMode>("folder");
  const [sharedScope, setSharedScope] = useState<SharedScope>("all");
  const [specialData, setSpecialData] = useState<{
    folders: VirtualFolderDTO[];
    files: VirtualFileDTO[];
  } | null>(null);

  const [viewMode, setViewMode] = useState<"grid" | "list" | "columns">("list");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [detailsOpen, setDetailsOpen] = useState<boolean>(false);
  const [leftWidth, setLeftWidth] = useState<number>(216);
  const [rightWidth, setRightWidth] = useState<number>(308);

  // Navigation history stack (Back / Forward)
  const [history, setHistory] = useState<string[]>(["/DriveBank"]);
  const [historyIdx, setHistoryIdx] = useState<number>(0);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<{
    folders: VirtualFolderDTO[];
    files: VirtualFileDTO[];
  } | null>(null);

  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  const [selectedFolder, setSelectedFolder] = useState<VirtualFolderDTO | null>(null);
  const [previewFile, setPreviewFile] = useState<{ file: VirtualFileDTO; text?: string } | null>(null);
  const [clipboardItem, setClipboardItem] = useState<{ mode: "copy" | "cut"; file: VirtualFileDTO } | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [newFolderModal, setNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [createTextModal, setCreateTextModal] = useState<{
    open: boolean;
    filename: string;
    content: string;
    mimeType: string;
    saving: boolean;
  }>({ open: false, filename: "", content: "", mimeType: "text/plain; charset=utf-8", saving: false });
  const [editTarget, setEditTarget] = useState<{
    file: VirtualFileDTO;
    content: string;
    saving: boolean;
  } | null>(null);
  const [permanentDeleteTarget, setPermanentDeleteTarget] = useState<VirtualFileDTO | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ file: VirtualFileDTO; value: string } | null>(null);
  const [moveTarget, setMoveTarget] = useState<{ file: VirtualFileDTO; destPath: string } | null>(null);
  const [grantDialogFolder, setGrantDialogFolder] = useState<VirtualFolderDTO | null>(null);

  const [contextMenu, setContextMenu] = useState<
    | { x: number; y: number; kind: "file"; file: VirtualFileDTO }
    | { x: number; y: number; kind: "folder"; folder: VirtualFolderDTO }
    | null
  >(null);

  const listViewportRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dirInputRef = useRef<HTMLInputElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  // Restore saved panel widths & Apple Finder List default
  useEffect(() => {
    try {
      const savedView = window.localStorage.getItem("db_explorer_view_v3") as "grid" | "list" | "columns" | null;
      if (savedView && ["grid", "list", "columns"].includes(savedView)) setViewMode(savedView);
      const savedLw = Number(window.localStorage.getItem("db_explorer_lw"));
      if (savedLw >= 180 && savedLw <= 320) setLeftWidth(savedLw);
      const savedRw = Number(window.localStorage.getItem("db_explorer_rw"));
      if (savedRw >= 260 && savedRw <= 420) setRightWidth(savedRw);
      const savedDet = window.localStorage.getItem("db_explorer_details_v3");
      if (savedDet === "1") setDetailsOpen(true);
    } catch {
      // Ignore storage access error
    }
  }, []);

  const navigateToPath = useCallback(
    (nextPath: string) => {
      setSpecialMode("folder");
      setSearchResults(null);
      setSelectedFileIds(new Set());
      setSelectedFolder(null);
      setCurrentPath(nextPath);
      setHistory((prev) => {
        const truncated = prev.slice(0, historyIdx + 1);
        if (truncated[truncated.length - 1] === nextPath) return truncated;
        const nextArr = [...truncated, nextPath];
        setHistoryIdx(nextArr.length - 1);
        return nextArr;
      });
    },
    [historyIdx, setCurrentPath]
  );

  const loadSpecialView = useCallback(
    async (mode: Exclude<SpecialExplorerMode, "folder">, scopeOverride?: SharedScope) => {
      setSpecialMode(mode);
      setSearchResults(null);
      setSelectedFileIds(new Set());
      const effScope = scopeOverride ?? sharedScope;
      try {
        const res = await client.getExplorerSpecialView(mode, 100, effScope);
        setSpecialData({ folders: res.folders, files: res.files });
      } catch (err) {
        onBanner("error", err instanceof Error ? err.message : "Failed to load explorer view");
      }
    },
    [client, onBanner, sharedScope]
  );

  const displayedFolders = useMemo(() => {
    const base =
      searchResults !== null
        ? searchResults.folders
        : specialMode !== "folder"
        ? specialData?.folders || []
        : listing?.folders || [];
    const copy = [...base];
    const dir = sortDir === "asc" ? 1 : -1;
    copy.sort((a, b) => {
      if (sortBy === "modified_at") {
        return (new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime()) * dir;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) * dir;
    });
    return copy;
  }, [listing?.folders, searchResults, sortBy, sortDir, specialData?.folders, specialMode]);

  const displayedFiles = useMemo(() => {
    const base =
      searchResults !== null
        ? searchResults.files
        : specialMode !== "folder"
        ? specialData?.files || []
        : listing?.files || [];
    const copy = [...base];
    const dir = sortDir === "asc" ? 1 : -1;
    copy.sort((a, b) => {
      if (sortBy === "size_bytes") return (Number(a.size_bytes) - Number(b.size_bytes)) * dir;
      if (sortBy === "modified_at") {
        return (new Date(a.modified_at).getTime() - new Date(b.modified_at).getTime()) * dir;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) * dir;
    });
    return copy;
  }, [listing?.files, searchResults, sortBy, sortDir, specialData?.files, specialMode]);

  const activeTransferByFilename = useMemo(() => {
    const map = new Map<string, { pct: number; speedBps: number; status: string }>();
    for (const t of activeTransfers) {
      map.set(t.filename, {
        pct: Math.round(t.progress_percent || 0),
        speedBps: t.speed_bps || 0,
        status: t.phase || t.status,
      });
    }
    return map;
  }, [activeTransfers]);

  useEffect(() => {
    const el = listViewportRef.current;
    if (!el) return;
    const updateSize = () => setViewportHeight(el.clientHeight || 600);
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode]);

  useEffect(() => {
    const closeTransient = () => {
      setContextMenu(null);
      setNewMenuOpen(false);
    };
    window.addEventListener("click", closeTransient);
    return () => window.removeEventListener("click", closeTransient);
  }, []);

  const handleInspectFile = useCallback(
    async (vf: VirtualFileDTO) => {
      setSelectedFolder(null);
      if (
        vf.size_bytes <= 1024 * 1024 &&
        (vf.mime_type.startsWith("text/") ||
          vf.mime_type.includes("json") ||
          vf.name.endsWith(".md") ||
          vf.name.endsWith(".txt") ||
          vf.name.endsWith(".py") ||
          vf.name.endsWith(".ts") ||
          vf.name.endsWith(".tsx"))
      ) {
        try {
          const txt = await client.readText(vf.id);
          setPreviewFile({ file: vf, text: txt.content });
          return;
        } catch {
          // Fall back to metadata inspector
        }
      }
      setPreviewFile({ file: vf });
    },
    [client]
  );

  const handleOpenEditor = useCallback(
    async (vf: VirtualFileDTO) => {
      try {
        const txt = await client.readText(vf.id);
        setEditTarget({ file: vf, content: txt.content, saving: false });
      } catch (err) {
        onBanner("error", err instanceof Error ? err.message : "Could not open text editor for this file");
      }
    },
    [client, onBanner]
  );

  const handleSaveEditedText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditTarget((prev) => (prev ? { ...prev, saving: true } : null));
    try {
      const updated = await client.editText(editTarget.file.id, { content: editTarget.content });
      setPreviewFile({ file: updated, text: editTarget.content });
      setEditTarget(null);
      await onRefresh();
      if (specialMode !== "folder") await loadSpecialView(specialMode);
      onBanner("success", `Updated '${updated.name}' (v${updated.version_number}) in Google Drive.`);
    } catch (err) {
      setEditTarget((prev) => (prev ? { ...prev, saving: false } : null));
      onBanner("error", err instanceof Error ? err.message : "Failed to save edits");
    }
  };

  const handleCreateTextFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const fname = createTextModal.filename.trim();
    if (!fname) return;
    setCreateTextModal((prev) => ({ ...prev, saving: true }));
    try {
      const created = await client.writeText(currentPath, fname, createTextModal.content, listing?.folder.id, {
        mimeType: createTextModal.mimeType,
        overwrite: false,
      });
      setCreateTextModal({ open: false, filename: "", content: "", mimeType: "text/plain; charset=utf-8", saving: false });
      await onRefresh();
      setPreviewFile({ file: created, text: createTextModal.content });
      onBanner("success", `Created '${created.name}' inside '${currentPath.split("/").pop()}'.`);
    } catch (err) {
      setCreateTextModal((prev) => ({ ...prev, saving: false }));
      onBanner("error", err instanceof Error ? err.message : "Create file failed");
    }
  };

  const handlePermanentDeleteFile = async (vf: VirtualFileDTO) => {
    try {
      await client.deleteFile(vf.id, true);
      setPermanentDeleteTarget(null);
      setSelectedFileIds((prev) => {
        const next = new Set(prev);
        next.delete(vf.id);
        return next;
      });
      if (previewFile?.file.id === vf.id) setPreviewFile(null);
      await onRefresh();
      if (specialMode !== "folder") await loadSpecialView(specialMode);
      onBanner("success", `Permanently deleted '${vf.name}' from DriveBank and Google Drive.`);
    } catch (err) {
      onBanner("error", err instanceof Error ? err.message : "Permanent delete failed");
    }
  };

  const handleTrashFiles = useCallback(
    async (ids: string[]) => {
      if (!ids.length) return;
      try {
        await client.bulkFileOperation({
          action: "trash",
          file_ids: ids,
          confirm_destructive: true,
        });
        setSelectedFileIds(new Set());
        if (previewFile && ids.includes(previewFile.file.id)) {
          setPreviewFile(null);
        }
        await onRefresh();
        if (specialMode !== "folder") await loadSpecialView(specialMode);
        onBanner("success", `Moved ${ids.length} item(s) to Recycle Bin.`);
      } catch (err) {
        onBanner("error", err instanceof Error ? err.message : "Move to Recycle Bin failed");
      }
    },
    [client, loadSpecialView, onBanner, onRefresh, previewFile, specialMode]
  );

  const handleDeleteFolder = useCallback(
    async (sf: VirtualFolderDTO) => {
      try {
        const res = await client.deleteFolder(sf.id);
        await onRefresh();
        onBanner(
          "success",
          res.permanent
            ? `Deleted empty folder '${sf.name}'.`
            : `Moved folder '${sf.name}' (${res.trashed_files} files) to Recycle Bin.`
        );
      } catch (err) {
        onBanner("error", err instanceof Error ? err.message : "Delete folder failed");
      }
    },
    [client, onBanner, onRefresh]
  );

  const handlePasteClipboard = useCallback(async () => {
    if (!clipboardItem) return;
    try {
      if (clipboardItem.mode === "copy") {
        await client.copyFile(clipboardItem.file.id, currentPath, undefined, listing?.folder.id);
        onBanner("success", `Copied '${clipboardItem.file.name}' into ${listing?.folder.name || currentPath}.`);
      } else {
        await client.renameOrMoveFile(clipboardItem.file.id, {
          destination_folder_id: listing?.folder.id,
          destination_path: currentPath,
        });
        setClipboardItem(null);
        onBanner("success", `Moved '${clipboardItem.file.name}' into ${listing?.folder.name || currentPath}.`);
      }
      await onRefresh();
    } catch (err) {
      onBanner("error", err instanceof Error ? err.message : "Paste operation failed");
    }
  }, [clipboardItem, client, currentPath, listing?.folder.id, listing?.folder.name, onBanner, onRefresh]);

  const handleToggleFileStar = async (vf: VirtualFileDTO, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      const res = await client.toggleFileStar(vf.id);
      await onRefresh();
      if (specialMode !== "folder") await loadSpecialView(specialMode);
      onBanner("info", res.is_starred ? `Starred '${vf.name}'.` : `Removed star from '${vf.name}'.`);
    } catch (err) {
      onBanner("error", err instanceof Error ? err.message : "Star update failed");
    }
  };

  const handleToggleFolderStar = async (sf: VirtualFolderDTO, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      const res = await client.toggleFolderStar(sf.id);
      await onRefresh();
      if (specialMode !== "folder") await loadSpecialView(specialMode);
      onBanner("info", res.is_starred ? `Starred folder '${sf.name}'.` : `Unstarred '${sf.name}'.`);
    } catch (err) {
      onBanner("error", err instanceof Error ? err.message : "Star update failed");
    }
  };

  // Recursive directory upload handler (`webkitRelativePath`)
  const handleDirectorySelection = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const items = Array.from(files);
    const createdDirs = new Set<string>();
    const baseFolder = currentPath.replace(/\/+$/, "");

    for (const file of items) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const parts = rel.split("/").filter(Boolean);
      let destPath = baseFolder;
      if (parts.length > 1) {
        const subSegments = parts.slice(0, -1);
        let curParent = baseFolder;
        for (const seg of subSegments) {
          const nextDir = `${curParent}/${seg}`;
          if (!createdDirs.has(nextDir)) {
            await client.createFolder(seg, curParent).catch(() => {});
            createdDirs.add(nextDir);
          }
          curParent = nextDir;
        }
        destPath = curParent;
      }
      await onUploadBrowserFiles([file], destPath);
    }
  };

  // Keyboard shortcuts: Ctrl+A, Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+F, F2, Delete, Escape (Section 12)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        if (e.key === "Escape") {
          (e.target as HTMLElement).blur();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape") {
        setContextMenu(null);
        setSelectedFileIds(new Set());
        setSelectedFolder(null);
        setRenameTarget(null);
        setMoveTarget(null);
        setEditTarget(null);
        setCreateTextModal((prev) => ({ ...prev, open: false }));
        setPermanentDeleteTarget(null);
        setNewFolderModal(false);
        setGrantDialogFolder(null);
      } else if (e.key === "Delete" && selectedFileIds.size > 0) {
        e.preventDefault();
        void handleTrashFiles(Array.from(selectedFileIds));
      } else if (e.key === "F2" && selectedFileIds.size === 1) {
        e.preventDefault();
        const onlyId = Array.from(selectedFileIds)[0];
        const vf = displayedFiles.find((f) => f.id === onlyId);
        if (vf && vf.write_authorized) {
          setRenameTarget({ file: vf, value: vf.name });
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedFileIds(new Set(displayedFiles.map((f) => f.id)));
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && selectedFileIds.size === 1) {
        const onlyId = Array.from(selectedFileIds)[0];
        const vf = displayedFiles.find((f) => f.id === onlyId);
        if (vf) {
          setClipboardItem({ mode: "copy", file: vf });
          onBanner("info", `Copied '${vf.name}' to clipboard (Ctrl+V to paste).`);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x" && selectedFileIds.size === 1) {
        const onlyId = Array.from(selectedFileIds)[0];
        const vf = displayedFiles.find((f) => f.id === onlyId);
        if (vf && vf.write_authorized) {
          setClipboardItem({ mode: "cut", file: vf });
          onBanner("info", `Cut '${vf.name}' (Ctrl+V in target folder to move).`);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v" && clipboardItem) {
        e.preventDefault();
        void handlePasteClipboard();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clipboardItem, displayedFiles, handlePasteClipboard, handleTrashFiles, onBanner, selectedFileIds]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    try {
      const [fileRes, folderRes] = await Promise.all([
        client.searchFiles(q, accountFilter || undefined, mimeFilter || undefined),
        client.searchFolders(q, undefined, accountFilter || undefined, 30),
      ]);
      setSearchResults({ folders: folderRes.folders, files: fileRes.results });
    } catch (err) {
      onBanner("error", err instanceof Error ? err.message : "Search failed");
    }
  };

  // Virtualized rows combining folders + files for List view
  const combinedItems = useMemo(() => {
    const out: Array<{ kind: "folder"; folder: VirtualFolderDTO } | { kind: "file"; file: VirtualFileDTO }> = [];
    for (const f of displayedFolders) out.push({ kind: "folder", folder: f });
    for (const vf of displayedFiles) out.push({ kind: "file", file: vf });
    return out;
  }, [displayedFiles, displayedFolders]);

  const totalListHeight = combinedItems.length * VIRTUAL_ROW_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / VIRTUAL_ROW_HEIGHT) - OVERSCAN_ROWS);
  const endIdx = Math.min(
    combinedItems.length,
    Math.ceil((scrollTop + viewportHeight) / VIRTUAL_ROW_HEIGHT) + OVERSCAN_ROWS
  );
  const visibleSlice = combinedItems.slice(startIdx, endIdx);

  // Miller Column ancestor folders
  const columnLevels = useMemo(() => {
    const parts = currentPath.split("/").filter(Boolean);
    const cols: Array<{ parentPath: string; selectedChildPath: string; folders: VirtualFolderDTO[] }> = [];
    let accPath = "";
    for (let i = 0; i < parts.length; i++) {
      accPath += `/${parts[i]}`;
      const folderNode = folderTree.find((f) => f.virtual_path === accPath);
      if (!folderNode) continue;
      const children = folderTree.filter((f) => f.parent_id === folderNode.id && !f.is_trashed);
      const nextSelected = i + 1 < parts.length ? `${accPath}/${parts[i + 1]}` : "";
      cols.push({ parentPath: accPath, selectedChildPath: nextSelected, folders: children });
    }
    return cols;
  }, [currentPath, folderTree]);

  const startResizeLeft = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initial = leftWidth;
    const onMove = (mv: MouseEvent) => {
      const next = Math.max(185, Math.min(350, initial + (mv.clientX - startX)));
      setLeftWidth(next);
      window.localStorage.setItem("db_explorer_lw", String(next));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startResizeRight = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initial = rightWidth;
    const onMove = (mv: MouseEvent) => {
      const next = Math.max(260, Math.min(430, initial - (mv.clientX - startX)));
      setRightWidth(next);
      window.localStorage.setItem("db_explorer_rw", String(next));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const activeDetailsFolder = selectedFolder || (previewFile ? null : listing?.folder || null);

  return (
    <div className="relative flex h-[calc(100vh-5.75rem)] select-none gap-2">
      {/* Hidden Upload Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void onUploadBrowserFiles(e.target.files, currentPath, listing?.folder.id);
          e.target.value = "";
        }}
      />
      <input
        ref={(el) => {
          dirInputRef.current = el;
          if (el) {
            el.setAttribute("webkitdirectory", "");
            el.setAttribute("directory", "");
          }
        }}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleDirectorySelection(e.target.files);
          e.target.value = "";
        }}
      />

      {/* LEFT RESIZABLE EXPLORER SIDEBAR */}
      <div
        style={{ width: `${leftWidth}px` }}
        className="db-glass-card hidden shrink-0 flex-col overflow-hidden rounded-[24px] p-3 lg:flex"
      >
        {/* Prominent + New Menu */}
        <div className="relative mb-3">
          <CapsuleButton
            type="button"
            variant="primary"
            onClick={(e) => {
              e.stopPropagation();
              setNewMenuOpen((v) => !v);
            }}
            className="w-full justify-center py-2 text-[13px]"
          >
            <Plus className="h-4 w-4" />
            <span>New</span>
          </CapsuleButton>

          {newMenuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="db-glass-panel db-animate-modal absolute inset-x-0 top-11 z-40 rounded-2xl p-1.5 text-xs"
            >
              <button
                type="button"
                onClick={() => {
                  setNewMenuOpen(false);
                  if (onNativeDesktopUpload) void onNativeDesktopUpload(currentPath);
                  else fileInputRef.current?.click();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-semibold hover:bg-[#0A84FF] hover:text-white"
              >
                <Upload className="h-3.5 w-3.5" /> Upload Files
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewMenuOpen(false);
                  dirInputRef.current?.click();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-semibold hover:bg-[#0A84FF] hover:text-white"
              >
                <FolderUp className="h-3.5 w-3.5" /> Upload Folder
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewMenuOpen(false);
                  setCreateTextModal({
                    open: true,
                    filename: "notes.md",
                    content: "",
                    mimeType: "text/markdown; charset=utf-8",
                    saving: false,
                  });
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-semibold hover:bg-[#0A84FF] hover:text-white"
              >
                <FilePlus2 className="h-3.5 w-3.5" /> New Text / Code File
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewMenuOpen(false);
                  setNewFolderName("");
                  setNewFolderModal(true);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-semibold hover:bg-[#0A84FF] hover:text-white"
              >
                <FolderPlus className="h-3.5 w-3.5" /> New Folder
              </button>
              {onNavigateModule && (
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    onNavigateModule("projects");
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-semibold hover:bg-[#0A84FF] hover:text-white"
                >
                  <Sparkles className="h-3.5 w-3.5" /> New Muse Project
                </button>
              )}
            </div>
          )}
        </div>

        {/* Quick Views */}
        <div className="space-y-0.5 border-b border-black/[0.06] pb-2.5 text-xs dark:border-white/[0.08]">
          {[
            { label: "Home", icon: Home, active: specialMode === "home", run: () => void loadSpecialView("home") },
            {
              label: "My DriveBank",
              icon: Layers,
              active: specialMode === "folder" && currentPath === "/DriveBank",
              run: () => navigateToPath("/DriveBank"),
            },
            {
              label: "All Drives",
              icon: Cloud,
              active: specialMode === "folder" && currentPath.startsWith("/DriveBank/All Drives"),
              run: () => navigateToPath("/DriveBank/All Drives"),
            },
            {
              label: "Muse Projects",
              icon: Sparkles,
              active: specialMode === "folder" && currentPath.startsWith("/DriveBank/Projects"),
              run: () => navigateToPath("/DriveBank/Projects"),
            },
            { label: "Shared Drives & Files", icon: Share2, active: specialMode === "shared", run: () => void loadSpecialView("shared", sharedScope) },
            { label: "Recent", icon: Clock, active: specialMode === "recent", run: () => void loadSpecialView("recent") },
            { label: "Starred", icon: Star, active: specialMode === "starred", run: () => void loadSpecialView("starred") },
          ].map((nav) => {
            const Icon = nav.icon;
            return (
              <button
                key={nav.label}
                type="button"
                onClick={nav.run}
                className={`flex w-full items-center gap-2.5 rounded-full px-3 py-1.5 text-left transition ${
                  nav.active
                    ? "bg-[#0A84FF]/14 font-semibold text-[#0A84FF] dark:bg-[#0A84FF]/22 dark:text-[#389CFF]"
                    : "font-medium text-[#545458] hover:bg-black/[0.045] hover:text-black dark:text-[#AEAEB2] dark:hover:bg-white/[0.06] dark:hover:text-white"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${nav.active ? "text-[#0A84FF]" : "text-[#8E8E93]"}`} />
                <span className="truncate">{nav.label}</span>
              </button>
            );
          })}

          {onNavigateModule && (
            <>
              <button
                type="button"
                onClick={() => onNavigateModule("sync")}
                className="flex w-full items-center gap-2.5 rounded-full px-3 py-1.5 text-left font-medium text-[#545458] transition hover:bg-black/[0.045] hover:text-black dark:text-[#AEAEB2] dark:hover:bg-white/[0.06] dark:hover:text-white"
              >
                <HardDrive className="h-3.5 w-3.5 text-[#8E8E93]" />
                <span>Offline &amp; Z: Sync</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateModule("trash")}
                className="flex w-full items-center gap-2.5 rounded-full px-3 py-1.5 text-left font-medium text-[#545458] transition hover:bg-black/[0.045] hover:text-black dark:text-[#AEAEB2] dark:hover:bg-white/[0.06] dark:hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5 text-[#8E8E93]" />
                <span>Trash</span>
              </button>
            </>
          )}
        </div>

        {/* Connected Account & Folder Tree */}
        <div className="mt-2.5 mb-1 flex items-center justify-between px-2.5">
          <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#AEAEB2] dark:text-[#636366]">
            Drives &amp; Folders
          </span>
          <span className="tabular-nums text-[10px] font-semibold text-[#8E8E93]">{folderTree.length}</span>
        </div>

        <div className="flex-1 space-y-0.5 overflow-y-auto pr-0.5">
          {folderTree.slice(0, 140).map((f) => {
            const depth = Math.max(0, f.virtual_path.split("/").filter(Boolean).length - 1);
            const isSelected = specialMode === "folder" && f.virtual_path === currentPath;
            const isPhysical = f.destination_type === "PHYSICAL_PROVIDER_FOLDER" || Boolean(f.google_account_id);
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => navigateToPath(f.virtual_path)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, kind: "folder", folder: f });
                }}
                style={{ paddingLeft: `${10 + Math.min(depth, 5) * 10}px` }}
                className={`flex w-full items-center gap-2 truncate rounded-full py-1.5 pr-2.5 text-left text-xs transition ${
                  isSelected
                    ? "bg-[#0A84FF]/14 font-semibold text-[#0A84FF] dark:bg-[#0A84FF]/22 dark:text-[#389CFF]"
                    : "font-medium text-[#545458] hover:bg-black/[0.045] hover:text-black dark:text-[#AEAEB2] dark:hover:bg-white/[0.06] dark:hover:text-white"
                }`}
              >
                {f.is_shared_with_me ? (
                  <Share2 className={`h-3.5 w-3.5 shrink-0 ${isSelected ? "text-[#0A84FF]" : "text-[#30D158]"}`} />
                ) : isPhysical ? (
                  <Cloud className={`h-3.5 w-3.5 shrink-0 ${isSelected ? "text-[#0A84FF]" : "text-[#64D2FF]"}`} />
                ) : (
                  <Folder className={`h-3.5 w-3.5 shrink-0 ${isSelected ? "text-[#0A84FF]" : "text-[#8E8E93]"}`} />
                )}
                <span className="truncate">{f.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Left Resize Handle */}
      <div
        onMouseDown={startResizeLeft}
        className="hidden w-1.5 cursor-col-resize rounded-full transition hover:bg-glacier-500/35 lg:block"
        title="Drag to resize navigation sidebar"
      />

      {/* MAIN EXPLORER WORKSPACE */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            void onUploadBrowserFiles(e.dataTransfer.files, currentPath, listing?.folder.id);
          }
        }}
        className={`db-glass-card flex min-w-0 flex-1 flex-col overflow-hidden rounded-3xl transition ${
          dragActive ? "ring-2 ring-glacier-500" : ""
        }`}
      >
        {/* Top Command Bar: Back/Forward + Breadcrumbs + Primary Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/75 px-4 py-3 dark:border-slate-800">
          <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs">
            <div className="mr-1 inline-flex items-center gap-0.5 rounded-xl border border-slate-200/80 bg-white/85 p-0.5 dark:border-slate-700 dark:bg-night-800">
              <button
                type="button"
                disabled={historyIdx <= 0}
                onClick={() => {
                  const nextIdx = Math.max(0, historyIdx - 1);
                  setHistoryIdx(nextIdx);
                  setSpecialMode("folder");
                  setCurrentPath(history[nextIdx]);
                }}
                className="rounded-lg p-1 text-slate-500 hover:bg-crystal hover:text-ink disabled:opacity-35 dark:hover:bg-night-700"
                title="Back"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={historyIdx >= history.length - 1}
                onClick={() => {
                  const nextIdx = Math.min(history.length - 1, historyIdx + 1);
                  setHistoryIdx(nextIdx);
                  setSpecialMode("folder");
                  setCurrentPath(history[nextIdx]);
                }}
                className="rounded-lg p-1 text-slate-500 hover:bg-crystal hover:text-ink disabled:opacity-35 dark:hover:bg-night-700"
                title="Forward"
              >
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {specialMode !== "folder" ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#0A84FF]/12 px-3 py-1 font-display text-xs font-semibold capitalize text-[#0A84FF]">
                  {specialMode === "shared" ? "Shared Drives & Files" : specialMode}
                </span>
                {specialMode === "shared" && (
                  <PillSegmentedControl
                    layoutGroupId="explorerSharedScope"
                    value={sharedScope}
                    onChange={(next) => {
                      setSharedScope(next);
                      void loadSpecialView("shared", next);
                    }}
                    options={[
                      { id: "all", label: "All Shared" },
                      { id: "with_me", label: "Shared with me" },
                      { id: "by_me", label: "Shared by me" },
                    ]}
                  />
                )}
              </div>
            ) : (
              (listing?.breadcrumbs || []).map((crumb, idx) => (
                <React.Fragment key={crumb.virtual_path}>
                  {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#AEAEB2]" />}
                  <button
                    type="button"
                    onClick={() => navigateToPath(crumb.virtual_path)}
                    className={`rounded-full px-2.5 py-1 transition ${
                      idx === (listing?.breadcrumbs.length ?? 1) - 1
                        ? "bg-black/[0.06] font-semibold text-black dark:bg-white/[0.11] dark:text-white"
                        : "font-medium text-[#6E6E73] hover:bg-black/[0.04] hover:text-black dark:text-[#8E8E93] dark:hover:bg-white/[0.06] dark:hover:text-white"
                    }`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              ))
            )}

            {specialMode === "folder" && listing?.folder && !listing.folder.is_system_root && (
              <button
                type="button"
                onClick={() => setGrantDialogFolder(listing.folder)}
                className="ml-1 inline-flex items-center gap-1 rounded-full bg-[#0A84FF]/12 px-2.5 py-1 text-[11px] font-semibold text-[#0A84FF] transition hover:bg-[#0A84FF] hover:text-white"
                title="Share this folder with Muse or an AI agent"
              >
                <FolderLock className="h-3 w-3" />
                Grant Agent Access
                {(listing.folder.authorized_connectors_count ?? 0) > 0 && (
                  <span className="rounded-full bg-[#0A84FF] px-1.5 text-[10px] text-white">
                    {listing.folder.authorized_connectors_count}
                  </span>
                )}
              </button>
            )}

            {searchResults !== null && (
              <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-glacier-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-glacier-600 dark:text-glacier-300">
                Search: “{searchQuery}” ({searchResults.folders.length + searchResults.files.length})
                <button
                  type="button"
                  onClick={() => {
                    setSearchResults(null);
                    setSearchQuery("");
                  }}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {clipboardItem && (
              <button type="button" onClick={() => void handlePasteClipboard()} className="db-btn-secondary">
                <ClipboardPaste className="h-3.5 w-3.5 text-glacier-500" />
                Paste ({clipboardItem.mode === "cut" ? "Move" : "Copy"})
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (onNativeDesktopUpload) void onNativeDesktopUpload(currentPath);
                else fileInputRef.current?.click();
              }}
              className="db-btn-primary"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload
            </button>

            <button
              type="button"
              onClick={() => dirInputRef.current?.click()}
              className="db-btn-secondary hidden sm:inline-flex"
              title="Upload entire folder recursively"
            >
              <FolderUp className="h-3.5 w-3.5" />
              Folder
            </button>

            <CapsuleButton
              type="button"
              variant="secondary"
              onClick={() => {
                setCreateTextModal({
                  open: true,
                  filename: "notes.md",
                  content: "",
                  mimeType: "text/markdown; charset=utf-8",
                  saving: false,
                });
              }}
              className="hidden sm:inline-flex"
              title="Create new text/code file in this folder"
            >
              <FilePlus2 className="h-3.5 w-3.5 text-[#30D158]" />
              New File
            </CapsuleButton>

            <CapsuleButton
              type="button"
              variant="secondary"
              onClick={() => {
                setNewFolderName("");
                setNewFolderModal(true);
              }}
            >
              <FolderPlus className="h-3.5 w-3.5" />
              New Folder
            </CapsuleButton>

            {selectedFileIds.size > 0 && (
              <CapsuleButton
                type="button"
                variant="destructive"
                onClick={() => void handleTrashFiles(Array.from(selectedFileIds))}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Trash ({selectedFileIds.size})
              </CapsuleButton>
            )}

            <button
              type="button"
              onClick={() => {
                setDetailsOpen((prev) => {
                  const next = !prev;
                  window.localStorage.setItem("db_explorer_details_v3", next ? "1" : "0");
                  return next;
                });
              }}
              className={`rounded-full border p-2 transition ${
                detailsOpen
                  ? "border-[#0A84FF]/40 bg-[#0A84FF]/12 text-[#0A84FF]"
                  : "border-black/[0.08] bg-black/[0.04] text-[#6E6E73] hover:text-black dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#8E8E93] dark:hover:text-white"
              }`}
              title="Toggle Inspector"
              aria-label="Toggle Inspector"
            >
              <PanelRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Filter, Search & Apple Segmented View Mode Bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-black/[0.06] bg-black/[0.015] px-4 py-2 text-xs dark:border-white/[0.08] dark:bg-white/[0.02]">
          <form
            onSubmit={handleSearch}
            className="flex min-w-[200px] flex-1 items-center gap-2 rounded-full border border-black/[0.08] bg-white/95 px-3.5 py-1.5 dark:border-white/[0.1] dark:bg-[#1C1C1E]"
          >
            <Search className="h-3.5 w-3.5 text-[#8E8E93]" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value.trim()) setSearchResults(null);
              }}
              placeholder="Search folders, shared items & files across all drives (Ctrl+F)…"
              className="w-full bg-transparent text-xs font-medium text-black placeholder-[#AEAEB2] focus:outline-none dark:text-white dark:placeholder-[#636366]"
            />
          </form>

          <select
            aria-label="Filter by Google account"
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
            className="db-input rounded-full py-1.5 pl-3 pr-7"
          >
            <option value="">All Drives</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.display_name} ({a.email})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by file type"
            value={mimeFilter}
            onChange={(e) => setMimeFilter(e.target.value)}
            className="db-input rounded-full py-1.5 pl-3 pr-7"
          >
            <option value="">All Types</option>
            <option value="video/">Videos</option>
            <option value="audio/">Audio</option>
            <option value="image/">Images</option>
            <option value="text/">Code &amp; Text</option>
            <option value="application/">Archives &amp; Docs</option>
          </select>

          <PillSegmentedControl
            layoutGroupId="explorerViewSwitcher"
            value={viewMode}
            onChange={(mode) => {
              setViewMode(mode);
              window.localStorage.setItem("db_explorer_view_v3", mode);
            }}
            options={[
              { id: "list", label: "List", icon: <List className="h-3.5 w-3.5" /> },
              { id: "grid", label: "Grid", icon: <Grid className="h-3.5 w-3.5" /> },
              { id: "columns", label: "Columns", icon: <Columns3 className="h-3.5 w-3.5" /> },
            ]}
          />
        </div>

        {/* VIEWPORT 1: SPACIOUS CRYSTAL GRID VIEW */}
        {viewMode === "grid" && (
          <div className="flex-1 overflow-y-auto p-5">
            {displayedFolders.length === 0 && displayedFiles.length === 0 ? (
              <EmptyFolderState currentPath={currentPath} onOpenUpload={() => fileInputRef.current?.click()} />
            ) : (
              <div className="space-y-6">
                {displayedFolders.length > 0 && (
                  <div>
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        {specialMode === "home" ? "Suggested & Active Folders" : `Folders (${displayedFolders.length})`}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                      {displayedFolders.map((sf) => {
                        const isPhysical = sf.destination_type === "PHYSICAL_PROVIDER_FOLDER" || Boolean(sf.google_account_id);
                        const isSelected = selectedFolder?.id === sf.id;
                        return (
                          <div
                            key={sf.id}
                            onClick={() => {
                              setSelectedFolder(sf);
                              setPreviewFile(null);
                            }}
                            onDoubleClick={() => navigateToPath(sf.virtual_path)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setContextMenu({ x: e.clientX, y: e.clientY, kind: "folder", folder: sf });
                            }}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={async (e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              const draggedFileId = e.dataTransfer.getData("application/x-drivebank-file-id");
                              if (draggedFileId) {
                                try {
                                  await client.renameOrMoveFile(draggedFileId, { destination_folder_id: sf.id });
                                  await onRefresh();
                                  onBanner("success", `Moved file into '${sf.name}'.`);
                                } catch (err) {
                                  onBanner("error", err instanceof Error ? err.message : "Move failed");
                                }
                              } else if (e.dataTransfer.files?.length) {
                                void onUploadBrowserFiles(e.dataTransfer.files, sf.virtual_path, sf.id);
                              }
                            }}
                            className={`group flex cursor-pointer flex-col justify-between gap-3 rounded-[22px] border p-4 text-left text-xs transition hover:-translate-y-0.5 ${
                              isSelected
                                ? "border-[#0A84FF] bg-[#0A84FF]/[0.08] shadow-sm dark:border-[#0A84FF] dark:bg-[#0A84FF]/15"
                                : "border-black/[0.06] bg-[#F2F2F7]/85 hover:border-[#0A84FF]/35 dark:border-white/[0.08] dark:bg-[#1C1C1E]/85"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <IconTile tone={sf.is_shared_with_me ? "green" : isPhysical ? "blue" : "neutral"} size="lg">
                                {sf.is_shared_with_me ? (
                                  <Share2 className="h-5 w-5" />
                                ) : isPhysical ? (
                                  <Cloud className="h-5 w-5" />
                                ) : (
                                  <Folder className="h-5 w-5" />
                                )}
                              </IconTile>
                              <div className="flex items-center gap-1">
                                {(sf.is_shared_with_me || sf.is_shared) && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-[#30D158]/15 px-2 py-0.5 text-[10px] font-semibold text-[#1E9E43] dark:text-[#30D158]">
                                    Shared
                                  </span>
                                )}
                                {(sf.authorized_connectors_count ?? 0) > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-[#BF5AF2]/14 px-2 py-0.5 text-[10px] font-semibold text-[#BF5AF2]">
                                    <Sparkles className="h-2.5 w-2.5" />
                                    {sf.authorized_connectors_count}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => void handleToggleFolderStar(sf, e)}
                                  className={`rounded-lg p-1 transition ${
                                    sf.is_starred
                                      ? "text-[#FF9F0A]"
                                      : "text-[#AEAEB2] opacity-0 group-hover:opacity-100 hover:text-[#FF9F0A]"
                                  }`}
                                  title="Toggle Star"
                                >
                                  <Star className="h-3.5 w-3.5" fill={sf.is_starred ? "currentColor" : "none"} />
                                </button>
                              </div>
                            </div>

                            <div>
                              <div className="truncate font-semibold text-black dark:text-white" title={sf.name}>
                                {sf.name}
                              </div>
                              <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                                <span className="truncate">
                                  {sf.is_shared_with_me
                                    ? sf.shared_by_label
                                      ? `Shared by ${sf.shared_by_label}`
                                      : "Shared with you"
                                    : isPhysical
                                    ? sf.account_email || "Google Drive"
                                    : "Pooled Folder"}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    navigateToPath(sf.virtual_path);
                                  }}
                                  className="shrink-0 font-semibold text-[#0A84FF] opacity-0 transition group-hover:opacity-100"
                                >
                                  Open →
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {displayedFiles.length > 0 && (
                  <div>
                    <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Files ({displayedFiles.length})
                    </div>
                    <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-5">
                      {displayedFiles.map((vf) => {
                        const isSelected = selectedFileIds.has(vf.id);
                        return (
                          <div
                            key={vf.id}
                            draggable={vf.write_authorized}
                            onDragStart={(e) => {
                              e.dataTransfer.setData("application/x-drivebank-file-id", vf.id);
                            }}
                            onClick={(e) => {
                              if (e.ctrlKey || e.metaKey) {
                                const next = new Set(selectedFileIds);
                                if (next.has(vf.id)) next.delete(vf.id);
                                else next.add(vf.id);
                                setSelectedFileIds(next);
                              } else {
                                setSelectedFileIds(new Set([vf.id]));
                                void handleInspectFile(vf);
                              }
                            }}
                            onDoubleClick={() => void onDownloadFile(vf)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setContextMenu({ x: e.clientX, y: e.clientY, kind: "file", file: vf });
                            }}
                            className={`group flex cursor-pointer flex-col justify-between gap-3 rounded-[22px] border p-3.5 text-xs transition hover:-translate-y-0.5 ${
                              isSelected
                                ? "border-[#0A84FF] bg-[#0A84FF]/[0.08] shadow-sm dark:border-[#0A84FF] dark:bg-[#0A84FF]/15"
                                : "border-black/[0.06] bg-[#F2F2F7]/85 hover:border-[#0A84FF]/35 dark:border-white/[0.08] dark:bg-[#1C1C1E]/85"
                            }`}
                          >
                            {vf.thumbnail_link ? (
                              <div className="relative h-24 w-full overflow-hidden rounded-xl bg-black/[0.05] dark:bg-[#2C2C2E]">
                                <img
                                  src={vf.thumbnail_link}
                                  alt=""
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                              </div>
                            ) : (
                              <div className="flex h-20 items-center justify-between rounded-xl bg-white/80 px-3.5 dark:bg-[#2C2C2E]/70">
                                <FileTypeIcon mime={vf.mime_type} name={vf.name} large />
                                <button
                                  type="button"
                                  onClick={(e) => void handleToggleFileStar(vf, e)}
                                  className={`rounded-lg p-1 ${
                                    vf.is_starred
                                      ? "text-[#FF9F0A]"
                                      : "text-[#AEAEB2] opacity-0 group-hover:opacity-100 hover:text-[#FF9F0A]"
                                  }`}
                                >
                                  <Star className="h-3.5 w-3.5" fill={vf.is_starred ? "currentColor" : "none"} />
                                </button>
                              </div>
                            )}

                            <div>
                              <div className="truncate font-semibold text-black dark:text-white" title={vf.name}>
                                {vf.name}
                              </div>
                              <div className="mt-1 flex items-center justify-between tabular-nums text-[11px] font-medium text-[#6E6E73] dark:text-[#8E8E93]">
                                <span className="truncate">
                                  {formatBytes(vf.size_bytes)}
                                  {vf.is_shared_with_me ? " • Shared" : ""}
                                </span>
                                <div className="flex items-center gap-1">
                                  {vf.sha256_checksum && <CheckCircle2 className="h-3.5 w-3.5 text-[#30D158]" />}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void onDownloadFile(vf);
                                    }}
                                    className="rounded p-0.5 text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:text-[#0A84FF]"
                                    title="Download"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* VIEWPORT 2: APPLE FINDER VIRTUALIZED LIST VIEW */}
        {viewMode === "list" && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="grid grid-cols-12 items-center border-b border-black/[0.06] px-5 py-2.5 text-[11px] font-semibold tracking-[0.02em] text-[#6E6E73] dark:border-white/[0.08] dark:text-[#8E8E93]">
              <button
                type="button"
                onClick={() => {
                  if (sortBy === "name") setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                  else {
                    setSortBy("name");
                    setSortDir("asc");
                  }
                }}
                className="col-span-5 flex items-center gap-1.5 text-left transition hover:text-black dark:hover:text-white"
              >
                <span>Name</span>
                {sortBy === "name" && (sortDir === "asc" ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
              </button>
              <div className="col-span-3 hidden sm:block">Origin &amp; Sharing</div>
              <button
                type="button"
                onClick={() => {
                  if (sortBy === "modified_at") setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                  else {
                    setSortBy("modified_at");
                    setSortDir("desc");
                  }
                }}
                className="col-span-2 hidden items-center gap-1 text-left transition hover:text-black md:flex dark:hover:text-white"
              >
                <span>Modified</span>
                {sortBy === "modified_at" && (sortDir === "asc" ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (sortBy === "size_bytes") setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                  else {
                    setSortBy("size_bytes");
                    setSortDir("desc");
                  }
                }}
                className="col-span-1 flex items-center justify-end gap-1 transition hover:text-black dark:hover:text-white"
              >
                <span>Size</span>
                {sortBy === "size_bytes" && (sortDir === "asc" ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
              </button>
              <div className="col-span-1 text-right">Actions</div>
            </div>

            <div
              ref={listViewportRef}
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              className="relative flex-1 overflow-y-auto px-2 py-1"
            >
              {combinedItems.length === 0 ? (
                <EmptyFolderState currentPath={currentPath} onOpenUpload={() => fileInputRef.current?.click()} />
              ) : (
                <div style={{ height: `${totalListHeight}px`, position: "relative" }}>
                  {visibleSlice.map((entry, idx) => {
                    const rowTop = (startIdx + idx) * VIRTUAL_ROW_HEIGHT;
                    if (entry.kind === "folder") {
                      const sf = entry.folder;
                      const isPhysical = sf.destination_type === "PHYSICAL_PROVIDER_FOLDER" || Boolean(sf.google_account_id);
                      const isSel = selectedFolder?.id === sf.id;
                      const originText = sf.is_shared_with_me
                        ? sf.shared_by_label
                          ? `Shared by ${sf.shared_by_label}`
                          : "Shared with you"
                        : sf.is_shared
                        ? `Shared · ${sf.account_email || "Google Drive"}`
                        : isPhysical
                        ? sf.account_email || "Google Drive"
                        : "Pooled Workspace";
                      return (
                        <div
                          key={`folder-${sf.id}`}
                          style={{ top: `${rowTop}px`, height: `${VIRTUAL_ROW_HEIGHT}px` }}
                          onClick={() => {
                            setSelectedFolder(sf);
                            setPreviewFile(null);
                          }}
                          onDoubleClick={() => navigateToPath(sf.virtual_path)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setContextMenu({ x: e.clientX, y: e.clientY, kind: "folder", folder: sf });
                          }}
                          className={`group absolute inset-x-0 grid cursor-pointer grid-cols-12 items-center rounded-[14px] px-3 text-[13px] transition ${
                            isSel
                              ? "bg-[#0A84FF]/12 dark:bg-[#0A84FF]/20"
                              : "hover:bg-black/[0.035] dark:hover:bg-white/[0.05]"
                          }`}
                        >
                          <div className="pointer-events-none absolute bottom-0 left-[62px] right-3 h-px bg-black/[0.05] dark:bg-white/[0.06]" />
                          <div className="col-span-5 flex min-w-0 items-center gap-3">
                            <span className="inline-block h-4 w-4 shrink-0" aria-hidden="true" />
                            <IconTile
                              tone={sf.is_shared_with_me ? "green" : isPhysical ? "blue" : "neutral"}
                              size="md"
                            >
                              {sf.is_shared_with_me ? (
                                <Share2 className="h-4 w-4" />
                              ) : isPhysical ? (
                                <Cloud className="h-4 w-4" />
                              ) : (
                                <Folder className="h-4 w-4" />
                              )}
                            </IconTile>
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigateToPath(sf.virtual_path);
                                }}
                                className="truncate text-left font-semibold text-black hover:text-[#0A84FF] dark:text-white dark:hover:text-[#389CFF]"
                                title={sf.name}
                              >
                                {sf.name}
                              </button>
                              {sf.is_shared_with_me && (
                                <span className="shrink-0 rounded-full bg-[#30D158]/14 px-2 py-0.5 text-[10px] font-semibold text-[#1E9E43] dark:text-[#30D158]">
                                  Shared
                                </span>
                              )}
                              {(sf.authorized_connectors_count ?? 0) > 0 && (
                                <span className="shrink-0 rounded-full bg-[#BF5AF2]/14 px-2 py-0.5 text-[10px] font-semibold text-[#BF5AF2]">
                                  Muse · {sf.authorized_connectors_count}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="col-span-3 hidden truncate pr-2 text-[12px] text-[#6E6E73] sm:block dark:text-[#8E8E93]">
                            {originText}
                          </div>

                          <div className="col-span-2 hidden tabular-nums text-[12px] text-[#6E6E73] md:block dark:text-[#8E8E93]">
                            {formatRelativeDate(sf.updated_at)}
                          </div>

                          <div className="col-span-1 text-right tabular-nums text-[12px] text-[#AEAEB2] dark:text-[#636366]">
                            —
                          </div>

                          <div className="col-span-1 flex items-center justify-end gap-0.5">
                            {!sf.is_system_root && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setGrantDialogFolder(sf);
                                }}
                                title="Grant agent access"
                                className="rounded-full p-1.5 text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#0A84FF] dark:hover:bg-white/[0.1]"
                              >
                                <FolderLock className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => void handleToggleFolderStar(sf, e)}
                              className={`rounded-full p-1.5 transition ${
                                sf.is_starred
                                  ? "text-[#FF9F0A]"
                                  : "text-[#8E8E93] opacity-0 group-hover:opacity-100 hover:text-[#FF9F0A]"
                              }`}
                              title="Star folder"
                            >
                              <Star className="h-3.5 w-3.5" fill={sf.is_starred ? "currentColor" : "none"} />
                            </button>
                          </div>
                        </div>
                      );
                    }

                    const vf = entry.file;
                    const isSelected = selectedFileIds.has(vf.id);
                    const liveXfer = activeTransferByFilename.get(vf.name);
                    const editable = isEditableTextFile(vf);
                    const fileOrigin = vf.is_shared_with_me
                      ? vf.shared_by_label
                        ? `Shared by ${vf.shared_by_label}`
                        : "Shared with you"
                      : vf.is_shared
                      ? `Shared · ${vf.account_email || "Google Drive"}`
                      : vf.account_email || "Pooled Storage";

                    return (
                      <div
                        key={`file-${vf.id}`}
                        style={{ top: `${rowTop}px`, height: `${VIRTUAL_ROW_HEIGHT}px` }}
                        onDoubleClick={() => {
                          if (editable) void handleOpenEditor(vf);
                          else void onDownloadFile(vf);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setContextMenu({ x: e.clientX, y: e.clientY, kind: "file", file: vf });
                        }}
                        className={`group absolute inset-x-0 grid grid-cols-12 items-center rounded-[14px] px-3 text-[13px] transition ${
                          isSelected
                            ? "bg-[#0A84FF]/12 dark:bg-[#0A84FF]/20"
                            : "hover:bg-black/[0.035] dark:hover:bg-white/[0.05]"
                        }`}
                      >
                        <div className="pointer-events-none absolute bottom-0 left-[62px] right-3 h-px bg-black/[0.05] dark:bg-white/[0.06]" />
                        <div className="col-span-5 flex min-w-0 items-center gap-3">
                          <input
                            type="checkbox"
                            aria-label={`Select ${vf.name}`}
                            checked={isSelected}
                            onChange={(e) => {
                              const next = new Set(selectedFileIds);
                              if (e.target.checked) next.add(vf.id);
                              else next.delete(vf.id);
                              setSelectedFileIds(next);
                            }}
                            className="h-4 w-4 shrink-0 cursor-pointer appearance-none rounded-[5px] border border-black/20 bg-white/80 transition checked:border-[#0A84FF] checked:bg-[#0A84FF] dark:border-white/25 dark:bg-white/[0.06] dark:checked:border-[#0A84FF] dark:checked:bg-[#0A84FF]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleInspectFile(vf)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <FileTypeIconTile mime={vf.mime_type} name={vf.name} />
                            <span className="truncate font-semibold text-black dark:text-white" title={vf.name}>
                              {vf.name}
                            </span>
                            {vf.is_shared_with_me && (
                              <span className="shrink-0 rounded-full bg-[#30D158]/14 px-2 py-0.5 text-[10px] font-semibold text-[#1E9E43] dark:text-[#30D158]">
                                Shared
                              </span>
                            )}
                            {vf.sha256_checksum && (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#30D158]" aria-label="SHA-256 Verified" />
                            )}
                            {liveXfer && (
                              <span className="shrink-0 rounded-full bg-[#0A84FF] px-2 py-0.5 tabular-nums text-[10px] font-semibold text-white">
                                {liveXfer.pct}%{liveXfer.speedBps > 0 ? ` • ${formatSpeed(liveXfer.speedBps)}` : ""}
                              </span>
                            )}
                          </button>
                        </div>

                        <div className="col-span-3 hidden truncate pr-2 text-[12px] text-[#6E6E73] sm:block dark:text-[#8E8E93]">
                          {fileOrigin}
                        </div>

                        <div className="col-span-2 hidden tabular-nums text-[12px] text-[#6E6E73] md:block dark:text-[#8E8E93]">
                          {formatRelativeDate(vf.modified_at)}
                        </div>

                        <div className="col-span-1 text-right tabular-nums text-[12px] font-medium text-[#6E6E73] dark:text-[#AEAEB2]">
                          {formatBytes(vf.size_bytes)}
                        </div>

                        <div className="col-span-1 flex items-center justify-end gap-0.5">
                          {editable && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleOpenEditor(vf);
                              }}
                              title="Edit text/code file"
                              className="rounded-full p-1.5 text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#0A84FF] dark:hover:bg-white/[0.1]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => void handleToggleFileStar(vf, e)}
                            className={`rounded-full p-1.5 transition ${
                              vf.is_starred
                                ? "text-[#FF9F0A]"
                                : "text-[#8E8E93] opacity-0 group-hover:opacity-100 hover:text-[#FF9F0A]"
                            }`}
                          >
                            <Star className="h-3.5 w-3.5" fill={vf.is_starred ? "currentColor" : "none"} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDownloadFile(vf)}
                            title="Download file"
                            className="rounded-full p-1.5 text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#0A84FF] dark:hover:bg-white/[0.1]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          {vf.write_authorized && (
                            <button
                              type="button"
                              onClick={() => void handleTrashFiles([vf.id])}
                              title="Move to Recycle Bin"
                              className="rounded-full p-1.5 text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:bg-[#FF453A]/12 hover:text-[#FF453A]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* VIEWPORT 3: MILLER COLUMNS VIEW */}
        {viewMode === "columns" && (
          <div className="flex flex-1 divide-x divide-slate-200/80 overflow-x-auto dark:divide-slate-800">
            {columnLevels.map((col) => (
              <div key={col.parentPath} className="w-56 shrink-0 overflow-y-auto p-2.5">
                <div className="mb-1.5 px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {col.parentPath.split("/").pop() || "Root"}
                </div>
                {col.folders.map((sub) => {
                  const active = sub.virtual_path === col.selectedChildPath || sub.virtual_path === currentPath;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => navigateToPath(sub.virtual_path)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setContextMenu({ x: e.clientX, y: e.clientY, kind: "folder", folder: sub });
                      }}
                      className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs ${
                        active
                          ? "bg-glacier-500 font-semibold text-white"
                          : "text-ink hover:bg-crystal dark:text-slate-200 dark:hover:bg-night-800"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2 truncate">
                        <Folder className={`h-3.5 w-3.5 shrink-0 ${active ? "text-white" : "text-glacier-500"}`} />
                        <span className="truncate">{sub.name}</span>
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    </button>
                  );
                })}
              </div>
            ))}
            <div className="min-w-[260px] flex-1 overflow-y-auto p-2.5">
              <div className="mb-1.5 px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Files ({displayedFiles.length})
              </div>
              {displayedFiles.map((vf) => (
                <button
                  key={vf.id}
                  type="button"
                  onClick={() => void handleInspectFile(vf)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ x: e.clientX, y: e.clientY, kind: "file", file: vf });
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs ${
                    previewFile?.file.id === vf.id
                      ? "bg-glacier-500/15 font-bold text-glacier-600 dark:text-glacier-300"
                      : "hover:bg-crystal dark:hover:bg-night-800"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <FileTypeIcon mime={vf.mime_type} name={vf.name} />
                    <span className="truncate">{vf.name}</span>
                  </span>
                  <span className="ml-2 shrink-0 tabular-nums text-[11px] text-slate-400">
                    {formatBytes(vf.size_bytes)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right Resize Handle + Details Panel (Section 12) */}
      {detailsOpen && (previewFile || activeDetailsFolder) && (
        <>
          <div
            onMouseDown={startResizeRight}
            className="hidden w-1.5 cursor-col-resize rounded-full transition hover:bg-glacier-500/35 xl:block"
            title="Drag to resize details panel"
          />

          <div
            style={{ width: `${rightWidth}px` }}
            className="db-glass-card hidden shrink-0 flex-col overflow-y-auto rounded-3xl p-5 text-xs xl:flex"
          >
            <div className="mb-4 flex items-center justify-between">
              <span className="font-display text-sm font-bold text-ink dark:text-white">
                {previewFile ? "File Details" : "Folder Details"}
              </span>
              <button
                type="button"
                onClick={() => {
                  setPreviewFile(null);
                  setSelectedFolder(null);
                  setDetailsOpen(false);
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-crystal hover:text-ink dark:hover:bg-night-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {previewFile ? (
              <>
                {previewFile.file.thumbnail_link && (
                  <div className="mb-4 overflow-hidden rounded-2xl border border-slate-200/75 bg-crystal dark:border-slate-800 dark:bg-night-900">
                    <img
                      src={previewFile.file.thumbnail_link}
                      alt=""
                      className="max-h-44 w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                )}

                <div className="space-y-3 border-b border-slate-200/75 pb-4 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <FileTypeIcon mime={previewFile.file.mime_type} name={previewFile.file.name} large />
                    <div className="min-w-0">
                      <div className="break-all font-bold text-ink dark:text-white">{previewFile.file.name}</div>
                      <div className="tabular-nums text-[11px] text-slate-500">
                        {formatBytes(previewFile.file.size_bytes)} • v{previewFile.file.version_number}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <CapsuleButton
                      type="button"
                      variant="primary"
                      onClick={() => void onDownloadFile(previewFile.file)}
                      className="flex-1"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </CapsuleButton>
                    {isEditableTextFile(previewFile.file) && (
                      <CapsuleButton
                        type="button"
                        variant="secondary"
                        onClick={() => void handleOpenEditor(previewFile.file)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </CapsuleButton>
                    )}
                    {previewFile.file.write_authorized && (
                      <CapsuleButton
                        type="button"
                        variant="secondary"
                        onClick={() => setRenameTarget({ file: previewFile.file, value: previewFile.file.name })}
                      >
                        Rename
                      </CapsuleButton>
                    )}
                  </div>
                </div>

                <div className="mt-4 space-y-2.5 text-[11px]">
                  <div>
                    <div className="text-slate-400">Location</div>
                    <div className="break-all font-mono text-ink dark:text-slate-200">{previewFile.file.virtual_path}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">Storage Account</div>
                    <div className="font-semibold text-ink dark:text-slate-200">
                      {previewFile.file.account_email || "DriveBank Pooled Storage"}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Write Access</div>
                    <div className="text-ink dark:text-slate-200">
                      {previewFile.file.write_authorized ? "Read & Write" : "Read-Only (Pre-existing Drive item)"}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">SHA-256 Verification</div>
                    <div className="mt-0.5 break-all rounded-xl bg-crystal p-2 font-mono text-[10px] text-slate-600 dark:bg-night-900 dark:text-slate-300">
                      {previewFile.file.sha256_checksum || "Provider-managed"}
                    </div>
                  </div>
                </div>

                {previewFile.text !== undefined && (
                  <div className="mt-4">
                    <div className="mb-1.5 text-[11px] font-semibold text-slate-400">Text Preview</div>
                    <pre className="max-h-56 overflow-auto rounded-2xl border border-slate-200/75 bg-crystal p-3 font-mono text-[11px] text-ink dark:border-slate-800 dark:bg-night-900 dark:text-slate-200">
                      {previewFile.text}
                    </pre>
                  </div>
                )}
              </>
            ) : activeDetailsFolder ? (
              <div className="space-y-4">
                <div className="flex items-start gap-3 border-b border-slate-200/75 pb-4 dark:border-slate-800">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-glacier-500/12 text-glacier-500">
                    {activeDetailsFolder.destination_type === "PHYSICAL_PROVIDER_FOLDER" || activeDetailsFolder.google_account_id ? (
                      <Cloud className="h-5 w-5" />
                    ) : (
                      <Folder className="h-5 w-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="break-all font-bold text-ink dark:text-white">{activeDetailsFolder.name}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {activeDetailsFolder.destination_type === "PHYSICAL_PROVIDER_FOLDER" || activeDetailsFolder.google_account_id
                        ? "Physical Google Drive Folder"
                        : "Virtual Pooled Folder"}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 text-[11px]">
                  <div>
                    <div className="text-slate-400">Virtual Path</div>
                    <div className="break-all font-mono text-ink dark:text-slate-200">
                      {activeDetailsFolder.virtual_path}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Routing Mode</div>
                    <div className="font-semibold text-ink dark:text-slate-200">
                      {activeDetailsFolder.destination_type === "PHYSICAL_PROVIDER_FOLDER" || activeDetailsFolder.google_account_id
                        ? `Direct Provider Folder (${activeDetailsFolder.account_email || "Connected Drive"})`
                        : "Smart Multi-Account Storage Pool"}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Authorized Agents</div>
                    <div className="font-semibold text-ink dark:text-slate-200">
                      {activeDetailsFolder.authorized_connectors_count ?? 0} explicit connector grant(s)
                    </div>
                  </div>
                </div>

                {!activeDetailsFolder.is_system_root && (
                  <button
                    type="button"
                    onClick={() => setGrantDialogFolder(activeDetailsFolder)}
                    className="db-btn-primary w-full py-2.5"
                  >
                    <FolderLock className="h-4 w-4" />
                    Grant Agent Access
                  </button>
                )}
              </div>
            ) : null}
          </div>
        </>
      )}

      {/* FULL CONTEXT MENU FOR FILES & FOLDERS (Sections 09 & 12) */}
      {contextMenu && (
        <div
          style={{
            top: `${Math.min(contextMenu.y, typeof window !== "undefined" ? window.innerHeight - 310 : contextMenu.y)}px`,
            left: `${Math.min(contextMenu.x, typeof window !== "undefined" ? window.innerWidth - 235 : contextMenu.x)}px`,
          }}
          onClick={(e) => e.stopPropagation()}
          className="db-glass-panel fixed z-50 w-56 rounded-2xl p-1.5 text-xs shadow-island dark:shadow-island-dark"
        >
          {contextMenu.kind === "folder" ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const p = contextMenu.folder.virtual_path;
                  setContextMenu(null);
                  navigateToPath(p);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-semibold hover:bg-glacier-500 hover:text-white"
              >
                <Folder className="h-3.5 w-3.5" /> Open Folder
              </button>
              {!contextMenu.folder.is_system_root && (
                <button
                  type="button"
                  onClick={() => {
                    const f = contextMenu.folder;
                    setContextMenu(null);
                    setGrantDialogFolder(f);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-semibold text-glacier-600 hover:bg-glacier-500 hover:text-white dark:text-glacier-300"
                >
                  <FolderLock className="h-3.5 w-3.5" /> Grant agent access
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const f = contextMenu.folder;
                  setContextMenu(null);
                  void handleToggleFolderStar(f);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium hover:bg-glacier-500 hover:text-white"
              >
                <Star className="h-3.5 w-3.5" /> {contextMenu.folder.is_starred ? "Remove Star" : "Add to Starred"}
              </button>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(contextMenu.folder.virtual_path);
                  setContextMenu(null);
                  onBanner("info", "Copied folder path to clipboard.");
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium hover:bg-glacier-500 hover:text-white"
              >
                <Copy className="h-3.5 w-3.5" /> Copy Virtual Path
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedFolder(contextMenu.folder);
                  setPreviewFile(null);
                  setDetailsOpen(true);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium hover:bg-glacier-500 hover:text-white"
              >
                <Eye className="h-3.5 w-3.5" /> View Details
              </button>
              {!contextMenu.folder.is_system_root && (
                <>
                  <div className="my-1 border-t border-slate-200/70 dark:border-slate-700/70" />
                  <button
                    type="button"
                    onClick={() => {
                      const f = contextMenu.folder;
                      setContextMenu(null);
                      void handleDeleteFolder(f);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-red-600 hover:bg-red-500 hover:text-white dark:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete / Move to Trash
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setDetailsOpen(true);
                  void handleInspectFile(contextMenu.file);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-semibold hover:bg-[#0A84FF] hover:text-white"
              >
                <Eye className="h-3.5 w-3.5" /> Preview &amp; Details
              </button>
              {isEditableTextFile(contextMenu.file) && (
                <button
                  type="button"
                  onClick={() => {
                    const vf = contextMenu.file;
                    setContextMenu(null);
                    void handleOpenEditor(vf);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-semibold text-[#0A84FF] hover:bg-[#0A84FF] hover:text-white"
                >
                  <Pencil className="h-3.5 w-3.5" /> Edit File Content
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  void onDownloadFile(contextMenu.file);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium hover:bg-glacier-500 hover:text-white"
              >
                <Download className="h-3.5 w-3.5" /> Download
              </button>
              <button
                type="button"
                onClick={() => {
                  const vf = contextMenu.file;
                  setContextMenu(null);
                  void handleToggleFileStar(vf);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium hover:bg-glacier-500 hover:text-white"
              >
                <Star className="h-3.5 w-3.5" /> {contextMenu.file.is_starred ? "Remove Star" : "Add to Starred"}
              </button>
              <button
                type="button"
                disabled={!contextMenu.file.write_authorized}
                onClick={() => {
                  setRenameTarget({ file: contextMenu.file, value: contextMenu.file.name });
                  setContextMenu(null);
                }}
                title={!contextMenu.file.write_authorized ? "Read-only pre-existing Google Drive file" : undefined}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium hover:bg-glacier-500 hover:text-white disabled:opacity-45"
              >
                <Edit3 className="h-3.5 w-3.5" /> Rename (F2)
              </button>
              <button
                type="button"
                onClick={() => {
                  setClipboardItem({ mode: "copy", file: contextMenu.file });
                  setContextMenu(null);
                  onBanner("info", `Copied '${contextMenu.file.name}' (Ctrl+V to paste).`);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium hover:bg-glacier-500 hover:text-white"
              >
                <Copy className="h-3.5 w-3.5" /> Copy (Ctrl+C)
              </button>
              <button
                type="button"
                disabled={!contextMenu.file.write_authorized}
                onClick={() => {
                  setClipboardItem({ mode: "cut", file: contextMenu.file });
                  setContextMenu(null);
                  onBanner("info", `Cut '${contextMenu.file.name}' (Ctrl+V to move).`);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium hover:bg-glacier-500 hover:text-white disabled:opacity-45"
              >
                <Scissors className="h-3.5 w-3.5" /> Cut (Ctrl+X)
              </button>
              <button
                type="button"
                disabled={!contextMenu.file.write_authorized}
                onClick={() => {
                  setMoveTarget({ file: contextMenu.file, destPath: currentPath });
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium hover:bg-glacier-500 hover:text-white disabled:opacity-45"
              >
                <FolderInput className="h-3.5 w-3.5" /> Move to Folder…
              </button>
              <div className="my-1 border-t border-black/[0.08] dark:border-white/[0.1]" />
              <button
                type="button"
                disabled={!contextMenu.file.write_authorized}
                onClick={() => {
                  const fid = contextMenu.file.id;
                  setContextMenu(null);
                  void handleTrashFiles([fid]);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#FF453A] hover:bg-[#FF453A] hover:text-white disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" /> Move to Trash (Del)
              </button>
              <button
                type="button"
                disabled={!contextMenu.file.write_authorized}
                onClick={() => {
                  const vf = contextMenu.file;
                  setContextMenu(null);
                  setPermanentDeleteTarget(vf);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#FF453A] hover:bg-[#FF453A] hover:text-white disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete Permanently…
              </button>
            </>
          )}
        </div>
      )}

      {/* Share Existing Folder with Muse / AI Agent Dialog */}
      {grantDialogFolder && (
        <FolderAccessDialog
          client={client}
          folder={grantDialogFolder}
          onClose={() => setGrantDialogFolder(null)}
          onUpdated={onRefresh}
          onBanner={onBanner}
        />
      )}

      {/* New Folder Dialog */}
      {newFolderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newFolderName.trim()) return;
              try {
                await client.createFolder(newFolderName.trim(), currentPath, listing?.folder.id);
                setNewFolderModal(false);
                await onRefresh();
                onBanner("success", `Created folder '${newFolderName.trim()}'.`);
              } catch (err) {
                onBanner("error", err instanceof Error ? err.message : "Create folder failed");
              }
            }}
            className="db-glass-panel db-animate-modal w-full max-w-sm rounded-3xl p-6"
          >
            <h3 className="font-display text-base font-extrabold text-ink dark:text-white">Create New Folder</h3>
            <p className="mt-1 text-xs text-slate-500">
              {listing?.folder.destination_type === "PHYSICAL_PROVIDER_FOLDER"
                ? `Creates a real Google Drive subfolder inside ${listing.folder.name}`
                : `Inside ${currentPath}`}
            </p>
            <input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name"
              className="db-input mt-4 w-full"
              required
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setNewFolderModal(false)} className="db-btn-secondary">
                Cancel
              </button>
              <button type="submit" className="db-btn-primary">
                Create Folder
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Dialog */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!renameTarget.value.trim()) return;
              try {
                await client.renameOrMoveFile(renameTarget.file.id, { new_name: renameTarget.value.trim() });
                setRenameTarget(null);
                await onRefresh();
                onBanner("success", "File renamed.");
              } catch (err) {
                onBanner("error", err instanceof Error ? err.message : "Rename failed");
              }
            }}
            className="db-glass-panel db-animate-modal w-full max-w-sm rounded-3xl p-6"
          >
            <h3 className="font-display text-base font-extrabold text-ink dark:text-white">Rename File</h3>
            <input
              autoFocus
              value={renameTarget.value}
              onChange={(e) => setRenameTarget({ ...renameTarget, value: e.target.value })}
              className="db-input mt-3 w-full"
              required
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setRenameTarget(null)} className="db-btn-secondary">
                Cancel
              </button>
              <button type="submit" className="db-btn-primary">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Dialog */}
      {moveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await client.renameOrMoveFile(moveTarget.file.id, { destination_path: moveTarget.destPath });
                setMoveTarget(null);
                await onRefresh();
                onBanner("success", `Moved '${moveTarget.file.name}'.`);
              } catch (err) {
                onBanner("error", err instanceof Error ? err.message : "Move failed");
              }
            }}
            className="db-glass-panel db-animate-modal w-full max-w-md rounded-3xl p-6"
          >
            <h3 className="font-display text-base font-extrabold text-ink dark:text-white">
              Move “{moveTarget.file.name}”
            </h3>
            <select
              value={moveTarget.destPath}
              onChange={(e) => setMoveTarget({ ...moveTarget, destPath: e.target.value })}
              className="db-input mt-3 w-full"
            >
              {folderTree.map((f) => (
                <option key={f.id} value={f.virtual_path}>
                  {f.virtual_path}
                </option>
              ))}
            </select>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setMoveTarget(null)} className="db-btn-secondary">
                Cancel
              </button>
              <button type="submit" className="db-btn-primary">
                Move Here
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Create Text / Code File Modal */}
      {createTextModal.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-sm"
          onClick={() => setCreateTextModal((prev) => ({ ...prev, open: false }))}
        >
          <motion.form
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={AppleSprings.sheetEase}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateTextFile}
            className="db-glass-panel w-full max-w-2xl rounded-[28px] p-6"
          >
            <div className="flex items-center justify-between border-b border-black/[0.08] pb-3.5 dark:border-white/[0.1]">
              <div>
                <h3 className="font-display text-base font-bold text-black dark:text-white">New Text / Code File</h3>
                <p className="mt-0.5 font-mono text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">{currentPath}</p>
              </div>
              <button
                type="button"
                onClick={() => setCreateTextModal((prev) => ({ ...prev, open: false }))}
                className="rounded-full p-1.5 text-[#8E8E93] hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#8E8E93]">
                  Filename
                </label>
                <input
                  autoFocus
                  value={createTextModal.filename}
                  onChange={(e) => setCreateTextModal((prev) => ({ ...prev, filename: e.target.value }))}
                  placeholder="example.md"
                  className="db-input w-full font-mono"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#8E8E93]">
                  Format
                </label>
                <select
                  value={createTextModal.mimeType}
                  onChange={(e) => setCreateTextModal((prev) => ({ ...prev, mimeType: e.target.value }))}
                  className="db-input w-full"
                >
                  <option value="text/markdown; charset=utf-8">Markdown (.md)</option>
                  <option value="text/plain; charset=utf-8">Plain Text (.txt)</option>
                  <option value="application/json; charset=utf-8">JSON (.json)</option>
                  <option value="text/x-python; charset=utf-8">Python / Code</option>
                </select>
              </div>
            </div>
            <div className="mt-3">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#8E8E93]">
                Content
              </label>
              <textarea
                rows={11}
                value={createTextModal.content}
                onChange={(e) => setCreateTextModal((prev) => ({ ...prev, content: e.target.value }))}
                placeholder="Write content directly into this Google Drive or workspace folder…"
                className="db-input w-full resize-y font-mono text-xs leading-relaxed"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <CapsuleButton
                type="button"
                variant="secondary"
                onClick={() => setCreateTextModal((prev) => ({ ...prev, open: false }))}
              >
                Cancel
              </CapsuleButton>
              <CapsuleButton type="submit" variant="primary" disabled={createTextModal.saving}>
                {createTextModal.saving ? "Creating…" : "Create File"}
              </CapsuleButton>
            </div>
          </motion.form>
        </div>
      )}

      {/* Live In-Place Google Drive File Editor Modal */}
      {editTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-sm"
          onClick={() => setEditTarget(null)}
        >
          <motion.form
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={AppleSprings.sheetEase}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveEditedText}
            className="db-glass-panel w-full max-w-3xl rounded-[28px] p-6"
          >
            <div className="flex items-center justify-between border-b border-black/[0.08] pb-3.5 dark:border-white/[0.1]">
              <div>
                <h3 className="font-display text-base font-bold text-black dark:text-white">
                  Edit “{editTarget.file.name}”
                </h3>
                <p className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                  Saves a new verified revision directly onto the existing Google Drive file ID (zero duplicates).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-full p-1.5 text-[#8E8E93] hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              autoFocus
              rows={15}
              value={editTarget.content}
              onChange={(e) => setEditTarget((prev) => (prev ? { ...prev, content: e.target.value } : null))}
              className="db-input mt-4 w-full resize-y font-mono text-xs leading-relaxed"
            />
            <div className="mt-4 flex justify-end gap-2">
              <CapsuleButton type="button" variant="secondary" onClick={() => setEditTarget(null)}>
                Cancel
              </CapsuleButton>
              <CapsuleButton type="submit" variant="primary" disabled={editTarget.saving}>
                {editTarget.saving ? "Saving to Drive…" : "Save Changes"}
              </CapsuleButton>
            </div>
          </motion.form>
        </div>
      )}

      {/* Permanent Delete Confirmation Sheet */}
      {permanentDeleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
          onClick={() => setPermanentDeleteTarget(null)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={AppleSprings.sheetEase}
            onClick={(e) => e.stopPropagation()}
            className="db-glass-panel w-full max-w-sm rounded-[28px] p-6 text-center"
          >
            <IconTile tone="red" size="lg" className="mx-auto">
              <Trash2 className="h-5 w-5" />
            </IconTile>
            <h3 className="mt-3 font-display text-base font-bold text-black dark:text-white">
              Permanently Delete File?
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-[#6E6E73] dark:text-[#8E8E93]">
              “{permanentDeleteTarget.name}” will be permanently removed from both DriveBank and Google Drive and cannot be recovered from Trash.
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <CapsuleButton type="button" variant="secondary" onClick={() => setPermanentDeleteTarget(null)}>
                Cancel
              </CapsuleButton>
              <CapsuleButton
                type="button"
                variant="destructive"
                onClick={() => void handlePermanentDeleteFile(permanentDeleteTarget)}
              >
                Delete Permanently
              </CapsuleButton>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}

function EmptyFolderState({ currentPath, onOpenUpload }: { currentPath: string; onOpenUpload: () => void }) {
  return (
    <div className="flex h-full min-h-[280px] flex-col items-center justify-center p-10 text-center">
      <IconTile tone="blue" size="lg" className="mb-3.5">
        <Folder className="h-5 w-5" />
      </IconTile>
      <div className="font-display text-base font-bold text-black dark:text-white">
        No items in {currentPath.split("/").pop()}
      </div>
      <p className="mt-1 max-w-xs text-xs text-[#6E6E73] dark:text-[#8E8E93]">
        Drop files or folders here, create a text file, or right-click any folder to grant AI agent access.
      </p>
      <CapsuleButton type="button" variant="primary" onClick={onOpenUpload} className="mt-4">
        <Upload className="h-3.5 w-3.5" /> Upload Files
      </CapsuleButton>
    </div>
  );
}

function FileTypeIconTile({ mime, name }: { mime: string; name: string }) {
  const lname = name.toLowerCase();
  if (mime.startsWith("video/") || lname.endsWith(".mp4") || lname.endsWith(".mov") || lname.endsWith(".mkv")) {
    return (
      <IconTile tone="blue" size="md">
        <Film className="h-4 w-4" />
      </IconTile>
    );
  }
  if (mime.startsWith("audio/") || lname.endsWith(".wav") || lname.endsWith(".mp3")) {
    return (
      <IconTile tone="orange" size="md">
        <Music className="h-4 w-4" />
      </IconTile>
    );
  }
  if (mime.startsWith("image/") || lname.endsWith(".png") || lname.endsWith(".jpg") || lname.endsWith(".webp")) {
    return (
      <IconTile tone="purple" size="md">
        <ImageIcon className="h-4 w-4" />
      </IconTile>
    );
  }
  if (lname.endsWith(".zip") || lname.endsWith(".tar") || lname.endsWith(".gz") || mime.includes("zip")) {
    return (
      <IconTile tone="cyan" size="md">
        <FileArchive className="h-4 w-4" />
      </IconTile>
    );
  }
  if (mime.startsWith("text/") || mime.includes("json") || lname.endsWith(".py") || lname.endsWith(".ts") || lname.endsWith(".md")) {
    return (
      <IconTile tone="green" size="md">
        <FileCode className="h-4 w-4" />
      </IconTile>
    );
  }
  if (lname.endsWith(".pdf") || lname.endsWith(".doc") || lname.endsWith(".docx")) {
    return (
      <IconTile tone="red" size="md">
        <FileText className="h-4 w-4" />
      </IconTile>
    );
  }
  return (
    <IconTile tone="neutral" size="md">
      <FileIcon className="h-4 w-4" />
    </IconTile>
  );
}

function FileTypeIcon({ mime, name, large = false }: { mime: string; name: string; large?: boolean }) {
  const cls = large ? "h-7 w-7 shrink-0" : "h-4 w-4 shrink-0";
  const lname = name.toLowerCase();
  if (mime.startsWith("video/") || lname.endsWith(".mp4") || lname.endsWith(".mov") || lname.endsWith(".mkv")) {
    return <Film className={`${cls} text-[#0A84FF]`} />;
  }
  if (mime.startsWith("audio/") || lname.endsWith(".wav") || lname.endsWith(".mp3")) {
    return <Music className={`${cls} text-[#FF9F0A]`} />;
  }
  if (mime.startsWith("image/") || lname.endsWith(".png") || lname.endsWith(".jpg") || lname.endsWith(".webp")) {
    return <ImageIcon className={`${cls} text-[#BF5AF2]`} />;
  }
  if (lname.endsWith(".zip") || lname.endsWith(".tar") || lname.endsWith(".gz") || mime.includes("zip")) {
    return <FileArchive className={`${cls} text-[#64D2FF]`} />;
  }
  if (mime.startsWith("text/") || mime.includes("json") || lname.endsWith(".py") || lname.endsWith(".ts")) {
    return <FileCode className={`${cls} text-[#30D158]`} />;
  }
  if (lname.endsWith(".pdf") || lname.endsWith(".doc") || lname.endsWith(".docx")) {
    return <FileText className={`${cls} text-[#FF453A]`} />;
  }
  return <FileIcon className={`${cls} text-[#8E8E93]`} />;
}
