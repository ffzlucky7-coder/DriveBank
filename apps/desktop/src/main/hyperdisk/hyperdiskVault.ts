import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { HyperDiskAppEntryDTO, HyperDiskInstallTaskDTO, HyperDiskSettingsDTO } from "@drivebank/shared";

export interface HyperDiskCredentialRecord {
  token: string;
  credentialId: string;
  credentialPrefix: string;
  expiresAt: string;
  authorizedVirtualPath: string;
  serverUrl: string;
  deviceId: string;
  deviceName: string;
}

export interface PersistedHyperDiskState {
  settings: HyperDiskSettingsDTO;
  encryptedCredentialB64?: string;
  credentialMeta?: Omit<HyperDiskCredentialRecord, "token">;
  apps: HyperDiskAppEntryDTO[];
  installTasks: HyperDiskInstallTaskDTO[];
  manifestHashes: Record<string, string>;
}

const DEFAULT_DEVICE_ID_BYTES = 12;

export function getHyperDiskStateDir(customRoot?: string): string {
  if (customRoot) return customRoot;
  const localAppData = process.env.LOCALAPPDATA || process.env.APPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, "DriveBank", "HyperDisk");
}

export function defaultHyperDiskSettings(defaultCacheDir: string): HyperDiskSettingsDTO {
  return {
    enabled: false,
    driveLetter: "H:",
    volumeLabel: "HyperDisk X",
    mountAtStartup: false,
    autoReconnect: true,
    cacheDir: defaultCacheDir,
    cacheLimitPreset: "20gb",
    customCacheLimitBytes: 20 * 1024 * 1024 * 1024,
    safetyOverrunMarginPercent: 10,
    adaptiveProfile: "balanced",
    bandwidthTargetMbps: 50,
    prefetchBudgetPercent: 35,
    prefetchMaxMbps: 0,
    predictiveStreamingEnabled: true,
    experimentalCloudDirectEnabled: false,
    authorizedVirtualPath: "/DriveBank/HyperDisk",
    deviceId: `win-${crypto.randomBytes(6).toString("hex")}`,
    deviceName: os.hostname() || "Windows Workstation",
  };
}

function tryElectronSafeStorage(): {
  isEncryptionAvailable: () => boolean;
  encryptString: (plain: string) => Buffer;
  decryptString: (buf: Buffer) => string;
} | null {
  try {
    // Dynamic require allows standalone Windows Node test harnesses to run outside Electron main.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electronMod = require("electron") as { safeStorage?: { isEncryptionAvailable: () => boolean; encryptString: (s: string) => Buffer; decryptString: (b: Buffer) => string } };
    if (electronMod && electronMod.safeStorage && electronMod.safeStorage.isEncryptionAvailable()) {
      return electronMod.safeStorage;
    }
  } catch {
    // Outside Electron main process
  }
  return null;
}

export class HyperDiskStateStore {
  readonly stateDir: string;
  readonly statePath: string;

  constructor(stateDir?: string, defaultCacheDir?: string) {
    this.stateDir = getHyperDiskStateDir(stateDir);
    this.statePath = path.join(this.stateDir, "hyperdisk-state.json");
    this.ensureDefaultCacheDir = defaultCacheDir || path.join(this.stateDir, "Cache");
  }

  private readonly ensureDefaultCacheDir: string;

  load(): PersistedHyperDiskState {
    fs.mkdirSync(this.stateDir, { recursive: true });
    if (!fs.existsSync(this.statePath)) {
      const initial: PersistedHyperDiskState = {
        settings: defaultHyperDiskSettings(this.ensureDefaultCacheDir),
        apps: [],
        installTasks: [],
        manifestHashes: {},
      };
      this.save(initial);
      return initial;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, "utf8")) as Partial<PersistedHyperDiskState>;
      const base = defaultHyperDiskSettings(this.ensureDefaultCacheDir);
      const settings: HyperDiskSettingsDTO = {
        ...base,
        ...(raw.settings || {}),
        deviceId:
          raw.settings?.deviceId && raw.settings.deviceId.trim().length >= 4
            ? raw.settings.deviceId.trim()
            : `win-${crypto.randomBytes(DEFAULT_DEVICE_ID_BYTES / 2).toString("hex")}`,
      };
      return {
        settings,
        encryptedCredentialB64: raw.encryptedCredentialB64,
        credentialMeta: raw.credentialMeta,
        apps: Array.isArray(raw.apps) ? raw.apps : [],
        installTasks: Array.isArray(raw.installTasks) ? raw.installTasks : [],
        manifestHashes: raw.manifestHashes && typeof raw.manifestHashes === "object" ? raw.manifestHashes : {},
      };
    } catch {
      const recovered: PersistedHyperDiskState = {
        settings: defaultHyperDiskSettings(this.ensureDefaultCacheDir),
        apps: [],
        installTasks: [],
        manifestHashes: {},
      };
      return recovered;
    }
  }

  save(state: PersistedHyperDiskState): void {
    fs.mkdirSync(this.stateDir, { recursive: true });
    const tmp = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, this.statePath);
  }

  encryptSecret(plain: string): string {
    const ss = tryElectronSafeStorage();
    if (ss) {
      return `dpapi:${ss.encryptString(plain).toString("base64")}`;
    }
    // Machine-bound fallback ONLY when running outside Electron safeStorage (e.g. CLI test harness).
    const key = crypto
      .createHash("sha256")
      .update(`${os.hostname()}::${os.userInfo().username}::drivebank-hyperdisk`)
      .digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `gcm:${Buffer.concat([iv, tag, ct]).toString("base64")}`;
  }

  decryptSecret(encoded?: string): string | null {
    if (!encoded) return null;
    try {
      if (encoded.startsWith("dpapi:")) {
        const ss = tryElectronSafeStorage();
        if (!ss) return null;
        return ss.decryptString(Buffer.from(encoded.slice(6), "base64"));
      }
      if (encoded.startsWith("gcm:")) {
        const raw = Buffer.from(encoded.slice(4), "base64");
        const iv = raw.subarray(0, 12);
        const tag = raw.subarray(12, 28);
        const ct = raw.subarray(28);
        const key = crypto
          .createHash("sha256")
          .update(`${os.hostname()}::${os.userInfo().username}::drivebank-hyperdisk`)
          .digest();
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
      }
      // Legacy bare base64 safeStorage buffer
      const ss = tryElectronSafeStorage();
      if (ss) return ss.decryptString(Buffer.from(encoded, "base64"));
    } catch {
      return null;
    }
    return null;
  }

  saveCredential(state: PersistedHyperDiskState, record: HyperDiskCredentialRecord): PersistedHyperDiskState {
    const next: PersistedHyperDiskState = {
      ...state,
      encryptedCredentialB64: this.encryptSecret(record.token),
      credentialMeta: {
        credentialId: record.credentialId,
        credentialPrefix: record.credentialPrefix,
        expiresAt: record.expiresAt,
        authorizedVirtualPath: record.authorizedVirtualPath,
        serverUrl: record.serverUrl,
        deviceId: record.deviceId,
        deviceName: record.deviceName,
      },
    };
    this.save(next);
    return next;
  }

  readCredentialToken(state: PersistedHyperDiskState): string | null {
    return this.decryptSecret(state.encryptedCredentialB64);
  }

  clearCredential(state: PersistedHyperDiskState): PersistedHyperDiskState {
    const next: PersistedHyperDiskState = {
      ...state,
      encryptedCredentialB64: undefined,
      credentialMeta: undefined,
    };
    this.save(next);
    return next;
  }
}
