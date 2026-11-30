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

const HIDDEN_CONNECTORS_KEY = "db_hidden_connectors_v3";

export function isTempProbeConnectorName(name: string): boolean {
  const n = name.trim();
  return /^temp[-_\s]/i.test(n) || /e2e[-_\s]?probe/i.test(n);
}

export function loadHiddenConnectorIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(HIDDEN_CONNECTORS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function hideConnectorIds(ids: string[]): Set<string> {
  const next = loadHiddenConnectorIds();
  for (const id of ids) {
    if (id) next.add(id);
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(HIDDEN_CONNECTORS_KEY, JSON.stringify(Array.from(next)));
      window.dispatchEvent(new Event("drivebank:hidden-connectors-changed"));
    } catch {}
  }
  return next;
}

export function isRouteMissingError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("404") ||
    msg.includes("405") ||
    msg.includes("not found") ||
    msg.includes("method not allowed")
  );
}

export interface ConnectorCleanupApi {
  deleteConnector: (connectorId: string, force?: boolean) => Promise<unknown>;
  revokeConnector: (connectorId: string) => Promise<unknown>;
  cleanupConnectors: (input?: {
    connector_ids?: string[];
    include_revoked?: boolean;
    include_temp_probes?: boolean;
  }) => Promise<{ deleted_count: number; deleted_ids: string[] }>;
}

export async function deleteConnectorSmart(
  client: ConnectorCleanupApi,
  connectorId: string
): Promise<{ mode: "deleted" | "revoked_hidden" }> {
  try {
    await client.deleteConnector(connectorId, true);
    hideConnectorIds([connectorId]);
    return { mode: "deleted" };
  } catch (err) {
    if (!isRouteMissingError(err)) throw err;
    await client.revokeConnector(connectorId).catch(() => {});
    hideConnectorIds([connectorId]);
    return { mode: "revoked_hidden" };
  }
}

export async function cleanupConnectorsSmart(
  client: ConnectorCleanupApi,
  connectors: Array<{ id: string; name: string; status?: string }>
): Promise<{ count: number; fallback: boolean }> {
  const matchingIds = connectors
    .filter((c) => c.status === "revoked" || isTempProbeConnectorName(c.name))
    .map((c) => c.id);
  try {
    const res = await client.cleanupConnectors({
      include_revoked: true,
      include_temp_probes: true,
    });
    const removed = res.deleted_ids?.length ? res.deleted_ids : matchingIds;
    if (removed.length > 0) hideConnectorIds(removed);
    return { count: res.deleted_count ?? removed.length, fallback: false };
  } catch (err) {
    if (!isRouteMissingError(err)) throw err;
    for (const c of connectors) {
      if (c.status !== "revoked" && !isTempProbeConnectorName(c.name)) continue;
      if (c.status !== "revoked") {
        await client.revokeConnector(c.id).catch(() => {});
      }
    }
    if (matchingIds.length > 0) hideConnectorIds(matchingIds);
    return { count: matchingIds.length, fallback: true };
  }
}
