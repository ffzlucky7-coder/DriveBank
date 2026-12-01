import type {
  HyperDiskAppEntryDTO,
  HyperDiskExecutionMode,
  HyperDiskMountHealthDTO,
  HyperDiskPrepareProgressDTO,
  HyperDiskSettingsDTO,
  HyperDiskSnapshotDTO,
  HyperDiskSpaceAnalysisDTO,
} from "@drivebank/shared";

export interface HyperDiskInstallPayload {
  appName: string;
  sourcePath: string;
  sourceKind: "installer" | "portable_folder";
  installerArgs?: string[];
  targetFolderName?: string;
  category?: HyperDiskAppEntryDTO["category"];
  preferredMode?: HyperDiskExecutionMode;
}

export interface DesktopHyperDiskBridge {
  getSnapshot: () => Promise<HyperDiskSnapshotDTO>;
  provisionCredential: (input?: {
    serverUrl?: string;
    token?: string;
  }) => Promise<{ credentialPrefix: string; expiresAt: string; authorizedVirtualPath: string }>;
  mount: (input?: { serverUrl?: string; token?: string }) => Promise<HyperDiskMountHealthDTO>;
  unmount: (force?: boolean) => Promise<HyperDiskMountHealthDTO>;
  updateSettings: (patch: Partial<HyperDiskSettingsDTO>) => Promise<HyperDiskSettingsDTO>;
  pickCacheFolder: () => Promise<string | null>;
  pickInstallSource: (kind: "installer" | "portable_folder") => Promise<string | null>;
  installApp: (req: HyperDiskInstallPayload) => Promise<HyperDiskAppEntryDTO>;
  prepareApp: (appKey: string) => Promise<HyperDiskPrepareProgressDTO>;
  launchApp: (appKey: string, args?: string[]) => Promise<{ appKey: string; pid: number | null }>;
  switchMode: (appKey: string, mode: HyperDiskExecutionMode) => Promise<HyperDiskAppEntryDTO>;
  analyzeCompatibility: (appKey: string) => Promise<HyperDiskAppEntryDTO>;
  evictCache: (targetBytes?: number) => Promise<{ evictedCount: number; freedBytes: number; skippedDirtyCount: number }>;
  reclaimSpace: (appKey: string) => Promise<{ evictedCount: number; freedBytes: number }>;
  uninstallApp: (appKey: string, deleteCloudCopy?: boolean) => Promise<{ removed: boolean; appKey: string }>;
  analyzeSpace: () => Promise<HyperDiskSpaceAnalysisDTO>;
  openPath: (subPath?: string) => Promise<boolean>;
  onState: (listener: (snap: HyperDiskSnapshotDTO) => void) => () => void;
}

export function getHyperDiskBridge(): DesktopHyperDiskBridge | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { drivebankHyperDisk?: DesktopHyperDiskBridge };
  return w.drivebankHyperDisk ?? null;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "Unavailable";
  if (bytes === 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let idx = 0;
  let val = Math.max(0, bytes);
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(2)} ${units[idx]}`;
}

export function compatibilityMeta(level: string): { label: string; tone: string } {
  switch (level) {
    case "verified_compatible":
      return { label: "Verified Compatible", tone: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30" };
    case "requires_prepare":
      return { label: "Requires Prepare", tone: "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30" };
    case "requires_hybrid_mode":
      return { label: "Requires Hybrid Mode", tone: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/30" };
    case "experimental":
      return { label: "Experimental", tone: "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30" };
    case "unsupported_anti_cheat":
      return { label: "Unsupported (Anti-Cheat)", tone: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30" };
    case "unsupported_kernel_drm":
      return { label: "Unsupported (Kernel DRM)", tone: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30" };
    default:
      return { label: "Incompatible", tone: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30" };
  }
}

export function executionModeLabel(mode: HyperDiskExecutionMode): string {
  if (mode === "hybrid_optimized") return "Hybrid Optimized";
  if (mode === "cloud_direct") return "Cloud Direct";
  return "Full Local";
}
