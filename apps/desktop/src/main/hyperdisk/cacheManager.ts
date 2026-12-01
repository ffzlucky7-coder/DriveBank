import fs from "node:fs";
import path from "node:path";
import type {
  HyperDiskCacheFolderBreakdownDTO,
  HyperDiskCacheLimitPreset,
  HyperDiskCacheStatsDTO,
  HyperDiskCachedFileDTO,
  HyperDiskSettingsDTO,
  HyperDiskVolumeCandidateDTO,
} from "@drivebank/shared";
import { WindowsNativeBridge } from "./win32Bridge";

interface VfsMetaFile {
  Size?: number;
  ModTime?: string;
  Rs?: Array<{ Pos?: number; Size?: number }>;
  Dirty?: boolean;
}

interface ScannedCacheItem {
  relPosix: string;
  absDataPath: string;
  absMetaPath: string | null;
  logicalBytes: number;
  physicalBytes: number;
  isDirty: boolean;
  isPinned: boolean;
  lastAccessedAtMs: number;
}

const PRESET_BYTES: Record<Exclude<HyperDiskCacheLimitPreset, "custom">, number> = {
  "10gb": 10 * 1024 * 1024 * 1024,
  "20gb": 20 * 1024 * 1024 * 1024,
  "30gb": 30 * 1024 * 1024 * 1024,
  "40gb": 40 * 1024 * 1024 * 1024,
  "50gb": 50 * 1024 * 1024 * 1024,
  "100gb": 100 * 1024 * 1024 * 1024,
};

export const CACHE_MARKER_FILENAME = ".drivebank-hyperdisk-cache";

export function resolveCacheLimitBytes(settings: HyperDiskSettingsDTO): number {
  if (settings.cacheLimitPreset === "custom") {
    return Math.max(1024 * 1024 * 1024, Number(settings.customCacheLimitBytes || PRESET_BYTES["20gb"]));
  }
  return PRESET_BYTES[settings.cacheLimitPreset] || PRESET_BYTES["20gb"];
}

export function selectHealthyDefaultCacheDir(
  volumes: HyperDiskVolumeCandidateDTO[],
  fallbackDir: string
): string {
  const healthy = volumes
    .filter((v) => v.isHealthyCacheTarget)
    .sort((a, b) => b.freeBytes - a.freeBytes);
  if (healthy.length === 0) return fallbackDir;
  const bestRoot = healthy[0].rootPath;
  return path.join(bestRoot, "DriveBankHyperDiskCache");
}

function walkFiles(dir: string, acc: string[] = []): string[] {
  if (!fs.existsSync(dir)) return acc;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walkFiles(full, acc);
    } else if (e.isFile()) {
      acc.push(full);
    }
  }
  return acc;
}

export class HyperDiskCacheManager {
  private readonly pinnedByKey = new Map<string, Set<string>>();
  private readonly pinFilePath: string;
  private evictionsCount = 0;

  constructor(stateDir: string, private readonly win32: WindowsNativeBridge) {
    this.pinFilePath = path.join(stateDir, "pinned-files.json");
    this.loadPins();
  }

  private loadPins(): void {
    try {
      if (!fs.existsSync(this.pinFilePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.pinFilePath, "utf8")) as Record<string, string[]>;
      for (const [k, list] of Object.entries(raw)) {
        if (Array.isArray(list)) {
          this.pinnedByKey.set(k, new Set(list.map((p) => p.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase())));
        }
      }
    } catch {
      // ignore corrupt pin file
    }
  }

  private savePins(): void {
    fs.mkdirSync(path.dirname(this.pinFilePath), { recursive: true });
    const obj: Record<string, string[]> = {};
    for (const [k, set] of this.pinnedByKey.entries()) {
      obj[k] = Array.from(set);
    }
    const tmp = `${this.pinFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
    fs.renameSync(tmp, this.pinFilePath);
  }

  pinAppFiles(appKey: string, relPosixPaths: string[]): void {
    const normalized = new Set(relPosixPaths.map((p) => p.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase()));
    this.pinnedByKey.set(appKey, normalized);
    this.savePins();
  }

  unpinApp(appKey: string): void {
    if (this.pinnedByKey.delete(appKey)) {
      this.savePins();
    }
  }

  isPinnedPath(relPosix: string): boolean {
    const norm = relPosix.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    for (const set of this.pinnedByKey.values()) {
      if (set.has(norm)) return true;
    }
    return false;
  }

  ensureCacheDirHealthy(cacheDir: string, volumes: HyperDiskVolumeCandidateDTO[]): {
    ok: boolean;
    volume: HyperDiskVolumeCandidateDTO | null;
    reason: string | null;
  } {
    const resolved = path.resolve(cacheDir);
    const matched = volumes.find((v) => resolved.toLowerCase().startsWith(v.rootPath.toLowerCase())) || null;
    if (process.platform === "win32" && matched) {
      if (!matched.isHealthyCacheTarget) {
        return {
          ok: false,
          volume: matched,
          reason: matched.rejectReason || "Selected cache volume does not support NTFS sparse files.",
        };
      }
    }
    fs.mkdirSync(resolved, { recursive: true });
    const marker = path.join(resolved, CACHE_MARKER_FILENAME);
    if (!fs.existsSync(marker)) {
      fs.writeFileSync(marker, `DriveBankHyperDiskCache\ncreated=${new Date().toISOString()}\n`, "utf8");
    }
    return { ok: true, volume: matched, reason: null };
  }

  private resolveVfsRoots(cacheDir: string, remoteName: string): { vfsDir: string; vfsMetaDir: string } {
    const vfsBase = path.join(cacheDir, "vfs");
    const metaBase = path.join(cacheDir, "vfsMeta");
    const directVfs = path.join(vfsBase, remoteName);
    const directMeta = path.join(metaBase, remoteName);
    if (fs.existsSync(directVfs) || fs.existsSync(directMeta)) {
      return { vfsDir: directVfs, vfsMetaDir: directMeta };
    }
    // Check hashed/subremote folders if rclone created one
    if (fs.existsSync(vfsBase)) {
      const sub = fs.readdirSync(vfsBase, { withFileTypes: true }).find((d) => d.isDirectory());
      if (sub) {
        return {
          vfsDir: path.join(vfsBase, sub.name),
          vfsMetaDir: path.join(metaBase, sub.name),
        };
      }
    }
    return { vfsDir: directVfs, vfsMetaDir: directMeta };
  }

  async inspectCache(
    settings: HyperDiskSettingsDTO,
    remoteName: string,
    volumes: HyperDiskVolumeCandidateDTO[]
  ): Promise<{ stats: HyperDiskCacheStatsDTO; items: ScannedCacheItem[] }> {
    const limitBytes = resolveCacheLimitBytes(settings);
    const resolvedDir = path.resolve(settings.cacheDir);
    const matchedVol = volumes.find((v) => resolvedDir.toLowerCase().startsWith(v.rootPath.toLowerCase())) || null;
    const volRoot = matchedVol?.rootPath || path.parse(resolvedDir).root || resolvedDir;
    const volFs = matchedVol?.fileSystem || (process.platform === "win32" ? "UNKNOWN" : "POSIX");
    const supportsSparse = matchedVol?.supportsSparseFiles ?? process.platform !== "win32";
    const volTotal = matchedVol?.totalBytes || 0;
    const volFree = matchedVol?.freeBytes || 0;

    const { vfsDir, vfsMetaDir } = this.resolveVfsRoots(resolvedDir, remoteName);
    const dataFiles = walkFiles(vfsDir);
    const compressedMap = await this.win32.getCompressedSizes(dataFiles);

    const items: ScannedCacheItem[] = [];
    for (const absData of dataFiles) {
      const relWin = path.relative(vfsDir, absData);
      const relPosix = relWin.split(path.sep).join("/");
      let st: fs.Stats;
      try {
        st = fs.statSync(absData);
      } catch {
        continue;
      }
      const metaCandidate = path.join(vfsMetaDir, relWin);
      let meta: VfsMetaFile | null = null;
      let absMetaPath: string | null = null;
      if (fs.existsSync(metaCandidate)) {
        absMetaPath = metaCandidate;
        try {
          meta = JSON.parse(fs.readFileSync(metaCandidate, "utf8")) as VfsMetaFile;
        } catch {
          meta = null;
        }
      }
      const logicalBytes = typeof meta?.Size === "number" ? Math.max(meta.Size, st.size) : st.size;
      const physicalBytes = Math.min(logicalBytes, compressedMap[absData] ?? st.size);
      const isDirty = Boolean(meta?.Dirty);
      const isPinned = this.isPinnedPath(relPosix);

      items.push({
        relPosix,
        absDataPath: absData,
        absMetaPath,
        logicalBytes,
        physicalBytes,
        isDirty,
        isPinned,
        lastAccessedAtMs: Math.max(st.atimeMs || 0, st.mtimeMs || 0),
      });
    }

    const totalLogical = items.reduce((a, b) => a + b.logicalBytes, 0);
    const totalPhysical = items.reduce((a, b) => a + b.physicalBytes, 0);
    const netSavedBytes = Math.max(0, totalLogical - totalPhysical);
    const sparseCount = items.filter((i) => i.logicalBytes > i.physicalBytes && i.logicalBytes > 0).length;
    const dirtyCount = items.filter((i) => i.isDirty).length;
    const pinnedItems = items.filter((i) => i.isPinned);
    const pinnedBytes = pinnedItems.reduce((a, b) => a + b.physicalBytes, 0);

    // DiskSafetyGuard evaluation
    const marginCap = limitBytes * (1 + Math.max(0, settings.safetyOverrunMarginPercent || 10) / 100);
    const minFreeReserve = volTotal > 0 ? Math.max(4 * 1024 * 1024 * 1024, Math.floor(volTotal * 0.05)) : 2 * 1024 * 1024 * 1024;
    let safetyGuardTripped = false;
    let safetyGuardReason: string | null = null;

    if (process.platform === "win32" && matchedVol && !matchedVol.isHealthyCacheTarget) {
      safetyGuardTripped = true;
      safetyGuardReason = matchedVol.rejectReason || "Cache target volume is not sparse-capable NTFS.";
    } else if (volTotal > 0 && volFree < minFreeReserve) {
      safetyGuardTripped = true;
      safetyGuardReason = `Host volume ${volRoot} free space (${(volFree / 1024 ** 3).toFixed(2)} GiB) below reserve (${(minFreeReserve / 1024 ** 3).toFixed(2)} GiB).`;
    } else if (totalPhysical > marginCap) {
      safetyGuardTripped = true;
      safetyGuardReason = `Physical cache (${(totalPhysical / 1024 ** 3).toFixed(2)} GiB) exceeds safety overrun limit (${(marginCap / 1024 ** 3).toFixed(2)} GiB).`;
    }

    const folderMap = new Map<string, HyperDiskCacheFolderBreakdownDTO>();
    for (const item of items) {
      const topFolder = item.relPosix.includes("/") ? item.relPosix.split("/", 2).slice(0, 2).join("/") : "(root)";
      const cur = folderMap.get(topFolder) || {
        folderPath: topFolder,
        fileCount: 0,
        logicalBytes: 0,
        physicalCacheBytes: 0,
        pinnedCount: 0,
      };
      cur.fileCount += 1;
      cur.logicalBytes += item.logicalBytes;
      cur.physicalCacheBytes += item.physicalBytes;
      if (item.isPinned) cur.pinnedCount += 1;
      folderMap.set(topFolder, cur);
    }

    const topCachedFiles: HyperDiskCachedFileDTO[] = [...items]
      .sort((a, b) => b.physicalBytes - a.physicalBytes)
      .slice(0, 30)
      .map((i) => ({
        relPath: i.relPosix,
        logicalBytes: i.logicalBytes,
        physicalBytes: i.physicalBytes,
        sparsenessPercent:
          i.logicalBytes > 0 ? Number((((i.logicalBytes - i.physicalBytes) / i.logicalBytes) * 100).toFixed(1)) : 0,
        isDirty: i.isDirty,
        isPinned: i.isPinned,
        lastAccessedAt: new Date(i.lastAccessedAtMs || Date.now()).toISOString(),
      }));

    return {
      items,
      stats: {
        cacheDir: resolvedDir,
        volumeRoot: volRoot,
        volumeFileSystem: volFs,
        supportsSparseFiles: supportsSparse,
        logicalReferencedBytes: totalLogical,
        physicalCacheBytes: totalPhysical,
        cacheLimitBytes: limitBytes,
        volumeTotalBytes: volTotal,
        volumeFreeBytes: volFree,
        netSavedBytes,
        cachedFileCount: items.length,
        sparseFileCount: sparseCount,
        dirtyFileCount: dirtyCount,
        pinnedFileCount: pinnedItems.length,
        pinnedBytes,
        safetyGuardTripped,
        safetyGuardReason,
        evictionsCount: this.evictionsCount,
        perFolderBreakdown: Array.from(folderMap.values()).sort((a, b) => b.physicalCacheBytes - a.physicalCacheBytes),
        topCachedFiles,
      },
    };
  }

  /**
   * Evicts oldest non-dirty, non-pinned sparse cache entries until targetMaxBytes is satisfied
   * OR until a specific pathPrefix (such as reclaimed app folder) is cleared cleanly.
   * NEVER deletes dirty or un-uploaded entries.
   */
  async evictSafeEntries(options: {
    settings: HyperDiskSettingsDTO;
    remoteName: string;
    volumes: HyperDiskVolumeCandidateDTO[];
    forgetFn: (relPosix: string) => Promise<boolean>;
    targetMaxBytes?: number;
    pathPrefix?: string;
    includePinned?: boolean;
  }): Promise<{ evictedCount: number; freedBytes: number; skippedDirtyCount: number }> {
    const marker = path.join(path.resolve(options.settings.cacheDir), CACHE_MARKER_FILENAME);
    if (!fs.existsSync(marker)) {
      return { evictedCount: 0, freedBytes: 0, skippedDirtyCount: 0 };
    }

    const { stats, items } = await this.inspectCache(options.settings, options.remoteName, options.volumes);
    let currentBytes = stats.physicalCacheBytes;
    const limit = options.targetMaxBytes ?? resolveCacheLimitBytes(options.settings);
    const normPrefix = options.pathPrefix
      ? options.pathPrefix.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase()
      : null;

    const candidates = [...items].sort((a, b) => a.lastAccessedAtMs - b.lastAccessedAtMs);
    let evictedCount = 0;
    let freedBytes = 0;
    let skippedDirtyCount = 0;

    for (const item of candidates) {
      if (normPrefix) {
        if (!item.relPosix.toLowerCase().startsWith(normPrefix)) continue;
      } else if (currentBytes <= limit) {
        break;
      }

      if (item.isDirty) {
        skippedDirtyCount += 1;
        continue;
      }
      if (item.isPinned && !options.includePinned) {
        continue;
      }

      await options.forgetFn(item.relPosix).catch(() => false);
      try {
        if (fs.existsSync(item.absDataPath)) {
          fs.unlinkSync(item.absDataPath);
        }
        if (item.absMetaPath && fs.existsSync(item.absMetaPath)) {
          fs.unlinkSync(item.absMetaPath);
        }
        currentBytes = Math.max(0, currentBytes - item.physicalBytes);
        freedBytes += item.physicalBytes;
        evictedCount += 1;
        this.evictionsCount += 1;
      } catch {
        // File might currently have an active open OS handle; skip safely
      }
    }

    return { evictedCount, freedBytes, skippedDirtyCount };
  }
}
