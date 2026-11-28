export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) {
    return "Unknown";
  }
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let value = bytes;
  let idx = 0;
  while (Math.abs(value) >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

export function formatSpeed(bps: number | null | undefined): string {
  if (!bps || bps <= 0) return "0 B/s";
  return `${formatBytes(bps)}/s`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || seconds < 0) return "—";
  if (seconds === 0) return "Done";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  if (mins < 60) return `${mins}m ${secs}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

export function formatRelativeDate(iso?: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatTransferPhaseLabel(phase?: string | null): string {
  switch (phase) {
    case "queued":
      return "Queued";
    case "preparing":
      return "Preparing Session";
    case "waiting_for_client":
      return "Awaiting Stream";
    case "receiving":
      return "Receiving Stream";
    case "uploading_to_google_drive":
    case "active":
      return "Streaming to Drive";
    case "downloading":
      return "Streaming Download";
    case "paused":
      return "Paused";
    case "retrying":
      return "Retrying Offset";
    case "verifying":
      return "Verifying SHA-256";
    case "completed":
      return "Verified";
    case "failed":
      return "Failed";
    case "canceled":
      return "Canceled";
    case "stalled":
      return "Stalled (Resumable)";
    case "reauthorization_required":
      return "Reauth Needed";
    default:
      return phase || "Pending";
  }
}
