"use client";

import React, { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cloud,
  Copy,
  FolderOpen,
  HardDrive,
  KeyRound,
  Layers,
  Lock,
  Moon,
  Server,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Volume2,
} from "lucide-react";
import { ALL_CONNECTOR_PERMISSIONS } from "@drivebank/shared";
import { DriveBankClient } from "@drivebank/sdk";
import type { GoogleAccountDTO, ServerVersionCompatibilityDTO } from "@drivebank/shared";
import { formatBytes } from "@/lib/format";
import {
  loadNotificationPrefs,
  playDriveBankSound,
  saveNotificationPrefs,
} from "@/lib/sound";
import { BrandMark } from "./BrandMark";
import type { DesktopBridgeHandle, DesktopStateSnapshot } from "./SyncAndDriveView";

export type AppearanceMode = "system" | "light" | "dark";

interface OnboardingWizardProps {
  initialServerUrl: string;
  initialStep?: number;
  appearanceMode: AppearanceMode;
  onChangeAppearance: (mode: AppearanceMode) => void;
  desktopBridge?: DesktopBridgeHandle;
  desktopState?: DesktopStateSnapshot | null;
  onReloadDesktopState?: () => Promise<void>;
  onComplete: (result: {
    serverUrl: string;
    token: string;
    csrfToken: string;
    userLabel: string;
    isAdmin: boolean;
  }) => void;
}

const STEP_LABELS = [
  "Welcome",
  "Server",
  "Sign In",
  "Google Drive",
  "Personalize",
  "AI Agents",
  "Ready",
];

export function OnboardingWizard({
  initialServerUrl,
  initialStep = 0,
  appearanceMode,
  onChangeAppearance,
  desktopBridge,
  desktopState,
  onReloadDesktopState,
  onComplete,
}: OnboardingWizardProps) {
  const [step, setStep] = useState<number>(initialStep);
  const [deployMode, setDeployMode] = useState<"connect" | "self_host">("connect");
  const [serverInput, setServerInput] = useState<string>(initialServerUrl || "");
  const [serverInfo, setServerInfo] = useState<ServerVersionCompatibilityDTO | null>(null);
  const [setupRequired, setSetupRequired] = useState<boolean>(false);

  const [fullName, setFullName] = useState("Workspace Administrator");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [mfaNeeded, setMfaNeeded] = useState(false);

  const [sessionAuth, setSessionAuth] = useState<{
    serverUrl: string;
    token: string;
    csrfToken: string;
    userLabel: string;
    isAdmin: boolean;
  } | null>(null);

  const [accounts, setAccounts] = useState<GoogleAccountDTO[]>([]);
  const [notifPrefs, setNotifPrefs] = useState(() => loadNotificationPrefs());

  const [agentName, setAgentName] = useState("Muse Studio Agent");
  const [agentWorkspace, setAgentWorkspace] = useState("Studio-01");
  const [agentKind, setAgentKind] = useState<"muse" | "agent">("muse");
  const [issuedConnector, setIssuedConnector] = useState<{
    token: string;
    mcpUrl: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalizedUrl = serverInput.trim().replace(/\/+$/, "");

  const handleVerifyServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!normalizedUrl.startsWith("https://") && !normalizedUrl.startsWith("http://")) {
      setError("Enter a complete URL starting with https:// or http://localhost:8000");
      return;
    }
    setBusy(true);
    try {
      const probeClient = new DriveBankClient({ baseUrl: normalizedUrl });
      const [ver, setup] = await Promise.all([
        probeClient.getVersionInfo(),
        probeClient.getSetupStatus(),
      ]);
      setServerInfo(ver);
      setSetupRequired(setup.setup_required);
      window.localStorage.setItem("drivebank_server_url", normalizedUrl);
      await desktopBridge?.saveSession({ serverUrl: normalizedUrl });
      setStep(2);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Cannot connect to ${normalizedUrl}: ${err.message}`
          : "Server verification failed. Check the URL and network connection."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const c = new DriveBankClient({ baseUrl: normalizedUrl });
      if (setupRequired) {
        await c.setupAdmin(email.trim(), password, fullName.trim() || "Workspace Administrator");
      }
      const loginRes = await c.login(
        email.trim(),
        password,
        totpCode || undefined,
        desktopBridge ? "DriveBank Desktop v3.0" : "DriveBank Web v3.0"
      );
      window.localStorage.setItem("drivebank_server_url", normalizedUrl);
      window.localStorage.setItem("drivebank_token", loginRes.access_token);
      window.localStorage.setItem("drivebank_csrf", loginRes.csrf_token);
      await desktopBridge?.saveSession({ serverUrl: normalizedUrl, token: loginRes.access_token });

      setSessionAuth({
        serverUrl: normalizedUrl,
        token: loginRes.access_token,
        csrfToken: loginRes.csrf_token,
        userLabel: loginRes.user.email,
        isAdmin: true,
      });

      const connected = await c.listGoogleAccounts().catch(() => []);
      setAccounts(connected);
      setStep(3);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Authentication failed";
      if (msg === "MFA_REQUIRED") {
        setMfaNeeded(true);
        setError("Enter your 6-digit authenticator verification code.");
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const authedClient = sessionAuth
    ? new DriveBankClient({
        baseUrl: sessionAuth.serverUrl,
        token: sessionAuth.token,
        csrfToken: sessionAuth.csrfToken,
      })
    : null;

  const handleStartOAuth = async (mode: "read_write" | "read_only") => {
    if (!authedClient) return;
    setError(null);
    try {
      const res = await authedClient.startGoogleOAuth(mode);
      window.open(res.authorization_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google OAuth start failed");
    }
  };

  const handleRefreshAccounts = async () => {
    if (!authedClient) return;
    const list = await authedClient.listGoogleAccounts().catch(() => []);
    setAccounts(list);
  };

  const handleCreateAgentConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authedClient) return;
    setBusy(true);
    setError(null);
    try {
      const created = await authedClient.createConnector({
        name: agentName.trim(),
        workspace_slug: agentWorkspace.trim() || "Studio-01",
        integration_type: "universal",
        agent_kind: agentKind,
        permissions: ALL_CONNECTOR_PERMISSIONS,
        read_only_mode: false,
        allow_all_drives: false,
        allow_cross_workspace: false,
        expires_in_days: 90,
      });
      setIssuedConnector({
        token: created.scoped_credential_once,
        mcpUrl: `${normalizedUrl}/mcp`,
      });
      playDriveBankSound("verify-complete", { forceTest: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connector provisioning failed");
    } finally {
      setBusy(false);
    }
  };

  const finishOnboarding = () => {
    if (!sessionAuth) return;
    window.localStorage.setItem("drivebank_v3_onboarded", "1");
    playDriveBankSound("upload-complete");
    onComplete(sessionAuth);
  };

  return (
    <div className="db-ambient-bg relative flex min-h-screen flex-col justify-between px-4 py-8 sm:px-8">
      {desktopBridge && <div className="app-drag-region fixed inset-x-0 top-0 h-11" />}

      {/* Stepper Header */}
      <div className="mx-auto flex w-full max-w-3xl items-center justify-between pt-2">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-8 w-8" />
          <span className="font-display text-sm font-extrabold tracking-tight text-ink dark:text-white">
            DriveBank V3
          </span>
        </div>

        <div className="hidden items-center gap-1.5 sm:flex">
          {STEP_LABELS.map((lbl, idx) => (
            <div key={lbl} className="flex items-center gap-1.5">
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                  idx === step
                    ? "bg-glacier-500 text-white shadow-xs"
                    : idx < step
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "text-slate-400"
                }`}
              >
                {idx + 1}. {lbl}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Main Onboarding Card */}
      <div className="mx-auto my-auto w-full max-w-2xl py-6">
        <div className="db-glass-panel db-animate-enter rounded-[30px] p-7 sm:p-10">
          {error && (
            <div className="mb-5 rounded-2xl border border-red-200 bg-red-50/95 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/60 dark:text-red-200">
              {error}
            </div>
          )}

          {/* SCREEN 1: WELCOME */}
          {step === 0 && (
            <div className="space-y-6 text-center">
              <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-[26px] bg-glacier-500/10 p-3 dark:bg-glacier-400/15">
                <BrandMark className="h-16 w-16" animated />
              </div>

              <div>
                <span className="rounded-full bg-glacier-500/12 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-glacier-600 dark:text-glacier-300">
                  Liquid Glass Open Source Edition
                </span>
                <h1 className="db-title-page mt-3">
                  All your drives. One intelligent workspace.
                </h1>
                <p className="mx-auto mt-2.5 max-w-lg text-sm text-slate-500 dark:text-slate-400">
                  Unify multiple Google Drive accounts into a verified cloud storage bank with native Windows integration, zero-staging streaming, and scoped AI agent folder routing.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 text-left text-xs sm:grid-cols-3">
                <div className="rounded-2xl border border-slate-200/80 bg-crystal/75 p-4 dark:border-slate-800 dark:bg-night-900/70">
                  <Layers className="mb-2 h-5 w-5 text-glacier-500" />
                  <div className="font-bold text-ink dark:text-white">Pooled & Physical Routing</div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Route directly into real Google Drive folders or pool automatically across 30+ accounts.
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 bg-crystal/75 p-4 dark:border-slate-800 dark:bg-night-900/70">
                  <Sparkles className="mb-2 h-5 w-5 text-glacier-500" />
                  <div className="font-bold text-ink dark:text-white">27-Tool AI & Muse Hub</div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Grant least-privilege folder access to Muse, MCP clients, Python/TS SDKs, and CLIs.
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 bg-crystal/75 p-4 dark:border-slate-800 dark:bg-night-900/70">
                  <ShieldCheck className="mb-2 h-5 w-5 text-emerald-500" />
                  <div className="font-bold text-ink dark:text-white">100% Self-Hosted & Private</div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    AES-256-GCM encrypted OAuth vault, Windows DPAPI session storage, and SHA-256 verification.
                  </div>
                </div>
              </div>

              <div className="flex justify-center pt-2">
                <button type="button" onClick={() => setStep(1)} className="db-btn-primary px-6 py-3 text-sm">
                  Get Started
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* SCREEN 2: DEPLOYMENT MODE */}
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h2 className="font-display text-2xl font-extrabold text-ink dark:text-white">
                  Choose Your DriveBank Server
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Connect to an existing self-hosted DriveBank server, or launch your own server in minutes with Docker Compose.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setDeployMode("connect")}
                  className={`rounded-2xl border p-4 text-left text-xs transition ${
                    deployMode === "connect"
                      ? "border-glacier-500 bg-glacier-50/80 dark:border-glacier-400 dark:bg-glacier-500/12"
                      : "border-slate-200/85 bg-white/80 dark:border-slate-800 dark:bg-night-900/70"
                  }`}
                >
                  <Server className="mb-2 h-5 w-5 text-glacier-500" />
                  <div className="font-bold text-ink dark:text-white">Connect to Existing Server</div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Enter the HTTPS domain or localhost URL of your DriveBank deployment.
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDeployMode("self_host");
                    if (!serverInput) setServerInput("http://127.0.0.1:8000");
                  }}
                  className={`rounded-2xl border p-4 text-left text-xs transition ${
                    deployMode === "self_host"
                      ? "border-glacier-500 bg-glacier-50/80 dark:border-glacier-400 dark:bg-glacier-500/12"
                      : "border-slate-200/85 bg-white/80 dark:border-slate-800 dark:bg-night-900/70"
                  }`}
                >
                  <Terminal className="mb-2 h-5 w-5 text-emerald-500" />
                  <div className="font-bold text-ink dark:text-white">Self-Host DriveBank</div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Deploy your own private server on Linux or Docker Desktop with zero vendor lock-in.
                  </div>
                </button>
              </div>

              {deployMode === "self_host" && (
                <div className="rounded-2xl border border-slate-200/85 bg-night-950 p-4 text-xs text-slate-200">
                  <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
                    <span>One-Command Self-Hosting Bootstrap (Linux / Docker)</span>
                    <button
                      type="button"
                      onClick={() =>
                        void navigator.clipboard.writeText(
                          "git clone https://github.com/lucky-kuntal/DriveBank.git && cd DriveBank && bash scripts/install.sh"
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[10px] font-semibold text-sky-300 hover:bg-slate-700"
                    >
                      <Copy className="h-3 w-3" /> Copy
                    </button>
                  </div>
                  <pre className="overflow-x-auto font-mono text-[11px] text-emerald-300">
{`git clone https://github.com/lucky-kuntal/DriveBank.git
cd DriveBank
bash scripts/install.sh`}
                  </pre>
                </div>
              )}

              <form onSubmit={handleVerifyServer} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-ink dark:text-slate-200">
                    DriveBank Server URL
                  </label>
                  <input
                    type="url"
                    value={serverInput}
                    onChange={(e) => setServerInput(e.target.value)}
                    placeholder="https://drivebank.example.com or http://127.0.0.1:8000"
                    className="db-input w-full font-mono"
                    required
                  />
                </div>

                <div className="flex items-center justify-between pt-2">
                  <button type="button" onClick={() => setStep(0)} className="db-btn-secondary">
                    <ArrowLeft className="h-3.5 w-3.5" /> Back
                  </button>
                  <button type="submit" disabled={busy} className="db-btn-primary">
                    {busy ? "Verifying Server…" : "Verify & Continue"}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* SCREEN 3: SIGN IN OR FIRST ADMIN SETUP */}
          {step === 2 && (
            <form onSubmit={handleAuthSubmit} className="space-y-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-2xl font-extrabold text-ink dark:text-white">
                    {setupRequired ? "Create Principal Administrator" : "Sign In to DriveBank"}
                  </h2>
                  {serverInfo && (
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                      Server v{serverInfo.version} Verified
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {setupRequired
                    ? "Initialize the encrypted administrator account for your new DriveBank server."
                    : `Authenticate with ${normalizedUrl}. Session tokens are encrypted with Windows DPAPI.`}
                </p>
              </div>

              {setupRequired && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink dark:text-slate-200">
                    Administrator Name
                  </label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="db-input w-full"
                    required
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink dark:text-slate-200">
                  Administrator Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@example.com"
                  className="db-input w-full"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink dark:text-slate-200">
                  Password {setupRequired && "(12+ characters recommended)"}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={setupRequired ? 12 : 1}
                  className="db-input w-full"
                  required
                />
              </div>

              {mfaNeeded && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink dark:text-slate-200">
                    6-Digit Authenticator Code
                  </label>
                  <input
                    type="text"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    className="db-input w-full font-mono"
                  />
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button type="button" onClick={() => setStep(1)} className="db-btn-secondary">
                  <ArrowLeft className="h-3.5 w-3.5" /> Server
                </button>
                <button type="submit" disabled={busy} className="db-btn-primary">
                  <Lock className="h-3.5 w-3.5" />
                  {busy ? "Authenticating…" : setupRequired ? "Initialize Vault" : "Sign In"}
                </button>
              </div>
            </form>
          )}

          {/* SCREEN 4: CONNECT GOOGLE DRIVE */}
          {step === 3 && (
            <div className="space-y-5">
              <div>
                <h2 className="font-display text-2xl font-extrabold text-ink dark:text-white">
                  Connect Google Drive Storage
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Authorize one or more Google Drive accounts via OAuth 2.0 + PKCE. Existing Drive folders are automatically discovered and can be shared selectively with AI agents.
                </p>
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleStartOAuth("read_write")}
                  className="db-btn-primary"
                >
                  <Cloud className="h-4 w-4" />
                  Connect Google Drive (Read & Write)
                </button>
                <button
                  type="button"
                  onClick={() => void handleStartOAuth("read_only")}
                  className="db-btn-secondary"
                >
                  Connect Read-Only Drive
                </button>
                <button
                  type="button"
                  onClick={() => void handleRefreshAccounts()}
                  className="db-btn-secondary"
                >
                  Refresh Connected Drives
                </button>
              </div>

              {accounts.length > 0 ? (
                <div className="space-y-2 rounded-2xl border border-slate-200/80 bg-crystal/75 p-4 text-xs dark:border-slate-800 dark:bg-night-900/70">
                  <div className="font-bold text-ink dark:text-white">
                    Connected Storage Accounts ({accounts.length})
                  </div>
                  {accounts.map((a) => (
                    <div key={a.id} className="flex items-center justify-between rounded-xl bg-white/85 px-3 py-2 dark:bg-night-800">
                      <div>
                        <div className="font-semibold text-ink dark:text-white">{a.display_name}</div>
                        <div className="text-[11px] text-slate-500">{a.email}</div>
                      </div>
                      <span className="tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                        {a.quota_known ? `${formatBytes(a.available_bytes)} free` : "Connected"}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-200 p-4 text-xs text-slate-500 dark:border-slate-700/80 dark:text-slate-400">
                  No Google Drive accounts connected yet — you can connect accounts now or anytime later in <strong>Google Accounts</strong>.
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button type="button" onClick={() => setStep(2)} className="db-btn-secondary">
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </button>
                <button type="button" onClick={() => setStep(4)} className="db-btn-primary">
                  {accounts.length > 0 ? "Continue" : "Skip for Now"}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* SCREEN 5: PERSONALIZE */}
          {step === 4 && (
            <div className="space-y-5 text-xs">
              <div>
                <h2 className="font-display text-2xl font-extrabold text-ink dark:text-white">
                  Personalize Your Workspace
                </h2>
                <p className="mt-1 text-slate-500 dark:text-slate-400">
                  Choose your Liquid Glass theme, notification chimes, and native Windows integration defaults.
                </p>
              </div>

              <div>
                <div className="mb-2 font-semibold text-ink dark:text-slate-200">Appearance Mode</div>
                <div className="grid grid-cols-3 gap-2.5">
                  {(
                    [
                      ["system", "System Sync", Sparkles],
                      ["light", "Cloud Crystal", Sun],
                      ["dark", "Midnight Glass", Moon],
                    ] as const
                  ).map(([val, lbl, Icon]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => onChangeAppearance(val)}
                      className={`flex items-center justify-center gap-2 rounded-2xl border py-3 font-semibold transition ${
                        appearanceMode === val
                          ? "border-glacier-500 bg-glacier-500 text-white shadow-xs"
                          : "border-slate-200 bg-white/85 text-ink dark:border-slate-700 dark:bg-night-800 dark:text-slate-200"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-crystal/75 p-4 dark:border-slate-800 dark:bg-night-900/70">
                <label className="flex items-center gap-2.5 font-semibold text-ink dark:text-white">
                  <input
                    type="checkbox"
                    checked={notifPrefs.soundsEnabled}
                    onChange={(e) => {
                      const next = { ...notifPrefs, soundsEnabled: e.target.checked };
                      setNotifPrefs(next);
                      saveNotificationPrefs(next);
                    }}
                    className="h-4 w-4 rounded text-glacier-500"
                  />
                  Subtle Crystal Transfer Chimes
                </label>

                <button
                  type="button"
                  onClick={() => playDriveBankSound("upload-complete", { forceTest: true })}
                  className="db-btn-secondary"
                >
                  <Volume2 className="h-3.5 w-3.5 text-glacier-500" />
                  Play Test Sound
                </button>
              </div>

              {desktopBridge && desktopState && (
                <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-crystal/75 p-4 dark:border-slate-800 dark:bg-night-900/70">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-ink dark:text-white">Default Download Folder</div>
                      <div className="font-mono text-[11px] text-slate-500">{desktopState.config.downloadDir}</div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await desktopBridge.pickDownloadDir();
                        await onReloadDesktopState?.();
                      }}
                      className="db-btn-secondary"
                    >
                      <FolderOpen className="h-3.5 w-3.5" /> Choose
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-3 dark:border-slate-800">
                    <div className="flex items-center gap-2 font-semibold text-ink dark:text-white">
                      <HardDrive className="h-4 w-4 text-glacier-500" />
                      Preferred Windows Virtual Drive Letter
                    </div>
                    <select
                      value={desktopState.config.preferredDriveLetter}
                      onChange={async (e) => {
                        await desktopBridge.updatePreferences({ preferredDriveLetter: e.target.value });
                        await onReloadDesktopState?.();
                      }}
                      className="db-input py-1"
                    >
                      {["Z", "Y", "X", "W", "V", "M"].map((l) => (
                        <option key={l} value={l}>
                          Drive {l}:
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button type="button" onClick={() => setStep(3)} className="db-btn-secondary">
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </button>
                <button type="button" onClick={() => setStep(5)} className="db-btn-primary">
                  Continue <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* SCREEN 6: OPTIONAL AI WORKSPACE */}
          {step === 5 && (
            <div className="space-y-5 text-xs">
              <div>
                <h2 className="font-display text-2xl font-extrabold text-ink dark:text-white">
                  Connect an AI Workspace (Optional)
                </h2>
                <p className="mt-1 text-slate-500 dark:text-slate-400">
                  Issue a scoped credential for Meta Muse, Claude/Cursor MCP clients, or custom Python & TypeScript agents.
                </p>
              </div>

              {!issuedConnector ? (
                <form onSubmit={handleCreateAgentConnector} className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block font-semibold text-slate-500">Connector Name</label>
                      <input
                        value={agentName}
                        onChange={(e) => setAgentName(e.target.value)}
                        className="db-input w-full"
                        required
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold text-slate-500">Workspace Slug</label>
                      <input
                        value={agentWorkspace}
                        onChange={(e) => setAgentWorkspace(e.target.value)}
                        className="db-input w-full font-mono"
                        required
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold text-slate-500">Credential Prefix</label>
                      <select
                        value={agentKind}
                        onChange={(e) => setAgentKind(e.target.value as "muse" | "agent")}
                        className="db-input w-full"
                      >
                        <option value="muse">Muse (dbk_muse_…)</option>
                        <option value="agent">AI Agent (dbk_agent_…)</option>
                      </select>
                    </div>
                  </div>
                  <button type="submit" disabled={busy} className="db-btn-secondary">
                    <KeyRound className="h-3.5 w-3.5 text-glacier-500" />
                    {busy ? "Generating Scoped Token…" : "Generate Scoped Agent Credential"}
                  </button>
                </form>
              ) : (
                <div className="space-y-2.5 rounded-2xl border border-emerald-400/50 bg-emerald-50/70 p-4 dark:bg-emerald-950/35">
                  <div className="font-bold text-emerald-800 dark:text-emerald-200">
                    Scoped Credential Created (Copy Once)
                  </div>
                  <div className="flex items-center gap-2 rounded-xl bg-white p-2.5 font-mono text-[11px] dark:bg-night-950">
                    <span className="flex-1 break-all">{issuedConnector.token}</span>
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard.writeText(issuedConnector.token)}
                      className="db-btn-primary py-1"
                    >
                      <Copy className="h-3 w-3" /> Copy
                    </button>
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    Remote Streamable HTTP MCP Endpoint: <strong>{issuedConnector.mcpUrl}</strong>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button type="button" onClick={() => setStep(4)} className="db-btn-secondary">
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </button>
                <button type="button" onClick={() => setStep(6)} className="db-btn-primary">
                  {issuedConnector ? "Continue" : "Skip for Now"}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* SCREEN 7: READY */}
          {step === 6 && (
            <div className="space-y-6 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-emerald-500/15 text-emerald-500">
                <CheckCircle2 className="h-9 w-9" />
              </div>

              <div>
                <h2 className="db-title-page">Your Cloud Crystal Workspace is Ready</h2>
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Right-click any existing Google Drive folder in File Explorer and choose <strong>Grant agent access</strong> to share physical folders safely with Muse or AI agents.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200/80 bg-crystal/75 p-4 text-left text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-night-900/70">
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Server</div>
                  <div className="mt-0.5 truncate font-mono font-semibold text-ink dark:text-white">
                    {serverInfo?.version || "3.0.0"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Google Drives</div>
                  <div className="mt-0.5 tabular-nums font-bold text-ink dark:text-white">
                    {accounts.length} connected
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Appearance</div>
                  <div className="mt-0.5 capitalize font-semibold text-ink dark:text-white">{appearanceMode}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">AI Connector</div>
                  <div className="mt-0.5 font-semibold text-emerald-600 dark:text-emerald-400">
                    {issuedConnector ? "Provisioned" : "Ready anytime"}
                  </div>
                </div>
              </div>

              <div className="flex justify-center pt-1">
                <button type="button" onClick={finishOnboarding} className="db-btn-primary px-7 py-3 text-sm">
                  Open DriveBank Workspace
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="text-center text-[11px] text-slate-400">
        DriveBank V3.0.0 • Apache License 2.0 • Open Source Cloud Storage Platform
      </div>
    </div>
  );
}
