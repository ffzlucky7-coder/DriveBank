import { app, BrowserWindow, dialog, ipcMain, powerMonitor, shell } from "electron";
import fs from "node:fs";
import type { HyperDiskExecutionMode, HyperDiskSettingsDTO } from "@drivebank/shared";
import { HyperDiskEngine } from "./HyperDiskEngine";
import { InstallRequest } from "./hyperInstall";

export function registerHyperDiskIpc(options: {
  getMainWindow: () => BrowserWindow | null;
  logEvent: (msg: string) => void;
  getServerSession: () => { serverUrl: string; token: string | null };
}): HyperDiskEngine {
  const engine = new HyperDiskEngine();

  engine.onSnapshotChanged((snap) => {
    const win = options.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("desktop:hyperdisk:state", snap);
    }
  });

  ipcMain.handle("desktop:hyperdisk:snapshot", async () => engine.getSnapshot());

  ipcMain.handle("desktop:hyperdisk:provision", async (_ev, input?: { serverUrl?: string; token?: string }) => {
    const sess = options.getServerSession();
    const serverUrl = input?.serverUrl || sess.serverUrl;
    const token = input?.token || sess.token;
    if (!token) {
      throw new Error("Sign in to DriveBank before provisioning HyperDisk X credentials.");
    }
    const res = await engine.provisionCredentialFromSession(serverUrl, token);
    options.logEvent(`HyperDisk X credential provisioned (${res.credentialPrefix}) for ${res.authorizedVirtualPath}`);
    return res;
  });

  ipcMain.handle("desktop:hyperdisk:mount", async (_ev, input?: { serverUrl?: string; token?: string }) => {
    const sess = options.getServerSession();
    const mount = await engine.mountWithSession({
      serverUrl: input?.serverUrl || sess.serverUrl,
      token: input?.token || sess.token,
    });
    options.logEvent(`HyperDisk X mounted at ${mount.mountPath}`);
    return mount;
  });

  ipcMain.handle("desktop:hyperdisk:unmount", async (_ev, force?: boolean) => {
    const mount = await engine.unmount(Boolean(force));
    options.logEvent(`HyperDisk X unmounted from ${mount.mountPath}`);
    return mount;
  });

  ipcMain.handle("desktop:hyperdisk:updateSettings", async (_ev, patch: Partial<HyperDiskSettingsDTO>) => {
    const updated = engine.updateSettings(patch);
    options.logEvent(`Updated HyperDisk X settings (drive=${updated.driveLetter}, cache=${updated.cacheLimitPreset})`);
    return updated;
  });

  ipcMain.handle("desktop:hyperdisk:pickCacheFolder", async () => {
    const win = options.getMainWindow();
    const opts: Electron.OpenDialogOptions = {
      title: "Select NTFS Cache Directory for HyperDisk X",
      properties: ["openDirectory", "createDirectory"],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle("desktop:hyperdisk:pickInstallSource", async (_ev, kind: "installer" | "portable_folder") => {
    const win = options.getMainWindow();
    const opts: Electron.OpenDialogOptions = {
      title:
        kind === "portable_folder"
          ? "Select Portable Application or Asset Folder"
          : "Select Windows Installer (.exe / .msi)",
      properties: kind === "portable_folder" ? ["openDirectory"] : ["openFile"],
      filters:
        kind === "portable_folder"
          ? undefined
          : [{ name: "Windows Installers", extensions: ["exe", "msi"] }],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle("desktop:hyperdisk:installApp", async (_ev, req: InstallRequest) => {
    const appEntry = await engine.installApplication(req);
    options.logEvent(`HyperInstall completed for ${appEntry.name} -> ${appEntry.virtualPath}`);
    return appEntry;
  });

  ipcMain.handle("desktop:hyperdisk:prepareApp", async (_ev, appKey: string) => {
    const prog = await engine.prepareApplication(appKey);
    options.logEvent(`HyperDisk Prepare finished for ${appKey} (${prog.stage})`);
    return prog;
  });

  ipcMain.handle("desktop:hyperdisk:launchApp", async (_ev, appKey: string, args?: string[]) => {
    const rep = await engine.launchApplication(appKey, args);
    options.logEvent(`Launched HyperDisk app ${appKey} (PID ${rep.pid ?? "?"})`);
    return rep;
  });

  ipcMain.handle("desktop:hyperdisk:switchMode", async (_ev, appKey: string, mode: HyperDiskExecutionMode) => {
    const updated = await engine.switchAppExecutionMode(appKey, mode);
    options.logEvent(`Switched ${appKey} execution mode -> ${mode}`);
    return updated;
  });

  ipcMain.handle("desktop:hyperdisk:analyzeCompat", async (_ev, appKey: string) =>
    engine.analyzeCompatibilityForApp(appKey)
  );

  ipcMain.handle("desktop:hyperdisk:evictCache", async (_ev, targetBytes?: number) =>
    engine.evictCache(targetBytes)
  );

  ipcMain.handle("desktop:hyperdisk:reclaimSpace", async (_ev, appKey: string) =>
    engine.reclaimAppLocalSpace(appKey)
  );

  ipcMain.handle("desktop:hyperdisk:uninstallApp", async (_ev, appKey: string, deleteCloudCopy?: boolean) => {
    await engine.uninstallApp(appKey, Boolean(deleteCloudCopy));
    return { removed: true, appKey };
  });

  ipcMain.handle("desktop:hyperdisk:analyzeSpace", async () => engine.analyzeDiskSpace());

  ipcMain.handle("desktop:hyperdisk:openPath", async (_ev, subPath?: string) => {
    const target = subPath && fs.existsSync(subPath) ? subPath : engine.getMountRootPath();
    if (!target) return false;
    await shell.openPath(target);
    return true;
  });

  void app.whenReady().then(() => {
    powerMonitor.on("resume", () => {
      options.logEvent("System resumed from sleep; verifying HyperDisk X mount...");
      void engine.notifySystemResume();
    });
    void engine.initialize().catch((err) => {
      options.logEvent(`HyperDisk init warning: ${err instanceof Error ? err.message : String(err)}`);
    });
  });

  return engine;
}
