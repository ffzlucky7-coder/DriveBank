import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { HyperDiskVolumeCandidateDTO } from "@drivebank/shared";

export interface SystemEnvironmentProbe {
  winfspInstalled: boolean;
  winfspVersion: string | null;
  developerModeEnabled: boolean;
  canCreateFileSymlinks: boolean;
  canCreateJunctions: boolean;
  vcRedist2015x64Installed: boolean;
  vcRedist2015x86Installed: boolean;
  cpuPercent: number | null;
  ramUsedMb: number | null;
  ramTotalMb: number | null;
  gpuSummary: string | null;
}

export interface CrashDiagnosticItem {
  timeCreated: string;
  source: string;
  message: string;
}

const WIN32_CSHARP_SOURCE = `
using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;

public static class DriveBankWin32Native {
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern uint GetCompressedFileSizeW(string lpFileName, out uint lpFileSizeHigh);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool GetVolumeInformationW(
        string lpRootPathName,
        StringBuilder lpVolumeNameBuffer,
        int nVolumeNameSize,
        out uint lpVolumeSerialNumber,
        out uint lpMaximumComponentLength,
        out uint lpFileSystemFlags,
        StringBuilder lpFileSystemNameBuffer,
        int nFileSystemNameSize
    );

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool GetDiskFreeSpaceExW(
        string lpDirectoryName,
        out ulong lpFreeBytesAvailableToCaller,
        out ulong lpTotalNumberOfBytes,
        out ulong lpTotalNumberOfFreeBytes
    );

    [DllImport("shell32.dll")]
    public static extern bool IsUserAnAdmin();

    public static long GetPhysicalSize(string path) {
        uint high;
        uint low = GetCompressedFileSizeW(path, out high);
        int err = Marshal.GetLastWin32Error();
        if (low == 0xFFFFFFFF && err != 0) {
            return -1;
        }
        return ((long)high << 32) | low;
    }

    public static object ProbeDrive(string root) {
        var vol = new StringBuilder(261);
        var fsName = new StringBuilder(261);
        uint serial, maxComp, flags;
        bool okVol = GetVolumeInformationW(root, vol, vol.Capacity, out serial, out maxComp, out flags, fsName, fsName.Capacity);
        ulong freeAvail = 0, total = 0, totalFree = 0;
        bool okSpace = GetDiskFreeSpaceExW(root, out freeAvail, out total, out totalFree);
        bool sparse = okVol && ((flags & 0x00000040u) != 0);
        return new {
            rootPath = root,
            ok = okVol && okSpace,
            volumeLabel = vol.ToString(),
            fileSystem = fsName.ToString(),
            supportsSparseFiles = sparse,
            totalBytes = (long)total,
            freeBytes = (long)freeAvail
        };
    }
}
`;

/**
 * Persistent silent PowerShell Win32 helper for exact NTFS sparse file physical sizing,
 * volume capability enumeration, WinFsp/Developer-Mode checks, junction management,
 * hardware utilization counters, and Windows Application EventLog crash queries.
 */
export class WindowsNativeBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready = false;
  private pendingQueue: Array<{
    resolve: (val: unknown) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];
  private stdoutBuffer = "";
  private readonly markerPrefix = "__DBK_WIN32_RES__:";
  private readonly probeTempDir: string;

  constructor(probeTempDir?: string) {
    this.probeTempDir = probeTempDir || path.join(os.tmpdir(), "DriveBankHyperDiskProbe");
  }

  private ensureWorker(): void {
    if (process.platform !== "win32") return;
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return;

    this.ready = false;
    this.proc = spawn(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", "-"],
      { windowsHide: true }
    );

    this.proc.stdout.on("data", (chunk: Buffer) => {
      this.stdoutBuffer += chunk.toString("utf8");
      const lines = this.stdoutBuffer.split(/\r?\n/);
      this.stdoutBuffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith(this.markerPrefix)) continue;
        const jsonPart = trimmed.slice(this.markerPrefix.length);
        const item = this.pendingQueue.shift();
        if (!item) continue;
        clearTimeout(item.timer);
        try {
          const parsed = JSON.parse(jsonPart);
          if (parsed && typeof parsed === "object" && parsed.__err) {
            item.reject(new Error(String(parsed.__err)));
          } else {
            item.resolve(parsed);
          }
        } catch (err) {
          item.reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    });

    this.proc.on("exit", () => {
      this.proc = null;
      this.ready = false;
      while (this.pendingQueue.length > 0) {
        const item = this.pendingQueue.shift();
        if (item) {
          clearTimeout(item.timer);
          item.reject(new Error("Win32 worker exited unexpectedly."));
        }
      }
    });

    const bootstrap = [
      `$ErrorActionPreference = 'Stop'`,
      `if (-not ('DriveBankWin32Native' -as [type])) {`,
      `Add-Type -TypeDefinition @'`,
      WIN32_CSHARP_SOURCE,
      `'@`,
      `}`,
      `Write-Output "${this.markerPrefix}{\"booted\":true}"`,
      "",
    ].join("\n");

    this.enqueueCommand(bootstrap, 15000)
      .then(() => {
        this.ready = true;
      })
      .catch(() => {
        this.ready = false;
      });
  }

  private enqueueCommand(scriptBody: string, timeoutMs = 10000): Promise<unknown> {
    if (process.platform !== "win32") {
      return Promise.reject(new Error("WindowsNativeBridge is only active on win32."));
    }
    if (!this.proc || this.proc.killed || this.proc.exitCode !== null) {
      throw new Error("Win32 worker process unavailable.");
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.pendingQueue.findIndex((p) => p.timer === timer);
        if (idx >= 0) this.pendingQueue.splice(idx, 1);
        reject(new Error(`Win32 worker timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      this.pendingQueue.push({ resolve, reject, timer });
      this.proc!.stdin.write(scriptBody + "\n");
    });
  }

  private async runJsonScript<T>(innerPs: string, timeoutMs = 10000): Promise<T> {
    this.ensureWorker();
    const wrapped = [
      `try {`,
      innerPs,
      `} catch {`,
      `  $errJson = @{ __err = $_.Exception.Message } | ConvertTo-Json -Compress`,
      `  Write-Output ("${this.markerPrefix}" + $errJson)`,
      `}`,
      "",
    ].join("\n");
    return (await this.enqueueCommand(wrapped, timeoutMs)) as T;
  }

  async probeVolumes(): Promise<HyperDiskVolumeCandidateDTO[]> {
    if (process.platform !== "win32") return [];
    const ps = `
      $items = @()
      foreach ($d in [System.IO.DriveInfo]::GetDrives()) {
        if ($d.DriveType -eq [System.IO.DriveType]::Fixed -and $d.IsReady) {
          $p = [DriveBankWin32Native]::ProbeDrive($d.Name)
          $items += $p
        }
      }
      $json = ConvertTo-Json -InputObject $items -Compress
      Write-Output ("${this.markerPrefix}" + $json)
    `;
    const raw = await this.runJsonScript<Array<Record<string, unknown>> | Record<string, unknown>>(ps, 12000);
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return list.map((item) => {
      const rootPath = String(item.rootPath || "");
      const fileSystem = String(item.fileSystem || "UNKNOWN");
      const supportsSparseFiles = Boolean(item.supportsSparseFiles);
      const totalBytes = Number(item.totalBytes || 0);
      const freeBytes = Number(item.freeBytes || 0);
      const isNtfs = fileSystem.toUpperCase() === "NTFS";
      let rejectReason: string | null = null;
      if (!isNtfs) rejectReason = `Filesystem is ${fileSystem}; NTFS is required for HyperDisk cache.`;
      else if (!supportsSparseFiles) rejectReason = "Volume does not advertise FILE_SUPPORTS_SPARSE_FILES.";
      return {
        rootPath,
        volumeLabel: String(item.volumeLabel || "Local Disk"),
        fileSystem,
        supportsSparseFiles,
        totalBytes,
        freeBytes,
        isHealthyCacheTarget: isNtfs && supportsSparseFiles,
        rejectReason,
      };
    });
  }

  async getCompressedSizes(paths: string[]): Promise<Record<string, number>> {
    if (paths.length === 0) return {};
    if (process.platform !== "win32") {
      const fallback: Record<string, number> = {};
      for (const p of paths) {
        try {
          fallback[p] = fs.statSync(p).size;
        } catch {
          fallback[p] = 0;
        }
      }
      return fallback;
    }

    const out: Record<string, number> = {};
    const chunkSize = 200;
    for (let i = 0; i < paths.length; i += chunkSize) {
      const slice = paths.slice(i, i + chunkSize);
      const b64 = Buffer.from(JSON.stringify(slice), "utf8").toString("base64");
      const ps = `
        $raw = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
        $arr = ConvertFrom-Json -InputObject $raw
        $map = @{}
        foreach ($p in $arr) {
          if (Test-Path -LiteralPath $p) {
            $sz = [DriveBankWin32Native]::GetPhysicalSize([string]$p)
            if ($sz -lt 0) {
              try { $sz = (Get-Item -LiteralPath $p -Force).Length } catch { $sz = 0 }
            }
            $map[[string]$p] = $sz
          }
        }
        $json = ConvertTo-Json -InputObject $map -Compress
        Write-Output ("${this.markerPrefix}" + $json)
      `;
      try {
        const res = await this.runJsonScript<Record<string, number>>(ps, 12000);
        Object.assign(out, res || {});
      } catch {
        for (const p of slice) {
          try {
            out[p] = fs.statSync(p).size;
          } catch {
            out[p] = 0;
          }
        }
      }
    }
    return out;
  }

  async inspectSystemEnvironment(): Promise<SystemEnvironmentProbe> {
    if (process.platform !== "win32") {
      return {
        winfspInstalled: false,
        winfspVersion: null,
        developerModeEnabled: false,
        canCreateFileSymlinks: true,
        canCreateJunctions: false,
        vcRedist2015x64Installed: false,
        vcRedist2015x86Installed: false,
        cpuPercent: null,
        ramUsedMb: null,
        ramTotalMb: Math.round(os.totalmem() / (1024 * 1024)),
        gpuSummary: null,
      };
    }

    const tempProbeB64 = Buffer.from(this.probeTempDir, "utf8").toString("base64");
    const ps = `
      $winfspPath = 'C:\\Program Files (x86)\\WinFsp\\bin\\winfsp-x64.dll'
      if (-not (Test-Path -LiteralPath $winfspPath)) {
        $alt = 'C:\\Program Files\\WinFsp\\bin\\winfsp-x64.dll'
        if (Test-Path -LiteralPath $alt) { $winfspPath = $alt } else { $winfspPath = '' }
      }
      $winfspVer = $null
      if ($winfspPath) {
        try { $winfspVer = (Get-Item -LiteralPath $winfspPath).VersionInfo.ProductVersion } catch {}
      }
      $devMode = $false
      try {
        $reg = Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AppModelUnlock' -ErrorAction SilentlyContinue
        if ($reg -and $reg.AllowDevelopmentWithoutDevLicense -eq 1) { $devMode = $true }
      } catch {}
      $isAdmin = [DriveBankWin32Native]::IsUserAnAdmin()
      $canSym = $devMode -or $isAdmin
      $vc64 = $false
      $vc86 = $false
      try {
        $r64 = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\VisualStudio\\14.0\\VC\\Runtimes\\x64' -ErrorAction SilentlyContinue
        if ($r64 -and $r64.Installed -eq 1) { $vc64 = $true }
      } catch {}
      try {
        $r86 = Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\VisualStudio\\14.0\\VC\\Runtimes\\x86' -ErrorAction SilentlyContinue
        if ($r86 -and $r86.Installed -eq 1) { $vc86 = $true }
      } catch {}
      $cpu = $null
      $ramUsed = $null
      $ramTotal = $null
      $gpu = $null
      try {
        $osInfo = Get-CimInstance -ClassName Win32_OperatingSystem
        $ramTotal = [math]::Round(($osInfo.TotalVisibleMemorySize) / 1024, 1)
        $ramFree = [math]::Round(($osInfo.FreePhysicalMemory) / 1024, 1)
        $ramUsed = [math]::Round($ramTotal - $ramFree, 1)
      } catch {}
      try {
        $proc = Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1
        if ($proc -and $null -ne $proc.LoadPercentage) { $cpu = [double]$proc.LoadPercentage }
      } catch {}
      try {
        $vc = Get-CimInstance -ClassName Win32_VideoController | Select-Object -First 1
        if ($vc) { $gpu = $vc.Name }
      } catch {}
      $out = @{
        winfspInstalled = [bool]($winfspPath -ne '')
        winfspVersion = $winfspVer
        developerModeEnabled = $devMode
        canCreateFileSymlinks = $canSym
        canCreateJunctions = $true
        vcRedist2015x64Installed = $vc64
        vcRedist2015x86Installed = $vc86
        cpuPercent = $cpu
        ramUsedMb = $ramUsed
        ramTotalMb = $ramTotal
        gpuSummary = $gpu
        probeDir = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${tempProbeB64}'))
      }
      Write-Output ("${this.markerPrefix}" + (ConvertTo-Json -InputObject $out -Compress))
    `;
    try {
      const r = await this.runJsonScript<Record<string, unknown>>(ps, 12000);
      return {
        winfspInstalled: Boolean(r.winfspInstalled),
        winfspVersion: r.winfspVersion ? String(r.winfspVersion) : null,
        developerModeEnabled: Boolean(r.developerModeEnabled),
        canCreateFileSymlinks: Boolean(r.canCreateFileSymlinks),
        canCreateJunctions: Boolean(r.canCreateJunctions),
        vcRedist2015x64Installed: Boolean(r.vcRedist2015x64Installed),
        vcRedist2015x86Installed: Boolean(r.vcRedist2015x86Installed),
        cpuPercent: typeof r.cpuPercent === "number" ? r.cpuPercent : null,
        ramUsedMb: typeof r.ramUsedMb === "number" ? r.ramUsedMb : null,
        ramTotalMb: typeof r.ramTotalMb === "number" ? r.ramTotalMb : null,
        gpuSummary: r.gpuSummary ? String(r.gpuSummary) : null,
      };
    } catch {
      return {
        winfspInstalled: fs.existsSync("C:\\Program Files (x86)\\WinFsp\\bin\\winfsp-x64.dll"),
        winfspVersion: null,
        developerModeEnabled: false,
        canCreateFileSymlinks: false,
        canCreateJunctions: true,
        vcRedist2015x64Installed: false,
        vcRedist2015x86Installed: false,
        cpuPercent: null,
        ramUsedMb: null,
        ramTotalMb: Math.round(os.totalmem() / (1024 * 1024)),
        gpuSummary: null,
      };
    }
  }

  async createDirectoryJunction(linkPath: string, targetPath: string): Promise<void> {
    if (process.platform !== "win32") {
      fs.symlinkSync(targetPath, linkPath, "dir");
      return;
    }
    // Node's fs.symlinkSync(..., "junction") creates a real unprivileged NTFS Directory Junction natively!
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    if (fs.existsSync(linkPath)) {
      const st = fs.lstatSync(linkPath);
      if (st.isSymbolicLink()) fs.unlinkSync(linkPath);
      else throw new Error(`Cannot create junction: path already exists at ${linkPath}`);
    }
    fs.symlinkSync(targetPath, linkPath, "junction");
  }

  async createFileSymlink(linkPath: string, targetPath: string): Promise<void> {
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    if (fs.existsSync(linkPath)) {
      const st = fs.lstatSync(linkPath);
      if (st.isSymbolicLink()) fs.unlinkSync(linkPath);
      else throw new Error(`Cannot create symlink: file exists at ${linkPath}`);
    }
    fs.symlinkSync(targetPath, linkPath, "file");
  }

  async queryCrashDiagnostics(exeName: string, sinceIso: string): Promise<CrashDiagnosticItem[]> {
    if (process.platform !== "win32") return [];
    const safeExe = Buffer.from(exeName, "utf8").toString("base64");
    const safeSince = Buffer.from(sinceIso, "utf8").toString("base64");
    const ps = `
      $exe = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${safeExe}'))
      $since = [datetime]::Parse([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${safeSince}')))
      $items = @()
      try {
        $evts = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = $since } -MaxEvents 40 -ErrorAction SilentlyContinue |
          Where-Object { ($_.ProviderName -eq 'Application Error' -or $_.ProviderName -eq 'Windows Error Reporting') -and $_.Message -like "*$exe*" } |
          Select-Object -First 8
        foreach ($e in $evts) {
          $items += @{
            timeCreated = $e.TimeCreated.ToString('o')
            source = $e.ProviderName
            message = $e.Message
          }
        }
      } catch {}
      Write-Output ("${this.markerPrefix}" + (ConvertTo-Json -InputObject $items -Compress))
    `;
    try {
      const raw = await this.runJsonScript<Array<CrashDiagnosticItem> | CrashDiagnosticItem>(ps, 8000);
      return Array.isArray(raw) ? raw : raw ? [raw] : [];
    } catch {
      return [];
    }
  }

  dispose(): void {
    try {
      if (this.proc && !this.proc.killed) {
        this.proc.stdin.end("exit\n");
        this.proc.kill();
      }
    } catch {
      // ignore
    } finally {
      this.proc = null;
      this.ready = false;
    }
  }
}

export function decodeNtStatusHex(exitCode: number): string | null {
  const unsigned = exitCode >>> 0;
  const map: Record<number, string> = {
    0xc0000135: "STATUS_DLL_NOT_FOUND (missing dependent DLL)",
    0xc000007b: "STATUS_INVALID_IMAGE_FORMAT (32-bit/64-bit mismatch or corrupt DLL)",
    0xc0000005: "STATUS_ACCESS_VIOLATION (memory access violation / crash)",
    0xc0000142: "STATUS_DLL_INIT_FAILED (DLL initialization failure)",
    0xc0000022: "STATUS_ACCESS_DENIED (permission/ACL failure)",
    0xc0000409: "STATUS_STACK_BUFFER_OVERRUN (failfast crash)",
  };
  return map[unsigned] || null;
}
