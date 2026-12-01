import fs from "node:fs";

export interface PeInspectionResult {
  isPeExecutable: boolean;
  architecture: "x64" | "x86" | "arm64" | "managed_dotnet" | "unknown";
  isDotNetManaged: boolean;
  subsystem: number;
  importedDlls: string[];
  detectedMarkers: string[];
  error?: string;
}

const KNOWN_MARKERS: Array<{ token: string; label: string }> = [
  { token: "easyanticheat", label: "EasyAntiCheat" },
  { token: "battleye", label: "BattlEye" },
  { token: "beclient", label: "BattlEye" },
  { token: "vgc.sys", label: "Riot Vanguard" },
  { token: "vgk.sys", label: "Riot Vanguard" },
  { token: "npggnt", label: "nProtect GameGuard" },
  { token: "xigncode", label: "XIGNCODE3" },
  { token: "denuvo", label: "Denuvo Anti-Tamper" },
  { token: "securom", label: "SecuROM" },
  { token: "UnityPlayer.dll", label: "Unity Engine" },
  { token: "UE4Game", label: "Unreal Engine" },
  { token: "Unreal", label: "Unreal Engine" },
];

function rvaToFileOffset(
  rva: number,
  sections: Array<{ virtualAddress: number; virtualSize: number; rawSize: number; rawOffset: number }>
): number | null {
  for (const sec of sections) {
    const span = Math.max(sec.virtualSize, sec.rawSize);
    if (rva >= sec.virtualAddress && rva < sec.virtualAddress + span) {
      return sec.rawOffset + (rva - sec.virtualAddress);
    }
  }
  return null;
}

function readCString(buf: Buffer, offset: number, maxLen = 256): string {
  if (offset < 0 || offset >= buf.length) return "";
  const end = Math.min(buf.length, offset + maxLen);
  let i = offset;
  while (i < end && buf[i] !== 0) i++;
  return buf.subarray(offset, i).toString("ascii");
}

/**
 * Header-only PE32/PE32+ analyzer implemented cleanly from the public Microsoft PE/COFF specification.
 * Reads up to the first 4 MiB safely without executing untrusted binaries.
 */
export function inspectPeHeaders(filePath: string): PeInspectionResult {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 64) {
      return {
        isPeExecutable: false,
        architecture: "unknown",
        isDotNetManaged: false,
        subsystem: 0,
        importedDlls: [],
        detectedMarkers: [],
      };
    }
    const readCap = Math.min(stat.size, 4 * 1024 * 1024);
    const fd = fs.openSync(filePath, "r");
    let buf: Buffer;
    try {
      buf = Buffer.allocUnsafe(readCap);
      const bytesRead = fs.readSync(fd, buf, 0, readCap, 0);
      if (bytesRead < readCap) buf = buf.subarray(0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }

    if (buf.readUInt16LE(0) !== 0x5a4d) {
      return {
        isPeExecutable: false,
        architecture: "unknown",
        isDotNetManaged: false,
        subsystem: 0,
        importedDlls: [],
        detectedMarkers: [],
      };
    }

    const peOffset = buf.readUInt32LE(0x3c);
    if (peOffset + 24 >= buf.length || buf.readUInt32LE(peOffset) !== 0x00004550) {
      return {
        isPeExecutable: false,
        architecture: "unknown",
        isDotNetManaged: false,
        subsystem: 0,
        importedDlls: [],
        detectedMarkers: [],
      };
    }

    const coffOffset = peOffset + 4;
    const machine = buf.readUInt16LE(coffOffset);
    const numberOfSections = buf.readUInt16LE(coffOffset + 2);
    const sizeOfOptionalHeader = buf.readUInt16LE(coffOffset + 16);
    const optOffset = coffOffset + 20;
    if (optOffset + sizeOfOptionalHeader > buf.length || sizeOfOptionalHeader < 24) {
      return {
        isPeExecutable: true,
        architecture: machine === 0x8664 ? "x64" : machine === 0x014c ? "x86" : machine === 0xaa64 ? "arm64" : "unknown",
        isDotNetManaged: false,
        subsystem: 0,
        importedDlls: [],
        detectedMarkers: [],
      };
    }

    const magic = buf.readUInt16LE(optOffset);
    const isPe64 = magic === 0x020b;
    const isPe32 = magic === 0x010b;
    let subsystem = 0;
    let numRvas = 0;
    let dataDirOffset = 0;
    if (isPe64 && sizeOfOptionalHeader >= 112) {
      subsystem = buf.readUInt16LE(optOffset + 68);
      numRvas = buf.readUInt32LE(optOffset + 108);
      dataDirOffset = optOffset + 112;
    } else if (isPe32 && sizeOfOptionalHeader >= 96) {
      subsystem = buf.readUInt16LE(optOffset + 68);
      numRvas = buf.readUInt32LE(optOffset + 92);
      dataDirOffset = optOffset + 96;
    }

    let importRva = 0;
    let importSize = 0;
    if (numRvas >= 2 && dataDirOffset + 16 <= buf.length) {
      importRva = buf.readUInt32LE(dataDirOffset + 8);
      importSize = buf.readUInt32LE(dataDirOffset + 12);
    }

    let clrSize = 0;
    if (numRvas >= 15 && dataDirOffset + 15 * 8 <= buf.length) {
      clrSize = buf.readUInt32LE(dataDirOffset + 14 * 8 + 4);
    }
    const isDotNetManaged = clrSize > 0;

    let arch: PeInspectionResult["architecture"] = "unknown";
    if (isDotNetManaged) arch = "managed_dotnet";
    else if (machine === 0x8664) arch = "x64";
    else if (machine === 0x014c) arch = "x86";
    else if (machine === 0xaa64) arch = "arm64";

    const sectionTableOffset = optOffset + sizeOfOptionalHeader;
    const sections: Array<{ virtualAddress: number; virtualSize: number; rawSize: number; rawOffset: number }> = [];
    for (let i = 0; i < Math.min(numberOfSections, 96); i++) {
      const off = sectionTableOffset + i * 40;
      if (off + 40 > buf.length) break;
      sections.push({
        virtualSize: buf.readUInt32LE(off + 8),
        virtualAddress: buf.readUInt32LE(off + 12),
        rawSize: buf.readUInt32LE(off + 16),
        rawOffset: buf.readUInt32LE(off + 20),
      });
    }

    const importedDlls: string[] = [];
    if (importRva > 0 && importSize >= 20) {
      const descBase = rvaToFileOffset(importRva, sections);
      if (descBase !== null) {
        const seen = new Set<string>();
        for (let idx = 0; idx < 256; idx++) {
          const entryOff = descBase + idx * 20;
          if (entryOff + 20 > buf.length) break;
          const origFirstThunk = buf.readUInt32LE(entryOff);
          const nameRva = buf.readUInt32LE(entryOff + 12);
          const firstThunk = buf.readUInt32LE(entryOff + 16);
          if (origFirstThunk === 0 && nameRva === 0 && firstThunk === 0) break;
          const nameOff = rvaToFileOffset(nameRva, sections);
          if (nameOff !== null) {
            const dllName = readCString(buf, nameOff, 128).trim();
            if (dllName && !seen.has(dllName.toLowerCase())) {
              seen.add(dllName.toLowerCase());
              importedDlls.push(dllName);
            }
          }
        }
      }
    }

    const lowerSample = buf.toString("latin1").toLowerCase();
    const markers = new Set<string>();
    for (const marker of KNOWN_MARKERS) {
      if (lowerSample.includes(marker.token.toLowerCase())) {
        markers.add(marker.label);
      }
    }
    for (const dll of importedDlls) {
      for (const marker of KNOWN_MARKERS) {
        if (dll.toLowerCase().includes(marker.token.toLowerCase())) {
          markers.add(marker.label);
        }
      }
    }

    return {
      isPeExecutable: true,
      architecture: arch,
      isDotNetManaged,
      subsystem,
      importedDlls,
      detectedMarkers: Array.from(markers),
    };
  } catch (err) {
    return {
      isPeExecutable: false,
      architecture: "unknown",
      isDotNetManaged: false,
      subsystem: 0,
      importedDlls: [],
      detectedMarkers: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
