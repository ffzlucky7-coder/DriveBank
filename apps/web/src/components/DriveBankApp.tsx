"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Cloud,
  Database,
  FolderOpen,
  FolderSync,
  HardDrive,
  Layers,
  Lock,
  LogOut,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  RefreshCw,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import { DriveBankClient } from "@drivebank/sdk";
import type {
  GoogleAccountDTO,
  MuseActivityResponse,
  MuseConnectorDTO,
  MuseProjectDTO,
  ServerVersionCompatibilityDTO,
  VirtualFileDTO,
  VirtualFolderDTO,
} from "@drivebank/shared";
import { formatBytes } from "@/lib/format";
import { saveNotificationPrefs } from "@/lib/sound";
import { BrandMark } from "./glass/BrandMark";
import {
  AmbientMesh,
  AppleMotionProvider,
  AppleSprings,
  CapsuleButton,
  CapsuleProgress,
  FloatingGlassToast,
  useGlassQuality,
  type GlassQuality,
} from "./apple/LiquidPrimitives";
import { DiagnosticsPerformanceView } from "./glass/DiagnosticsPerformanceView";
import { GlassErrorBoundary } from "./glass/ErrorBoundary";
import { ExplorerView } from "./glass/ExplorerView";
import { HyperDiskWorkspace } from "./hyperdisk/HyperDiskWorkspace";
import {
  AccountsPoolView,
  MuseConnectorsView,
  MuseProjectsView,
  RecycleBinView,
  SecurityCenterView,
  SettingsAboutView,
} from "./glass/GovernanceViews";
import { MuseActivityView } from "./glass/MuseActivityView";
import { OnboardingWizard, type AppearanceMode } from "./glass/OnboardingWizard";
import { OverviewView } from "./glass/OverviewView";
import { SplashScreen } from "./glass/SplashScreen";
import {
  SyncAndDriveView,
  type DesktopBridgeHandle,
  type DesktopStateSnapshot,
} from "./glass/SyncAndDriveView";
import { TransferCenterView } from "./glass/TransferCenterView";
import { TransferIsland } from "./glass/TransferIsland";
import { TransferStoreProvider, useTransferStore } from "./glass/TransferStoreProvider";
import {
  UpdateDialog,
  type DesktopUpdateInfo,
  type DesktopUpdateProgress,
} from "./glass/UpdateDialog";

export type ModuleKey =
  | "overview"
  | "explorer"
  | "transfers"
  | "muse"
  | "sync"
  | "hyperdisk"
  | "accounts"
  | "connectors"
  | "projects"
  | "trash"
  | "security"
  | "settings"
  | "diagnostics";

const PRIMARY_NAV: Array<{
  section: string;
  items: Array<{ key: ModuleKey; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    section: "Workspace",
    items: [
      { key: "explorer", label: "File Explorer", icon: FolderOpen },
      { key: "overview", label: "Overview", icon: Layers },
      { key: "transfers", label: "Transfer Center", icon: ArrowUpDown },
      { key: "muse", label: "Agent Activity", icon: Sparkles },
      { key: "sync", label: "Sync & Z: Drive", icon: FolderSync },
      { key: "hyperdisk", label: "HyperDisk X", icon: HardDrive },
    ],
  },
  {
    section: "Infrastructure",
    items: [
      { key: "accounts", label: "Google Accounts", icon: Cloud },
      { key: "connectors", label: "Agent Connectors", icon: PlugZap },
      { key: "projects", label: "Projects", icon: Database },
      { key: "trash", label: "Recycle Bin", icon: Trash2 },
    ],
  },
  {
    section: "System",
    items: [
      { key: "security", label: "Security & Audit", icon: ShieldCheck },
      { key: "diagnostics", label: "Performance", icon: Activity },
      { key: "settings", label: "Settings", icon: SettingsIcon },
    ],
  },
];

const DESKTOP_CLIENT_VERSION = "3.1.2";

function compareSemverStrings(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split("-")[0].split(".").map((n) => Number(n) || 0);
  const pb = b.replace(/^v/i, "").split("-")[0].split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

function resolveInitialServerUrl(isDesktop: boolean): string {
  if (typeof window !== "undefined") {
    const saved = window.localStorage.getItem("drivebank_server_url");
    if (saved) return saved.replace(/\/+$/, "");
    if (!isDesktop) {
      if (window.location.port === "3000" || window.location.port === "5173") {
        return `${window.location.protocol}//${window.location.hostname}:8000`;
      }
      if (window.location.protocol.startsWith("http")) {
        return window.location.origin;
      }
    }
  }
  return process.env.NEXT_PUBLIC_DRIVEBANK_URL || "";
}

export function DriveBankApp({
  desktopBridge,
  desktopState,
  onReloadDesktopState,
}: {
  desktopBridge?: DesktopBridgeHandle;
  desktopState?: DesktopStateSnapshot | null;
  onReloadDesktopState?: () => Promise<void>;
} = {}) {
  const isDesktop = Boolean(desktopBridge?.isDesktop);

  const [serverUrl, setServerUrl] = useState<string>("");
  const [token, setToken] = useState<string>("");
  const [csrfToken, setCsrfToken] = useState<string>("");
  const [appearanceMode, setAppearanceMode] = useState<AppearanceMode>("system");
  const [effectiveDark, setEffectiveDark] = useState<boolean>(false);
  const [reducedTransparency, setReducedTransparency] = useState<boolean>(false);

  const [splashStage, setSplashStage] = useState<string>("Restoring workspace preferences…");
  const [splashError, setSplashError] = useState<string | null>(null);
  const [authState, setAuthState] = useState<"splash" | "onboarding" | "login" | "authenticated">("splash");
  const [onboardingInitialStep, setOnboardingInitialStep] = useState<number>(0);

  const [currentUser, setCurrentUser] = useState<{ label: string; isAdmin: boolean } | null>(null);
  const [serverCompat, setServerCompat] = useState<ServerVersionCompatibilityDTO | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleKey>("explorer");
  const [banner, setBanner] = useState<{ kind: "info" | "error" | "success"; text: string } | null>(null);

  // Clean unopinionated sign-in state — zero hardcoded personal identities
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [totpInput, setTotpInput] = useState("");
  const [mfaPromptNeeded, setMfaPromptNeeded] = useState(false);

  // Software update dialog state (Windows Desktop)
  const [updateModalInfo, setUpdateModalInfo] = useState<DesktopUpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<DesktopUpdateProgress | null>(null);

  // Sync AppearanceMode ("system" | "light" | "dark") with OS prefers-color-scheme and Electron titlebar
  const applyAppearance = useCallback(
    (mode: AppearanceMode) => {
      if (typeof window === "undefined") return;
      const sysDark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ?? false;
      const isDark = mode === "dark" || (mode === "system" && sysDark);
      setEffectiveDark(isDark);
      document.documentElement.classList.toggle("dark", isDark);
      void desktopBridge?.setTheme?.(isDark);
    },
    [desktopBridge]
  );

  const handleChangeAppearance = useCallback(
    (mode: AppearanceMode) => {
      setAppearanceMode(mode);
      if (typeof window !== "undefined") {
        window.localStorage.setItem("drivebank_theme_mode", mode);
      }
      applyAppearance(mode);
    },
    [applyAppearance]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mql) return;
    const listener = () => {
      if (appearanceMode === "system") {
        applyAppearance("system");
      }
    };
    mql.addEventListener?.("change", listener);
    return () => mql.removeEventListener?.("change", listener);
  }, [appearanceMode, applyAppearance]);

  // Subscribe to Electron updater events
  useEffect(() => {
    if (!desktopBridge) return;
    const unsubProg = desktopBridge.onUpdateProgress?.((prog) => {
      setUpdateProgress(prog);
    });
    const unsubAvail = desktopBridge.onUpdateAvailable?.((info) => {
      if (info.updateAvailable) {
        setUpdateModalInfo(info);
      }
    });
    return () => {
      unsubProg?.();
      unsubAvail?.();
    };
  }, [desktopBridge]);

  // Real-stage Splash Screen initialization (Section 23 — zero artificial timers!)
  const runInitialization = useCallback(
    async (overrideUrl?: string) => {
      setSplashError(null);
      setAuthState("splash");
      setSplashStage("Restoring workspace preferences…");

      const savedMode =
        (typeof window !== "undefined"
          ? (window.localStorage.getItem("drivebank_theme_mode") as AppearanceMode | null)
          : null) || "system";
      setAppearanceMode(savedMode);
      applyAppearance(savedMode);

      const savedReduced =
        typeof window !== "undefined" && window.localStorage.getItem("drivebank_reduced_transparency") === "1";
      setReducedTransparency(savedReduced);
      if (typeof document !== "undefined") {
        document.documentElement.classList.toggle("reduced-transparency", savedReduced);
      }

      let resolvedUrl = (overrideUrl ?? resolveInitialServerUrl(isDesktop)).replace(/\/+$/, "");
      let resolvedTok = typeof window !== "undefined" ? window.localStorage.getItem("drivebank_token") || "" : "";
      const resolvedCsrf = typeof window !== "undefined" ? window.localStorage.getItem("drivebank_csrf") || "" : "";

      if (desktopBridge) {
        setSplashStage("Reading Windows DPAPI credential vault…");
        try {
          const vault = await desktopBridge.readToken();
          if (!resolvedUrl && vault.serverUrl) {
            resolvedUrl = vault.serverUrl.replace(/\/+$/, "");
          }
          if (!resolvedTok && vault.token) {
            resolvedTok = vault.token;
          }
        } catch {
          // Proceed to onboarding if vault is empty
        }
      }

      setServerUrl(resolvedUrl);
      setToken(resolvedTok);
      setCsrfToken(resolvedCsrf);

      if (!resolvedUrl) {
        setOnboardingInitialStep(0);
        setAuthState("onboarding");
        return;
      }

      setSplashStage("Verifying DriveBank server compatibility…");
      const probeClient = new DriveBankClient({
        baseUrl: resolvedUrl,
        token: resolvedTok || undefined,
        csrfToken: resolvedCsrf || undefined,
      });

      try {
        const [ver, setup] = await Promise.all([
          probeClient.getVersionInfo(),
          probeClient.getSetupStatus(),
        ]);
        setServerCompat(ver);

        if (setup.setup_required) {
          setOnboardingInitialStep(0);
          setAuthState("onboarding");
          return;
        }

        if (!resolvedTok) {
          const onboarded =
            typeof window !== "undefined" && window.localStorage.getItem("drivebank_onboarded_v3") === "1";
          if (!onboarded && isDesktop) {
            setOnboardingInitialStep(0);
            setAuthState("onboarding");
          } else {
            setAuthState("login");
          }
          return;
        }

        setSplashStage("Preparing Cloud Crystal workspace…");
        const me = await probeClient.getMe();
        setCurrentUser({ label: me.actor_label, isAdmin: me.is_admin });
        setAuthState("authenticated");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Unable to reach DriveBank server.";
        if (resolvedTok) {
          // Token may have expired or server temporarily unreachable
          if (msg.includes("401") || msg.toLowerCase().includes("session") || msg.toLowerCase().includes("unauthorized")) {
            setToken("");
            window.localStorage.removeItem("drivebank_token");
            setAuthState("login");
            return;
          }
        }
        setSplashError(
          `Could not connect to ${resolvedUrl} (${msg}). Verify your server is running or select another endpoint.`
        );
      }
    },
    [applyAppearance, desktopBridge, isDesktop]
  );

  useEffect(() => {
    void runInitialization();
  }, [runInitialization]);

  const client = useMemo(() => {
    return new DriveBankClient({
      baseUrl: serverUrl || "http://localhost:8000",
      token: token || undefined,
      csrfToken: csrfToken || undefined,
    });
  }, [serverUrl, token, csrfToken]);

  const toggleReducedTransparency = useCallback(() => {
    setReducedTransparency((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("reduced-transparency", next);
      window.localStorage.setItem("drivebank_reduced_transparency", next ? "1" : "0");
      return next;
    });
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    if (!serverUrl.trim()) {
      setBanner({ kind: "error", text: "Enter your DriveBank server URL first." });
      return;
    }
    try {
      const cleanUrl = serverUrl.trim().replace(/\/+$/, "");
      const loginClient = new DriveBankClient({ baseUrl: cleanUrl });
      const ver = await loginClient.getVersionInfo();
      setServerCompat(ver);

      const loginRes = await loginClient.login(
        emailInput.trim(),
        passwordInput,
        totpInput || undefined,
        isDesktop ? "DriveBank Desktop V3" : "DriveBank Web V3"
      );
      setServerUrl(cleanUrl);
      setToken(loginRes.access_token);
      setCsrfToken(loginRes.csrf_token);
      window.localStorage.setItem("drivebank_server_url", cleanUrl);
      window.localStorage.setItem("drivebank_token", loginRes.access_token);
      window.localStorage.setItem("drivebank_csrf", loginRes.csrf_token);
      window.localStorage.setItem("drivebank_onboarded_v3", "1");
      await desktopBridge?.saveSession({ serverUrl: cleanUrl, token: loginRes.access_token });
      setCurrentUser({ label: loginRes.user.email, isAdmin: true });
      setMfaPromptNeeded(false);
      setPasswordInput("");
      setAuthState("authenticated");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sign-in failed";
      if (msg === "MFA_REQUIRED") {
        setMfaPromptNeeded(true);
        setBanner({ kind: "info", text: "Enter your 6-digit authenticator TOTP verification code." });
      } else {
        setBanner({ kind: "error", text: msg });
      }
    }
  };

  const handleLogout = async () => {
    await client.logout().catch(() => {});
    setToken("");
    setCsrfToken("");
    window.localStorage.removeItem("drivebank_token");
    window.localStorage.removeItem("drivebank_csrf");
    await desktopBridge?.saveSession({ serverUrl, token: "" });
    setAuthState("login");
  };

  const handleManualCheckUpdates = useCallback(async () => {
    if (!desktopBridge) return;
    try {
      const info = await desktopBridge.checkUpdates(desktopState?.config.updateChannel || "stable");
      setUpdateProgress(null);
      setUpdateModalInfo(info);
      if (!info.updateAvailable) {
        setBanner({
          kind: "success",
          text: `DriveBank Desktop v${info.currentVersion} is up to date (${info.channel} channel).`,
        });
      }
    } catch (err) {
      setBanner({
        kind: "error",
        text: err instanceof Error ? err.message : "Update check failed.",
      });
    }
  }, [desktopBridge, desktopState?.config.updateChannel]);

  const handleDesktopNotify = useCallback(
    (payload: { title: string; body: string }) => {
      void desktopBridge?.showNotification?.(payload);
    },
    [desktopBridge]
  );

  const handleCancelDesktopTransfer = useCallback(
    (job: { id: string; filename: string; virtual_file_id?: string | null }) => {
      void desktopBridge?.cancelMatchingTransfer?.({
        serverJobId: job.id,
        filename: job.filename,
        remoteFileId: job.virtual_file_id ?? undefined,
      });
    },
    [desktopBridge]
  );

  // Version compatibility warning (Section 26)
  const compatibilityWarning = useMemo(() => {
    if (!serverCompat) return null;
    if (
      isDesktop &&
      serverCompat.min_desktop_version &&
      compareSemverStrings(DESKTOP_CLIENT_VERSION, serverCompat.min_desktop_version) < 0
    ) {
      return `Server v${serverCompat.version} requires DriveBank Desktop v${serverCompat.min_desktop_version} or newer (running v${DESKTOP_CLIENT_VERSION}). Please check for updates.`;
    }
    return null;
  }, [isDesktop, serverCompat]);

  const [glassQuality, setGlassQuality] = useGlassQuality();

  return (
    <GlassErrorBoundary>
      <AppleMotionProvider>
      <TransferStoreProvider
        client={client}
        authenticated={authState === "authenticated"}
        onDesktopNotify={handleDesktopNotify}
        onCancelDesktopTransfer={handleCancelDesktopTransfer}
      >
        {authState === "splash" ? (
          <SplashScreen
            stageLabel={splashStage}
            serverUrl={serverUrl || undefined}
            error={splashError}
            isDesktop={isDesktop}
            onRetry={() => void runInitialization(serverUrl || undefined)}
            onChangeServer={() => {
              setSplashError(null);
              setOnboardingInitialStep(1);
              setAuthState("onboarding");
            }}
          />
        ) : authState === "onboarding" ? (
          <OnboardingWizard
            initialServerUrl={serverUrl}
            initialStep={onboardingInitialStep}
            appearanceMode={appearanceMode}
            onChangeAppearance={handleChangeAppearance}
            desktopBridge={desktopBridge}
            desktopState={desktopState}
            onReloadDesktopState={onReloadDesktopState}
            onComplete={(res) => {
              setServerUrl(res.serverUrl);
              setToken(res.token);
              setCsrfToken(res.csrfToken);
              window.localStorage.setItem("drivebank_server_url", res.serverUrl);
              window.localStorage.setItem("drivebank_token", res.token);
              window.localStorage.setItem("drivebank_csrf", res.csrfToken);
              window.localStorage.setItem("drivebank_onboarded_v3", "1");
              setCurrentUser({ label: res.userLabel, isAdmin: res.isAdmin });
              setAuthState("authenticated");
            }}
          />
        ) : authState === "login" ? (
          <div className="apple-canvas relative flex min-h-screen flex-col justify-center overflow-hidden px-4 py-12">
            <AmbientMesh />
            {isDesktop && <div className="app-drag-region fixed inset-x-0 top-0 h-11" />}
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={AppleSprings.glass}
              className="db-glass-panel relative z-10 mx-auto w-full max-w-md rounded-[30px] p-8"
            >
              <div className="mb-6 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[15px] border border-black/[0.06] bg-black/[0.03] p-1 dark:border-white/[0.1] dark:bg-white/[0.05]">
                    <BrandMark className="h-10 w-10" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h1 className="font-display text-xl font-bold tracking-tight text-[#111113] dark:text-white">
                        DriveBank
                      </h1>
                      <span className="rounded-full bg-[#0A84FF]/[0.12] px-2 py-0.5 text-[10px] font-bold text-[#0A84FF]">
                        V3.0
                      </span>
                    </div>
                    <p className="text-xs font-medium text-[#6E6E73] dark:text-[#8E8E93]">
                      All your drives. One intelligent workspace.
                    </p>
                  </div>
                </div>
                <CapsuleButton
                  type="button"
                  variant="ghost"
                  onClick={() =>
                    handleChangeAppearance(effectiveDark ? "light" : "dark")
                  }
                  className="p-2"
                  title="Toggle appearance"
                >
                  {effectiveDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                </CapsuleButton>
              </div>

              {banner && (
                <div
                  className={`mb-4 rounded-[18px] border px-4 py-2.5 text-xs font-medium ${
                    banner.kind === "error"
                      ? "border-[#FF453A]/30 bg-[#FF453A]/10 text-[#C62828] dark:text-[#FF8A80]"
                      : "border-[#0A84FF]/25 bg-[#0A84FF]/10 text-[#0A84FF]"
                  }`}
                >
                  {banner.text}
                </div>
              )}

              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#545458] dark:text-[#D1D1D6]">
                    DriveBank Server URL
                  </label>
                  <input
                    type="url"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="https://drivebank.example.com"
                    className="db-input w-full font-mono"
                    required
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#545458] dark:text-[#D1D1D6]">
                    Administrator Email
                  </label>
                  <input
                    type="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="admin@example.com"
                    autoComplete="username"
                    className="db-input w-full"
                    required
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#545458] dark:text-[#D1D1D6]">
                    Password
                  </label>
                  <input
                    type="password"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    autoComplete="current-password"
                    className="db-input w-full"
                    required
                  />
                </div>

                {mfaPromptNeeded && (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#545458] dark:text-[#D1D1D6]">
                      Authenticator 2FA Code
                    </label>
                    <input
                      type="text"
                      value={totpInput}
                      onChange={(e) => setTotpInput(e.target.value)}
                      placeholder="123456"
                      className="db-input w-full font-mono"
                    />
                  </div>
                )}

                <CapsuleButton type="submit" variant="primary" className="w-full py-2.5 text-sm">
                  <Lock className="h-4 w-4" />
                  Sign In to DriveBank
                </CapsuleButton>
              </form>

              <div className="mt-5 flex items-center justify-between border-t border-black/[0.06] pt-4 text-xs text-[#6E6E73] dark:border-white/[0.08] dark:text-[#8E8E93]">
                <span>Setting up a new instance?</span>
                <button
                  type="button"
                  onClick={() => {
                    setOnboardingInitialStep(0);
                    setAuthState("onboarding");
                  }}
                  className="font-semibold text-[#0A84FF] hover:underline"
                >
                  Open Setup Wizard
                </button>
              </div>
            </motion.div>
          </div>
        ) : (
          <AuthenticatedGlassWorkspace
            client={client}
            serverUrl={serverUrl}
            accessToken={token}
            currentUser={currentUser}
            compatibilityWarning={compatibilityWarning}
            activeModule={activeModule}
            setActiveModule={setActiveModule}
            banner={banner}
            setBanner={setBanner}
            appearanceMode={appearanceMode}
            effectiveDark={effectiveDark}
            onChangeAppearance={handleChangeAppearance}
            reducedTransparency={reducedTransparency}
            onToggleReducedTransparency={toggleReducedTransparency}
            onLogout={handleLogout}
            desktopBridge={desktopBridge}
            desktopState={desktopState}
            onReloadDesktopState={onReloadDesktopState}
            updateModalInfo={updateModalInfo}
            setUpdateModalInfo={setUpdateModalInfo}
            updateProgress={updateProgress}
            setUpdateProgress={setUpdateProgress}
            onManualCheckUpdates={handleManualCheckUpdates}
            glassQuality={glassQuality}
            onChangeGlassQuality={setGlassQuality}
          />
        )}
      </TransferStoreProvider>
      </AppleMotionProvider>
    </GlassErrorBoundary>
  );
}

function AuthenticatedGlassWorkspace({
  client,
  serverUrl,
  accessToken,
  currentUser,
  compatibilityWarning,
  activeModule,
  setActiveModule,
  banner,
  setBanner,
  appearanceMode,
  effectiveDark,
  onChangeAppearance,
  reducedTransparency,
  onToggleReducedTransparency,
  onLogout,
  desktopBridge,
  desktopState,
  onReloadDesktopState,
  updateModalInfo,
  setUpdateModalInfo,
  updateProgress,
  setUpdateProgress,
  onManualCheckUpdates,
  glassQuality,
  onChangeGlassQuality,
}: {
  client: DriveBankClient;
  serverUrl?: string;
  accessToken?: string;
  currentUser: { label: string; isAdmin: boolean } | null;
  compatibilityWarning: string | null;
  activeModule: ModuleKey;
  setActiveModule: (m: ModuleKey) => void;
  banner: { kind: "info" | "error" | "success"; text: string } | null;
  setBanner: (b: { kind: "info" | "error" | "success"; text: string } | null) => void;
  appearanceMode: AppearanceMode;
  effectiveDark: boolean;
  onChangeAppearance: (m: AppearanceMode) => void;
  reducedTransparency: boolean;
  onToggleReducedTransparency: () => void;
  onLogout: () => Promise<void>;
  desktopBridge?: DesktopBridgeHandle;
  desktopState?: DesktopStateSnapshot | null;
  onReloadDesktopState?: () => Promise<void>;
  updateModalInfo: DesktopUpdateInfo | null;
  setUpdateModalInfo: (u: DesktopUpdateInfo | null) => void;
  updateProgress: DesktopUpdateProgress | null;
  setUpdateProgress: (p: DesktopUpdateProgress | null) => void;
  onManualCheckUpdates: () => Promise<void>;
  glassQuality: GlassQuality;
  onChangeGlassQuality: (q: GlassQuality) => void;
}) {
  const { vfsRevision, activeTransfers, upsertOptimisticTransfer, setIslandExpanded } = useTransferStore();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [summary, setSummary] = useState<Awaited<ReturnType<DriveBankClient["getStorageSummary"]>> | null>(null);
  const [accounts, setAccounts] = useState<GoogleAccountDTO[]>([]);
  const [folderTree, setFolderTree] = useState<VirtualFolderDTO[]>([]);
  const [currentPath, setCurrentPath] = useState<string>("/DriveBank");
  const [listing, setListing] = useState<Awaited<ReturnType<DriveBankClient["listFolder"]>> | null>(null);
  const [accountFilter, setAccountFilter] = useState("");
  const [mimeFilter, setMimeFilter] = useState("");
  const [sortBy, setSortBy] = useState("name");

  const [museActivity, setMuseActivity] = useState<MuseActivityResponse | null>(null);
  const [connectors, setConnectors] = useState<MuseConnectorDTO[]>([]);
  const [projects, setProjects] = useState<MuseProjectDTO[]>([]);
  const [trashItems, setTrashItems] = useState<Awaited<ReturnType<DriveBankClient["listTrash"]>>>([]);
  const [sessions, setSessions] = useState<Awaited<ReturnType<DriveBankClient["listSessions"]>>>([]);
  const [auditEvents, setAuditEvents] = useState<Array<Record<string, unknown>>>([]);
  const [settingsData, setSettingsData] = useState<Record<string, unknown> | null>(null);

  const showBanner = useCallback(
    (kind: "info" | "error" | "success", text: string) => setBanner({ kind, text }),
    [setBanner]
  );

  const refreshCoreData = useCallback(async () => {
    try {
      const [sum, tree, listRes, accts, muse, conns] = await Promise.all([
        client.getStorageSummary(),
        client.getFolderTree(),
        client.listFolder({
          path: currentPath,
          accountId: accountFilter || undefined,
          mimePrefix: mimeFilter || undefined,
          sortBy,
          limit: 500,
        }),
        client.listGoogleAccounts().catch(() => []),
        client.getMuseActivity(undefined, 30).catch(() => null),
        client.listConnectors().catch(() => []),
      ]);
      setSummary(sum);
      setFolderTree(tree);
      setListing(listRes);
      setAccounts(accts);
      if (muse) setMuseActivity(muse);
      setConnectors(conns);
    } catch (err) {
      showBanner("error", err instanceof Error ? err.message : "Failed to load workspace state");
    }
  }, [accountFilter, client, currentPath, mimeFilter, showBanner, sortBy]);

  useEffect(() => {
    void refreshCoreData();
  }, [refreshCoreData, vfsRevision]);

  useEffect(() => {
    void client
      .getSettings()
      .then((s) => {
        setSettingsData(s);
        if (s.notification_preferences && typeof s.notification_preferences === "object") {
          saveNotificationPrefs(s.notification_preferences as never);
        }
      })
      .catch(() => {});
  }, [client]);

  useEffect(() => {
    if (activeModule === "connectors") void client.listConnectors().then(setConnectors).catch(() => {});
    if (activeModule === "projects") void client.listProjects().then(setProjects).catch(() => {});
    if (activeModule === "trash") void client.listTrash().then(setTrashItems).catch(() => {});
    if (activeModule === "security") {
      void client.listSessions().then(setSessions).catch(() => {});
      void client.listAuditEvents(100).then((r) => setAuditEvents(r.events)).catch(() => {});
    }
    if (activeModule === "settings") void client.getSettings().then(setSettingsData).catch(() => {});
  }, [activeModule, client]);

  const handleUploadBrowserFiles = async (
    fileList: FileList | File[] | null,
    targetPathOverride?: string,
    targetFolderIdOverride?: string
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const baseDestPath = targetPathOverride || currentPath;
    setIslandExpanded(true);

    for (const file of files) {
      // Preserve relative folder hierarchy when webkitRelativePath is present (Upload Folder)
      const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || "";
      const relParts = relPath.split("/").filter(Boolean);
      const subDir = relParts.length > 1 ? relParts.slice(0, -1).join("/") : "";
      const destPath = subDir ? `${baseDestPath.replace(/\/+$/, "")}/${subDir}` : baseDestPath;
      const effectiveFolderId = subDir ? undefined : targetFolderIdOverride;

      try {
        await client.uploadBrowserFile(file, file.name, destPath, {
          folderId: effectiveFolderId,
          onSessionCreated: (_sid, jobId) => {
            upsertOptimisticTransfer({
              id: jobId,
              filename: file.name,
              total_bytes: file.size,
              destination_path: destPath,
            });
          },
          onProgress: (done, total, detail) => {
            if (detail) {
              upsertOptimisticTransfer({
                id: detail.transferJobId,
                filename: file.name,
                total_bytes: total,
                received_bytes: done,
                provider_confirmed_bytes: detail.providerConfirmedBytes,
                transferred_bytes: done,
                progress_percent: total > 0 ? Math.round((done / total) * 100) : 100,
                speed_bps: detail.speedBps,
                status: "uploading_to_google_drive",
                phase: "uploading_to_google_drive",
              });
            }
          },
        });
      } catch (err) {
        showBanner("error", err instanceof Error ? err.message : `Upload failed for ${file.name}`);
      }
    }

    showBanner(
      "success",
      files.length === 1
        ? `Uploaded & SHA-256 verified: ${files[0].name}`
        : `Completed ${files.length} verified upload(s) to ${baseDestPath}`
    );
    await refreshCoreData();
  };

  const handleNativeDesktopUpload = desktopBridge
    ? async (remoteFolder: string) => {
        const queued = await desktopBridge.pickAndUploadFiles(remoteFolder);
        if (queued.length > 0) {
          setIslandExpanded(true);
          showBanner("info", `Streaming ${queued.length} local file(s) via DriveBank Turbo Engine.`);
          await onReloadDesktopState?.();
        }
      }
    : undefined;

  const handleDownloadFile = async (vf: VirtualFileDTO) => {
    try {
      if (desktopBridge?.downloadFileToDisk) {
        await desktopBridge.downloadFileToDisk({
          fileId: vf.id,
          filename: vf.name,
          totalBytes: vf.size_bytes,
        });
        showBanner("info", `Streaming ${vf.name} to ${desktopState?.config.downloadDir || "Downloads"}…`);
        return;
      }
      const ticket = await client.getDownloadTicket(vf.id);
      window.open(ticket.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      showBanner("error", err instanceof Error ? err.message : "Download failed");
    }
  };

  const handleConnectGoogleAccount = async (mode: "read_only" | "read_write", reauthId?: string) => {
    try {
      const res = await client.startGoogleOAuth(mode, reauthId);
      window.open(res.authorization_url, "_blank", "noopener,noreferrer");
      showBanner(
        "info",
        "Opened Google OAuth 2.0 consent flow in your browser. Click Refresh once authorization completes."
      );
    } catch (err) {
      showBanner("error", err instanceof Error ? err.message : "Google OAuth start failed");
    }
  };

  const transferRetentionDays = Number(
    (settingsData?.transfer_history_retention_days as { days?: number } | undefined)?.days ?? 30
  );
  const museRetentionDays = Number(
    (settingsData?.muse_activity_retention_days as { days?: number } | undefined)?.days ?? 30
  );

  const utilPct =
    summary && summary.verified_aggregate_bytes > 0
      ? Math.min(100, Math.round((summary.used_bytes / summary.verified_aggregate_bytes) * 100))
      : 0;

  const activeNavLabel =
    PRIMARY_NAV.flatMap((g) => g.items).find((i) => i.key === activeModule)?.label || "DriveBank";

  const hasAnyActiveTransfers =
    activeTransfers.length > 0 ||
    Boolean(desktopState?.transfers?.some((t) => t.status === "active" || t.status === "queued"));

  return (
    <div className="apple-canvas relative flex h-screen gap-2.5 overflow-hidden p-2.5 text-[#111113] dark:text-white">
      <AmbientMesh />
      {/* Floating macOS Tahoe Liquid Glass Sidebar */}
      <motion.aside
        animate={{ width: sidebarCollapsed ? 68 : 232 }}
        transition={AppleSprings.glass}
        className="db-glass-sidebar relative z-20 flex shrink-0 flex-col overflow-hidden rounded-[24px]"
      >
        <div className="app-drag-region flex h-[50px] items-center justify-between gap-2 px-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark className="h-8 w-8 shrink-0" />
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-display text-sm font-bold tracking-tight text-[#111113] dark:text-white">
                    DriveBank
                  </span>
                  <span className="rounded-full bg-[#0A84FF]/[0.12] px-1.5 py-0.5 text-[9px] font-bold text-[#0A84FF]">
                    V3
                  </span>
                </div>
                <div className="truncate text-[10px] font-medium text-[#6E6E73] dark:text-[#8E8E93]">
                  {desktopBridge
                    ? `Windows ${
                        desktopState?.virtualDrive.mounted
                          ? `• ${desktopState.virtualDrive.driveLetter} Mounted`
                          : "Desktop"
                      }`
                    : "Liquid Glass"}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="app-no-drag rounded-full p-1.5 text-[#6E6E73] transition hover:bg-black/[0.06] hover:text-black dark:text-[#8E8E93] dark:hover:bg-white/[0.1] dark:hover:text-white"
            title={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-2" aria-label="Workspace navigation">
          {PRIMARY_NAV.map((group) => (
            <div key={group.section}>
              {!sidebarCollapsed && (
                <div className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#9A9AA0] dark:text-[#636366]">
                  {group.section}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setActiveModule(item.key)}
                      title={sidebarCollapsed ? item.label : undefined}
                      className={`relative flex w-full items-center ${
                        sidebarCollapsed ? "justify-center px-2" : "justify-between px-3"
                      } rounded-full py-[7px] text-left text-[12.5px] transition-colors duration-150 ${
                        active
                          ? "font-semibold text-[#0A84FF] dark:text-[#409CFF]"
                          : "font-medium text-[#545458] hover:bg-black/[0.045] hover:text-[#111113] dark:text-[#AEAEB2] dark:hover:bg-white/[0.06] dark:hover:text-white"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="drivebank-nav-pill"
                          transition={AppleSprings.glass}
                          className="pointer-events-none absolute inset-0 rounded-full bg-[#0A84FF]/[0.13] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] dark:bg-[#0A84FF]/[0.20] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-2.5">
                        <Icon className={`h-4 w-4 shrink-0 ${active ? "text-[#0A84FF]" : "text-[#8E8E93]"}`} />
                        {!sidebarCollapsed && <span>{item.label}</span>}
                      </span>
                      {!sidebarCollapsed && item.key === "transfers" && activeTransfers.length > 0 && (
                        <span className="relative z-10 rounded-full bg-[#0A84FF] px-1.5 py-0.5 tabular-nums text-[10px] font-bold text-white">
                          {activeTransfers.length}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Compact Apple Inset Storage Pool Summary */}
        {!sidebarCollapsed && (
          <div className="apple-inset-group m-3 p-3.5 text-xs">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Storage Pool</span>
              <span className="tabular-nums font-bold text-[#0A84FF]">
                {formatBytes(summary?.available_bytes ?? 0)} free
              </span>
            </div>
            <CapsuleProgress
              className="mb-1.5"
              percent={Math.max(utilPct, (summary?.used_bytes ?? 0) > 0 ? 2 : 0)}
              tone="blue"
            />
            <div className="tabular-nums text-[10.5px] text-[#6E6E73] dark:text-[#8E8E93]">
              {formatBytes(summary?.used_bytes ?? 0)} of {formatBytes(summary?.verified_aggregate_bytes ?? 0)} ({accounts.length}{" "}
              {accounts.length === 1 ? "drive" : "drives"})
            </div>
          </div>
        )}
      </motion.aside>

      {/* Right Main Column */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-2 overflow-hidden">
        {/* Floating macOS Tahoe Frosted Header Pill (z-30 guarantees TransferIsland stays above main cards) */}
        <header
          className={`app-drag-region liquid-top-blur relative z-30 flex h-[50px] shrink-0 items-center justify-between rounded-[20px] px-4 ${
            desktopBridge ? "pr-40" : ""
          }`}
        >
          <div className="flex items-center gap-3">
            <h2 className="font-display text-[15px] font-bold tracking-tight text-[#111113] dark:text-white">
              {activeNavLabel}
            </h2>
            <span className="hidden rounded-full border border-black/[0.08] bg-black/[0.03] px-2.5 py-0.5 font-mono text-[10px] text-[#6E6E73] lg:inline-block dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-[#8E8E93]">
              {client.publicBaseUrl}
            </span>
          </div>

          <div className="app-no-drag flex items-center gap-1.5">
            <TransferIsland
              onOpenTransferCenter={() => setActiveModule("transfers")}
              onOpenDestinationPath={(destPath) => {
                setCurrentPath(destPath);
                setActiveModule("explorer");
              }}
            />

            <CapsuleButton
              type="button"
              variant="secondary"
              onClick={() => void refreshCoreData()}
              className="px-2.5 py-1.5"
              title="Refresh workspace"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </CapsuleButton>

            <CapsuleButton
              type="button"
              variant="secondary"
              onClick={() => {
                const tiers: GlassQuality[] = ["liquid", "performance", "off"];
                onChangeGlassQuality(tiers[(tiers.indexOf(glassQuality) + 1) % tiers.length]);
              }}
              className="hidden px-2.5 py-1 text-[11px] sm:inline-flex"
              title="Cycle Liquid Glass Quality (Liquid / Balanced / Crisp)"
            >
              <Sparkles className="h-3 w-3 text-[#0A84FF]" />
              <span className="capitalize">{glassQuality}</span>
            </CapsuleButton>

            <CapsuleButton
              type="button"
              variant="secondary"
              onClick={() => {
                const order: AppearanceMode[] = ["system", "light", "dark"];
                const next = order[(order.indexOf(appearanceMode) + 1) % order.length];
                onChangeAppearance(next);
              }}
              className="px-2.5 py-1.5"
              aria-label="Cycle appearance mode"
              title={`Appearance: ${appearanceMode} (click to cycle System / Light / Dark)`}
            >
              {appearanceMode === "system" ? (
                <Monitor className="h-3.5 w-3.5" />
              ) : effectiveDark ? (
                <Moon className="h-3.5 w-3.5" />
              ) : (
                <Sun className="h-3.5 w-3.5" />
              )}
            </CapsuleButton>

            <CapsuleButton
              type="button"
              variant="secondary"
              onClick={() => void onLogout()}
              className="px-2.5 py-1.5 hover:text-[#FF453A]"
              title="Sign Out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </CapsuleButton>
          </div>
        </header>

        {compatibilityWarning && (
          <div className="flex items-center justify-between border-b border-[#FF9F0A]/25 bg-[#FF9F0A]/10 px-6 py-2 text-xs font-medium text-[#8A5300] backdrop-blur-md dark:text-[#FFD48A]">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#FF9F0A]" />
              <span>{compatibilityWarning}</span>
            </span>
            {desktopBridge && (
              <button
                type="button"
                onClick={() => void onManualCheckUpdates()}
                className="font-semibold text-[#0A84FF] hover:underline"
              >
                Check for Updates
              </button>
            )}
          </div>
        )}

        <FloatingGlassToast banner={banner} onDismiss={() => setBanner(null)} />

        <main className={`relative z-10 flex-1 overflow-y-auto ${activeModule === "explorer" ? "px-1 pb-1" : "px-2 pb-5 pt-1.5"}`}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeModule}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.32, 0.72, 0, 1] }}
              className={activeModule === "explorer" ? "h-full" : undefined}
            >
          {activeModule === "overview" && (
            <OverviewView
              summary={summary}
              accounts={accounts}
              museActivity={museActivity}
              onNavigateModule={(m) => setActiveModule(m as ModuleKey)}
              onOpenFolderPath={(p) => {
                setCurrentPath(p);
                setActiveModule("explorer");
              }}
            />
          )}

          {activeModule === "explorer" && (
            <ExplorerView
              client={client}
              accounts={accounts}
              folderTree={folderTree}
              currentPath={currentPath}
              setCurrentPath={setCurrentPath}
              listing={listing}
              accountFilter={accountFilter}
              setAccountFilter={setAccountFilter}
              mimeFilter={mimeFilter}
              setMimeFilter={setMimeFilter}
              sortBy={sortBy}
              setSortBy={setSortBy}
              onRefresh={refreshCoreData}
              onUploadBrowserFiles={handleUploadBrowserFiles}
              onNativeDesktopUpload={handleNativeDesktopUpload}
              onDownloadFile={handleDownloadFile}
              onNavigateModule={(m) => setActiveModule(m as ModuleKey)}
              onBanner={showBanner}
            />
          )}

          {activeModule === "transfers" && (
            <TransferCenterView
              client={client}
              connectors={connectors}
              pendingReservationsBytes={summary?.pending_upload_reservations_bytes ?? 0}
              retentionDays={transferRetentionDays}
              onSaveRetentionDays={async (days) => {
                await client.updateSettings({ transfer_history_retention_days: { days } });
                setSettingsData(await client.getSettings());
              }}
              onBanner={showBanner}
            />
          )}

          {activeModule === "muse" && (
            <MuseActivityView
              client={client}
              onOpenFolderPath={(p) => {
                setCurrentPath(p);
                setActiveModule("explorer");
              }}
              retentionDays={museRetentionDays}
              onSaveRetentionDays={async (days) => {
                await client.updateSettings({ muse_activity_retention_days: { days } });
                setSettingsData(await client.getSettings());
              }}
              onBanner={showBanner}
            />
          )}

          {activeModule === "sync" && (
            <SyncAndDriveView
              accounts={accounts}
              desktopBridge={desktopBridge}
              desktopState={desktopState}
              onReloadDesktopState={onReloadDesktopState}
              onSyncAccount={async (aid) => {
                await client.syncGoogleAccount(aid);
                await refreshCoreData();
                showBanner("success", "Triggered Google Drive incremental delta sync.");
              }}
              onBanner={showBanner}
            />
          )}

          {activeModule === "hyperdisk" && (
            <HyperDiskWorkspace
              sdk={client}
              serverUrl={serverUrl || desktopState?.config.serverUrl || ""}
              accessToken={accessToken || ""}
            />
          )}

          {activeModule === "accounts" && (
            <AccountsPoolView
              client={client}
              accounts={accounts}
              onConnectOAuth={handleConnectGoogleAccount}
              onRefresh={refreshCoreData}
              onOpenSyncDrive={() => setActiveModule("sync")}
              hasDesktopDrive={Boolean(desktopBridge)}
            />
          )}

          {activeModule === "connectors" && (
            <MuseConnectorsView
              client={client}
              accounts={accounts}
              connectors={connectors}
              setConnectors={setConnectors}
              onOpenFolderPath={(p) => {
                setCurrentPath(p);
                setActiveModule("explorer");
              }}
              onRefresh={refreshCoreData}
              onBanner={showBanner}
            />
          )}

          {activeModule === "projects" && (
            <MuseProjectsView
              client={client}
              projects={projects}
              setProjects={setProjects}
              onOpenFolderPath={(p) => {
                setCurrentPath(p);
                setActiveModule("explorer");
              }}
              onRefresh={refreshCoreData}
              onBanner={showBanner}
            />
          )}

          {activeModule === "trash" && (
            <RecycleBinView
              client={client}
              trashItems={trashItems}
              setTrashItems={setTrashItems}
              onRefresh={refreshCoreData}
              onBanner={showBanner}
            />
          )}

          {activeModule === "security" && (
            <SecurityCenterView
              client={client}
              sessions={sessions}
              setSessions={setSessions}
              auditEvents={auditEvents}
              onBanner={showBanner}
            />
          )}

          {activeModule === "settings" && (
            <SettingsAboutView
              client={client}
              summary={summary}
              settingsData={settingsData}
              setSettingsData={setSettingsData}
              appearanceMode={appearanceMode}
              onChangeAppearance={onChangeAppearance}
              reducedTransparency={reducedTransparency}
              onToggleReducedTransparency={onToggleReducedTransparency}
              desktopBridge={desktopBridge}
              desktopState={desktopState}
              onReloadDesktopState={onReloadDesktopState}
              onCheckDesktopUpdates={desktopBridge ? onManualCheckUpdates : undefined}
              onRefresh={refreshCoreData}
              onBanner={showBanner}
            />
          )}

          {activeModule === "diagnostics" && (
            <DiagnosticsPerformanceView
              client={client}
              desktopBridge={desktopBridge}
              onBanner={showBanner}
            />
          )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Cryptographically Verified Desktop Update Dialog (Section 25) */}
      {updateModalInfo && updateModalInfo.updateAvailable && (
        <UpdateDialog
          info={updateModalInfo}
          progress={updateProgress}
          hasActiveTransfers={hasAnyActiveTransfers}
          onStartUpdate={async () => {
            if (!desktopBridge?.downloadAndInstallUpdate) return;
            try {
              const res = await desktopBridge.downloadAndInstallUpdate(updateModalInfo);
              if (res.status === "error" && res.message) {
                showBanner("error", res.message);
              }
            } catch (err) {
              setUpdateProgress({
                phase: "error",
                downloadedBytes: 0,
                totalBytes: updateModalInfo.installerSizeBytes || 0,
                percent: 0,
                speedBps: 0,
                message: err instanceof Error ? err.message : "Update failed.",
              });
            }
          }}
          onInstallReadyUpdate={
            desktopBridge?.installReadyUpdate
              ? async () => {
                  await desktopBridge.installReadyUpdate!();
                }
              : undefined
          }
          onRemindLater={() => {
            setUpdateModalInfo(null);
          }}
        />
      )}
    </div>
  );
}
