import { app, safeStorage } from "electron";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

export interface SyncRule {
  id: string;
  localPath: string;
  remotePath: string;
  mode: "upload-only" | "download-only" | "two-way";
  realtime: boolean;
  intervalMinutes: number;
  lastSyncAt?: string | null;
}

export interface DesktopConfig {
  serverUrl: string;
  encryptedTokenB64?: string;
  downloadDir: string;
  minimizeToTray: boolean;
  launchAtStartup: boolean;
  preferredDriveLetter: string;
  updateChannel: "stable" | "beta";
  autoCheckUpdates: boolean;
  syncRules: SyncRule[];
}

export interface DesktopLogEntry {
  timestamp: string;
  level: "info" | "warn" | "error";
  subsystem: string;
  message: string;
}

let cachedConfig: DesktopConfig | null = null;
let cachedPlainToken: string | null = null;
let writeQueue: Promise<void> = Promise.resolve();
const runtimeRingLogs: DesktopLogEntry[] = [];

function redactLogText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/dbk_(muse|agent)_[A-Za-z0-9_-]+/g, "dbk_$1_[REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]");
}

export function logDesktopEvent(
  level: DesktopLogEntry["level"],
  subsystem: string,
  message: string
): void {
  const safeMsg = redactLogText(message);
  const entry: DesktopLogEntry = {
    timestamp: new Date().toISOString(),
    level,
    subsystem,
    message: safeMsg,
  };
  runtimeRingLogs.push(entry);
  if (runtimeRingLogs.length > 300) {
    runtimeRingLogs.shift();
  }
  try {
    const dir = app.getPath("userData");
    const logPath = path.join(dir, "desktop_runtime.log");
    void fsp
      .appendFile(logPath, `${entry.timestamp} [${level.toUpperCase()}] [${subsystem}] ${safeMsg}\n`, "utf-8")
      .catch(() => {});
  } catch {
    // Ignore before app ready
  }
}

export function getRecentDesktopLogs(): DesktopLogEntry[] {
  return [...runtimeRingLogs];
}

function getConfigPath(): string {
  const dir = app.getPath("userData");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, "drivebank_desktop_config.json");
}

export function loadDesktopConfig(): DesktopConfig {
  if (cachedConfig) {
    return { ...cachedConfig, syncRules: [...cachedConfig.syncRules] };
  }
  const cfgPath = getConfigPath();
  // Zero hardcoded personal infrastructure defaults — onboarding prompts for server URL
  const defaults: DesktopConfig = {
    serverUrl: "",
    downloadDir: app.getPath("downloads"),
    minimizeToTray: true,
    launchAtStartup: false,
    preferredDriveLetter: "Z",
    updateChannel: "stable",
    autoCheckUpdates: true,
    syncRules: [],
  };
  if (!fs.existsSync(cfgPath)) {
    cachedConfig = defaults;
    return { ...defaults };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf-8")) as Partial<DesktopConfig>;
    cachedConfig = {
      ...defaults,
      ...parsed,
      updateChannel: parsed.updateChannel === "beta" ? "beta" : "stable",
      autoCheckUpdates: typeof parsed.autoCheckUpdates === "boolean" ? parsed.autoCheckUpdates : true,
      syncRules: Array.isArray(parsed.syncRules) ? parsed.syncRules : [],
    };
    return { ...cachedConfig, syncRules: [...cachedConfig.syncRules] };
  } catch (err) {
    logDesktopEvent("warn", "vault", `Recovered corrupted desktop config: ${String(err)}`);
    cachedConfig = defaults;
    return { ...defaults };
  }
}

export function saveDesktopConfig(cfg: DesktopConfig): void {
  const prevJson = cachedConfig ? JSON.stringify(cachedConfig) : "";
  const nextJson = JSON.stringify(cfg, null, 2);
  if (cachedConfig && prevJson === JSON.stringify(cfg)) {
    return;
  }
  cachedConfig = { ...cfg, syncRules: [...cfg.syncRules] };
  const targetPath = getConfigPath();
  const tmpPath = `${targetPath}.tmp`;
  writeQueue = writeQueue
    .then(async () => {
      await fsp.writeFile(tmpPath, nextJson, { encoding: "utf-8", mode: 0o600 });
      await fsp.rename(tmpPath, targetPath);
    })
    .catch((err) => {
      logDesktopEvent("error", "vault", `Async config persist failed: ${String(err)}`);
    });
}

export async function flushDesktopConfig(): Promise<void> {
  await writeQueue;
}

export function storeDpapiToken(rawToken: string): boolean {
  if (cachedPlainToken !== null && cachedPlainToken === rawToken) {
    return false;
  }
  const currentExisting = readDpapiToken();
  if (currentExisting === rawToken) {
    cachedPlainToken = rawToken;
    return false;
  }

  const cfg = loadDesktopConfig();
  if (!rawToken) {
    cachedPlainToken = "";
    delete cfg.encryptedTokenB64;
    saveDesktopConfig(cfg);
    return true;
  }
  if (safeStorage.isEncryptionAvailable()) {
    const encrypted = safeStorage.encryptString(rawToken);
    cfg.encryptedTokenB64 = encrypted.toString("base64");
    cachedPlainToken = rawToken;
    saveDesktopConfig(cfg);
    return true;
  }
  throw new Error("Windows DPAPI credential protection is unavailable in this session.");
}

export function readDpapiToken(): string {
  if (cachedPlainToken !== null) {
    return cachedPlainToken;
  }
  const cfg = loadDesktopConfig();
  if (!cfg.encryptedTokenB64) {
    cachedPlainToken = "";
    return "";
  }
  if (!safeStorage.isEncryptionAvailable()) {
    return "";
  }
  try {
    const buf = Buffer.from(cfg.encryptedTokenB64, "base64");
    cachedPlainToken = safeStorage.decryptString(buf);
    return cachedPlainToken;
  } catch (err) {
    logDesktopEvent("warn", "vault", `DPAPI token decryption failed: ${String(err)}`);
    cachedPlainToken = "";
    return "";
  }
}
