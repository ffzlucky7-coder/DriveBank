"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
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
  MoreHorizontal,
  Music,
  PanelLeft,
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
import {
  AppleFolderEmblem,
  AppleSprings,
  CapsuleButton,
  GlassCheckbox,
  GlassModal,
  IconTile,
  PillSegmentedControl,
} from "../apple/LiquidPrimitives";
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

const VIRTUAL_ROW_HEIGHT = 64;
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
  const [locationsOpen, setLocationsOpen] = useState<boolean>(true);
  const [detailsOpen, setDetailsOpen] = useState<boolean>(false);
  const [leftWidth, setLeftWidth] = useState<number>(204);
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
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set());
  const [selectedFolder, setSelectedFolder] = useState<VirtualFolderDTO | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [previewFile, setPreviewFile] = useState<{ file: VirtualFileDTO; text?: string } | null>(null);
  const [clipboardItem, setClipboardItem] = useState<{ mode: "copy" | "cut"; file: VirtualFileDTO } | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [expandedBranchIds, setExpandedBranchIds] = useState<Set<string>>(new Set());
  const seededRootsRef = useRef<Set<string>>(new Set());
  const lastAutoExpandedPathRef = useRef<string>("");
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
  const gridViewportRef = useRef<HTMLDivElement | null>(null);
  const suppressNextClickRef = useRef(false);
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
      const savedLoc = window.localStorage.getItem("db_explorer_loc_v3");
      if (savedLoc === "0") setLocationsOpen(false);
    } catch {
      // Ignore storage access error
    }
  }, []);

  const navigateToPath = useCallback(
    (nextPath: string) => {
      setSpecialMode("folder");
      setSearchResults(null);
      setSelectedFileIds(new Set());
      setSelectedFolderIds(new Set());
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
      setSelectedFolderIds(new Set());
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

  const folderHierarchy = useMemo(() => {
    const byId = new Map<string, VirtualFolderDTO>();
    const byPath = new Map<string, VirtualFolderDTO>();
    for (const f of folderTree) {
      byId.set(f.id, f);
      byPath.set(f.virtual_path, f);
    }
    const childrenMap = new Map<string, VirtualFolderDTO[]>();
    const parentOfId = new Map<string, string | null>();
    const roots: VirtualFolderDTO[] = [];

    for (const f of folderTree) {
      const idx = f.virtual_path.lastIndexOf("/");
      const parentPath = idx > 0 ? f.virtual_path.slice(0, idx) : "";
      const parent =
        (f.parent_id ? byId.get(f.parent_id) : undefined) ||
        (parentPath ? byPath.get(parentPath) : undefined);

      if (parent && parent.id !== f.id) {
        parentOfId.set(f.id, parent.id);
        const bucket = childrenMap.get(parent.id) || [];
        bucket.push(f);
        childrenMap.set(parent.id, bucket);
      } else {
        parentOfId.set(f.id, null);
        roots.push(f);
      }
    }

    const sortNodes = (nodes: VirtualFolderDTO[]) =>
      nodes.sort((a, b) => {
        if (a.is_system_root !== b.is_system_root) return a.is_system_root ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      });

    sortNodes(roots);
    for (const bucket of childrenMap.values()) {
      sortNodes(bucket);
    }
    return { roots, childrenMap, byPath, parentOfId };
  }, [folderTree]);

  useEffect(() => {
    const { roots, byPath, parentOfId } = folderHierarchy;
    if (folderTree.length === 0) return;

    const toExpand: string[] = [];
    for (const root of roots) {
      if (!seededRootsRef.current.has(root.id)) {
        seededRootsRef.current.add(root.id);
        toExpand.push(root.id);
      }
    }

    if (lastAutoExpandedPathRef.current !== currentPath) {
      lastAutoExpandedPathRef.current = currentPath;
      let cursor = byPath.get(currentPath);
      const guard = new Set<string>();
      while (cursor && !guard.has(cursor.id)) {
        guard.add(cursor.id);
        const pid = parentOfId.get(cursor.id);
        if (!pid) break;
        toExpand.push(pid);
        cursor = folderTree.find((item) => item.id === pid);
      }
    }

    if (toExpand.length > 0) {
      setExpandedBranchIds((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const id of toExpand) {
          if (!next.has(id)) {
            next.add(id);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [currentPath, folderHierarchy, folderTree]);

  const visibleTreeRows = useMemo(() => {
    const out: Array<{ folder: VirtualFolderDTO; depth: number; hasChildren: boolean; isExpanded: boolean }> = [];
    const visited = new Set<string>();
    const walk = (nodes: VirtualFolderDTO[], depth: number) => {
      for (const node of nodes) {
        if (visited.has(node.id) || out.length >= 260) continue;
        visited.add(node.id);
        const children = folderHierarchy.childrenMap.get(node.id) || [];
        const hasChildren = children.length > 0;
        const isExpanded = expandedBranchIds.has(node.id);
        out.push({ folder: node, depth, hasChildren, isExpanded });
        if (hasChildren && isExpanded) {
          walk(children, depth + 1);
        }
      }
    };
    walk(folderHierarchy.roots, 0);
    return out;
  }, [expandedBranchIds, folderHierarchy]);

  const toggleTreeBranch = useCallback((folderId: string) => {
    setExpandedBranchIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }, []);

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

  const handleTrashSelection = useCallback(
    async (fileIds: string[], folderIds: string[]) => {
      if (!fileIds.length && !folderIds.length) return;
      let trashedSummaryParts: string[] = [];
      try {
        if (fileIds.length > 0) {
          await client.bulkFileOperation({
            action: "trash",
            file_ids: fileIds,
            confirm_destructive: true,
          });
          trashedSummaryParts.push(`${fileIds.length} file(s)`);
        }

        let deletedFolders = 0;
        let skippedProtected = 0;
        for (const fid of folderIds) {
          const sf = displayedFolders.find((f) => f.id === fid);
          if (!sf) continue;
          const norm = sf.virtual_path.replace(/\/+$/, "");
          const isDriveRoot = sf.namespace === "all_drives" && norm.split("/").filter(Boolean).length <= 3;
          if (sf.is_system_root || isDriveRoot) {
            skippedProtected += 1;
            continue;
          }
          await client.deleteFolder(sf.id);
          deletedFolders += 1;
        }
        if (deletedFolders > 0) {
          trashedSummaryParts.push(`${deletedFolders} folder(s)`);
        }

        setSelectedFileIds(new Set());
        setSelectedFolderIds(new Set());
        setSelectedFolder(null);
        if (previewFile && fileIds.includes(previewFile.file.id)) {
          setPreviewFile(null);
        }
        await onRefresh();
        if (specialMode !== "folder") await loadSpecialView(specialMode);

        if (trashedSummaryParts.length > 0) {
          const skipMsg = skippedProtected > 0 ? ` (${skippedProtected} system root skipped)` : "";
          onBanner("success", `Moved ${trashedSummaryParts.join(" and ")} to Recycle Bin.${skipMsg}`);
        } else if (skippedProtected > 0) {
          onBanner("info", "System root and account mount folders cannot be trashed here.");
        }
      } catch (err) {
        onBanner("error", err instanceof Error ? err.message : "Move to Recycle Bin failed");
      }
    },
    [client, displayedFolders, loadSpecialView, onBanner, onRefresh, previewFile, specialMode]
  );

  const handleTrashFiles = useCallback(
    async (ids: string[]) => {
      await handleTrashSelection(ids, []);
    },
    [handleTrashSelection]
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
        setSelectedFolderIds(new Set());
        setSelectedFolder(null);
        setMarqueeBox(null);
        setRenameTarget(null);
        setMoveTarget(null);
        setEditTarget(null);
        setCreateTextModal((prev) => ({ ...prev, open: false }));
        setPermanentDeleteTarget(null);
        setNewFolderModal(false);
        setGrantDialogFolder(null);
      } else if (e.key === "Delete" && (selectedFileIds.size > 0 || selectedFolderIds.size > 0)) {
        e.preventDefault();
        void handleTrashSelection(Array.from(selectedFileIds), Array.from(selectedFolderIds));
      } else if (e.key === "F2" && selectedFileIds.size === 1 && selectedFolderIds.size === 0) {
        e.preventDefault();
        const onlyId = Array.from(selectedFileIds)[0];
        const vf = displayedFiles.find((f) => f.id === onlyId);
        if (vf && vf.write_authorized) {
          setRenameTarget({ file: vf, value: vf.name });
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedFileIds(new Set(displayedFiles.map((f) => f.id)));
        setSelectedFolderIds(new Set(displayedFolders.map((f) => f.id)));
        setSelectedFolder(null);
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
  }, [
    clipboardItem,
    displayedFiles,
    displayedFolders,
    handlePasteClipboard,
    handleTrashSelection,
    onBanner,
    selectedFileIds,
    selectedFolderIds,
  ]);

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

  const startMarqueeSelection = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, mode: "list" | "grid") => {
      if (e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (!targetEl) return;
      if (targetEl.closest("button, a, input, select, textarea, label, [data-no-marquee='true']")) {
        return;
      }
      if (mode === "grid" && targetEl.closest("[draggable='true']")) {
        return;
      }
      const container = mode === "list" ? listViewportRef.current : gridViewportRef.current;
      if (!container) return;

      const startClientX = e.clientX;
      const startClientY = e.clientY;
      const additive = e.ctrlKey || e.metaKey;
      const baseFiles = additive ? new Set(selectedFileIds) : new Set<string>();
      const baseFolders = additive ? new Set(selectedFolderIds) : new Set<string>();
      const containerRect = container.getBoundingClientRect();
      const startContentX = startClientX - containerRect.left + container.scrollLeft;
      const startContentY = startClientY - containerRect.top + container.scrollTop;
      let didDrag = false;

      const updateSelectionForBox = (curClientX: number, curClientY: number) => {
        const rect = container.getBoundingClientRect();
        const curContentX = curClientX - rect.left + container.scrollLeft;
        const curContentY = curClientY - rect.top + container.scrollTop;
        const left = Math.max(0, Math.min(startContentX, curContentX));
        const top = Math.max(0, Math.min(startContentY, curContentY));
        const right = Math.min(container.scrollWidth, Math.max(startContentX, curContentX));
        const bottom = Math.min(container.scrollHeight, Math.max(startContentY, curContentY));
        setMarqueeBox({
          left,
          top,
          width: Math.max(1, right - left),
          height: Math.max(1, bottom - top),
        });

        const nextFiles = new Set(baseFiles);
        const nextFolders = new Set(baseFolders);

        if (mode === "list") {
          // Virtualized rows occupy deterministic offsets inside the scrolled list container
          const padTop = 6;
          for (let i = 0; i < combinedItems.length; i += 1) {
            const itemTop = padTop + i * VIRTUAL_ROW_HEIGHT + 2;
            const itemBottom = itemTop + (VIRTUAL_ROW_HEIGHT - 4);
            if (bottom >= itemTop && top <= itemBottom) {
              const entry = combinedItems[i];
              if (entry.kind === "file") nextFiles.add(entry.file.id);
              else nextFolders.add(entry.folder.id);
            }
          }
        } else {
          const vMinX = Math.min(startClientX, curClientX);
          const vMaxX = Math.max(startClientX, curClientX);
          const vMinY = Math.min(startClientY, curClientY);
          const vMaxY = Math.max(startClientY, curClientY);
          const cards = container.querySelectorAll<HTMLElement>("[data-marquee-id]");
          cards.forEach((card) => {
            const r = card.getBoundingClientRect();
            const hits = vMaxX >= r.left && vMinX <= r.right && vMaxY >= r.top && vMinY <= r.bottom;
            if (!hits) return;
            const kind = card.dataset.marqueeKind;
            const id = card.dataset.marqueeId;
            if (!id) return;
            if (kind === "file") nextFiles.add(id);
            else if (kind === "folder") nextFolders.add(id);
          });
        }

        setSelectedFileIds(nextFiles);
        setSelectedFolderIds(nextFolders);
        setSelectedFolder(null);
      };

      const onMove = (mv: MouseEvent) => {
        const dx = mv.clientX - startClientX;
        const dy = mv.clientY - startClientY;
        if (!didDrag && Math.hypot(dx, dy) < 6) return;
        if (!didDrag) {
          didDrag = true;
          mv.preventDefault();
        }
        // Subtle auto-scroll when dragging close to viewport top/bottom edges
        const rect = container.getBoundingClientRect();
        if (mv.clientY > rect.bottom - 24) container.scrollTop += 16;
        else if (mv.clientY < rect.top + 24) container.scrollTop = Math.max(0, container.scrollTop - 16);
        updateSelectionForBox(mv.clientX, mv.clientY);
      };

      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        setMarqueeBox(null);
        if (didDrag) {
          suppressNextClickRef.current = true;
          window.setTimeout(() => {
            suppressNextClickRef.current = false;
          }, 0);
        }
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [combinedItems, selectedFileIds, selectedFolderIds]
  );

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

      {/* LEFT RESIZABLE FINDER LOCATIONS SIDEBAR */}
      {locationsOpen && (
        <>
          <motion.div
            initial={{ opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            transition={AppleSprings.glass}
            style={{ width: `${leftWidth}px` }}
            className="db-glass-card hidden shrink-0 flex-col overflow-hidden rounded-[26px] p-3 lg:flex"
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

              <AnimatePresence>
                {newMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.94, y: -6 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95, y: -4 }}
                    transition={AppleSprings.menuOpen}
                    style={{ transformOrigin: "top center" }}
                    onClick={(e) => e.stopPropagation()}
                    className="db-glass-panel absolute inset-x-0 top-11 z-40 rounded-[20px] p-1.5 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setNewMenuOpen(false);
                        if (onNativeDesktopUpload) void onNativeDesktopUpload(currentPath);
                        else fileInputRef.current?.click();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
                    >
                      <Upload className="h-3.5 w-3.5" /> Upload Files
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewMenuOpen(false);
                        dirInputRef.current?.click();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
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
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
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
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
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
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
                      >
                        <Sparkles className="h-3.5 w-3.5" /> New Muse Project
                      </button>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Favorites */}
            <div className="mb-1 px-2.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#9A9AA0] dark:text-[#636366]">
              Favorites
            </div>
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
                { label: "Shared Items", icon: Share2, active: specialMode === "shared", run: () => void loadSpecialView("shared", sharedScope) },
                { label: "Recent", icon: Clock, active: specialMode === "recent", run: () => void loadSpecialView("recent") },
                { label: "Starred", icon: Star, active: specialMode === "starred", run: () => void loadSpecialView("starred") },
              ].map((nav) => {
                const Icon = nav.icon;
                return (
                  <button
                    key={nav.label}
                    type="button"
                    onClick={nav.run}
                    className={`relative flex w-full items-center gap-2.5 rounded-full px-3 py-1.5 text-left transition-colors ${
                      nav.active
                        ? "font-semibold text-[#0A84FF] dark:text-[#409CFF]"
                        : "font-medium text-[#545458] hover:bg-black/[0.045] hover:text-[#111113] dark:text-[#AEAEB2] dark:hover:bg-white/[0.06] dark:hover:text-white"
                    }`}
                  >
                    {nav.active && (
                      <motion.span
                        layoutId="explorer-quick-pill"
                        transition={AppleSprings.glass}
                        className="pointer-events-none absolute inset-0 rounded-full bg-[#0A84FF]/[0.13] dark:bg-[#0A84FF]/[0.20]"
                      />
                    )}
                    <Icon className={`relative z-10 h-3.5 w-3.5 shrink-0 ${nav.active ? "text-[#0A84FF]" : "text-[#8E8E93]"}`} />
                    <span className="relative z-10 truncate">{nav.label}</span>
                  </button>
                );
              })}

              {onNavigateModule && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigateModule("sync")}
                    className="flex w-full items-center gap-2.5 rounded-full px-3 py-1.5 text-left font-medium text-[#545458] transition hover:bg-black/[0.045] hover:text-[#111113] dark:text-[#AEAEB2] dark:hover:bg-white/[0.06] dark:hover:text-white"
                  >
                    <HardDrive className="h-3.5 w-3.5 text-[#8E8E93]" />
                    <span>Offline &amp; Z: Sync</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateModule("trash")}
                    className="flex w-full items-center gap-2.5 rounded-full px-3 py-1.5 text-left font-medium text-[#545458] transition hover:bg-black/[0.045] hover:text-[#111113] dark:text-[#AEAEB2] dark:hover:bg-white/[0.06] dark:hover:text-white"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[#8E8E93]" />
                    <span>Trash</span>
                  </button>
                </>
              )}
            </div>

            {/* Connected Account & Collapsible Folder Tree */}
            <div className="mt-2.5 mb-1 flex items-center justify-between px-2.5">
              <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#9A9AA0] dark:text-[#636366]">
                Drives &amp; Folders
              </span>
              <div className="flex items-center gap-1.5">
                {expandedBranchIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setExpandedBranchIds(new Set())}
                    className="rounded px-1.5 py-0.5 text-[9.5px] font-medium text-[#8E8E93] transition hover:bg-black/[0.06] hover:text-[#111113] dark:hover:bg-white/[0.08] dark:hover:text-white"
                    title="Minimize all folder branches"
                  >
                    Collapse
                  </button>
                )}
                <span className="tabular-nums text-[10px] font-semibold text-[#8E8E93]">{folderTree.length}</span>
              </div>
            </div>

            <div className="flex-1 space-y-0.5 overflow-y-auto pr-0.5">
              {visibleTreeRows.map(({ folder: f, depth, hasChildren, isExpanded }) => {
                const isSelected = specialMode === "folder" && f.virtual_path === currentPath;
                const isPhysical = f.destination_type === "PHYSICAL_PROVIDER_FOLDER" || Boolean(f.google_account_id);
                return (
                  <div
                    key={f.id}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setContextMenu({ x: e.clientX, y: e.clientY, kind: "folder", folder: f });
                    }}
                    style={{ paddingLeft: `${6 + Math.min(depth, 5) * 12}px` }}
                    className={`group flex w-full items-center gap-1 rounded-full py-1 pr-2 text-xs transition ${
                      isSelected
                        ? "bg-[#0A84FF]/[0.14] font-semibold text-[#0A84FF] dark:bg-[#0A84FF]/[0.22] dark:text-[#409CFF]"
                        : "font-medium text-[#545458] hover:bg-black/[0.045] hover:text-[#111113] dark:text-[#AEAEB2] dark:hover:bg-white/[0.06] dark:hover:text-white"
                    }`}
                  >
                    {hasChildren ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleTreeBranch(f.id);
                        }}
                        aria-label={isExpanded ? `Collapse ${f.name}` : `Expand ${f.name}`}
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[#8E8E93] transition hover:bg-black/[0.08] hover:text-[#111113] dark:hover:bg-white/[0.12] dark:hover:text-white"
                      >
                        <ChevronRight
                          className={`h-3 w-3 transition-transform duration-150 ${isExpanded ? "rotate-90" : ""}`}
                        />
                      </button>
                    ) : (
                      <span className="inline-block h-4 w-4 shrink-0" />
                    )}
                    <button
                      type="button"
                      onClick={() => navigateToPath(f.virtual_path)}
                      className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left"
                      title={f.virtual_path}
                    >
                      <AppleFolderEmblem
                        size="sm"
                        variant={
                          f.is_shared_with_me
                            ? "shared"
                            : isPhysical
                            ? "physical"
                            : f.is_system_root
                            ? "system"
                            : "pooled"
                        }
                        className="!h-4 !w-[18px]"
                      />
                      <span className="truncate">{f.name}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </motion.div>

          {/* Left Resize Handle */}
          <div
            onMouseDown={startResizeLeft}
            className="hidden w-1.5 cursor-col-resize rounded-full transition hover:bg-[#0A84FF]/35 lg:block"
            title="Drag to resize navigation sidebar"
          />
        </>
      )}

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
        className={`db-glass-card flex min-w-0 flex-1 flex-col overflow-hidden rounded-[26px] transition ${
          dragActive ? "ring-2 ring-[#0A84FF]" : ""
        }`}
      >
        {/* Top Apple Finder Command Bar: Locations Toggle + Back/Forward + Breadcrumbs + Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] px-4 py-3 dark:border-white/[0.08]">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setLocationsOpen((prev) => {
                  const next = !prev;
                  try {
                    window.localStorage.setItem("db_explorer_loc_v3", next ? "1" : "0");
                  } catch {}
                  return next;
                });
              }}
              className={`hidden rounded-full border p-1.5 transition lg:inline-flex ${
                locationsOpen
                  ? "border-[#0A84FF]/35 bg-[#0A84FF]/10 text-[#0A84FF]"
                  : "border-black/[0.08] bg-black/[0.03] text-[#6E6E73] hover:text-[#111113] dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-[#8E8E93] dark:hover:text-white"
              }`}
              title={locationsOpen ? "Hide Locations sidebar" : "Show Locations sidebar"}
              aria-label="Toggle Locations sidebar"
            >
              <PanelLeft className="h-3.5 w-3.5" />
            </button>

            <div className="mr-0.5 inline-flex items-center gap-0.5 rounded-full border border-black/[0.08] bg-black/[0.03] p-0.5 dark:border-white/[0.1] dark:bg-white/[0.05]">
              <button
                type="button"
                disabled={historyIdx <= 0}
                onClick={() => {
                  const nextIdx = Math.max(0, historyIdx - 1);
                  setHistoryIdx(nextIdx);
                  setSpecialMode("folder");
                  setCurrentPath(history[nextIdx]);
                }}
                className="rounded-full p-1 text-[#545458] transition hover:bg-black/[0.06] hover:text-[#111113] disabled:opacity-30 dark:text-[#AEAEB2] dark:hover:bg-white/[0.1] dark:hover:text-white"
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
                className="rounded-full p-1 text-[#545458] transition hover:bg-black/[0.06] hover:text-[#111113] disabled:opacity-30 dark:text-[#AEAEB2] dark:hover:bg-white/[0.1] dark:hover:text-white"
                title="Forward"
              >
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {specialMode !== "folder" ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#0A84FF]/[0.12] px-3 py-1 font-display text-xs font-semibold capitalize text-[#0A84FF]">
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
                  {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#9A9AA0] dark:text-[#636366]" />}
                  <button
                    type="button"
                    onClick={() => navigateToPath(crumb.virtual_path)}
                    className={`rounded-full px-2.5 py-1 transition ${
                      idx === (listing?.breadcrumbs.length ?? 1) - 1
                        ? "bg-black/[0.065] font-semibold text-[#111113] dark:bg-white/[0.12] dark:text-white"
                        : "font-medium text-[#6E6E73] hover:bg-black/[0.045] hover:text-[#111113] dark:text-[#8E8E93] dark:hover:bg-white/[0.07] dark:hover:text-white"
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
                className="ml-1 inline-flex items-center gap-1 rounded-full bg-[#0A84FF]/[0.12] px-2.5 py-1 text-[11px] font-semibold text-[#0A84FF] transition hover:bg-[#0A84FF] hover:text-white"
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
              <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-[#0A84FF]/[0.12] px-2.5 py-0.5 text-[11px] font-semibold text-[#0A84FF]">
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
              <CapsuleButton type="button" variant="secondary" onClick={() => void handlePasteClipboard()}>
                <ClipboardPaste className="h-3.5 w-3.5 text-[#0A84FF]" />
                Paste ({clipboardItem.mode === "cut" ? "Move" : "Copy"})
              </CapsuleButton>
            )}

            <CapsuleButton
              type="button"
              variant="primary"
              onClick={() => {
                if (onNativeDesktopUpload) void onNativeDesktopUpload(currentPath);
                else fileInputRef.current?.click();
              }}
            >
              <Upload className="h-3.5 w-3.5" />
              Upload
            </CapsuleButton>

            <CapsuleButton
              type="button"
              variant="secondary"
              onClick={() => dirInputRef.current?.click()}
              className="hidden sm:inline-flex"
              title="Upload entire folder recursively"
            >
              <FolderUp className="h-3.5 w-3.5" />
              Folder
            </CapsuleButton>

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

            {(selectedFileIds.size > 0 || selectedFolderIds.size > 0) && (
              <CapsuleButton
                type="button"
                variant="destructive"
                onClick={() => void handleTrashSelection(Array.from(selectedFileIds), Array.from(selectedFolderIds))}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Trash ({selectedFileIds.size + selectedFolderIds.size})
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
                  ? "border-[#0A84FF]/40 bg-[#0A84FF]/[0.12] text-[#0A84FF]"
                  : "border-black/[0.08] bg-black/[0.04] text-[#6E6E73] hover:text-[#111113] dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#8E8E93] dark:hover:text-white"
              }`}
              title="Toggle Inspector"
              aria-label="Toggle Inspector"
            >
              <PanelRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Filter, Search & Apple Segmented View Mode Bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-black/[0.06] bg-black/[0.015] px-4 py-2 text-xs dark:border-white/[0.08] dark:bg-white/[0.015]">
          <form
            onSubmit={handleSearch}
            className="flex min-w-[200px] flex-1 items-center gap-2 rounded-full border border-black/[0.08] bg-white/90 px-3.5 py-1.5 dark:border-white/[0.10] dark:bg-[#1C1C1E]/90"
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
              className="w-full bg-transparent text-xs font-medium text-[#111113] placeholder-[#9A9AA0] focus:outline-none dark:text-white dark:placeholder-[#636366]"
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

        {/* VIEWPORT 1: MACOS LIQUID GLASS GRID VIEW */}
        {viewMode === "grid" && (
          <div
            ref={gridViewportRef}
            onMouseDown={(e) => startMarqueeSelection(e, "grid")}
            onClick={(e) => {
              if (suppressNextClickRef.current) return;
              if (e.target === e.currentTarget && !e.ctrlKey && !e.metaKey) {
                setSelectedFileIds(new Set());
                setSelectedFolderIds(new Set());
                setSelectedFolder(null);
              }
            }}
            className="relative flex-1 overflow-y-auto p-5"
          >
            {marqueeBox && (
              <div
                style={{
                  left: `${marqueeBox.left}px`,
                  top: `${marqueeBox.top}px`,
                  width: `${marqueeBox.width}px`,
                  height: `${marqueeBox.height}px`,
                }}
                className="pointer-events-none absolute z-30 rounded-[6px] border border-[#0A84FF]/85 bg-[#0A84FF]/[0.14] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.28)]"
              />
            )}
            {displayedFolders.length === 0 && displayedFiles.length === 0 ? (
              <EmptyFolderState currentPath={currentPath} onOpenUpload={() => fileInputRef.current?.click()} />
            ) : (
              <div className="space-y-6">
                {displayedFolders.length > 0 && (
                  <div>
                    <div className="mb-3 flex items-center justify-between px-1">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
                        {specialMode === "home" ? "Suggested & Active Folders" : `Folders (${displayedFolders.length})`}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                      {displayedFolders.map((sf) => {
                        const isPhysical = sf.destination_type === "PHYSICAL_PROVIDER_FOLDER" || Boolean(sf.google_account_id);
                        const isSelected = selectedFolderIds.has(sf.id) || selectedFolder?.id === sf.id;
                        return (
                          <motion.div
                            key={sf.id}
                            data-marquee-kind="folder"
                            data-marquee-id={sf.id}
                            whileHover={{ y: -2 }}
                            whileTap={{ scale: 0.985 }}
                            transition={AppleSprings.tap}
                            onClick={(e) => {
                              if (suppressNextClickRef.current) return;
                              if (e.ctrlKey || e.metaKey) {
                                const next = new Set(selectedFolderIds);
                                if (next.has(sf.id)) next.delete(sf.id);
                                else next.add(sf.id);
                                setSelectedFolderIds(next);
                                setSelectedFolder(sf);
                                return;
                              }
                              setSelectedFileIds(new Set());
                              setSelectedFolderIds(new Set([sf.id]));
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
                            className={`group flex cursor-pointer flex-col justify-between gap-3 rounded-[22px] border p-4 text-left text-xs transition-colors ${
                              isSelected
                                ? "border-[#0A84FF] bg-[#0A84FF]/[0.09] shadow-[0_6px_20px_-6px_rgba(10,132,255,0.28)] dark:border-[#0A84FF] dark:bg-[#0A84FF]/[0.16]"
                                : "border-black/[0.06] bg-white/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] hover:border-black/[0.12] hover:bg-white/95 dark:border-white/[0.09] dark:bg-white/[0.045] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] dark:hover:bg-white/[0.075]"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <AppleFolderEmblem
                                size="lg"
                                selected={isSelected}
                                variant={
                                  sf.is_shared_with_me
                                    ? "shared"
                                    : isPhysical
                                    ? "physical"
                                    : sf.is_starred
                                    ? "starred"
                                    : sf.is_system_root
                                    ? "system"
                                    : "pooled"
                                }
                              />
                              <div className="flex items-center gap-1">
                                {(sf.is_shared_with_me || sf.is_shared) && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-[#30D158]/15 px-2 py-0.5 text-[10px] font-semibold text-[#1C8B3A] dark:text-[#30D158]">
                                    Shared
                                  </span>
                                )}
                                {(sf.authorized_connectors_count ?? 0) > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-[#BF5AF2]/[0.14] px-2 py-0.5 text-[10px] font-semibold text-[#BF5AF2]">
                                    <Sparkles className="h-2.5 w-2.5" />
                                    {sf.authorized_connectors_count}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => void handleToggleFolderStar(sf, e)}
                                  className={`rounded-full p-1 transition ${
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
                              <div className="truncate text-[13.5px] font-semibold text-[#111113] dark:text-white" title={sf.name}>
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
                          </motion.div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {displayedFiles.length > 0 && (
                  <div>
                    <div className="mb-3 px-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
                      Files ({displayedFiles.length})
                    </div>
                    <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-5">
                      {displayedFiles.map((vf) => {
                        const isSelected = selectedFileIds.has(vf.id);
                        return (
                          <div
                            key={vf.id}
                            data-marquee-kind="file"
                            data-marquee-id={vf.id}
                            draggable={vf.write_authorized}
                            onDragStart={(e) => {
                              e.dataTransfer.setData("application/x-drivebank-file-id", vf.id);
                            }}
                            onClick={(e) => {
                              if (suppressNextClickRef.current) return;
                              if (e.ctrlKey || e.metaKey) {
                                const next = new Set(selectedFileIds);
                                if (next.has(vf.id)) next.delete(vf.id);
                                else next.add(vf.id);
                                setSelectedFileIds(next);
                              } else {
                                setSelectedFolderIds(new Set());
                                setSelectedFileIds(new Set([vf.id]));
                                void handleInspectFile(vf);
                              }
                            }}
                            onDoubleClick={() => {
                              if (isEditableTextFile(vf)) {
                                void handleOpenEditor(vf);
                              } else {
                                setSelectedFileIds(new Set([vf.id]));
                                setDetailsOpen(true);
                                void handleInspectFile(vf);
                              }
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setContextMenu({ x: e.clientX, y: e.clientY, kind: "file", file: vf });
                            }}
                            className={`group flex cursor-pointer flex-col justify-between gap-3 rounded-[22px] border p-3.5 text-xs transition hover:-translate-y-0.5 ${
                              isSelected
                                ? "border-[#0A84FF] bg-[#0A84FF]/[0.09] shadow-[0_6px_20px_-6px_rgba(10,132,255,0.28)] dark:border-[#0A84FF] dark:bg-[#0A84FF]/[0.16]"
                                : "border-black/[0.06] bg-white/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] hover:border-black/[0.12] hover:bg-white/95 dark:border-white/[0.09] dark:bg-white/[0.045] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] dark:hover:bg-white/[0.075]"
                            }`}
                          >
                            {vf.thumbnail_link ? (
                              <div className="relative h-24 w-full overflow-hidden rounded-[14px] bg-black/[0.05] dark:bg-[#2C2C2E]">
                                <img
                                  src={vf.thumbnail_link}
                                  alt=""
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                                />
                              </div>
                            ) : (
                              <div className="flex h-20 items-center justify-between rounded-[14px] bg-black/[0.03] px-3.5 dark:bg-white/[0.04]">
                                <FileTypeIcon mime={vf.mime_type} name={vf.name} large />
                                <button
                                  type="button"
                                  onClick={(e) => void handleToggleFileStar(vf, e)}
                                  className={`rounded-full p-1 ${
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
                              <div className="truncate font-semibold text-[#111113] dark:text-white" title={vf.name}>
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
                                    className="rounded-full p-0.5 text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:text-[#0A84FF]"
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
            <div className="apple-finder-grid border-b border-black/[0.06] bg-black/[0.015] px-5 py-2.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[#8E8E93] dark:border-white/[0.08] dark:bg-white/[0.015]">
              <button
                type="button"
                onClick={() => {
                  if (sortBy === "name") setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                  else {
                    setSortBy("name");
                    setSortDir("asc");
                  }
                }}
                className="flex items-center gap-1.5 pl-7 text-left transition hover:text-[#111113] dark:hover:text-white"
              >
                <span>Name</span>
                {sortBy === "name" && (sortDir === "asc" ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
              </button>
              <div className="hidden md:block">Origin &amp; Sharing</div>
              <button
                type="button"
                onClick={() => {
                  if (sortBy === "modified_at") setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                  else {
                    setSortBy("modified_at");
                    setSortDir("desc");
                  }
                }}
                className="hidden items-center gap-1 text-left transition hover:text-[#111113] md:flex dark:hover:text-white"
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
                className="flex items-center justify-end gap-1 transition hover:text-[#111113] dark:hover:text-white"
              >
                <span>Size</span>
                {sortBy === "size_bytes" && (sortDir === "asc" ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
              </button>
              <div className="pr-1 text-right">Actions</div>
            </div>

            <div
              ref={listViewportRef}
              onMouseDown={(e) => startMarqueeSelection(e, "list")}
              onClick={(e) => {
                if (suppressNextClickRef.current) return;
                if (e.target === e.currentTarget && !e.ctrlKey && !e.metaKey) {
                  setSelectedFileIds(new Set());
                  setSelectedFolderIds(new Set());
                  setSelectedFolder(null);
                }
              }}
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              className="relative flex-1 overflow-y-auto px-2 py-1.5"
            >
              {marqueeBox && (
                <div
                  style={{
                    left: `${marqueeBox.left}px`,
                    top: `${marqueeBox.top}px`,
                    width: `${marqueeBox.width}px`,
                    height: `${marqueeBox.height}px`,
                  }}
                  className="pointer-events-none absolute z-30 rounded-[6px] border border-[#0A84FF]/85 bg-[#0A84FF]/[0.14] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.28)]"
                />
              )}
              {combinedItems.length === 0 ? (
                <EmptyFolderState currentPath={currentPath} onOpenUpload={() => fileInputRef.current?.click()} />
              ) : (
                <div style={{ height: `${totalListHeight}px`, position: "relative" }}>
                  {visibleSlice.map((entry, idx) => {
                    const absIdx = startIdx + idx;
                    const rowTop = absIdx * VIRTUAL_ROW_HEIGHT + 2;
                    const rowHeight = VIRTUAL_ROW_HEIGHT - 4;
                    const isLastRow = absIdx === combinedItems.length - 1;
                    if (entry.kind === "folder") {
                      const sf = entry.folder;
                      const isPhysical = sf.destination_type === "PHYSICAL_PROVIDER_FOLDER" || Boolean(sf.google_account_id);
                      const isSel = selectedFolderIds.has(sf.id) || selectedFolder?.id === sf.id;
                      const originText = sf.is_shared_with_me
                        ? sf.shared_by_label
                          ? `Shared by ${sf.shared_by_label}`
                          : "Shared with you"
                        : sf.is_shared
                        ? `Shared · ${sf.account_email || "Google Drive"}`
                        : isPhysical
                        ? sf.account_email || "Google Drive"
                        : "Pooled Workspace";
                      const subline = sf.is_shared_with_me
                        ? "Shared Google Drive Folder"
                        : isPhysical
                        ? "Physical Google Drive Folder"
                        : sf.is_system_root
                        ? "DriveBank System Space"
                        : "Smart Pooled Folder";
                      return (
                        <div
                          key={`folder-${sf.id}`}
                          data-marquee-kind="folder"
                          data-marquee-id={sf.id}
                          style={{ top: `${rowTop}px`, height: `${rowHeight}px` }}
                          onClick={(e) => {
                            if (suppressNextClickRef.current) return;
                            if (e.ctrlKey || e.metaKey) {
                              const next = new Set(selectedFolderIds);
                              if (next.has(sf.id)) next.delete(sf.id);
                              else next.add(sf.id);
                              setSelectedFolderIds(next);
                              setSelectedFolder(sf);
                              return;
                            }
                            setSelectedFileIds(new Set());
                            setSelectedFolderIds(new Set([sf.id]));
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
                          className={`group apple-finder-grid absolute inset-x-0 cursor-pointer rounded-[16px] px-3 text-[13px] transition-all duration-150 ${
                            isSel
                              ? "bg-[#0A84FF]/[0.11] ring-1 ring-[#0A84FF]/35 dark:bg-[#0A84FF]/[0.19]"
                              : "hover:bg-black/[0.035] dark:hover:bg-white/[0.05]"
                          }`}
                        >
                          {!isLastRow && !isSel && (
                            <div className="pointer-events-none absolute -bottom-[2px] left-[84px] right-4 h-px bg-black/[0.045] transition-opacity group-hover:opacity-0 dark:bg-white/[0.055]" />
                          )}

                          <div className="flex min-w-0 items-center gap-3">
                            <GlassCheckbox
                              checked={isSel}
                              ariaLabel={`Select folder ${sf.name}`}
                              onChange={(checked) => {
                                const next = new Set(selectedFolderIds);
                                if (checked) next.add(sf.id);
                                else next.delete(sf.id);
                                setSelectedFolderIds(next);
                                if (checked) setSelectedFolder(sf);
                              }}
                            />
                            <AppleFolderEmblem
                              size="md"
                              selected={isSel}
                              variant={
                                sf.is_shared_with_me
                                  ? "shared"
                                  : isPhysical
                                  ? "physical"
                                  : sf.is_starred
                                  ? "starred"
                                  : sf.is_system_root
                                  ? "system"
                                  : "pooled"
                              }
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex min-w-0 items-center gap-2">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    navigateToPath(sf.virtual_path);
                                  }}
                                  className="truncate text-left text-[13.5px] font-semibold tracking-[-0.01em] text-[#111113] transition-colors hover:text-[#0A84FF] dark:text-white dark:hover:text-[#409CFF]"
                                  title={sf.name}
                                >
                                  {sf.name}
                                </button>
                                {(sf.is_shared_with_me || sf.is_shared) && (
                                  <span className="shrink-0 rounded-full bg-[#30D158]/[0.14] px-2 py-0.5 text-[10px] font-semibold text-[#1C8B3A] dark:text-[#30D158]">
                                    Shared
                                  </span>
                                )}
                                {(sf.authorized_connectors_count ?? 0) > 0 && (
                                  <span className="shrink-0 rounded-full bg-[#BF5AF2]/[0.14] px-2 py-0.5 text-[10px] font-semibold text-[#BF5AF2]">
                                    Muse · {sf.authorized_connectors_count}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                                {subline}
                              </div>
                            </div>
                          </div>

                          <div className="hidden min-w-0 items-center gap-1.5 pr-2 text-[12px] text-[#6E6E73] md:flex dark:text-[#8E8E93]">
                            {isPhysical ? (
                              <Cloud className="h-3.5 w-3.5 shrink-0 text-[#32ADE6]" />
                            ) : (
                              <Layers className="h-3.5 w-3.5 shrink-0 text-[#0A84FF]" />
                            )}
                            <span className="truncate">{originText}</span>
                          </div>

                          <div className="hidden tabular-nums text-[12px] text-[#6E6E73] md:block dark:text-[#8E8E93]">
                            {formatRelativeDate(sf.updated_at)}
                          </div>

                          <div className="text-right tabular-nums text-[11.5px] font-medium text-[#9A9AA0] dark:text-[#636366]">
                            Folder
                          </div>

                          <div className="flex items-center justify-end gap-1">
                            {!sf.is_system_root && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setGrantDialogFolder(sf);
                                }}
                                title="Grant agent access"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#0A84FF] dark:hover:bg-white/[0.1]"
                              >
                                <FolderLock className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => void handleToggleFolderStar(sf, e)}
                              className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${
                                sf.is_starred
                                  ? "text-[#FF9F0A]"
                                  : "text-[#8E8E93] opacity-0 group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#FF9F0A] dark:hover:bg-white/[0.1]"
                              }`}
                              title="Star folder"
                            >
                              <Star className="h-3.5 w-3.5" fill={sf.is_starred ? "currentColor" : "none"} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                setContextMenu({ x: rect.left - 180, y: rect.bottom + 4, kind: "folder", folder: sf });
                              }}
                              title="Folder options"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#111113] dark:hover:bg-white/[0.1] dark:hover:text-white"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigateToPath(sf.virtual_path);
                              }}
                              title="Open folder"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#AEAEB2] transition group-hover:translate-x-0.5 group-hover:text-[#0A84FF] dark:text-[#636366]"
                            >
                              <ChevronRight className="h-4 w-4" />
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
                        data-marquee-kind="file"
                        data-marquee-id={vf.id}
                        style={{ top: `${rowTop}px`, height: `${rowHeight}px` }}
                        onClick={(e) => {
                          if (suppressNextClickRef.current) return;
                          if (e.ctrlKey || e.metaKey) {
                            const next = new Set(selectedFileIds);
                            if (next.has(vf.id)) next.delete(vf.id);
                            else next.add(vf.id);
                            setSelectedFileIds(next);
                          } else {
                            setSelectedFolderIds(new Set());
                            setSelectedFileIds(new Set([vf.id]));
                            void handleInspectFile(vf);
                          }
                        }}
                        onDoubleClick={() => {
                          if (editable) {
                            void handleOpenEditor(vf);
                          } else {
                            setSelectedFileIds(new Set([vf.id]));
                            setDetailsOpen(true);
                            void handleInspectFile(vf);
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setContextMenu({ x: e.clientX, y: e.clientY, kind: "file", file: vf });
                        }}
                        className={`group apple-finder-grid absolute inset-x-0 cursor-pointer rounded-[16px] px-3 text-[13px] transition-all duration-150 ${
                          isSelected
                            ? "bg-[#0A84FF]/[0.11] ring-1 ring-[#0A84FF]/35 dark:bg-[#0A84FF]/[0.19]"
                            : "hover:bg-black/[0.035] dark:hover:bg-white/[0.05]"
                        }`}
                      >
                        {!isLastRow && !isSelected && (
                          <div className="pointer-events-none absolute -bottom-[2px] left-[84px] right-4 h-px bg-black/[0.045] transition-opacity group-hover:opacity-0 dark:bg-white/[0.055]" />
                        )}

                        <div className="flex min-w-0 items-center gap-3">
                          <GlassCheckbox
                            checked={isSelected}
                            ariaLabel={`Select ${vf.name}`}
                            onChange={(checked) => {
                              const next = new Set(selectedFileIds);
                              if (checked) next.add(vf.id);
                              else next.delete(vf.id);
                              setSelectedFileIds(next);
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => void handleInspectFile(vf)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <FileTypeIconTile mime={vf.mime_type} name={vf.name} />
                            <div className="min-w-0 flex-1">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className="truncate text-[13.5px] font-semibold tracking-[-0.01em] text-[#111113] dark:text-white"
                                  title={vf.name}
                                >
                                  {vf.name}
                                </span>
                                {vf.is_shared_with_me && (
                                  <span className="shrink-0 rounded-full bg-[#30D158]/[0.14] px-2 py-0.5 text-[10px] font-semibold text-[#1C8B3A] dark:text-[#30D158]">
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
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                                <span className="tabular-nums">v{vf.version_number}</span>
                                <span>•</span>
                                <span className="truncate">{vf.mime_type || "Binary File"}</span>
                              </div>
                            </div>
                          </button>
                        </div>

                        <div className="hidden truncate pr-2 text-[12px] text-[#6E6E73] md:block dark:text-[#8E8E93]">
                          {fileOrigin}
                        </div>

                        <div className="hidden tabular-nums text-[12px] text-[#6E6E73] md:block dark:text-[#8E8E93]">
                          {formatRelativeDate(vf.modified_at)}
                        </div>

                        <div className="text-right tabular-nums text-[12px] font-semibold text-[#545458] dark:text-[#AEAEB2]">
                          {formatBytes(vf.size_bytes)}
                        </div>

                        <div className="flex items-center justify-end gap-1">
                          {editable && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleOpenEditor(vf);
                              }}
                              title="Edit text/code file"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#0A84FF] dark:hover:bg-white/[0.1]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => void handleToggleFileStar(vf, e)}
                            className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${
                              vf.is_starred
                                ? "text-[#FF9F0A]"
                                : "text-[#8E8E93] opacity-0 group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#FF9F0A] dark:hover:bg-white/[0.1]"
                            }`}
                            title="Star file"
                          >
                            <Star className="h-3.5 w-3.5" fill={vf.is_starred ? "currentColor" : "none"} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onDownloadFile(vf);
                            }}
                            title="Download file"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#0A84FF] dark:hover:bg-white/[0.1]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              setContextMenu({ x: rect.left - 180, y: rect.bottom + 4, kind: "file", file: vf });
                            }}
                            title="More actions"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#8E8E93] opacity-0 transition group-hover:opacity-100 hover:bg-black/[0.06] hover:text-[#111113] dark:hover:bg-white/[0.1] dark:hover:text-white"
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>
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
          <div className="flex flex-1 divide-x divide-black/[0.06] overflow-x-auto dark:divide-white/[0.08]">
            {columnLevels.map((col) => (
              <div key={col.parentPath} className="w-60 shrink-0 space-y-0.5 overflow-y-auto p-2.5">
                <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
                  {col.parentPath.split("/").pop() || "Root"}
                </div>
                {col.folders.map((sub) => {
                  const active = sub.virtual_path === col.selectedChildPath || sub.virtual_path === currentPath;
                  const isPhys = sub.destination_type === "PHYSICAL_PROVIDER_FOLDER" || Boolean(sub.google_account_id);
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => navigateToPath(sub.virtual_path)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setContextMenu({ x: e.clientX, y: e.clientY, kind: "folder", folder: sub });
                      }}
                      className={`flex w-full items-center justify-between rounded-[12px] px-2.5 py-2 text-left text-xs transition ${
                        active
                          ? "bg-[#0A84FF] font-semibold text-white shadow-sm"
                          : "font-medium text-[#111113] hover:bg-black/[0.045] dark:text-white dark:hover:bg-white/[0.07]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2 truncate">
                        <AppleFolderEmblem
                          size="sm"
                          variant={sub.is_shared_with_me ? "shared" : isPhys ? "physical" : "pooled"}
                          className="!h-4 !w-[18px]"
                        />
                        <span className="truncate">{sub.name}</span>
                      </span>
                      <ChevronRight className={`h-3.5 w-3.5 shrink-0 ${active ? "text-white" : "text-[#8E8E93]"}`} />
                    </button>
                  );
                })}
              </div>
            ))}
            <div className="min-w-[260px] flex-1 space-y-0.5 overflow-y-auto p-2.5">
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
                Files ({displayedFiles.length})
              </div>
              {displayedFiles.map((vf) => (
                <button
                  key={vf.id}
                  type="button"
                  onClick={() => void handleInspectFile(vf)}
                  onDoubleClick={() => {
                    if (isEditableTextFile(vf)) {
                      void handleOpenEditor(vf);
                    } else {
                      setSelectedFileIds(new Set([vf.id]));
                      setDetailsOpen(true);
                      void handleInspectFile(vf);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ x: e.clientX, y: e.clientY, kind: "file", file: vf });
                  }}
                  className={`flex w-full items-center justify-between rounded-[12px] px-2.5 py-2 text-left text-xs transition ${
                    previewFile?.file.id === vf.id
                      ? "bg-[#0A84FF]/[0.14] font-semibold text-[#0A84FF] dark:bg-[#0A84FF]/20 dark:text-[#409CFF]"
                      : "font-medium text-[#111113] hover:bg-black/[0.045] dark:text-white dark:hover:bg-white/[0.07]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <FileTypeIcon mime={vf.mime_type} name={vf.name} />
                    <span className="truncate">{vf.name}</span>
                  </span>
                  <span className="ml-2 shrink-0 tabular-nums text-[11px] text-[#8E8E93]">
                    {formatBytes(vf.size_bytes)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right Resize Handle + Apple Liquid Glass Inspector */}
      {detailsOpen && (previewFile || activeDetailsFolder) && (
        <>
          <div
            onMouseDown={startResizeRight}
            className="hidden w-1.5 cursor-col-resize rounded-full transition hover:bg-[#0A84FF]/35 xl:block"
            title="Drag to resize details panel"
          />

          <div
            style={{ width: `${rightWidth}px` }}
            className="db-glass-card hidden shrink-0 flex-col overflow-y-auto rounded-[26px] p-5 text-xs xl:flex"
          >
            <div className="mb-4 flex items-center justify-between">
              <span className="font-display text-sm font-bold text-[#111113] dark:text-white">
                {previewFile ? "File Inspector" : "Folder Inspector"}
              </span>
              <button
                type="button"
                onClick={() => {
                  setPreviewFile(null);
                  setSelectedFolder(null);
                  setDetailsOpen(false);
                }}
                className="rounded-full p-1 text-[#8E8E93] transition hover:bg-black/[0.06] hover:text-black dark:hover:bg-white/[0.1] dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {previewFile ? (
              <>
                {previewFile.file.thumbnail_link && (
                  <div className="mb-4 overflow-hidden rounded-[18px] border border-black/[0.06] bg-black/[0.03] dark:border-white/[0.08] dark:bg-white/[0.04]">
                    <img
                      src={previewFile.file.thumbnail_link}
                      alt=""
                      className="max-h-44 w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                )}

                <div className="space-y-3 border-b border-black/[0.06] pb-4 dark:border-white/[0.08]">
                  <div className="flex items-center gap-3">
                    <FileTypeIconTile mime={previewFile.file.mime_type} name={previewFile.file.name} />
                    <div className="min-w-0">
                      <div className="break-all font-bold text-[#111113] dark:text-white">{previewFile.file.name}</div>
                      <div className="tabular-nums text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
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
                    <div className="text-[#8E8E93]">Location</div>
                    <div className="break-all font-mono text-[#111113] dark:text-[#D1D1D6]">{previewFile.file.virtual_path}</div>
                  </div>
                  <div>
                    <div className="text-[#8E8E93]">Storage Account</div>
                    <div className="font-semibold text-[#111113] dark:text-white">
                      {previewFile.file.account_email || "DriveBank Pooled Storage"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#8E8E93]">Write Access</div>
                    <div className="text-[#111113] dark:text-[#D1D1D6]">
                      {previewFile.file.write_authorized ? "Read & Write" : "Read-Only (Pre-existing Drive item)"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#8E8E93]">SHA-256 Verification</div>
                    <div className="mt-1 break-all rounded-[12px] border border-black/[0.06] bg-black/[0.03] p-2 font-mono text-[10px] text-[#545458] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-[#AEAEB2]">
                      {previewFile.file.sha256_checksum || "Provider-managed"}
                    </div>
                  </div>
                </div>

                {previewFile.text !== undefined && (
                  <div className="mt-4">
                    <div className="mb-1.5 text-[11px] font-semibold text-[#8E8E93]">Text Preview</div>
                    <pre className="max-h-56 overflow-auto rounded-[16px] border border-black/[0.06] bg-black/[0.03] p-3 font-mono text-[11px] text-[#111113] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-[#D1D1D6]">
                      {previewFile.text}
                    </pre>
                  </div>
                )}
              </>
            ) : activeDetailsFolder ? (
              <div className="space-y-4">
                <div className="flex items-start gap-3 border-b border-black/[0.06] pb-4 dark:border-white/[0.08]">
                  <AppleFolderEmblem
                    size="md"
                    variant={
                      activeDetailsFolder.is_shared_with_me
                        ? "shared"
                        : activeDetailsFolder.destination_type === "PHYSICAL_PROVIDER_FOLDER" || activeDetailsFolder.google_account_id
                        ? "physical"
                        : activeDetailsFolder.is_system_root
                        ? "system"
                        : "pooled"
                    }
                  />
                  <div className="min-w-0">
                    <div className="break-all font-bold text-[#111113] dark:text-white">{activeDetailsFolder.name}</div>
                    <div className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                      {activeDetailsFolder.destination_type === "PHYSICAL_PROVIDER_FOLDER" || activeDetailsFolder.google_account_id
                        ? "Physical Google Drive Folder"
                        : "Virtual Pooled Folder"}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 text-[11px]">
                  <div>
                    <div className="text-[#8E8E93]">Virtual Path</div>
                    <div className="break-all font-mono text-[#111113] dark:text-[#D1D1D6]">
                      {activeDetailsFolder.virtual_path}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#8E8E93]">Routing Mode</div>
                    <div className="font-semibold text-[#111113] dark:text-white">
                      {activeDetailsFolder.destination_type === "PHYSICAL_PROVIDER_FOLDER" || activeDetailsFolder.google_account_id
                        ? `Direct Provider Folder (${activeDetailsFolder.account_email || "Connected Drive"})`
                        : "Smart Multi-Account Storage Pool"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#8E8E93]">Authorized Agents</div>
                    <div className="font-semibold text-[#111113] dark:text-white">
                      {activeDetailsFolder.authorized_connectors_count ?? 0} explicit connector grant(s)
                    </div>
                  </div>
                </div>

                {!activeDetailsFolder.is_system_root && (
                  <CapsuleButton
                    type="button"
                    variant="primary"
                    onClick={() => setGrantDialogFolder(activeDetailsFolder)}
                    className="w-full py-2.5"
                  >
                    <FolderLock className="h-4 w-4" />
                    Grant Agent Access
                  </CapsuleButton>
                )}
              </div>
            ) : null}
          </div>
        </>
      )}

      {/* FULL CONTEXT MENU FOR FILES & FOLDERS (Apple Liquid Glass) */}
      <AnimatePresence>
        {contextMenu && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -2 }}
            transition={AppleSprings.menuOpen}
            style={{
              top: `${Math.min(contextMenu.y, typeof window !== "undefined" ? window.innerHeight - 320 : contextMenu.y)}px`,
              left: `${Math.min(contextMenu.x, typeof window !== "undefined" ? window.innerWidth - 240 : contextMenu.x)}px`,
            }}
            onClick={(e) => e.stopPropagation()}
            className="db-glass-panel fixed z-50 w-56 rounded-[20px] p-1.5 text-xs"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-semibold text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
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
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-semibold text-[#0A84FF] transition hover:bg-[#0A84FF] hover:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
                >
                  <Eye className="h-3.5 w-3.5" /> View Details
                </button>
                {!contextMenu.folder.is_system_root && (
                  <>
                    <div className="my-1 border-t border-black/[0.08] dark:border-white/[0.1]" />
                    <button
                      type="button"
                      onClick={() => {
                        const f = contextMenu.folder;
                        setContextMenu(null);
                        void handleDeleteFolder(f);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#FF453A] transition hover:bg-[#FF453A] hover:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-semibold text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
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
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-semibold text-[#0A84FF] transition hover:bg-[#0A84FF] hover:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white disabled:opacity-45 dark:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white dark:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white disabled:opacity-45 dark:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#111113] transition hover:bg-[#0A84FF] hover:text-white disabled:opacity-45 dark:text-white"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#FF453A] transition hover:bg-[#FF453A] hover:text-white disabled:opacity-40"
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
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-medium text-[#FF453A] transition hover:bg-[#FF453A] hover:text-white disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete Permanently…
                </button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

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
      <GlassModal open={newFolderModal} onClose={() => setNewFolderModal(false)} maxWidthClass="max-w-sm">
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
        >
          <h3 className="font-display text-base font-bold text-[#111113] dark:text-white">Create New Folder</h3>
          <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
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
            <CapsuleButton type="button" variant="secondary" onClick={() => setNewFolderModal(false)}>
              Cancel
            </CapsuleButton>
            <CapsuleButton type="submit" variant="primary">
              Create Folder
            </CapsuleButton>
          </div>
        </form>
      </GlassModal>

      {/* Rename Dialog */}
      <GlassModal open={Boolean(renameTarget)} onClose={() => setRenameTarget(null)} maxWidthClass="max-w-sm">
        {renameTarget && (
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
          >
            <h3 className="font-display text-base font-bold text-[#111113] dark:text-white">Rename File</h3>
            <input
              autoFocus
              value={renameTarget.value}
              onChange={(e) => setRenameTarget({ ...renameTarget, value: e.target.value })}
              className="db-input mt-3 w-full"
              required
            />
            <div className="mt-4 flex justify-end gap-2">
              <CapsuleButton type="button" variant="secondary" onClick={() => setRenameTarget(null)}>
                Cancel
              </CapsuleButton>
              <CapsuleButton type="submit" variant="primary">
                Save
              </CapsuleButton>
            </div>
          </form>
        )}
      </GlassModal>

      {/* Move Dialog */}
      <GlassModal open={Boolean(moveTarget)} onClose={() => setMoveTarget(null)} maxWidthClass="max-w-md">
        {moveTarget && (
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
          >
            <h3 className="font-display text-base font-bold text-[#111113] dark:text-white">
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
              <CapsuleButton type="button" variant="secondary" onClick={() => setMoveTarget(null)}>
                Cancel
              </CapsuleButton>
              <CapsuleButton type="submit" variant="primary">
                Move Here
              </CapsuleButton>
            </div>
          </form>
        )}
      </GlassModal>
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
