import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("drivebankDesktop", {
  isDesktop: true,
  getState: () => ipcRenderer.invoke("desktop:get-state"),
  setTheme: (dark: boolean) => ipcRenderer.invoke("desktop:set-theme", dark),
  showNotification: (payload: { title: string; body: string }) =>
    ipcRenderer.invoke("desktop:notify", payload),
  saveSession: (payload: { serverUrl?: string; token?: string }) =>
    ipcRenderer.invoke("desktop:save-session", payload),
  readToken: () => ipcRenderer.invoke("desktop:read-token"),
  updatePreferences: (patch: {
    minimizeToTray?: boolean;
    launchAtStartup?: boolean;
    preferredDriveLetter?: string;
    updateChannel?: "stable" | "beta";
    autoCheckUpdates?: boolean;
  }) => ipcRenderer.invoke("desktop:update-preferences", patch),
  pickDownloadDir: () => ipcRenderer.invoke("desktop:pick-download-dir"),
  pickAndUploadFiles: (remoteFolderPath: string) =>
    ipcRenderer.invoke("desktop:pick-and-upload-files", remoteFolderPath),
  downloadFileToDisk: (payload: { fileId: string; filename: string; totalBytes: number }) =>
    ipcRenderer.invoke("desktop:download-file", payload),
  transferAction: (payload: { taskId: string; action: "pause" | "resume" | "cancel" }) =>
    ipcRenderer.invoke("desktop:transfer-action", payload),
  cancelMatchingTransfer: (payload: { serverJobId?: string; filename?: string; remoteFileId?: string }) =>
    ipcRenderer.invoke("desktop:cancel-matching-transfer", payload),
  addSyncRule: (input: { remotePath: string; mode: string; realtime: boolean }) =>
    ipcRenderer.invoke("desktop:add-sync-rule", input),
  removeSyncRule: (ruleId: string) =>
    ipcRenderer.invoke("desktop:remove-sync-rule", ruleId),
  runSyncRule: (input: { ruleId: string; dryRun: boolean }) =>
    ipcRenderer.invoke("desktop:run-sync-rule", input),
  mountDrive: (letter: string) => ipcRenderer.invoke("desktop:mount-drive", letter),
  unmountDrive: (letter: string) => ipcRenderer.invoke("desktop:unmount-drive", letter),
  openDriveExplorer: () => ipcRenderer.invoke("desktop:open-drive-explorer"),
  checkUpdates: (channel?: "stable" | "beta") =>
    ipcRenderer.invoke("desktop:check-updates", channel),
  downloadAndInstallUpdate: (info: unknown) =>
    ipcRenderer.invoke("desktop:download-install-update", info),
  installReadyUpdate: () => ipcRenderer.invoke("desktop:install-ready-update"),
  getDiagnostics: () => ipcRenderer.invoke("desktop:get-diagnostics"),
  onStateUpdated: (cb: (state: unknown) => void) => {
    const listener = (_ev: unknown, state: unknown) => cb(state);
    ipcRenderer.on("desktop:state-updated", listener);
    return () => ipcRenderer.removeListener("desktop:state-updated", listener);
  },
  onUpdateProgress: (cb: (progress: unknown) => void) => {
    const listener = (_ev: unknown, progress: unknown) => cb(progress);
    ipcRenderer.on("desktop:update-progress", listener);
    return () => ipcRenderer.removeListener("desktop:update-progress", listener);
  },
  onUpdateAvailable: (cb: (info: unknown) => void) => {
    const listener = (_ev: unknown, info: unknown) => cb(info);
    ipcRenderer.on("desktop:update-available", listener);
    return () => ipcRenderer.removeListener("desktop:update-available", listener);
  },
  onDeepLink: (cb: (url: string) => void) => {
    const listener = (_ev: unknown, url: string) => cb(url);
    ipcRenderer.on("desktop:deep-link", listener);
    return () => ipcRenderer.removeListener("desktop:deep-link", listener);
  },
});

contextBridge.exposeInMainWorld("drivebankHyperDisk", {
  getSnapshot: () => ipcRenderer.invoke("desktop:hyperdisk:snapshot"),
  provisionCredential: (input?: { serverUrl?: string; token?: string }) =>
    ipcRenderer.invoke("desktop:hyperdisk:provision", input),
  mount: (input?: { serverUrl?: string; token?: string }) => ipcRenderer.invoke("desktop:hyperdisk:mount", input),
  unmount: (force?: boolean) => ipcRenderer.invoke("desktop:hyperdisk:unmount", force),
  updateSettings: (patch: Record<string, unknown>) => ipcRenderer.invoke("desktop:hyperdisk:updateSettings", patch),
  pickCacheFolder: () => ipcRenderer.invoke("desktop:hyperdisk:pickCacheFolder"),
  pickInstallSource: (kind: "installer" | "portable_folder") =>
    ipcRenderer.invoke("desktop:hyperdisk:pickInstallSource", kind),
  installApp: (req: Record<string, unknown>) => ipcRenderer.invoke("desktop:hyperdisk:installApp", req),
  prepareApp: (appKey: string) => ipcRenderer.invoke("desktop:hyperdisk:prepareApp", appKey),
  launchApp: (appKey: string, args?: string[]) => ipcRenderer.invoke("desktop:hyperdisk:launchApp", appKey, args),
  switchMode: (appKey: string, mode: string) => ipcRenderer.invoke("desktop:hyperdisk:switchMode", appKey, mode),
  analyzeCompatibility: (appKey: string) => ipcRenderer.invoke("desktop:hyperdisk:analyzeCompat", appKey),
  evictCache: (targetBytes?: number) => ipcRenderer.invoke("desktop:hyperdisk:evictCache", targetBytes),
  reclaimSpace: (appKey: string) => ipcRenderer.invoke("desktop:hyperdisk:reclaimSpace", appKey),
  uninstallApp: (appKey: string, deleteCloudCopy?: boolean) =>
    ipcRenderer.invoke("desktop:hyperdisk:uninstallApp", appKey, deleteCloudCopy),
  analyzeSpace: () => ipcRenderer.invoke("desktop:hyperdisk:analyzeSpace"),
  openPath: (subPath?: string) => ipcRenderer.invoke("desktop:hyperdisk:openPath", subPath),
  onState: (listener: (snap: unknown) => void) => {
    const handler = (_event: unknown, snap: unknown) => listener(snap);
    ipcRenderer.on("desktop:hyperdisk:state", handler);
    return () => ipcRenderer.removeListener("desktop:hyperdisk:state", handler);
  },
});
