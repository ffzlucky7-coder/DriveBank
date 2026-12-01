"use client";

import React, { useCallback, useEffect, useState } from "react";
import type {
  HyperDiskAppProfileDTO,
  HyperDiskExecutionMode,
  HyperDiskPoolStatusDTO,
  HyperDiskSettingsDTO,
  HyperDiskSnapshotDTO,
} from "@drivebank/shared";
import { DriveBankClient } from "@drivebank/sdk";
import {
  Activity,
  AlertTriangle,
  Database,
  Download,
  HardDrive,
  Layers,
  Settings,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import {
  formatBytes,
  getHyperDiskBridge,
  HyperDiskInstallPayload,
} from "./hyperdiskBridge";
import {
  HyperDiskHomeTab,
  HyperDiskInstallTab,
  HyperDiskLibraryTab,
  HyperDiskPrepareTab,
  HyperDiskSmartCacheTab,
} from "./HyperDiskTabsCore";
import {
  HyperDiskCompatibilityTab,
  HyperDiskPerformanceTab,
  HyperDiskSettingsTab,
  HyperDiskSpaceAnalyzerTab,
} from "./HyperDiskTabsOps";

type HyperDiskTabId =
  | "home"
  | "library"
  | "install"
  | "prepare"
  | "cache"
  | "performance"
  | "compatibility"
  | "space"
  | "settings";

const TABS: Array<{ id: HyperDiskTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "home", label: "HyperDisk Home", icon: HardDrive },
  { id: "library", label: "App Library", icon: Layers },
  { id: "install", label: "Install Manager", icon: Download },
  { id: "prepare", label: "Optimize & Prepare", icon: Sparkles },
  { id: "cache", label: "Smart Cache", icon: Database },
  { id: "performance", label: "Live Performance", icon: Activity },
  { id: "compatibility", label: "Compatibility", icon: ShieldCheck },
  { id: "space", label: "Space Analyzer", icon: Wrench },
  { id: "settings", label: "Settings", icon: Settings },
];

function cleanIpcErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^Error:\s*/i, "")
    .trim();
}

export function HyperDiskWorkspace({
  sdk,
  serverUrl,
  accessToken,
}: {
  sdk: DriveBankClient;
  serverUrl: string;
  accessToken: string;
}) {
  const bridge = getHyperDiskBridge();
  const [tab, setTab] = useState<HyperDiskTabId>("home");
  const [snap, setSnap] = useState<HyperDiskSnapshotDTO | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [serverCapabilityWarning, setServerCapabilityWarning] = useState<string | null>(null);
  const [webPoolStatus, setWebPoolStatus] = useState<HyperDiskPoolStatusDTO | null>(null);
  const [webApps, setWebApps] = useState<HyperDiskAppProfileDTO[]>([]);

  const refresh = useCallback(async () => {
    if (bridge) {
      const next = await bridge.getSnapshot();
      setSnap(next);
      return;
    }
    try {
      const [pool, apps] = await Promise.all([sdk.getHyperDiskPoolStatus(), sdk.listHyperDiskApplications()]);
      setWebPoolStatus(pool);
      setWebApps(apps);
    } catch {
      // non-fatal
    }
  }, [bridge, sdk]);

  useEffect(() => {
    void refresh();
    if (!bridge) return;
    const unsub = bridge.onState((next) => setSnap(next));
    return () => unsub();
  }, [bridge, refresh]);

  useEffect(() => {
    if (!serverUrl) return;
    let active = true;
    const base = serverUrl.replace(/\/$/, "");
    fetch(`${base}/health`)
      .then((r) => (r.ok ? r.json() : null))
      .then((health: { version?: string; capabilities?: Record<string, boolean> } | null) => {
        if (!active || !health) return;
        if (health.capabilities?.hyperdisk_x !== true) {
          setServerCapabilityWarning(
            `Connected server (${base}) is running DriveBank v${health.version || "unknown"}. Upgrade your backend deployment to v3.1.1+ so /api/v1/hyperdisk/* endpoints are live.`
          );
        } else {
          setServerCapabilityWarning(null);
        }
      })
      .catch(() => {
        // ignore offline check
      });
    return () => {
      active = false;
    };
  }, [serverUrl]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(cleanIpcErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  if (!bridge) {
    return (
      <div className="space-y-5">
        <div className="db-glass-panel rounded-3xl p-6 space-y-3 border border-white/25 dark:border-white/10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium bg-sky-500/15 text-sky-600 dark:text-sky-300">
            <HardDrive className="w-3.5 h-3.5" />
            DriveBank HyperDisk X
          </div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
            Cloud Pool Ready — Windows Desktop Client Required for WinFsp Mounting
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
            Web sessions display your cloud HyperDisk pool and synced application manifests. Open DriveBank Desktop on Windows
            to mount H: via WinFsp, manage NTFS sparse cache, and run HyperInstall.
          </p>
          {webPoolStatus && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs">
              <div className="db-glass-card rounded-2xl p-3.5">
                <div className="text-slate-500">Available Pooled Storage</div>
                <div className="text-base font-semibold text-slate-900 dark:text-white tabular-nums">
                  {formatBytes(webPoolStatus.available_bytes)}
                </div>
              </div>
              <div className="db-glass-card rounded-2xl p-3.5">
                <div className="text-slate-500">Healthy Accounts</div>
                <div className="text-base font-semibold text-slate-900 dark:text-white tabular-nums">
                  {webPoolStatus.healthy_accounts_count} / {webPoolStatus.connected_accounts_count}
                </div>
              </div>
              <div className="db-glass-card rounded-2xl p-3.5">
                <div className="text-slate-500">Synced Cloud Apps</div>
                <div className="text-base font-semibold text-slate-900 dark:text-white tabular-nums">{webApps.length}</div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="db-glass-panel rounded-2xl p-1.5 flex items-center gap-1 overflow-x-auto">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition ${
                active
                  ? "bg-white/85 dark:bg-white/15 text-slate-900 dark:text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-300 hover:bg-white/40 dark:hover:bg-white/5"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {serverCapabilityWarning && (
        <div className="rounded-2xl p-3.5 bg-amber-500/15 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{serverCapabilityWarning}</span>
        </div>
      )}

      {error && (
        <div className="rounded-2xl p-3.5 bg-rose-500/15 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-200 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={() => setError(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {!snap ? (
        <div className="db-glass-card rounded-3xl p-8 text-center text-sm text-slate-500">
          Initializing DriveBank HyperDisk X engine...
        </div>
      ) : (
        <>
          {tab === "home" && (
            <HyperDiskHomeTab
              snap={snap}
              busy={busy}
              onAuthorizeOnce={() =>
                runAction("provision", async () => {
                  await bridge.provisionCredential({ serverUrl, token: accessToken });
                })
              }
              onMount={() =>
                runAction("mount", async () => {
                  await bridge.mount({ serverUrl, token: accessToken });
                })
              }
              onUnmount={() =>
                runAction("unmount", async () => {
                  await bridge.unmount(false);
                })
              }
              onOpenExplorer={(p) =>
                runAction("open", async () => {
                  await bridge.openPath(p);
                })
              }
              onGoTab={(next) => setTab(next as HyperDiskTabId)}
            />
          )}

          {tab === "library" && (
            <HyperDiskLibraryTab
              snap={snap}
              busy={busy}
              onLaunch={(appKey) =>
                runAction("launch", async () => {
                  await bridge.launchApp(appKey);
                })
              }
              onPrepare={(appKey) =>
                runAction("prepare", async () => {
                  await bridge.prepareApp(appKey);
                })
              }
              onSwitchMode={(appKey, mode: HyperDiskExecutionMode) =>
                runAction("mode", async () => {
                  await bridge.switchMode(appKey, mode);
                })
              }
              onAnalyzeCompat={(appKey) =>
                runAction("compat", async () => {
                  await bridge.analyzeCompatibility(appKey);
                })
              }
              onUninstall={(appKey, del) =>
                runAction("uninstall", async () => {
                  await bridge.uninstallApp(appKey, del);
                })
              }
              onGoInstall={() => setTab("install")}
            />
          )}

          {tab === "install" && (
            <HyperDiskInstallTab
              snap={snap}
              bridge={bridge}
              busy={busy}
              onInstall={(payload: HyperDiskInstallPayload) =>
                runAction("install", async () => {
                  await bridge.installApp(payload);
                  setTab("library");
                })
              }
            />
          )}

          {tab === "prepare" && (
            <HyperDiskPrepareTab
              snap={snap}
              busy={busy}
              onPrepare={(appKey) =>
                runAction("prepare", async () => {
                  await bridge.prepareApp(appKey);
                })
              }
              onPrepareAndLaunch={(appKey) =>
                runAction("prepareLaunch", async () => {
                  await bridge.prepareApp(appKey);
                  await bridge.launchApp(appKey);
                })
              }
            />
          )}

          {tab === "cache" && (
            <HyperDiskSmartCacheTab
              snap={snap}
              bridge={bridge}
              busy={busy}
              onUpdateSettings={(patch: Partial<HyperDiskSettingsDTO>) =>
                runAction("settings", async () => {
                  await bridge.updateSettings(patch);
                })
              }
              onEvictCache={() =>
                runAction("evict", async () => {
                  await bridge.evictCache();
                })
              }
            />
          )}

          {tab === "performance" && <HyperDiskPerformanceTab snap={snap} />}

          {tab === "compatibility" && (
            <HyperDiskCompatibilityTab
              snap={snap}
              busy={busy}
              onAnalyzeApp={(appKey) =>
                runAction("compat", async () => {
                  await bridge.analyzeCompatibility(appKey);
                })
              }
            />
          )}

          {tab === "space" && (
            <HyperDiskSpaceAnalyzerTab
              snap={snap}
              busy={busy}
              onAnalyzeSpace={() =>
                runAction("analyzeSpace", async () => {
                  await bridge.analyzeSpace();
                })
              }
              onReclaimApp={(appKey) =>
                runAction("reclaim", async () => {
                  await bridge.reclaimSpace(appKey);
                  await bridge.analyzeSpace();
                })
              }
            />
          )}

          {tab === "settings" && (
            <HyperDiskSettingsTab
              snap={snap}
              busy={busy}
              onUpdateSettings={(patch) =>
                runAction("settings", async () => {
                  await bridge.updateSettings(patch);
                })
              }
              onReProvisionCredential={() =>
                runAction("provision", async () => {
                  await bridge.provisionCredential({ serverUrl, token: accessToken });
                })
              }
            />
          )}
        </>
      )}
    </div>
  );
}
