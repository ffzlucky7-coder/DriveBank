import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  shell,
  Tray,
} from "electron";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  flushDesktopConfig,
  getRecentDesktopLogs,
  loadDesktopConfig,
  logDesktopEvent,
  readDpapiToken,
  saveDesktopConfig,
  storeDpapiToken,
  type SyncRule,
} from "./vault";
import { DesktopTransferManager } from "./transferEngine";
import { DesktopFolderSyncEngine } from "./folderSync";
import { WindowsVirtualDriveBridge } from "./virtualDrive";
import { registerHyperDiskIpc } from "./hyperdisk/ipc";
import {
  checkVerifiedDesktopUpdates,
  downloadAndVerifyUpdateInstaller,
  isPortableBuild,
  type UpdateCheckResult,
  type UpdateDownloadProgress,
} from "./updater";

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let readyUpdateInstallerPath: string | null = null;
let periodicUpdateTimer: NodeJS.Timeout | null = null;
const isHeadlessSmoke = process.argv.includes("--smoke-test");
const processBootTime = Date.now();

if (process.platform === "win32") {
  app.setAppUserModelId("org.drivebank.desktop");
}

process.on("uncaughtException", (err) => {
  logDesktopEvent("error", "process", `Uncaught exception intercepted: ${err.stack || err.message}`);
});
process.on("unhandledRejection", (reason) => {
  logDesktopEvent("error", "process", `Unhandled rejection intercepted: ${String(reason)}`);
});

const getCreds = () => ({
  serverUrl: loadDesktopConfig().serverUrl,
  token: readDpapiToken(),
});

const transferManager = new DesktopTransferManager(getCreds);
const syncEngine = new DesktopFolderSyncEngine(getCreds, transferManager);
const virtualDrive = new WindowsVirtualDriveBridge(getCreds, transferManager);

async function buildDesktopStateSnapshot() {
  const cfg = loadDesktopConfig();
  const driveStatus = await virtualDrive.getStatus(cfg.preferredDriveLetter);
  return {
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    isPortable: isPortableBuild(),
    config: {
      serverUrl: cfg.serverUrl,
      downloadDir: cfg.downloadDir,
      minimizeToTray: cfg.minimizeToTray,
      launchAtStartup: cfg.launchAtStartup,
      preferredDriveLetter: cfg.preferredDriveLetter,
      updateChannel: cfg.updateChannel,
      autoCheckUpdates: cfg.autoCheckUpdates,
      syncRules: cfg.syncRules,
    },
    hasDpapiToken: Boolean(readDpapiToken()),
    transfers: transferManager.listTasks(),
    virtualDrive: driveStatus,
  };
}

const hyperDiskEngine = registerHyperDiskIpc({
  getMainWindow: () => BrowserWindow.getAllWindows()[0] ?? null,
  logEvent: (msg) => logDesktopEvent("info", "hyperdisk", msg),
  getServerSession: () => ({ serverUrl: loadDesktopConfig().serverUrl, token: readDpapiToken() }),
});

let pushDebounce: NodeJS.Timeout | null = null;
function pushNativeStateToRenderer(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (pushDebounce) return;
  pushDebounce = setTimeout(() => {
    pushDebounce = null;
    void buildDesktopStateSnapshot()
      .then((snap) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("desktop:state-updated", snap);
        }
      })
      .catch(() => {});
  }, 150);
}

function emitUpdateProgress(progress: UpdateDownloadProgress): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("desktop:update-progress", progress);
  }
}

function launchVerifiedInstallerAndQuit(installerPath: string): void {
  if (!fs.existsSync(installerPath)) {
    throw new Error("Verified installer binary is no longer present on disk.");
  }
  logDesktopEvent("info", "updater", `Launching verified installer: ${path.basename(installerPath)}`);
  isQuitting = true;
  const child = spawn(installerPath, [], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  setTimeout(() => app.quit(), 350);
}

transferManager.setStateListener(pushNativeStateToRenderer);
virtualDrive.setStateListener(pushNativeStateToRenderer);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      const deepLink = argv.find((a) => a.startsWith("drivebank://"));
      if (deepLink) {
        mainWindow.webContents.send("desktop:deep-link", deepLink);
      }
    }
  });
}

if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient("drivebank", process.execPath, [path.resolve(process.argv[1])]);
} else {
  app.setAsDefaultProtocolClient("drivebank");
}

function getAssetPath(filename: string): string {
  const candidates = [
    path.join(__dirname, "../assets", filename),
    path.join(process.resourcesPath, "app.asar.unpacked/assets", filename),
    path.join(process.resourcesPath, "assets", filename),
    path.join(app.getAppPath(), "assets", filename),
  ];
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

async function runBackgroundUpdateCheck(): Promise<void> {
  const cfg = loadDesktopConfig();
  if (!cfg.autoCheckUpdates) return;
  try {
    const res = await checkVerifiedDesktopUpdates(
      cfg.serverUrl,
      app.getVersion(),
      cfg.updateChannel
    );
    if (res.updateAvailable && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("desktop:update-available", res);
    }
  } catch (err) {
    logDesktopEvent("info", "updater", `Background update check skipped: ${String(err)}`);
  }
}

function createTray(): void {
  const iconPath = getAssetPath("tray.png");
  const img = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip("DriveBank V3 — All your drives. One intelligent workspace.");
  const menu = Menu.buildFromTemplate([
    {
      label: "Open DriveBank Workspace",
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    {
      label: "Mount DriveBank (Z:)",
      click: () => {
        const cfg = loadDesktopConfig();
        void virtualDrive.mountDrive(cfg.preferredDriveLetter).catch(() => {});
      },
    },
    {
      label: "Resume Pending Transfers",
      click: () => transferManager.resumeAll(),
    },
    {
      label: "Check for Updates…",
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
        const cfg = loadDesktopConfig();
        void checkVerifiedDesktopUpdates(cfg.serverUrl, app.getVersion(), cfg.updateChannel)
          .then((res) => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("desktop:update-available", res);
            }
          })
          .catch(() => {});
      },
    },
    { type: "separator" },
    {
      label: "Quit DriveBank",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on("double-click", () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
}

function createMainWindow(): void {
  const isWin = process.platform === "win32";
  const isDark = nativeTheme.shouldUseDarkColors;
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    show: !isHeadlessSmoke,
    title: "DriveBank",
    icon: getAssetPath("icon.ico"),
    backgroundColor: isDark ? "#03060E" : "#EEF2F9",
    ...(isWin
      ? {
          titleBarStyle: "hidden",
          titleBarOverlay: {
            color: "#00000000",
            symbolColor: isDark ? "#FFFFFF" : "#000000",
            height: 54,
          },
        }
      : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    logDesktopEvent(
      "error",
      "renderer",
      `Render process exited (${details.reason}, exitCode=${details.exitCode}); recovering UI.`
    );
    if (!isQuitting && mainWindow && !mainWindow.isDestroyed()) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.reload();
        }
      }, 600);
    }
  });

  mainWindow.on("close", (e) => {
    const cfg = loadDesktopConfig();
    if (!isQuitting && cfg.minimizeToTray && !isHeadlessSmoke) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });

  const rendererIndex = path.join(__dirname, "../dist-renderer/index.html");
  void mainWindow.loadFile(rendererIndex);

  if (isHeadlessSmoke) {
    mainWindow.webContents.once("did-finish-load", () => {
      console.log("DRIVEBANK_DESKTOP_V3_SMOKE_OK");
      isQuitting = true;
      setTimeout(() => app.quit(), 450);
    });
  } else {
    mainWindow.webContents.once("did-finish-load", () => {
      setTimeout(() => void runBackgroundUpdateCheck(), 4500);
    });
  }
}

function registerValidatedIpcHandlers(): void {
  ipcMain.handle("desktop:get-state", async () => {
    return buildDesktopStateSnapshot();
  });

  ipcMain.handle("desktop:set-theme", (_ev, darkRaw: unknown) => {
    const dark = Boolean(darkRaw);
    if (mainWindow && !mainWindow.isDestroyed() && process.platform === "win32") {
      try {
        mainWindow.setTitleBarOverlay({
          color: "#00000000",
          symbolColor: dark ? "#FFFFFF" : "#000000",
          height: 44,
        });
      } catch {
        // Ignore on unsupported OS builds
      }
    }
    return { ok: true };
  });

  ipcMain.handle("desktop:notify", (_ev, raw: unknown) => {
    if (!raw || typeof raw !== "object") return { ok: false };
    const { title, body } = raw as { title?: string; body?: string };
    if (Notification.isSupported() && title) {
      const notif = new Notification({
        title: String(title).slice(0, 120),
        body: String(body || "").slice(0, 280),
        silent: true, // DriveBank plays its own polyphonic crystal chime when enabled
        icon: getAssetPath("icon-256.png"),
      });
      notif.on("click", () => {
        mainWindow?.show();
        mainWindow?.focus();
      });
      notif.show();
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle("desktop:save-session", (_ev, raw: unknown) => {
    if (!raw || typeof raw !== "object") throw new Error("Invalid session payload");
    const { serverUrl, token } = raw as { serverUrl?: string; token?: string };
    const cfg = loadDesktopConfig();
    let changed = false;
    if (
      typeof serverUrl === "string" &&
      (serverUrl === "" ||
        serverUrl.startsWith("https://") ||
        serverUrl.startsWith("http://127.0.0.1") ||
        serverUrl.startsWith("http://localhost"))
    ) {
      const cleanUrl = serverUrl.replace(/\/+$/, "");
      if (cfg.serverUrl !== cleanUrl) {
        cfg.serverUrl = cleanUrl;
        saveDesktopConfig(cfg);
        changed = true;
      }
    }
    if (typeof token === "string") {
      const tokenChanged = storeDpapiToken(token);
      if (tokenChanged && token) {
        transferManager.resumeAll();
        changed = true;
      }
    }
    if (changed) pushNativeStateToRenderer();
    return { ok: true, changed };
  });

  ipcMain.handle("desktop:read-token", () => {
    return { token: readDpapiToken(), serverUrl: loadDesktopConfig().serverUrl };
  });

  ipcMain.handle("desktop:update-preferences", (_ev, raw: unknown) => {
    if (!raw || typeof raw !== "object") throw new Error("Invalid preferences");
    const patch = raw as Partial<{
      minimizeToTray: boolean;
      launchAtStartup: boolean;
      preferredDriveLetter: string;
      updateChannel: "stable" | "beta";
      autoCheckUpdates: boolean;
    }>;
    const cfg = loadDesktopConfig();
    if (typeof patch.minimizeToTray === "boolean") cfg.minimizeToTray = patch.minimizeToTray;
    if (typeof patch.launchAtStartup === "boolean") {
      cfg.launchAtStartup = patch.launchAtStartup;
      app.setLoginItemSettings({ openAtLogin: patch.launchAtStartup });
    }
    if (typeof patch.preferredDriveLetter === "string") {
      cfg.preferredDriveLetter = patch.preferredDriveLetter.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 1) || "Z";
    }
    if (patch.updateChannel === "stable" || patch.updateChannel === "beta") {
      cfg.updateChannel = patch.updateChannel;
    }
    if (typeof patch.autoCheckUpdates === "boolean") {
      cfg.autoCheckUpdates = patch.autoCheckUpdates;
    }
    saveDesktopConfig(cfg);
    pushNativeStateToRenderer();
    return cfg;
  });

  ipcMain.handle("desktop:pick-download-dir", async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, { properties: ["openDirectory", "createDirectory"] });
    if (res.canceled || !res.filePaths[0]) return null;
    const cfg = loadDesktopConfig();
    cfg.downloadDir = res.filePaths[0];
    saveDesktopConfig(cfg);
    pushNativeStateToRenderer();
    return cfg.downloadDir;
  });

  ipcMain.handle("desktop:pick-and-upload-files", async (_ev, rawFolder: unknown) => {
    if (!mainWindow) return [];
    const remoteFolder = typeof rawFolder === "string" && rawFolder.startsWith("/DriveBank") ? rawFolder : "/DriveBank";
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ["openFile", "multiSelections"],
      title: "Select Files to Stream to DriveBank",
    });
    if (res.canceled) return [];
    const out = [];
    for (const fp of res.filePaths) {
      out.push(await transferManager.enqueueUpload(fp, remoteFolder));
    }
    return out;
  });

  ipcMain.handle("desktop:download-file", (_ev, raw: unknown) => {
    if (!raw || typeof raw !== "object") throw new Error("Invalid download payload");
    const { fileId, filename, totalBytes } = raw as { fileId: string; filename: string; totalBytes: number };
    const cfg = loadDesktopConfig();
    return transferManager.enqueueDownload(fileId, filename, Number(totalBytes || 0), cfg.downloadDir);
  });

  ipcMain.handle("desktop:transfer-action", async (_ev, raw: unknown) => {
    if (!raw || typeof raw !== "object") throw new Error("Invalid transfer action");
    const { taskId, action } = raw as { taskId: string; action: "pause" | "resume" | "cancel" };
    if (action === "pause") return transferManager.pauseTask(taskId);
    if (action === "resume") return transferManager.resumeTask(taskId);
    if (action === "cancel") return transferManager.cancelTask(taskId);
    return null;
  });

  ipcMain.handle("desktop:cancel-matching-transfer", async (_ev, raw: unknown) => {
    if (!raw || typeof raw !== "object") return [];
    const { serverJobId, filename, remoteFileId } = raw as {
      serverJobId?: string;
      filename?: string;
      remoteFileId?: string;
    };
    return transferManager.cancelMatchingTransfer({ serverJobId, filename, remoteFileId });
  });

  ipcMain.handle("desktop:add-sync-rule", async (_ev, raw: unknown) => {
    if (!mainWindow || !raw || typeof raw !== "object") return null;
    const { remotePath, mode, realtime } = raw as {
      remotePath?: string;
      mode?: SyncRule["mode"];
      realtime?: boolean;
    };
    const picked = await dialog.showOpenDialog(mainWindow, {
      properties: ["openDirectory", "createDirectory"],
      title: "Select Local Windows Folder to Synchronize",
    });
    if (picked.canceled || !picked.filePaths[0]) return null;
    const cfg = loadDesktopConfig();
    const rule: SyncRule = {
      id: crypto.randomUUID(),
      localPath: picked.filePaths[0],
      remotePath:
        typeof remotePath === "string" && remotePath.startsWith("/DriveBank")
          ? remotePath
          : "/DriveBank/Projects/Studio-Sync",
      mode: mode && ["upload-only", "download-only", "two-way"].includes(mode) ? mode : "two-way",
      realtime: Boolean(realtime),
      intervalMinutes: 15,
    };
    cfg.syncRules.push(rule);
    saveDesktopConfig(cfg);
    syncEngine.configureWatchers(cfg.syncRules);
    pushNativeStateToRenderer();
    return rule;
  });

  ipcMain.handle("desktop:remove-sync-rule", (_ev, ruleIdRaw: unknown) => {
    const ruleId = String(ruleIdRaw || "");
    const cfg = loadDesktopConfig();
    cfg.syncRules = cfg.syncRules.filter((r) => r.id !== ruleId);
    saveDesktopConfig(cfg);
    syncEngine.configureWatchers(cfg.syncRules);
    pushNativeStateToRenderer();
    return { ok: true };
  });

  ipcMain.handle("desktop:run-sync-rule", async (_ev, raw: unknown) => {
    if (!raw || typeof raw !== "object") throw new Error("Invalid sync request");
    const { ruleId, dryRun } = raw as { ruleId: string; dryRun?: boolean };
    const cfg = loadDesktopConfig();
    const rule = cfg.syncRules.find((r) => r.id === ruleId);
    if (!rule) throw new Error("Sync rule not found");
    const out = await syncEngine.runSyncRule(rule, Boolean(dryRun));
    if (!dryRun) {
      rule.lastSyncAt = new Date().toISOString();
      saveDesktopConfig(cfg);
      pushNativeStateToRenderer();
    }
    return out;
  });

  ipcMain.handle("desktop:mount-drive", async (_ev, letterRaw: unknown) => {
    const letter = typeof letterRaw === "string" ? letterRaw : loadDesktopConfig().preferredDriveLetter;
    return virtualDrive.mountDrive(letter);
  });

  ipcMain.handle("desktop:unmount-drive", async (_ev, letterRaw: unknown) => {
    const letter = typeof letterRaw === "string" ? letterRaw : loadDesktopConfig().preferredDriveLetter;
    return virtualDrive.unmountDrive(letter);
  });

  ipcMain.handle("desktop:open-drive-explorer", async () => {
    const cfg = loadDesktopConfig();
    const st = await virtualDrive.refreshStatusAsync(cfg.preferredDriveLetter);
    if (st.mounted && st.localBridgeUrl) {
      await shell.openPath(st.localBridgeUrl);
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle("desktop:check-updates", async (_ev, channelRaw: unknown) => {
    const cfg = loadDesktopConfig();
    const ch = channelRaw === "beta" ? "beta" : cfg.updateChannel;
    return checkVerifiedDesktopUpdates(cfg.serverUrl, app.getVersion(), ch);
  });

  ipcMain.handle("desktop:download-install-update", async (_ev, infoRaw: unknown) => {
    if (!infoRaw || typeof infoRaw !== "object") {
      throw new Error("Invalid update descriptor");
    }
    const info = infoRaw as UpdateCheckResult;
    try {
      const verifiedPath = await downloadAndVerifyUpdateInstaller(info, emitUpdateProgress);
      readyUpdateInstallerPath = verifiedPath;
      if (transferManager.hasActiveTasks()) {
        emitUpdateProgress({
          phase: "deferred_active_transfers",
          downloadedBytes: info.installerSizeBytes || 0,
          totalBytes: info.installerSizeBytes || 0,
          percent: 100,
          speedBps: 0,
          message: "Installer verified. Waiting for active transfers to finish before restarting.",
        });
        return { status: "deferred_active_transfers" };
      }
      emitUpdateProgress({
        phase: "ready_to_install",
        downloadedBytes: info.installerSizeBytes || 0,
        totalBytes: info.installerSizeBytes || 0,
        percent: 100,
        speedBps: 0,
        message: "Verified Ed25519 + SHA-256 package ready to install.",
      });
      return { status: "ready_to_install" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logDesktopEvent("error", "updater", msg);
      emitUpdateProgress({
        phase: "error",
        downloadedBytes: 0,
        totalBytes: info.installerSizeBytes || 0,
        percent: 0,
        speedBps: 0,
        message: msg,
      });
      return { status: "error", message: msg };
    }
  });

  ipcMain.handle("desktop:install-ready-update", async () => {
    if (!readyUpdateInstallerPath) {
      throw new Error("No verified update installer is staged.");
    }
    launchVerifiedInstallerAndQuit(readyUpdateInstallerPath);
    return { status: "launching" };
  });

  ipcMain.handle("desktop:get-diagnostics", async () => {
    const mem = process.memoryUsage();
    const cfg = loadDesktopConfig();
    const drive = await virtualDrive.refreshStatusAsync(cfg.preferredDriveLetter);
    return {
      generatedAt: new Date().toISOString(),
      desktopVersion: app.getVersion(),
      isPortable: isPortableBuild(),
      electronVersion: process.versions.electron,
      chromeVersion: process.versions.chrome,
      nodeVersion: process.versions.node,
      osRelease: os.release(),
      arch: process.arch,
      uptimeSeconds: Math.round((Date.now() - processBootTime) / 1000),
      memory: {
        rssMb: Math.round((mem.rss / (1024 * 1024)) * 100) / 100,
        heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 100) / 100,
        externalMb: Math.round((mem.external / (1024 * 1024)) * 100) / 100,
      },
      virtualDrive: drive,
      localTransferQueueCount: transferManager.listTasks().length,
      recentRuntimeLogs: getRecentDesktopLogs(),
    };
  });
}

app.whenReady().then(() => {
  logDesktopEvent("info", "boot", `DriveBank Desktop v${app.getVersion()} starting`);
  registerValidatedIpcHandlers();
  if (!isHeadlessSmoke) {
    createTray();
    periodicUpdateTimer = setInterval(() => {
      void runBackgroundUpdateCheck();
    }, 6 * 60 * 60 * 1000);
  }
  const cfg = loadDesktopConfig();
  if (!isHeadlessSmoke) {
    virtualDrive.startBackgroundHealthMonitor(() => loadDesktopConfig().preferredDriveLetter);
  }
  syncEngine.configureWatchers(cfg.syncRules);
  transferManager.resumeAll();
  createMainWindow();
});

app.on("child-process-gone", (_ev, details) => {
  logDesktopEvent("warn", "gpu_or_utility", `Child process ${details.type} exited (${details.reason})`);
});

app.on("before-quit", () => {
  isQuitting = true;
  if (periodicUpdateTimer) {
    clearInterval(periodicUpdateTimer);
    periodicUpdateTimer = null;
  }
  void flushDesktopConfig();
  void virtualDrive.shutdown();
  void hyperDiskEngine.shutdown();
});

app.on("window-all-closed", () => {
  if (isHeadlessSmoke || process.platform !== "darwin") {
    app.quit();
  }
});
