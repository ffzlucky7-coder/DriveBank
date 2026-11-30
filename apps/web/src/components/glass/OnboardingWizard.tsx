"use client";

import React, { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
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
import {
  AmbientMesh,
  AppleSprings,
  CapsuleButton,
  IconTile,
  IosSwitch,
  PillSegmentedControl,
} from "@/components/apple/LiquidPrimitives";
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
    <div className="apple-canvas relative flex min-h-screen flex-col justify-between overflow-hidden px-4 py-8 sm:px-8">
      <AmbientMesh />
      {desktopBridge && <div className="app-drag-region fixed inset-x-0 top-0 h-11" />}

      {/* Stepper Header */}
      <div className="relative z-10 mx-auto flex w-full max-w-3xl items-center justify-between pt-2">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-8 w-8" />
          <span className="font-display text-sm font-bold tracking-tight text-[#111113] dark:text-white">
            DriveBank V3
          </span>
        </div>

        <div className="hidden items-center gap-1.5 sm:flex">
          {STEP_LABELS.map((lbl, idx) => (
            <div key={lbl} className="flex items-center gap-1.5">
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                  idx === step
                    ? "bg-[#0A84FF] text-white shadow-xs"
                    : idx < step
                    ? "bg-[#30D158]/15 text-[#1C8B3A] dark:text-[#30D158]"
                    : "text-[#8E8E93]"
                }`}
              >
                {idx + 1}. {lbl}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Main Onboarding Card */}
      <div className="relative z-10 mx-auto my-auto w-full max-w-2xl py-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={AppleSprings.glass}
          className="db-glass-panel rounded-[32px] p-7 sm:p-10"
        >
          {error && (
            <div className="mb-5 rounded-[18px] border border-[#FF453A]/30 bg-[#FF453A]/10 px-4 py-3 text-xs font-medium text-[#C62828] dark:text-[#FF8A80]">
              {error}
            </div>
          )}

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
            >
              {/* SCREEN 1: WELCOME */}
              {step === 0 && (
                <div className="space-y-6 text-center">
                  <div className="mx-auto flex h-[84px] w-[84px] items-center justify-center rounded-[26px] border border-black/[0.06] bg-black/[0.03] p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:border-white/[0.1] dark:bg-white/[0.05]">
                    <BrandMark className="h-16 w-16" animated />
                  </div>

                  <div>
                    <span className="rounded-full bg-[#0A84FF]/[0.12] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#0A84FF]">
                      Apple Liquid Glass Edition
                    </span>
                    <h1 className="db-title-page mt-3">
                      All your drives. One intelligent workspace.
                    </h1>
                    <p className="mx-auto mt-2.5 max-w-lg text-sm text-[#6E6E73] dark:text-[#8E8E93]">
                      Unify multiple Google Drive accounts into a verified cloud storage bank with native Windows integration, zero-staging streaming, and scoped AI agent folder routing.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 text-left text-xs sm:grid-cols-3">
                    <div className="rounded-[22px] border border-black/[0.06] bg-black/[0.025] p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                      <IconTile tone="blue" size="sm" className="mb-2.5">
                        <Layers className="h-3.5 w-3.5" />
                      </IconTile>
                      <div className="font-semibold text-[#111113] dark:text-white">Pooled &amp; Physical Routing</div>
                      <div className="mt-1 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                        Route directly into real Google Drive folders or pool automatically across 30+ accounts.
                      </div>
                    </div>
                    <div className="rounded-[22px] border border-black/[0.06] bg-black/[0.025] p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                      <IconTile tone="purple" size="sm" className="mb-2.5">
                        <Sparkles className="h-3.5 w-3.5" />
                      </IconTile>
                      <div className="font-semibold text-[#111113] dark:text-white">27-Tool AI &amp; Muse Hub</div>
                      <div className="mt-1 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                        Grant least-privilege folder access to Muse, MCP clients, Python/TS SDKs, and CLIs.
                      </div>
                    </div>
                    <div className="rounded-[22px] border border-black/[0.06] bg-black/[0.025] p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                      <IconTile tone="green" size="sm" className="mb-2.5">
                        <ShieldCheck className="h-3.5 w-3.5" />
                      </IconTile>
                      <div className="font-semibold text-[#111113] dark:text-white">100% Self-Hosted &amp; Private</div>
                      <div className="mt-1 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                        AES-256-GCM encrypted OAuth vault, Windows DPAPI session storage, and SHA-256 verification.
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-center pt-2">
                    <CapsuleButton type="button" variant="primary" onClick={() => setStep(1)} className="px-7 py-3 text-sm">
                      Get Started
                      <ArrowRight className="h-4 w-4" />
                    </CapsuleButton>
                  </div>
                </div>
              )}

              {/* SCREEN 2: DEPLOYMENT MODE */}
              {step === 1 && (
                <div className="space-y-5">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-[#111113] dark:text-white">
                      Choose Your DriveBank Server
                    </h2>
                    <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                      Connect to an existing self-hosted DriveBank server, or launch your own server in minutes with Docker Compose.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setDeployMode("connect")}
                      className={`rounded-[22px] border p-4 text-left text-xs transition ${
                        deployMode === "connect"
                          ? "border-[#0A84FF] bg-[#0A84FF]/10"
                          : "border-black/[0.08] bg-black/[0.025] dark:border-white/[0.09] dark:bg-white/[0.04]"
                      }`}
                    >
                      <IconTile tone="blue" size="sm" className="mb-2.5">
                        <Server className="h-3.5 w-3.5" />
                      </IconTile>
                      <div className="font-semibold text-[#111113] dark:text-white">Connect to Existing Server</div>
                      <div className="mt-1 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                        Enter the HTTPS domain or localhost URL of your DriveBank deployment.
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setDeployMode("self_host");
                        if (!serverInput) setServerInput("http://127.0.0.1:8000");
                      }}
                      className={`rounded-[22px] border p-4 text-left text-xs transition ${
                        deployMode === "self_host"
                          ? "border-[#0A84FF] bg-[#0A84FF]/10"
                          : "border-black/[0.08] bg-black/[0.025] dark:border-white/[0.09] dark:bg-white/[0.04]"
                      }`}
                    >
                      <IconTile tone="green" size="sm" className="mb-2.5">
                        <Terminal className="h-3.5 w-3.5" />
                      </IconTile>
                      <div className="font-semibold text-[#111113] dark:text-white">Self-Host DriveBank</div>
                      <div className="mt-1 text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">
                        Deploy your own private server on Linux or Docker Desktop with zero vendor lock-in.
                      </div>
                    </button>
                  </div>

                  {deployMode === "self_host" && (
                    <div className="rounded-[20px] border border-white/[0.08] bg-[#111113] p-4 text-xs text-[#E5E5EA] dark:bg-[#0B0B0D]">
                      <div className="mb-2 flex items-center justify-between text-[11px] text-[#8E8E93]">
                        <span>One-Command Self-Hosting Bootstrap (Linux / Docker)</span>
                        <button
                          type="button"
                          onClick={() =>
                            void navigator.clipboard.writeText(
                              "git clone https://github.com/lucky-kuntal/DriveBank.git && cd DriveBank && bash scripts/install.sh"
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-full bg-white/[0.1] px-2.5 py-1 text-[10px] font-semibold text-[#64D2FF] hover:bg-white/[0.18]"
                        >
                          <Copy className="h-3 w-3" /> Copy
                        </button>
                      </div>
                      <pre className="overflow-x-auto font-mono text-[11px] text-[#30D158]">
{`git clone https://github.com/lucky-kuntal/DriveBank.git
cd DriveBank
bash scripts/install.sh`}
                      </pre>
                    </div>
                  )}

                  <form onSubmit={handleVerifyServer} className="space-y-4">
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-[#545458] dark:text-[#D1D1D6]">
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
                      <CapsuleButton type="button" variant="secondary" onClick={() => setStep(0)}>
                        <ArrowLeft className="h-3.5 w-3.5" /> Back
                      </CapsuleButton>
                      <CapsuleButton type="submit" variant="primary" disabled={busy}>
                        {busy ? "Verifying Server…" : "Verify & Continue"}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </CapsuleButton>
                    </div>
                  </form>
                </div>
              )}

              {/* SCREEN 3: SIGN IN OR FIRST ADMIN SETUP */}
              {step === 2 && (
                <form onSubmit={handleAuthSubmit} className="space-y-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-display text-2xl font-bold text-[#111113] dark:text-white">
                        {setupRequired ? "Create Principal Administrator" : "Sign In to DriveBank"}
                      </h2>
                      {serverInfo && (
                        <span className="rounded-full bg-[#30D158]/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#1C8B3A] dark:text-[#30D158]">
                          Server v{serverInfo.version} Verified
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                      {setupRequired
                        ? "Initialize the encrypted administrator account for your new DriveBank server."
                        : `Authenticate with ${normalizedUrl}. Session tokens are encrypted with Windows DPAPI.`}
                    </p>
                  </div>

                  {setupRequired && (
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[#545458] dark:text-[#D1D1D6]">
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
                    <label className="mb-1 block text-xs font-semibold text-[#545458] dark:text-[#D1D1D6]">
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
                    <label className="mb-1 block text-xs font-semibold text-[#545458] dark:text-[#D1D1D6]">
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
                      <label className="mb-1 block text-xs font-semibold text-[#545458] dark:text-[#D1D1D6]">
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
                    <CapsuleButton type="button" variant="secondary" onClick={() => setStep(1)}>
                      <ArrowLeft className="h-3.5 w-3.5" /> Server
                    </CapsuleButton>
                    <CapsuleButton type="submit" variant="primary" disabled={busy}>
                      <Lock className="h-3.5 w-3.5" />
                      {busy ? "Authenticating…" : setupRequired ? "Initialize Vault" : "Sign In"}
                    </CapsuleButton>
                  </div>
                </form>
              )}

              {/* SCREEN 4: CONNECT GOOGLE DRIVE */}
              {step === 3 && (
                <div className="space-y-5">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-[#111113] dark:text-white">
                      Connect Google Drive Storage
                    </h2>
                    <p className="mt-1 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                      Authorize one or more Google Drive accounts via OAuth 2.0 + PKCE. Existing Drive folders are automatically discovered and can be shared selectively with AI agents.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    <CapsuleButton type="button" variant="primary" onClick={() => void handleStartOAuth("read_write")}>
                      <Cloud className="h-4 w-4" />
                      Connect Google Drive (Read &amp; Write)
                    </CapsuleButton>
                    <CapsuleButton type="button" variant="secondary" onClick={() => void handleStartOAuth("read_only")}>
                      Connect Read-Only Drive
                    </CapsuleButton>
                    <CapsuleButton type="button" variant="secondary" onClick={() => void handleRefreshAccounts()}>
                      Refresh Connected Drives
                    </CapsuleButton>
                  </div>

                  {accounts.length > 0 ? (
                    <div className="space-y-2 rounded-[22px] border border-black/[0.07] bg-black/[0.025] p-4 text-xs dark:border-white/[0.09] dark:bg-white/[0.04]">
                      <div className="font-semibold text-[#111113] dark:text-white">
                        Connected Storage Accounts ({accounts.length})
                      </div>
                      {accounts.map((a) => (
                        <div
                          key={a.id}
                          className="flex items-center justify-between rounded-[14px] border border-black/[0.06] bg-white/80 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.05]"
                        >
                          <div>
                            <div className="font-semibold text-[#111113] dark:text-white">{a.display_name}</div>
                            <div className="text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">{a.email}</div>
                          </div>
                          <span className="tabular-nums font-bold text-[#1C8B3A] dark:text-[#30D158]">
                            {a.quota_known ? `${formatBytes(a.available_bytes)} free` : "Connected"}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-[20px] border border-dashed border-black/[0.12] p-4 text-xs text-[#6E6E73] dark:border-white/[0.14] dark:text-[#8E8E93]">
                      No Google Drive accounts connected yet — you can connect accounts now or anytime later in <strong>Google Accounts</strong>.
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2">
                    <CapsuleButton type="button" variant="secondary" onClick={() => setStep(2)}>
                      <ArrowLeft className="h-3.5 w-3.5" /> Back
                    </CapsuleButton>
                    <CapsuleButton type="button" variant="primary" onClick={() => setStep(4)}>
                      {accounts.length > 0 ? "Continue" : "Skip for Now"}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </CapsuleButton>
                  </div>
                </div>
              )}

              {/* SCREEN 5: PERSONALIZE */}
              {step === 4 && (
                <div className="space-y-5 text-xs">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-[#111113] dark:text-white">
                      Personalize Your Workspace
                    </h2>
                    <p className="mt-1 text-[#6E6E73] dark:text-[#8E8E93]">
                      Choose your Liquid Glass theme, notification chimes, and native Windows integration defaults.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-black/[0.06] bg-black/[0.025] p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                    <div className="font-semibold text-[#111113] dark:text-white">Appearance Mode</div>
                    <PillSegmentedControl<AppearanceMode>
                      layoutGroupId="onboardingAppearance"
                      value={appearanceMode}
                      onChange={onChangeAppearance}
                      options={[
                        { id: "system", label: "Auto", icon: <Sparkles className="h-3.5 w-3.5" /> },
                        { id: "light", label: "Light", icon: <Sun className="h-3.5 w-3.5" /> },
                        { id: "dark", label: "OLED Dark", icon: <Moon className="h-3.5 w-3.5" /> },
                      ]}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-black/[0.06] bg-black/[0.025] p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                    <div className="flex items-center gap-3">
                      <IosSwitch
                        checked={notifPrefs.soundsEnabled}
                        onChange={(nextVal) => {
                          const next = { ...notifPrefs, soundsEnabled: nextVal };
                          setNotifPrefs(next);
                          saveNotificationPrefs(next);
                        }}
                        ariaLabel="Enable transfer chimes"
                      />
                      <span className="font-semibold text-[#111113] dark:text-white">
                        Subtle Crystal Transfer Chimes
                      </span>
                    </div>

                    <CapsuleButton
                      type="button"
                      variant="secondary"
                      onClick={() => playDriveBankSound("upload-complete", { forceTest: true })}
                    >
                      <Volume2 className="h-3.5 w-3.5 text-[#0A84FF]" />
                      Play Test Sound
                    </CapsuleButton>
                  </div>

                  {desktopBridge && desktopState && (
                    <div className="space-y-3 rounded-[20px] border border-black/[0.06] bg-black/[0.025] p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#111113] dark:text-white">Default Download Folder</div>
                          <div className="font-mono text-[11px] text-[#6E6E73] dark:text-[#8E8E93]">{desktopState.config.downloadDir}</div>
                        </div>
                        <CapsuleButton
                          type="button"
                          variant="secondary"
                          onClick={async () => {
                            await desktopBridge.pickDownloadDir();
                            await onReloadDesktopState?.();
                          }}
                        >
                          <FolderOpen className="h-3.5 w-3.5" /> Choose
                        </CapsuleButton>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                        <div className="flex items-center gap-2 font-semibold text-[#111113] dark:text-white">
                          <HardDrive className="h-4 w-4 text-[#0A84FF]" />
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
                    <CapsuleButton type="button" variant="secondary" onClick={() => setStep(3)}>
                      <ArrowLeft className="h-3.5 w-3.5" /> Back
                    </CapsuleButton>
                    <CapsuleButton type="button" variant="primary" onClick={() => setStep(5)}>
                      Continue <ArrowRight className="h-3.5 w-3.5" />
                    </CapsuleButton>
                  </div>
                </div>
              )}

              {/* SCREEN 6: OPTIONAL AI WORKSPACE */}
              {step === 5 && (
                <div className="space-y-5 text-xs">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-[#111113] dark:text-white">
                      Connect an AI Workspace (Optional)
                    </h2>
                    <p className="mt-1 text-[#6E6E73] dark:text-[#8E8E93]">
                      Issue a scoped credential for Meta Muse, Claude/Cursor MCP clients, or custom Python &amp; TypeScript agents.
                    </p>
                  </div>

                  {!issuedConnector ? (
                    <form onSubmit={handleCreateAgentConnector} className="space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                          <label className="mb-1 block font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Connector Name</label>
                          <input
                            value={agentName}
                            onChange={(e) => setAgentName(e.target.value)}
                            className="db-input w-full"
                            required
                          />
                        </div>
                        <div>
                          <label className="mb-1 block font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Workspace Slug</label>
                          <input
                            value={agentWorkspace}
                            onChange={(e) => setAgentWorkspace(e.target.value)}
                            className="db-input w-full font-mono"
                            required
                          />
                        </div>
                        <div>
                          <label className="mb-1 block font-semibold text-[#6E6E73] dark:text-[#8E8E93]">Credential Prefix</label>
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
                      <CapsuleButton type="submit" variant="secondary" disabled={busy}>
                        <KeyRound className="h-3.5 w-3.5 text-[#0A84FF]" />
                        {busy ? "Generating Scoped Token…" : "Generate Scoped Agent Credential"}
                      </CapsuleButton>
                    </form>
                  ) : (
                    <div className="space-y-2.5 rounded-[20px] border border-[#30D158]/35 bg-[#30D158]/10 p-4">
                      <div className="font-bold text-[#1C8B3A] dark:text-[#30D158]">
                        Scoped Credential Created (Copy Once)
                      </div>
                      <div className="flex items-center gap-2 rounded-[14px] border border-black/[0.08] bg-white/85 p-2.5 font-mono text-[11px] dark:border-white/[0.1] dark:bg-[#0B0B0D]">
                        <span className="flex-1 break-all text-[#111113] dark:text-white">{issuedConnector.token}</span>
                        <CapsuleButton
                          type="button"
                          variant="primary"
                          onClick={() => void navigator.clipboard.writeText(issuedConnector.token)}
                          className="py-1"
                        >
                          <Copy className="h-3 w-3" /> Copy
                        </CapsuleButton>
                      </div>
                      <div className="font-mono text-[11px] text-[#545458] dark:text-[#D1D1D6]">
                        Remote Streamable HTTP MCP Endpoint: <strong>{issuedConnector.mcpUrl}</strong>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2">
                    <CapsuleButton type="button" variant="secondary" onClick={() => setStep(4)}>
                      <ArrowLeft className="h-3.5 w-3.5" /> Back
                    </CapsuleButton>
                    <CapsuleButton type="button" variant="primary" onClick={() => setStep(6)}>
                      {issuedConnector ? "Continue" : "Skip for Now"}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </CapsuleButton>
                  </div>
                </div>
              )}

              {/* SCREEN 7: READY */}
              {step === 6 && (
                <div className="space-y-6 text-center">
                  <IconTile tone="green" size="lg" className="mx-auto !h-16 !w-16 !rounded-[22px]">
                    <CheckCircle2 className="h-8 w-8" />
                  </IconTile>

                  <div>
                    <h2 className="db-title-page">Your Liquid Glass Workspace is Ready</h2>
                    <p className="mt-2 text-xs text-[#6E6E73] dark:text-[#8E8E93]">
                      Right-click any existing Google Drive folder in File Explorer and choose <strong>Grant agent access</strong> to share physical folders safely with Muse or AI agents.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3 rounded-[22px] border border-black/[0.06] bg-black/[0.025] p-4 text-left text-xs sm:grid-cols-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#8E8E93]">Server</div>
                      <div className="mt-0.5 truncate font-mono font-semibold text-[#111113] dark:text-white">
                        {serverInfo?.version || "3.0.0"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#8E8E93]">Google Drives</div>
                      <div className="mt-0.5 tabular-nums font-bold text-[#111113] dark:text-white">
                        {accounts.length} connected
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#8E8E93]">Appearance</div>
                      <div className="mt-0.5 capitalize font-semibold text-[#111113] dark:text-white">{appearanceMode}</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-[#8E8E93]">AI Connector</div>
                      <div className="mt-0.5 font-semibold text-[#1C8B3A] dark:text-[#30D158]">
                        {issuedConnector ? "Provisioned" : "Ready anytime"}
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-center pt-1">
                    <CapsuleButton type="button" variant="primary" onClick={finishOnboarding} className="px-7 py-3 text-sm">
                      Open DriveBank Workspace
                      <ArrowRight className="h-4 w-4" />
                    </CapsuleButton>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </motion.div>
      </div>

      <div className="relative z-10 text-center text-[11px] text-[#8E8E93]">
        DriveBank V3.0.0 • Apache License 2.0 • Open Source Cloud Storage Platform
      </div>
    </div>
  );
}
