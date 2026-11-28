import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Official DriveBank Open-Source Release Update Public Key (Ed25519).
 * The corresponding private signing key is strictly held offline outside the repository.
 * Every auto-update manifest and installer binary MUST pass both Ed25519 signature verification
 * and SHA-256 digest verification before execution is permitted.
 */
export const DRIVEBANK_UPDATE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA65Md4JZ5RfJMylAHEMGGKvY9QJm/Nps2K6tzPxSAi0s=
-----END PUBLIC KEY-----`;

export const GITHUB_LATEST_MANIFEST_URL =
  "https://github.com/lucky-kuntal/DriveBank/releases/latest/download/release-manifest.json";

export interface SignedArtifactEntry {
  filename: string;
  kind?: "nsis" | "msi" | "portable" | "checksums" | "sbom";
  size_bytes: number;
  sha256: string;
  ed25519_signature_b64?: string;
  download_url: string;
}

export interface SignedReleaseManifest {
  version: string;
  channel?: "stable" | "beta";
  published_at?: string;
  min_server_version?: string;
  api_protocol_version?: string;
  code_signed?: boolean;
  release_notes?: string[];
  smartscreen_disclosure?: string;
  release_page_url?: string;
  artifacts: SignedArtifactEntry[];
  manifest_ed25519_signature_b64?: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  channel: "stable" | "beta";
  updateAvailable: boolean;
  ed25519Verified: boolean;
  codeSigned: boolean;
  releaseNotes: string[];
  smartscreenDisclosure: string;
  installerUrl?: string;
  installerFilename?: string;
  installerSizeBytes?: number;
  installerSha256?: string;
  ed25519SignatureB64?: string;
  releasePageUrl?: string;
  autoInstallAllowed: boolean;
}

export interface UpdateDownloadProgress {
  phase:
    | "idle"
    | "downloading"
    | "verifying"
    | "ready_to_install"
    | "deferred_active_transfers"
    | "error";
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBps: number;
  message?: string;
}

export function isPortableBuild(): boolean {
  return Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
}

export function compareSemver(a: string, b: string): number {
  const cleanA = a.trim().replace(/^v/i, "");
  const cleanB = b.trim().replace(/^v/i, "");
  const [coreA, preA] = cleanA.split("-", 2);
  const [coreB, preB] = cleanB.split("-", 2);
  const pa = coreA.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = coreB.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) {
      return (pa[i] || 0) - (pb[i] || 0);
    }
  }
  if (!preA && preB) return 1;
  if (preA && !preB) return -1;
  if (preA && preB) return preA.localeCompare(preB);
  return 0;
}

export function buildCanonicalManifestPayload(manifest: {
  version: string;
  channel?: string;
  artifacts: Array<{ filename: string; size_bytes: number; sha256: string }>;
}): string {
  const ch = manifest.channel || "stable";
  const sorted = [...manifest.artifacts]
    .sort((x, y) => x.filename.localeCompare(y.filename))
    .map((a) => `${a.filename}:${a.size_bytes}:${a.sha256.toLowerCase()}`)
    .join("\n");
  return `drivebank-release-manifest-v1\n${manifest.version}\n${ch}\n${sorted}`;
}

export function buildCanonicalArtifactPayload(input: {
  version: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
}): string {
  return `drivebank-artifact-v1\n${input.version}\n${input.filename}\n${input.sizeBytes}\n${input.sha256.toLowerCase()}`;
}

export function verifyEd25519Detached(
  canonicalPayload: string,
  signatureB64: string | undefined,
  publicKeyPem: string = DRIVEBANK_UPDATE_PUBLIC_KEY_PEM
): boolean {
  if (!signatureB64 || typeof signatureB64 !== "string") return false;
  try {
    const sigBuf = Buffer.from(signatureB64, "base64");
    if (sigBuf.length !== 64) return false;
    return crypto.verify(
      null,
      Buffer.from(canonicalPayload, "utf-8"),
      publicKeyPem,
      sigBuf
    );
  } catch {
    return false;
  }
}

export function evaluateReleaseManifest(
  manifest: SignedReleaseManifest,
  currentVersion: string,
  requestedChannel: "stable" | "beta" = "stable",
  publicKeyPem: string = DRIVEBANK_UPDATE_PUBLIC_KEY_PEM
): UpdateCheckResult {
  const channel = manifest.channel === "beta" ? "beta" : requestedChannel;
  const installer =
    manifest.artifacts.find(
      (a) => a.filename.includes("Setup") && a.filename.endsWith(".exe")
    ) || manifest.artifacts.find((a) => a.filename.endsWith(".exe"));

  const manifestSigOk = verifyEd25519Detached(
    buildCanonicalManifestPayload({
      version: manifest.version,
      channel: manifest.channel || "stable",
      artifacts: manifest.artifacts,
    }),
    manifest.manifest_ed25519_signature_b64,
    publicKeyPem
  );

  const artifactSigOk = installer
    ? verifyEd25519Detached(
        buildCanonicalArtifactPayload({
          version: manifest.version,
          filename: installer.filename,
          sizeBytes: installer.size_bytes,
          sha256: installer.sha256,
        }),
        installer.ed25519_signature_b64,
        publicKeyPem
      )
    : false;

  const ed25519Verified = Boolean(manifestSigOk && artifactSigOk);
  const updateAvailable = compareSemver(manifest.version, currentVersion) > 0;
  const portable = isPortableBuild();

  return {
    currentVersion,
    latestVersion: manifest.version,
    channel,
    updateAvailable,
    ed25519Verified,
    codeSigned: Boolean(manifest.code_signed),
    releaseNotes:
      manifest.release_notes && manifest.release_notes.length > 0
        ? manifest.release_notes
        : [`DriveBank Desktop v${manifest.version} (${channel})`],
    smartscreenDisclosure:
      manifest.smartscreen_disclosure ||
      (portable
        ? "Portable build detected: download the latest DriveBank-Portable executable from GitHub Releases to replace your portable binary."
        : "Open-source Authenticode notice: Windows SmartScreen may prompt on first run if no commercial OV/EV Authenticode certificate is attached. DriveBank independently enforces Ed25519 cryptographic signature and SHA-256 verification before launching any update."),
    installerUrl: installer?.download_url,
    installerFilename: installer?.filename,
    installerSizeBytes: installer?.size_bytes,
    installerSha256: installer?.sha256,
    ed25519SignatureB64: installer?.ed25519_signature_b64,
    releasePageUrl:
      manifest.release_page_url ||
      `https://github.com/lucky-kuntal/DriveBank/releases/tag/v${manifest.version}`,
    // Mandatory Security Rule: NEVER allow automatic installation of unsigned or unverified updates!
    autoInstallAllowed: Boolean(
      updateAvailable && ed25519Verified && installer?.sha256 && installer?.download_url && !portable
    ),
  };
}

export async function checkVerifiedDesktopUpdates(
  serverUrl: string,
  currentVersion: string,
  channel: "stable" | "beta" = "stable",
  publicKeyPem: string = DRIVEBANK_UPDATE_PUBLIC_KEY_PEM
): Promise<UpdateCheckResult> {
  const candidateUrls: string[] = [];
  if (serverUrl && (serverUrl.startsWith("https://") || serverUrl.startsWith("http://localhost") || serverUrl.startsWith("http://127.0.0.1"))) {
    candidateUrls.push(`${serverUrl.replace(/\/+$/, "")}/api/v1/releases/latest?channel=${channel}`);
  }
  candidateUrls.push(GITHUB_LATEST_MANIFEST_URL);

  let lastErr: Error | null = null;
  for (const url of candidateUrls) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        lastErr = new Error(`Manifest check HTTP ${res.status} from ${url}`);
        continue;
      }
      const manifest = (await res.json()) as SignedReleaseManifest;
      if (!manifest || !manifest.version || !Array.isArray(manifest.artifacts)) {
        lastErr = new Error("Invalid release manifest structure.");
        continue;
      }
      return evaluateReleaseManifest(manifest, currentVersion, channel, publicKeyPem);
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastErr || new Error("Unable to reach update manifest endpoint.");
}

export async function downloadAndVerifyUpdateInstaller(
  info: UpdateCheckResult,
  onProgress: (p: UpdateDownloadProgress) => void,
  publicKeyPem: string = DRIVEBANK_UPDATE_PUBLIC_KEY_PEM
): Promise<string> {
  if (
    !info.ed25519Verified ||
    !info.autoInstallAllowed ||
    !info.installerUrl ||
    !info.installerFilename ||
    !info.installerSha256 ||
    !info.ed25519SignatureB64
  ) {
    throw new Error(
      "SECURITY_VIOLATION: Refusing to download or execute an unsigned or unverified update package."
    );
  }

  const safeName = path.basename(info.installerFilename).replace(/[^A-Za-z0-9._-]/g, "_");
  const stagingDir = path.join(os.tmpdir(), "drivebank-verified-updates");
  await fsp.mkdir(stagingDir, { recursive: true });
  const partPath = path.join(stagingDir, `${safeName}.part`);
  const finalPath = path.join(stagingDir, safeName);

  const res = await fetch(info.installerUrl);
  if (!res.ok || !res.body) {
    throw new Error(`Installer download failed (HTTP ${res.status}).`);
  }

  const expectedTotal =
    info.installerSizeBytes || Number(res.headers.get("content-length") || 0);
  const hash = crypto.createHash("sha256");
  const out = fs.createWriteStream(partPath, { mode: 0o600 });

  let downloadedBytes = 0;
  const startedAt = Date.now();
  let lastEmitAt = 0;

  try {
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const buf = Buffer.from(value);
        hash.update(buf);
        if (!out.write(buf)) {
          await new Promise<void>((resolve) => out.once("drain", resolve));
        }
        downloadedBytes += buf.byteLength;
        const now = Date.now();
        if (now - lastEmitAt >= 120) {
          lastEmitAt = now;
          const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
          onProgress({
            phase: "downloading",
            downloadedBytes,
            totalBytes: expectedTotal || downloadedBytes,
            percent:
              expectedTotal > 0
                ? Math.min(99, Math.round((downloadedBytes / expectedTotal) * 100))
                : 50,
            speedBps: Math.round(downloadedBytes / elapsedSec),
          });
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });

    onProgress({
      phase: "verifying",
      downloadedBytes,
      totalBytes: expectedTotal || downloadedBytes,
      percent: 100,
      speedBps: 0,
      message: "Verifying SHA-256 digest and Ed25519 cryptographic signature…",
    });

    const computedSha256 = hash.digest("hex").toLowerCase();
    if (computedSha256 !== info.installerSha256.toLowerCase()) {
      throw new Error(
        `SECURITY_VIOLATION: SHA-256 mismatch (expected ${info.installerSha256}, got ${computedSha256}). Update aborted.`
      );
    }

    if (info.installerSizeBytes && downloadedBytes !== info.installerSizeBytes) {
      throw new Error(
        `SECURITY_VIOLATION: Installer size mismatch (expected ${info.installerSizeBytes}, got ${downloadedBytes}). Update aborted.`
      );
    }

    const sigValid = verifyEd25519Detached(
      buildCanonicalArtifactPayload({
        version: info.latestVersion,
        filename: info.installerFilename,
        sizeBytes: downloadedBytes,
        sha256: computedSha256,
      }),
      info.ed25519SignatureB64,
      publicKeyPem
    );

    if (!sigValid) {
      throw new Error(
        "SECURITY_VIOLATION: Ed25519 signature verification failed on downloaded installer. Update aborted."
      );
    }

    await fsp.rename(partPath, finalPath);
    return finalPath;
  } catch (err) {
    out.destroy();
    await fsp.unlink(partPath).catch(() => {});
    throw err;
  }
}
