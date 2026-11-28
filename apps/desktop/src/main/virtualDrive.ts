import { app } from "electron";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { DesktopTransferManager } from "./transferEngine";
import { logDesktopEvent } from "./vault";

const execFileAsync = promisify(execFile);

const DEFAULT_SYSTEM_FOLDERS = [
  "All Drives",
  "Projects",
];

export interface VirtualDriveStatus {
  mounted: boolean;
  driveLetter: string;
  backendMode: "winfsp_true_quota" | "native_devices_drive" | "unmounted";
  winfspInstalled: boolean;
  rcloneInstalled: boolean;
  webClientServiceRunning: boolean;
  supervisorPid?: number | null;
  localBridgeUrl?: string;
  lastCheckedAt: string;
  message: string;
}

async function probePathExistsWithTimeout(targetPath: string, timeoutMs = 1200): Promise<boolean> {
  let timer: NodeJS.Timeout | null = null;
  try {
    const statPromise = fsp.stat(targetPath).then(
      () => true,
      () => false
    );
    const timeoutPromise = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    return await Promise.race([statPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class WindowsVirtualDriveBridge {
  private mountedLetter: string | null = null;
  private rcloneProc: ChildProcess | null = null;
  private cachedWinFsp: boolean | null = null;
  private cachedRclonePath: string | null | undefined = undefined;
  private cachedStatus: VirtualDriveStatus | null = null;
  private monitorTimer: NodeJS.Timeout | null = null;
  private probeInFlight = false;
  private onStateChanged?: () => void;

  constructor(
    private readonly getCredentials: () => { serverUrl: string; token: string },
    private readonly _transferManager?: DesktopTransferManager
  ) {}

  setStateListener(listener: () => void): void {
    this.onStateChanged = listener;
  }

  private getPidFilePath(): string {
    return path.join(app.getPath("userData"), "rclone_mount.pid");
  }

  private checkWinFsp(forceRefresh = false): boolean {
    if (!forceRefresh && this.cachedWinFsp !== null) {
      return this.cachedWinFsp;
    }
    this.cachedWinFsp =
      fs.existsSync("C:\\Program Files (x86)\\WinFsp\\bin\\launchctl-x64.exe") ||
      fs.existsSync("C:\\Program Files\\WinFsp\\bin\\launchctl-x64.exe");
    return this.cachedWinFsp;
  }

  private findRcloneBinary(forceRefresh = false): string | null {
    if (!forceRefresh && this.cachedRclonePath !== undefined) {
      return this.cachedRclonePath;
    }
    const localAppData = process.env.LOCALAPPDATA || "";
    const directCandidates = [
      path.join(localAppData, "Microsoft", "WinGet", "Links", "rclone.exe"),
      "C:\\Program Files\\rclone\\rclone.exe",
    ];
    for (const c of directCandidates) {
      if (c && fs.existsSync(c)) {
        this.cachedRclonePath = c;
        return c;
      }
    }
    const wingetPkgs = path.join(localAppData, "Microsoft", "WinGet", "Packages");
    if (fs.existsSync(wingetPkgs)) {
      try {
        for (const entry of fs.readdirSync(wingetPkgs)) {
          if (entry.startsWith("Rclone.Rclone")) {
            const pkgDir = path.join(wingetPkgs, entry);
            for (const sub of fs.readdirSync(pkgDir)) {
              const exe = path.join(pkgDir, sub, "rclone.exe");
              if (fs.existsSync(exe)) {
                this.cachedRclonePath = exe;
                return exe;
              }
            }
          }
        }
      } catch {
        // Ignore directory scan errors
      }
    }
    this.cachedRclonePath = null;
    return null;
  }

  startBackgroundHealthMonitor(getPreferredLetter: () => string): void {
    if (this.monitorTimer) clearInterval(this.monitorTimer);
    void this.refreshStatusAsync(getPreferredLetter());
    this.monitorTimer = setInterval(() => {
      void this.refreshStatusAsync(getPreferredLetter());
    }, 8000);
  }

  async refreshStatusAsync(preferredLetter = "Z"): Promise<VirtualDriveStatus> {
    if (this.probeInFlight && this.cachedStatus) {
      return this.cachedStatus;
    }
    this.probeInFlight = true;
    try {
      const winfspInstalled = this.checkWinFsp();
      const rcloneInstalled = Boolean(this.findRcloneBinary());
      const letter =
        (this.mountedLetter || preferredLetter).replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1) || "Z";

      // Non-blocking bounded async stat probe — NEVER blocks Electron's main thread!
      const letterExists = await probePathExistsWithTimeout(`${letter}:\\`, 1200);
      if (letterExists && !this.mountedLetter) {
        this.mountedLetter = letter;
      } else if (!letterExists && this.mountedLetter === letter) {
        this.mountedLetter = null;
      }

      const prevMounted = this.cachedStatus?.mounted;
      const next: VirtualDriveStatus = {
        mounted: letterExists,
        driveLetter: `${letter}:`,
        backendMode: letterExists
          ? winfspInstalled
            ? "winfsp_true_quota"
            : "native_devices_drive"
          : "unmounted",
        winfspInstalled,
        rcloneInstalled,
        webClientServiceRunning: true,
        supervisorPid: this.rcloneProc?.pid ?? null,
        localBridgeUrl: letterExists ? `${letter}:\\` : undefined,
        lastCheckedAt: new Date().toISOString(),
        message: letterExists
          ? winfspInstalled
            ? `DriveBank (${letter}:) mounted under Devices and drives with true Cloud Bank quota.`
            : `DriveBank (${letter}:) mounted via local folder fallback (approve WinFsp for true 5 TB+ quota).`
          : `DriveBank (${letter}:) is unmounted. Click Mount to attach your Cloud Storage Bank in Windows Explorer.`,
      };
      this.cachedStatus = next;
      if (prevMounted !== undefined && prevMounted !== letterExists) {
        this.onStateChanged?.();
      }
      return next;
    } finally {
      this.probeInFlight = false;
    }
  }

  async getStatus(preferredLetter = "Z"): Promise<VirtualDriveStatus> {
    if (this.cachedStatus) {
      return this.cachedStatus;
    }
    return this.refreshStatusAsync(preferredLetter);
  }

  private async ensureDriveIconFile(): Promise<string> {
    const localAppData = process.env.LOCALAPPDATA || app.getPath("userData");
    const iconDir = path.join(localAppData, "DriveBank");
    await fsp.mkdir(iconDir, { recursive: true });
    const destIcon = path.join(iconDir, "drivebank-fluent-drive-v2.ico");

    const candidates = [
      path.join(__dirname, "../assets/drive.ico"),
      path.join(process.resourcesPath, "app.asar.unpacked/assets/drive.ico"),
      path.join(process.resourcesPath, "assets/drive.ico"),
      path.join(app.getAppPath(), "assets/drive.ico"),
      path.join(__dirname, "../assets/icon.ico"),
    ];
    for (const src of candidates) {
      try {
        await fsp.copyFile(src, destIcon);
        break;
      } catch {
        // Try next candidate
      }
    }
    return destIcon;
  }

  private async getFallbackDriveRoot(): Promise<string> {
    const localAppData = process.env.LOCALAPPDATA || app.getPath("userData");
    const root = path.join(localAppData, "DriveBank", "VirtualDriveRoot");
    await fsp.mkdir(root, { recursive: true });
    for (const folder of DEFAULT_SYSTEM_FOLDERS) {
      await fsp.mkdir(path.join(root, folder), { recursive: true });
    }
    return root;
  }

  private async applyExplorerBranding(letter: string, iconPath: string): Promise<void> {
    if (process.platform !== "win32") return;
    const escapedIcon = iconPath.replace(/'/g, "''");
    const ps = `
$L = '${letter}'
$ico = '${escapedIcon},0'
foreach ($p in @(
  "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\MountPoints2\\$L",
  "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\MountPoints2\\$L\\DefaultIcon",
  "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\DriveIcons\\$L\\DefaultIcon",
  "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\DriveIcons\\$L\\DefaultLabel",
  "HKCU:\\Software\\Classes\\Applications\\Explorer.exe\\Drives\\$L\\DefaultIcon"
)) {
  New-Item -Path $p -Force | Out-Null
}
Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\MountPoints2\\$L" -Name "_LabelFromReg" -Value "DriveBank"
Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\MountPoints2\\$L\\DefaultIcon" -Name "(Default)" -Value $ico
Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\DriveIcons\\$L\\DefaultIcon" -Name "(Default)" -Value $ico
Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\DriveIcons\\$L\\DefaultLabel" -Name "(Default)" -Value "DriveBank"
Set-ItemProperty -Path "HKCU:\\Software\\Classes\\Applications\\Explorer.exe\\Drives\\$L\\DefaultIcon" -Name "(Default)" -Value $ico
`;
    await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
      timeout: 8000,
      windowsHide: true,
    }).catch((err) => {
      logDesktopEvent("warn", "virtualDrive", `Explorer icon branding skipped: ${String(err)}`);
    });
  }

  private async ensureDriversInstalled(): Promise<void> {
    if (!this.findRcloneBinary(true)) {
      await execFileAsync(
        "winget.exe",
        [
          "install",
          "--id",
          "Rclone.Rclone",
          "--exact",
          "--silent",
          "--accept-package-agreements",
          "--accept-source-agreements",
        ],
        { timeout: 60000, windowsHide: true }
      ).catch(() => {});
      this.findRcloneBinary(true);
    }
    if (!this.checkWinFsp(true)) {
      await execFileAsync(
        "winget.exe",
        [
          "install",
          "--id",
          "WinFsp.WinFsp",
          "--exact",
          "--accept-package-agreements",
          "--accept-source-agreements",
        ],
        { timeout: 60000, windowsHide: true }
      ).catch(() => {});
      this.checkWinFsp(true);
    }
  }

  async mountDrive(letterInput = "Z"): Promise<VirtualDriveStatus> {
    const letter = letterInput.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1) || "Z";
    const { serverUrl, token } = this.getCredentials();
    if (!token) {
      throw new Error("Sign in to DriveBank Desktop before mounting the virtual drive.");
    }

    logDesktopEvent("info", "virtualDrive", `Mounting DriveBank virtual drive on ${letter}:`);
    const iconPath = await this.ensureDriveIconFile();
    await this.unmountDrive(letter);
    await this.ensureDriversInstalled();

    const rcloneExe = this.findRcloneBinary(true);
    if (this.checkWinFsp(true) && rcloneExe) {
      const cacheDir = path.join(process.env.LOCALAPPDATA || app.getPath("userData"), "DriveBank", "VfsStreamCache");
      await fsp.mkdir(cacheDir, { recursive: true });

      const child = spawn(
        rcloneExe,
        [
          "mount",
          ":webdav:",
          `${letter}:`,
          `--webdav-url=${serverUrl.replace(/\/+$/, "")}/webdav`,
          "--webdav-vendor=owncloud",
          `--webdav-bearer-token=${token}`,
          "--volname=DriveBank",
          "--vfs-cache-mode=writes",
          `--cache-dir=${cacheDir}`,
          "--vfs-cache-max-size=4G",
          "--vfs-cache-max-age=6h",
          "--vfs-read-chunk-size=16M",
          "--vfs-read-chunk-size-limit=64M",
          "--buffer-size=16M",
          "--dir-cache-time=3s",
          "--no-modtime",
        ],
        {
          windowsHide: true,
          detached: true,
          stdio: "ignore",
        }
      );
      child.on("error", (err) => {
        logDesktopEvent("error", "virtualDrive", `Rclone child error: ${String(err)}`);
      });
      child.unref();
      this.rcloneProc = child;
      if (child.pid) {
        await fsp.writeFile(this.getPidFilePath(), String(child.pid), "utf-8").catch(() => {});
      }

      for (let i = 0; i < 20; i++) {
        if (await probePathExistsWithTimeout(`${letter}:\\`, 700)) break;
        await new Promise((r) => setTimeout(r, 300));
      }
      await this.applyExplorerBranding(letter, iconPath);
      this.mountedLetter = letter;
      const st = await this.refreshStatusAsync(letter);
      this.onStateChanged?.();
      return st;
    }

    const root = await this.getFallbackDriveRoot();
    await execFileAsync("subst.exe", [`${letter}:`, root], { timeout: 5000, windowsHide: true });
    await this.applyExplorerBranding(letter, iconPath);
    this.mountedLetter = letter;
    const st = await this.refreshStatusAsync(letter);
    this.onStateChanged?.();
    return st;
  }

  async unmountDrive(letterInput = "Z"): Promise<VirtualDriveStatus> {
    const letter =
      (this.mountedLetter || letterInput).replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1) || "Z";
    logDesktopEvent("info", "virtualDrive", `Unmounting DriveBank virtual drive ${letter}:`);

    if (this.rcloneProc && !this.rcloneProc.killed && this.rcloneProc.pid) {
      await execFileAsync("taskkill.exe", ["/F", "/PID", String(this.rcloneProc.pid)], {
        timeout: 4000,
        windowsHide: true,
      }).catch(() => {});
      this.rcloneProc = null;
    }

    try {
      const savedPid = (await fsp.readFile(this.getPidFilePath(), "utf-8")).trim();
      if (savedPid && /^\d+$/.test(savedPid)) {
        await execFileAsync("taskkill.exe", ["/F", "/PID", savedPid], { timeout: 4000, windowsHide: true }).catch(() => {});
      }
      await fsp.unlink(this.getPidFilePath()).catch(() => {});
    } catch {
      // No saved PID
    }

    // Clean any orphaned DriveBank rclone mount on the target drive letter specifically
    if (await probePathExistsWithTimeout(`${letter}:\\`, 600)) {
      await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Get-CimInstance Win32_Process -Filter "Name='rclone.exe'" | Where-Object { $_.CommandLine -like '*--volname=DriveBank*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
        ],
        { timeout: 5000, windowsHide: true }
      ).catch(() => {});
    }

    await execFileAsync("subst.exe", [`${letter}:`, "/D"], { timeout: 4000, windowsHide: true }).catch(() => {});
    await execFileAsync("net.exe", ["use", `${letter}:`, "/delete", "/y"], { timeout: 4000, windowsHide: true }).catch(() => {});

    this.mountedLetter = null;
    const st = await this.refreshStatusAsync(letter);
    this.onStateChanged?.();
    return st;
  }

  async shutdown(): Promise<void> {
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
  }
}
