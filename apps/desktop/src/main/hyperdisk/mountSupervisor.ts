import { ChildProcess, execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import type { HyperDiskAdaptiveProfile } from "@drivebank/shared";
import { redactHyperDiskText } from "./redactor";

const execFileAsync = promisify(execFile);

export interface DiscoveredRclone {
  path: string;
  version: string;
  sha256: string;
  supportsVfsReadChunkStreams: boolean;
  supportsFilePerms: boolean;
  supportsLinksFlag: boolean;
}

export interface RcloneVfsStats {
  diskCache?: {
    bytesUsed?: number;
    erroredFiles?: number;
    files?: number;
    hasher?: string;
    outOfSpace?: boolean;
    path?: string;
    pathMeta?: string;
    uploadsInProgress?: number;
    uploadsQueued?: number;
  };
  inUse?: number;
  metadataCache?: { dirs?: number; files?: number };
}

export interface MountLaunchOptions {
  driveLetter: string;
  volumeLabel: string;
  cacheDir: string;
  loopbackUrl: string;
  bridgeUsername: string;
  bridgePassword: string;
  adaptiveProfile: HyperDiskAdaptiveProfile;
  bandwidthTargetMbps: number;
  logFilePath: string;
  rcPort: number;
  stateDir: string;
  mountTimeoutMs?: number;
}

export interface AdoptedMountInfo {
  pid: number;
  driveLetter: string;
  rcUrl: string;
  cacheDir: string;
  logFilePath: string;
}

export class HyperDiskMountSupervisor {
  private proc: ChildProcess | null = null;
  private rcPort = 0;
  private rcUser = "hyperdisk-rc";
  private rcPass = crypto.randomBytes(16).toString("hex");
  private mountPid: number | null = null;
  private lastLaunchOpts: MountLaunchOptions | null = null;
  private deliberateStop = false;
  private consecutiveFailures = 0;
  private totalReconnectCount = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private mountedSince: string | null = null;
  private lastError: string | null = null;
  private readonly remoteName = "drivebank-hyperdisk";
  private readonly onUnexpectedExitListeners = new Set<(code: number | null, err: string) => void>();
  private readonly onReconnectedListeners = new Set<(attempt: number) => void>();

  onUnexpectedExit(cb: (code: number | null, err: string) => void): () => void {
    this.onUnexpectedExitListeners.add(cb);
    return () => this.onUnexpectedExitListeners.delete(cb);
  }

  onReconnected(cb: (attempt: number) => void): () => void {
    this.onReconnectedListeners.add(cb);
    return () => this.onReconnectedListeners.delete(cb);
  }

  getRemoteName(): string {
    return this.remoteName;
  }

  getRcUrl(): string | null {
    return this.rcPort > 0 ? `http://127.0.0.1:${this.rcPort}` : null;
  }

  getMountedSince(): string | null {
    return this.mountedSince;
  }

  getReconnectCount(): number {
    return this.totalReconnectCount;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  async discoverRclone(): Promise<DiscoveredRclone | null> {
    const candidates: string[] = [];
    const envBin = process.env.DRIVEBANK_RCLONE_PATH;
    if (envBin) candidates.push(envBin);

    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    if (resourcesPath) {
      candidates.push(path.join(resourcesPath, "bin", "rclone.exe"));
      candidates.push(path.join(resourcesPath, "rclone", "rclone.exe"));
    }

    const wingetPkgDir = path.join(
      process.env.LOCALAPPDATA || "",
      "Microsoft",
      "WinGet",
      "Packages"
    );
    if (wingetPkgDir && fs.existsSync(wingetPkgDir)) {
      try {
        for (const entry of fs.readdirSync(wingetPkgDir)) {
          if (entry.toLowerCase().startsWith("rclone.rclone")) {
            const pkgPath = path.join(wingetPkgDir, entry);
            for (const sub of fs.readdirSync(pkgPath)) {
              const cand = path.join(pkgPath, sub, "rclone.exe");
              if (fs.existsSync(cand)) candidates.push(cand);
            }
          }
        }
      } catch {
        // ignore
      }
    }

    const linksExe = path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links", "rclone.exe");
    if (linksExe) candidates.push(linksExe);
    candidates.push("C:\\ProgramData\\chocolatey\\bin\\rclone.exe");
    candidates.push("C:\\rclone\\rclone.exe");
    candidates.push("rclone.exe");

    let resolvedPath: string | null = null;
    for (const c of candidates) {
      if (c === "rclone.exe") {
        try {
          await execFileAsync("rclone.exe", ["version"], { timeout: 5000, windowsHide: true });
          const whereOut = await execFileAsync("where.exe", ["rclone.exe"], { timeout: 5000, windowsHide: true });
          resolvedPath = whereOut.stdout.trim().split(/\r?\n/)[0]?.trim() || "rclone.exe";
          break;
        } catch {
          continue;
        }
      } else if (fs.existsSync(c)) {
        resolvedPath = c;
        break;
      }
    }

    if (!resolvedPath) return null;

    let version = "unknown";
    let sha256 = "unknown";
    let helpText = "";
    try {
      const verRes = await execFileAsync(resolvedPath, ["version"], { timeout: 5000, windowsHide: true });
      const firstLine = verRes.stdout.trim().split(/\r?\n/)[0] || "";
      version = firstLine.replace(/^rclone\s+/i, "").trim();
    } catch {
      return null;
    }
    try {
      if (fs.existsSync(resolvedPath)) {
        const hash = crypto.createHash("sha256");
        hash.update(fs.readFileSync(resolvedPath));
        sha256 = hash.digest("hex");
      }
    } catch {
      // ignore if PATH alias wasn't readable
    }
    try {
      const helpRes = await execFileAsync(resolvedPath, ["mount", "--help"], {
        timeout: 6000,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
      });
      helpText = helpRes.stdout || "";
    } catch {
      // ignore
    }

    return {
      path: resolvedPath,
      version,
      sha256,
      supportsVfsReadChunkStreams: helpText.includes("--vfs-read-chunk-streams"),
      supportsFilePerms: helpText.includes("--file-perms") && helpText.includes("--dir-perms"),
      supportsLinksFlag: helpText.includes("--links"),
    };
  }

  buildVfsArgs(
    rcloneInfo: DiscoveredRclone,
    opts: MountLaunchOptions,
    configFilePath: string
  ): string[] {
    const driveRoot = opts.driveLetter.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1) + ":";
    const effProfile: HyperDiskAdaptiveProfile =
      opts.adaptiveProfile === "balanced" && opts.bandwidthTargetMbps > 0 && opts.bandwidthTargetMbps <= 30
        ? "low_bandwidth"
        : opts.adaptiveProfile === "balanced" && opts.bandwidthTargetMbps >= 150
          ? "high_bandwidth"
          : opts.adaptiveProfile;

    let bufferSize = "0";
    let chunkSize = "4M";
    let chunkLimit = "32M";
    let chunkStreams = "0";
    let transfers = "6";
    if (effProfile === "low_bandwidth") {
      bufferSize = "0";
      chunkSize = "2M";
      chunkLimit = "16M";
      chunkStreams = "0";
      transfers = "4";
    } else if (effProfile === "high_bandwidth") {
      bufferSize = "4M";
      chunkSize = "8M";
      chunkLimit = "64M";
      chunkStreams = "2";
      transfers = "8";
    }

    const args = [
      "mount",
      `${this.remoteName}:`,
      driveRoot,
      "--config",
      configFilePath,
      "--cache-dir",
      opts.cacheDir,
      "--vfs-cache-mode",
      "full",
      "--vfs-cache-max-age",
      "8760h",
      "--vfs-write-back",
      "5s",
      "--vfs-read-chunk-size",
      chunkSize,
      "--vfs-read-chunk-size-limit",
      chunkLimit,
      "--buffer-size",
      bufferSize,
      "--transfers",
      transfers,
      "--dir-cache-time",
      "30s",
      "--poll-interval",
      "30s",
      "--volname",
      opts.volumeLabel || "HyperDisk X",
      "--no-console",
      "--rc",
      "--rc-addr",
      `127.0.0.1:${opts.rcPort}`,
      "--rc-user",
      this.rcUser,
      "--rc-pass",
      this.rcPass,
      "--log-file",
      opts.logFilePath,
      "--log-format",
      "date,time,microseconds",
      "-vv",
    ];

    if (rcloneInfo.supportsVfsReadChunkStreams && chunkStreams !== "0") {
      args.push("--vfs-read-chunk-streams", chunkStreams);
    }
    if (rcloneInfo.supportsFilePerms) {
      args.push("--file-perms", "0777", "--dir-perms", "0777");
    }
    if (rcloneInfo.supportsLinksFlag) {
      args.push("--links=false");
    }

    return args;
  }

  private async obscurePass(rclonePath: string, secret: string): Promise<string> {
    const res = await execFileAsync(rclonePath, ["obscure", secret], {
      timeout: 5000,
      windowsHide: true,
    });
    return res.stdout.trim();
  }

  private writeMountConfigFile(opts: MountLaunchOptions, obscuredPass: string): string {
    fs.mkdirSync(opts.stateDir, { recursive: true });
    const cfgPath = path.join(opts.stateDir, "rclone-hyperdisk.conf");
    const contents = [
      `[${this.remoteName}]`,
      `type = webdav`,
      `url = ${opts.loopbackUrl.replace(/\/$/, "")}/`,
      `vendor = other`,
      `user = ${opts.bridgeUsername}`,
      `pass = ${obscuredPass}`,
      "",
    ].join("\n");
    fs.writeFileSync(cfgPath, contents, { encoding: "utf8", mode: 0o600 });
    return cfgPath;
  }

  private pidFilePath(stateDir: string): string {
    return path.join(stateDir, "hyperdisk-mount.pid.json");
  }

  private savePidMetadata(stateDir: string, info: AdoptedMountInfo & { rcUser: string; rcPass: string }): void {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(this.pidFilePath(stateDir), JSON.stringify(info, null, 2), "utf8");
  }

  private clearPidMetadata(stateDir: string): void {
    try {
      fs.unlinkSync(this.pidFilePath(stateDir));
    } catch {
      // ignore
    }
  }

  async tryAdoptExistingMount(stateDir: string): Promise<AdoptedMountInfo | null> {
    const p = this.pidFilePath(stateDir);
    if (!fs.existsSync(p)) return null;
    try {
      const saved = JSON.parse(fs.readFileSync(p, "utf8")) as AdoptedMountInfo & {
        rcUser?: string;
        rcPass?: string;
      };
      if (!saved.rcUrl || !saved.driveLetter) return null;
      const parsed = new URL(saved.rcUrl);
      this.rcPort = Number(parsed.port);
      if (saved.rcUser) this.rcUser = saved.rcUser;
      if (saved.rcPass) this.rcPass = saved.rcPass;
      const pidResp = await this.rcCall<{ pid?: number }>("core/pid");
      const driveRoot = `${saved.driveLetter.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1)}:\\`;
      if (pidResp && typeof pidResp.pid === "number" && fs.existsSync(driveRoot)) {
        this.mountPid = pidResp.pid;
        this.mountedSince = this.mountedSince || new Date().toISOString();
        return {
          pid: pidResp.pid,
          driveLetter: saved.driveLetter,
          rcUrl: saved.rcUrl,
          cacheDir: saved.cacheDir,
          logFilePath: saved.logFilePath,
        };
      }
    } catch {
      this.rcPort = 0;
    }
    return null;
  }

  async mount(opts: MountLaunchOptions): Promise<{ rclone: DiscoveredRclone; pid: number | null; rcUrl: string }> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.deliberateStop = false;
    this.lastError = null;
    this.lastLaunchOpts = opts;

    const rcloneInfo = await this.discoverRclone();
    if (!rcloneInfo) {
      throw new Error("rclone executable not found. Install rclone v1.68+ or place it in resources/bin/rclone.exe.");
    }

    fs.mkdirSync(opts.cacheDir, { recursive: true });
    fs.mkdirSync(path.dirname(opts.logFilePath), { recursive: true });
    try {
      fs.writeFileSync(path.join(opts.cacheDir, ".drivebank-hyperdisk-cache"), `HyperDiskX\ncreated=${new Date().toISOString()}\n`);
    } catch {
      // non-fatal
    }

    const driveRoot = `${opts.driveLetter.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1)}:\\`;
    if (fs.existsSync(driveRoot) && !this.proc) {
      // Check if an orphan DriveBank mount is holding this drive letter
      const adopted = await this.tryAdoptExistingMount(opts.stateDir);
      if (adopted) {
        return { rclone: rcloneInfo, pid: adopted.pid, rcUrl: adopted.rcUrl };
      }
      throw new Error(`Drive letter ${driveRoot} is already occupied on this system. Choose another letter.`);
    }

    this.rcPort = opts.rcPort;
    const obscured = await this.obscurePass(rcloneInfo.path, opts.bridgePassword);
    const cfgPath = this.writeMountConfigFile(opts, obscured);
    const args = this.buildVfsArgs(rcloneInfo, opts, cfgPath);

    const stderrTail: string[] = [];
    const child = spawn(rcloneInfo.path, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.proc = child;
    this.mountPid = child.pid ?? null;

    child.stderr?.on("data", (d: Buffer) => {
      const msg = redactHyperDiskText(d.toString("utf8"));
      stderrTail.push(msg);
      if (stderrTail.length > 20) stderrTail.shift();
    });

    child.on("exit", (code) => {
      const wasActive = this.proc === child;
      if (wasActive) {
        this.proc = null;
        this.mountPid = null;
      }
      if (!this.deliberateStop && wasActive) {
        const reason = `rclone exited unexpectedly with code ${code ?? "null"}: ${stderrTail.join("").slice(-300)}`;
        this.lastError = reason;
        for (const fn of this.onUnexpectedExitListeners) {
          try {
            fn(code, reason);
          } catch {
            // ignore
          }
        }
        this.scheduleReconnect();
      }
    });

    const timeoutMs = opts.mountTimeoutMs ?? 20_000;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!this.proc || this.proc.exitCode !== null) {
        throw new Error(`HyperDisk mount failed during startup: ${stderrTail.join("") || "rclone terminated early"}`);
      }
      try {
        const pidRes = await this.rcCall<{ pid?: number }>("core/pid");
        if (pidRes && fs.existsSync(driveRoot)) {
          this.mountedSince = new Date().toISOString();
          this.consecutiveFailures = 0;
          const rcUrl = `http://127.0.0.1:${this.rcPort}`;
          this.savePidMetadata(opts.stateDir, {
            pid: this.mountPid || pidRes.pid || 0,
            driveLetter: opts.driveLetter,
            rcUrl,
            cacheDir: opts.cacheDir,
            logFilePath: opts.logFilePath,
            rcUser: this.rcUser,
            rcPass: this.rcPass,
          });
          return { rclone: rcloneInfo, pid: this.mountPid, rcUrl };
        }
      } catch {
        // waiting for WinFsp mount readiness
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    await this.unmount({ force: true, maxWaitDirtyMs: 0 });
    throw new Error(`Timed out waiting for WinFsp drive ${driveRoot} to come online.`);
  }

  private scheduleReconnect(): void {
    if (this.deliberateStop || !this.lastLaunchOpts) return;
    if (this.consecutiveFailures >= 4) return;
    const delayMs = Math.min(16_000, 1000 * Math.pow(2, this.consecutiveFailures));
    const attempt = this.consecutiveFailures + 1;
    this.reconnectTimer = setTimeout(() => {
      if (!this.lastLaunchOpts || this.deliberateStop) return;
      this.mount(this.lastLaunchOpts)
        .then(() => {
          this.totalReconnectCount += 1;
          for (const fn of this.onReconnectedListeners) {
            try {
              fn(this.totalReconnectCount);
            } catch {
              // ignore
            }
          }
        })
        .catch((err) => {
          this.consecutiveFailures = attempt;
          this.lastError = err instanceof Error ? err.message : String(err);
          this.scheduleReconnect();
        });
    }, delayMs);
  }

  async notifySystemResume(): Promise<void> {
    if (this.deliberateStop || !this.lastLaunchOpts) return;
    try {
      const stats = await this.getVfsStats();
      if (stats) {
        await this.rcCall("vfs/forget", { dir: "/" }).catch(() => undefined);
        return;
      }
    } catch {
      // mount lost during suspend
    }
    if (!this.isMounted()) {
      await this.mount(this.lastLaunchOpts).catch(() => undefined);
    }
  }

  isMounted(): boolean {
    if (!this.lastLaunchOpts && this.mountPid === null) return false;
    const dl = this.lastLaunchOpts?.driveLetter;
    if (dl) {
      const root = `${dl.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1)}:\\`;
      return fs.existsSync(root) && (this.proc !== null || this.mountPid !== null);
    }
    return this.proc !== null;
  }

  async getVfsStats(): Promise<RcloneVfsStats | null> {
    if (this.rcPort <= 0) return null;
    try {
      return await this.rcCall<RcloneVfsStats>("vfs/stats");
    } catch {
      return null;
    }
  }

  async forgetVfsPath(relPosix?: string): Promise<boolean> {
    if (this.rcPort <= 0) return false;
    try {
      await this.rcCall("vfs/forget", relPosix ? { file: relPosix.replace(/^\/+/, "") } : {});
      return true;
    } catch {
      return false;
    }
  }

  async waitForWriteBackDrain(maxWaitMs = 15_000, quietPeriodMs = 6_000): Promise<{
    drained: boolean;
    uploadsInProgress: number;
    uploadsQueued: number;
  }> {
    const start = Date.now();
    let quietSince: number | null = null;
    let lastInProg = 0;
    let lastQueued = 0;
    while (Date.now() - start < maxWaitMs) {
      const st = await this.getVfsStats();
      if (!st) {
        return { drained: true, uploadsInProgress: 0, uploadsQueued: 0 };
      }
      lastInProg = Number(st.diskCache?.uploadsInProgress || 0);
      lastQueued = Number(st.diskCache?.uploadsQueued || 0);
      if (lastInProg === 0 && lastQueued === 0) {
        if (quietSince === null) quietSince = Date.now();
        if (Date.now() - quietSince >= quietPeriodMs) {
          return { drained: true, uploadsInProgress: 0, uploadsQueued: 0 };
        }
      } else {
        quietSince = null;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return {
      drained: lastInProg === 0 && lastQueued === 0,
      uploadsInProgress: lastInProg,
      uploadsQueued: lastQueued,
    };
  }

  async unmount(options?: { force?: boolean; maxWaitDirtyMs?: number }): Promise<void> {
    this.deliberateStop = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const maxWait = options?.maxWaitDirtyMs ?? 12_000;
    if (!options?.force && maxWait > 0 && this.rcPort > 0) {
      const drain = await this.waitForWriteBackDrain(maxWait, 2000);
      if (!drain.drained) {
        throw new Error(
          `Cannot unmount cleanly yet: ${drain.uploadsInProgress} upload(s) active and ${drain.uploadsQueued} queued.`
        );
      }
    }

    if (this.rcPort > 0) {
      await this.rcCall("core/quit", { exitCode: 0 }).catch(() => undefined);
    }

    const child = this.proc;
    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
          resolve();
        }, 4000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    } else if (this.mountPid) {
      try {
        process.kill(this.mountPid, "SIGTERM");
      } catch {
        // ignore already exited
      }
    }

    if (this.lastLaunchOpts?.stateDir) {
      this.clearPidMetadata(this.lastLaunchOpts.stateDir);
    }
    this.proc = null;
    this.mountPid = null;
    this.rcPort = 0;
    this.mountedSince = null;
  }

  private rcCall<T = Record<string, unknown>>(command: string, body: Record<string, unknown> = {}): Promise<T> {
    if (this.rcPort <= 0) {
      return Promise.reject(new Error("rclone --rc port unavailable."));
    }
    const payload = JSON.stringify(body);
    const auth = Buffer.from(`${this.rcUser}:${this.rcPass}`, "utf8").toString("base64");
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: this.rcPort,
          path: `/${command.replace(/^\/+/, "")}`,
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
          },
          timeout: 4000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const raw = Buffer.concat(chunks).toString("utf8");
            if ((res.statusCode || 500) >= 400) {
              reject(new Error(`rclone rc ${command} HTTP ${res.statusCode}: ${raw}`));
              return;
            }
            try {
              resolve((raw ? JSON.parse(raw) : {}) as T);
            } catch {
              resolve({} as T);
            }
          });
        }
      );
      req.on("error", reject);
      req.on("timeout", () => {
        req.destroy(new Error(`rclone rc ${command} timeout`));
      });
      req.write(payload);
      req.end();
    });
  }
}
