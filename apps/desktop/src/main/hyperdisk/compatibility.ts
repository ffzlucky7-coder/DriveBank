import fs from "node:fs";
import path from "node:path";
import type {
  HyperDiskAppEntryDTO,
  HyperDiskCompatibilityClassification,
  HyperDiskExecutionMode,
} from "@drivebank/shared";
import { inspectPeHeaders } from "./peInspector";
import { SystemEnvironmentProbe } from "./win32Bridge";

export interface CompatibilityAnalysisOutput {
  compatibility: HyperDiskCompatibilityClassification;
  reasons: string[];
  recommendedMode: HyperDiskExecutionMode;
  peArchitecture: HyperDiskAppEntryDTO["peArchitecture"];
  missingDependencies: string[];
  detectedMarkers: string[];
  executableRelPath: string | null;
}

const ANTI_CHEAT_MARKERS = new Set(["EasyAntiCheat", "BattlEye", "Riot Vanguard", "nProtect GameGuard", "XIGNCODE3"]);
const KERNEL_DRM_MARKERS = new Set(["Denuvo Anti-Tamper", "SecuROM"]);
const CREATIVE_EXTENSIONS = new Set([".blend", ".psd", ".ai", ".wav", ".flac", ".mp4", ".mov", ".exr", ".obj", ".fbx", ".uasset", ".pak"]);

export function analyzeApplicationCompatibility(
  appRootDir: string,
  envProbe: SystemEnvironmentProbe,
  existingApp?: Partial<HyperDiskAppEntryDTO>
): CompatibilityAnalysisOutput {
  const reasons: string[] = [];
  const missingDeps: string[] = [];
  const markers = new Set<string>();

  if (!fs.existsSync(appRootDir)) {
    return {
      compatibility: "experimental",
      reasons: ["Application folder is currently virtual/unhydrated on mount or missing."],
      recommendedMode: existingApp?.executionMode || "hybrid_optimized",
      peArchitecture: existingApp?.peArchitecture || "unknown",
      missingDependencies: [],
      detectedMarkers: [],
      executableRelPath: existingApp?.executableRelPath || null,
    };
  }

  let primaryExe: string | null = existingApp?.executableRelPath
    ? path.join(appRootDir, existingApp.executableRelPath)
    : null;
  if (primaryExe && !fs.existsSync(primaryExe)) primaryExe = null;

  let hasSysDriver = false;
  let totalBytes = 0;
  let bulkCreativeBytes = 0;
  let exeCandidates: Array<{ rel: string; size: number; full: string }> = [];

  const scan = (dir: string, depth = 0) => {
    if (depth > 5) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name.toLowerCase() === "easyanticheat" || e.name.toLowerCase() === "battleye") {
          markers.add(e.name.toLowerCase() === "easyanticheat" ? "EasyAntiCheat" : "BattlEye");
        }
        scan(full, depth + 1);
      } else if (e.isFile()) {
        try {
          const st = fs.statSync(full);
          totalBytes += st.size;
          const lower = e.name.toLowerCase();
          const ext = path.extname(lower);
          const rel = path.relative(appRootDir, full).split(path.sep).join("/");
          if (ext === ".sys") hasSysDriver = true;
          if (CREATIVE_EXTENSIONS.has(ext)) bulkCreativeBytes += st.size;
          if (ext === ".exe" && !lower.includes("unins") && !lower.includes("crashreport") && !lower.includes("setup")) {
            exeCandidates.push({ rel, size: st.size, full });
          }
          if (lower.includes("easyanticheat")) markers.add("EasyAntiCheat");
          if (lower.includes("battleye") || lower.includes("beservice")) markers.add("BattlEye");
          if (lower === "vgc.exe" || lower === "vgk.sys") markers.add("Riot Vanguard");
        } catch {
          // ignore
        }
      }
    }
  };

  scan(appRootDir, 0);
  exeCandidates.sort((a, b) => {
    const topA = a.rel.includes("/") ? 1 : 0;
    const topB = b.rel.includes("/") ? 1 : 0;
    if (topA !== topB) return topA - topB;
    return b.size - a.size;
  });

  if (!primaryExe && exeCandidates.length > 0) {
    primaryExe = exeCandidates[0].full;
  }

  let peArch: HyperDiskAppEntryDTO["peArchitecture"] = "unknown";
  if (primaryExe && fs.existsSync(primaryExe)) {
    const pe = inspectPeHeaders(primaryExe);
    peArch = pe.architecture;
    for (const m of pe.detectedMarkers) markers.add(m);
    for (const dll of pe.importedDlls) {
      const dl = dll.toLowerCase();
      if ((dl.startsWith("vcruntime140") || dl.startsWith("msvcp140")) && peArch === "x64" && !envProbe.vcRedist2015x64Installed) {
        if (!missingDeps.includes("Visual C++ 2015-2022 Redistributable (x64)")) {
          missingDeps.push("Visual C++ 2015-2022 Redistributable (x64)");
        }
      }
      if ((dl.startsWith("vcruntime140") || dl.startsWith("msvcp140")) && peArch === "x86" && !envProbe.vcRedist2015x86Installed) {
        if (!missingDeps.includes("Visual C++ 2015-2022 Redistributable (x86)")) {
          missingDeps.push("Visual C++ 2015-2022 Redistributable (x86)");
        }
      }
    }
  }

  const markerList = Array.from(markers);
  const execRel = primaryExe ? path.relative(appRootDir, primaryExe).split(path.sep).join("/") : null;

  if (markerList.some((m) => ANTI_CHEAT_MARKERS.has(m))) {
    reasons.push(`Detected kernel anti-cheat dependency (${markerList.filter((m) => ANTI_CHEAT_MARKERS.has(m)).join(", ")}), which requires raw physical NTFS volume semantics.`);
    return {
      compatibility: "unsupported_anti_cheat",
      reasons,
      recommendedMode: "full_local",
      peArchitecture: peArch,
      missingDependencies: missingDeps,
      detectedMarkers: markerList,
      executableRelPath: execRel,
    };
  }

  if (markerList.some((m) => KERNEL_DRM_MARKERS.has(m))) {
    reasons.push(`Detected strict kernel/anti-tamper DRM (${markerList.filter((m) => KERNEL_DRM_MARKERS.has(m)).join(", ")}); full local installation recommended.`);
    return {
      compatibility: "unsupported_kernel_drm",
      reasons,
      recommendedMode: "full_local",
      peArchitecture: peArch,
      missingDependencies: missingDeps,
      detectedMarkers: markerList,
      executableRelPath: execRel,
    };
  }

  if (hasSysDriver) {
    reasons.push("Contains Windows kernel-mode driver (.sys); cannot load kernel drivers safely from user-mode WinFsp mount.");
    return {
      compatibility: "incompatible",
      reasons,
      recommendedMode: "full_local",
      peArchitecture: peArch,
      missingDependencies: missingDeps,
      detectedMarkers: markerList,
      executableRelPath: execRel,
    };
  }

  if (!execRel && bulkCreativeBytes > 0) {
    reasons.push("Pure creative asset library (.blend/.psd/.wav/.mp4/.pak); ideal for sparse on-demand cloud streaming.");
    return {
      compatibility: "verified_compatible",
      reasons,
      recommendedMode: "cloud_direct",
      peArchitecture: "unknown",
      missingDependencies: missingDeps,
      detectedMarkers: markerList,
      executableRelPath: null,
    };
  }

  if (missingDeps.length > 0) {
    reasons.push(`Missing local host runtime prerequisites: ${missingDeps.join(", ")}.`);
  }

  if (existingApp?.verified60sCloudDirect) {
    reasons.push("Verified clean 60s+ Cloud Direct execution on this workstation.");
    return {
      compatibility: totalBytes > 512 * 1024 * 1024 ? "requires_prepare" : "verified_compatible",
      reasons,
      recommendedMode: "hybrid_optimized",
      peArchitecture: peArch,
      missingDependencies: missingDeps,
      detectedMarkers: markerList,
      executableRelPath: execRel,
    };
  }

  if (totalBytes > 256 * 1024 * 1024 && execRel) {
    reasons.push("Medium/large desktop runtime (>256 MiB): Hybrid Optimized keeps .exe/.dll local while streaming assets via junction from H:.");
    return {
      compatibility: "requires_hybrid_mode",
      reasons,
      recommendedMode: "hybrid_optimized",
      peArchitecture: peArch,
      missingDependencies: missingDeps,
      detectedMarkers: markerList,
      executableRelPath: execRel,
    };
  }

  reasons.push(
    execRel
      ? "Header-only PE scan clean with no kernel drivers or anti-cheat markers. Ready for Hybrid Optimized or Prepare+Launch."
      : "Ready for streamed cloud usage."
  );

  return {
    compatibility: execRel ? "experimental" : "verified_compatible",
    reasons,
    recommendedMode: execRel ? "hybrid_optimized" : "cloud_direct",
    peArchitecture: peArch,
    missingDependencies: missingDeps,
    detectedMarkers: markerList,
    executableRelPath: execRel,
  };
}
