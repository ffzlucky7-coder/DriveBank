import type { NotificationPreferencesDTO } from "@drivebank/shared";

export type SoundEventKind =
  | "upload-complete"
  | "download-complete"
  | "verify-complete"
  | "transfer-failed"
  | "connection-alert";

const PREFS_STORAGE_KEY = "drivebank_v3_notification_prefs";

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferencesDTO = {
  soundsEnabled: true,
  desktopNotificationsEnabled: true,
  museNotificationsEnabled: true,
  uploadCompleteSound: true,
  downloadCompleteSound: true,
  verificationSound: true,
  failureSound: true,
  largeTransfersOnly: false,
  largeTransferThresholdMb: 50,
  volume: 0.65,
  quietMode: false,
};

export function loadNotificationPrefs(): NotificationPreferencesDTO {
  if (typeof window === "undefined") return { ...DEFAULT_NOTIFICATION_PREFS };
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_NOTIFICATION_PREFS };
    return { ...DEFAULT_NOTIFICATION_PREFS, ...(JSON.parse(raw) as Partial<NotificationPreferencesDTO>) };
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFS };
  }
}

export function saveNotificationPrefs(next: NotificationPreferencesDTO): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota error
  }
}

let sharedAudioCtx: AudioContext | null = null;

function synthesizeFallbackChime(kind: SoundEventKind, volume: number): void {
  if (typeof window === "undefined") return;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  const ctx = sharedAudioCtx;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  const notesByKind: Record<SoundEventKind, Array<[number, number, number]>> = {
    "upload-complete": [
      [0.0, 523.25, 0.28],
      [0.07, 783.99, 0.3],
      [0.14, 1318.51, 0.32],
    ],
    "download-complete": [
      [0.0, 783.99, 0.26],
      [0.08, 587.33, 0.28],
      [0.15, 987.77, 0.3],
    ],
    "verify-complete": [
      [0.0, 880.0, 0.24],
      [0.06, 1318.51, 0.28],
    ],
    "transfer-failed": [
      [0.0, 329.63, 0.22],
      [0.14, 261.63, 0.3],
    ],
    "connection-alert": [
      [0.0, 698.46, 0.18],
      [0.11, 523.25, 0.24],
    ],
  };

  const now = ctx.currentTime;
  for (const [offset, freq, dur] of notesByKind[kind]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now + offset);
    gain.gain.setValueAtTime(0.0001, now + offset);
    gain.gain.linearRampToValueAtTime(Math.max(0.02, Math.min(1, volume)) * 0.22, now + offset + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + offset);
    osc.stop(now + offset + dur + 0.02);
  }
}

export function playDriveBankSound(
  kind: SoundEventKind,
  options?: { forceTest?: boolean; sizeBytes?: number; isMuse?: boolean }
): void {
  if (typeof window === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches && !options?.forceTest) {
    // Still allow sound unless quietMode or disabled, independent of motion
  }
  const prefs = loadNotificationPrefs();
  if (!options?.forceTest) {
    if (!prefs.soundsEnabled || prefs.quietMode) return;
    if (options?.isMuse && !prefs.museNotificationsEnabled) return;
    if (prefs.largeTransfersOnly && options?.sizeBytes !== undefined) {
      const minBytes = (prefs.largeTransferThresholdMb || 50) * 1024 * 1024;
      if (options.sizeBytes < minBytes) return;
    }
    if (kind === "upload-complete" && !prefs.uploadCompleteSound) return;
    if (kind === "download-complete" && !prefs.downloadCompleteSound) return;
    if (kind === "verify-complete" && !prefs.verificationSound) return;
    if (kind === "transfer-failed" && !prefs.failureSound) return;
  }

  const vol = Math.max(0.05, Math.min(1.0, prefs.volume ?? 0.65));
  try {
    // Relative `./sounds/...` works in both Next.js (`/sounds/...`) and Electron (`file://.../dist-renderer/sounds/...`)
    const prefix = window.location.protocol === "file:" ? "./sounds" : "/sounds";
    const audio = new Audio(`${prefix}/${kind}.wav`);
    audio.volume = vol;
    audio.play().catch(() => {
      synthesizeFallbackChime(kind, vol);
    });
  } catch {
    synthesizeFallbackChime(kind, vol);
  }
}
