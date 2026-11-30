"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { DriveBankClient } from "@drivebank/sdk";
import type { ClearHistoryRequestDTO, LiveEventEnvelope, TransferJobDTO } from "@drivebank/shared";
import { loadNotificationPrefs, playDriveBankSound } from "@/lib/sound";

const ACTIVE_SET = new Set([
  "queued",
  "preparing",
  "waiting_for_client",
  "receiving",
  "uploading_to_google_drive",
  "downloading",
  "retrying",
  "verifying",
  "active",
]);

export interface TransferStoreValue {
  transfers: TransferJobDTO[];
  activeTransfers: TransferJobDTO[];
  recentCompletedJob: TransferJobDTO | null;
  dismissRecentCompleted: () => void;
  aggregateUploadBps: number;
  aggregateDownloadBps: number;
  streamConnected: boolean;
  vfsRevision: number;
  musePulseCount: number;
  islandExpanded: boolean;
  setIslandExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  refreshTransfers: () => Promise<void>;
  pauseJob: (jobId: string) => Promise<void>;
  resumeJob: (jobId: string) => Promise<void>;
  cancelJob: (jobId: string) => Promise<void>;
  clearHistory: (statusFilter?: string, includeStalled?: boolean) => Promise<number>;
  clearHistoryAdvanced: (input: ClearHistoryRequestDTO) => Promise<number>;
  deleteTransferRecord: (jobId: string) => Promise<void>;
  upsertOptimisticTransfer: (partial: Partial<TransferJobDTO> & { id: string; filename: string; total_bytes: number }) => void;
}

const TransferStoreContext = createContext<TransferStoreValue | null>(null);

export function TransferStoreProvider({
  client,
  authenticated,
  onDesktopNotify,
  onCancelDesktopTransfer,
  children,
}: {
  client: DriveBankClient;
  authenticated: boolean;
  onDesktopNotify?: (payload: { title: string; body: string; destinationPath?: string }) => void;
  onCancelDesktopTransfer?: (job: { id: string; filename: string; virtual_file_id?: string | null }) => void;
  children: React.ReactNode;
}) {
  const [byId, setById] = useState<Map<string, TransferJobDTO>>(new Map());
  const byIdRef = useRef<Map<string, TransferJobDTO>>(new Map());
  useEffect(() => {
    byIdRef.current = byId;
  }, [byId]);
  const canceledIdsRef = useRef<Set<string>>(new Set());
  const [streamConnected, setStreamConnected] = useState(false);
  const [vfsRevision, setVfsRevision] = useState(0);
  const [musePulseCount, setMusePulseCount] = useState(0);
  const [islandExpanded, setIslandExpanded] = useState(false);
  const [recentCompletedJob, setRecentCompletedJob] = useState<TransferJobDTO | null>(null);

  const lastSeqRef = useRef<string | undefined>(undefined);
  // Deduplication set: seeded from initial fetch so refreshes/SSE reconnects NEVER replay sounds!
  const notifiedTerminalIdsRef = useRef<Set<string>>(new Set());
  const initialHydratedRef = useRef<boolean>(false);
  const lastSoundTsRef = useRef<number>(0);

  const notifyTerminalTransition = useCallback(
    (job: TransferJobDTO) => {
      if (notifiedTerminalIdsRef.current.has(`${job.id}:${job.status}`)) {
        return;
      }
      notifiedTerminalIdsRef.current.add(`${job.id}:${job.status}`);

      if (!initialHydratedRef.current) return;

      const now = Date.now();
      // Batch-coalesce chimes if many files finish within 1.8s
      const canChime = now - lastSoundTsRef.current > 1800;

      if (job.status === "completed") {
        setRecentCompletedJob(job);
        if (canChime) {
          lastSoundTsRef.current = now;
          playDriveBankSound(job.job_type === "download" ? "download-complete" : "upload-complete", {
            sizeBytes: job.total_bytes,
            isMuse: Boolean(job.connector_id),
          });
        }
        const prefs = loadNotificationPrefs();
        if (prefs.desktopNotificationsEnabled && !prefs.quietMode) {
          if (!job.connector_id || prefs.museNotificationsEnabled) {
            onDesktopNotify?.({
              title: job.job_type === "download" ? "Download Complete" : "Upload & SHA-256 Verified",
              body: `${job.filename}${job.destination_path ? ` → ${job.destination_path}` : ""}`,
              destinationPath: job.destination_path || undefined,
            });
          }
        }
      } else if (job.status === "failed") {
        if (canChime) {
          lastSoundTsRef.current = now;
          playDriveBankSound("transfer-failed", {
            sizeBytes: job.total_bytes,
            isMuse: Boolean(job.connector_id),
          });
        }
      }
    },
    [onDesktopNotify]
  );

  const mergeJobList = useCallback((jobs: TransferJobDTO[]) => {
    setById((prev) => {
      const next = new Map(prev);
      for (const j of jobs) {
        const existing = next.get(j.id);
        const isLockedCanceled =
          canceledIdsRef.current.has(j.id) || existing?.status === "canceled" || j.status === "canceled";
        if (j.status === "canceled") {
          canceledIdsRef.current.add(j.id);
        }
        const merged = existing ? { ...existing, ...j } : j;
        if (isLockedCanceled) {
          merged.status = "canceled";
          merged.phase = "canceled";
          merged.speed_bps = 0;
          merged.eta_seconds = null;
          merged.is_stalled = false;
        }
        next.set(j.id, merged);
      }
      return next;
    });
  }, []);

  const refreshTransfers = useCallback(async () => {
    if (!authenticated) return;
    try {
      const list = await client.listTransfers(undefined, 150);
      for (const j of list) {
        if (j.status === "canceled") {
          canceledIdsRef.current.add(j.id);
        }
        if (j.status === "completed" || j.status === "failed" || j.status === "canceled") {
          notifiedTerminalIdsRef.current.add(`${j.id}:${j.status}`);
        }
      }
      initialHydratedRef.current = true;
      setById((prev) => {
        const next = new Map<string, TransferJobDTO>();
        for (const j of list) {
          const prevJob = prev.get(j.id);
          if (canceledIdsRef.current.has(j.id) || prevJob?.status === "canceled") {
            canceledIdsRef.current.add(j.id);
            next.set(j.id, {
              ...(prevJob ?? j),
              ...j,
              status: "canceled",
              phase: "canceled",
              speed_bps: 0,
              eta_seconds: null,
              is_stalled: false,
            });
          } else {
            next.set(j.id, j);
          }
        }
        return next;
      });
    } catch {
      // Ignore transient network hiccup
    }
  }, [authenticated, client]);

  useEffect(() => {
    if (!authenticated) {
      setById(new Map());
      setStreamConnected(false);
      initialHydratedRef.current = false;
      return;
    }

    let disposed = false;
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    void refreshTransfers();

    const connectSse = async () => {
      if (disposed) return;
      try {
        const { stream_ticket } = await client.createEventStreamTicket();
        if (disposed) return;
        const qs = new URLSearchParams({ ticket: stream_ticket });
        if (lastSeqRef.current && !lastSeqRef.current.startsWith("hb-")) {
          qs.set("since_id", lastSeqRef.current);
        }
        const url = `${client.apiUrl}/events/stream?${qs.toString()}`;
        es = new EventSource(url);

        const handleTransferEvent = (ev: MessageEvent) => {
          if (ev.lastEventId && !ev.lastEventId.startsWith("hb-")) {
            lastSeqRef.current = ev.lastEventId;
          }
          try {
            const parsed = JSON.parse(ev.data) as LiveEventEnvelope<Partial<TransferJobDTO> & { id?: string }>;
            if (parsed?.data?.id) {
              let completedOrFailed: TransferJobDTO | null = null;
              setById((prev) => {
                const next = new Map(prev);
                const cur = next.get(parsed.data.id!);
                const nowIso = new Date().toISOString();
                if (parsed.data.status === "canceled") {
                  canceledIdsRef.current.add(parsed.data.id!);
                }
                const lockedCanceled =
                  canceledIdsRef.current.has(parsed.data.id!) || cur?.status === "canceled";
                const nextStatus = lockedCanceled
                  ? "canceled"
                  : (parsed.data.status ?? cur?.status ?? "receiving");
                const isStalled = lockedCanceled
                  ? false
                  : Boolean(parsed.data.is_stalled) || nextStatus === "stalled" || nextStatus === "paused";
                const rawSpeed = parsed.data.speed_bps !== undefined ? parsed.data.speed_bps : (cur?.speed_bps ?? 0);

                const merged: TransferJobDTO = {
                  id: parsed.data.id!,
                  job_type: parsed.data.job_type ?? cur?.job_type ?? "upload",
                  status: nextStatus,
                  phase: lockedCanceled
                    ? "canceled"
                    : (parsed.data.phase ?? parsed.data.status ?? cur?.phase ?? "receiving"),
                  phase_detail: parsed.data.phase_detail ?? cur?.phase_detail,
                  is_stalled: isStalled,
                  stall_reason:
                    parsed.data.stall_reason !== undefined ? parsed.data.stall_reason : cur?.stall_reason,
                  workspace_slug: parsed.data.workspace_slug ?? cur?.workspace_slug,
                  connector_id: parsed.data.connector_id ?? cur?.connector_id,
                  connector_name: parsed.data.connector_name ?? cur?.connector_name,
                  destination_folder_id: parsed.data.destination_folder_id ?? cur?.destination_folder_id,
                  destination_path: parsed.data.destination_path ?? cur?.destination_path,
                  destination_type: parsed.data.destination_type ?? cur?.destination_type,
                  provider_account_email: parsed.data.provider_account_email ?? cur?.provider_account_email,
                  virtual_file_id: parsed.data.virtual_file_id ?? cur?.virtual_file_id,
                  filename: parsed.data.filename ?? cur?.filename ?? "Transfer",
                  total_bytes: parsed.data.total_bytes ?? cur?.total_bytes ?? 0,
                  received_bytes: parsed.data.received_bytes ?? cur?.received_bytes ?? 0,
                  provider_confirmed_bytes:
                    parsed.data.provider_confirmed_bytes ?? cur?.provider_confirmed_bytes ?? 0,
                  downloaded_bytes: parsed.data.downloaded_bytes ?? cur?.downloaded_bytes ?? 0,
                  transferred_bytes: parsed.data.transferred_bytes ?? cur?.transferred_bytes ?? 0,
                  progress_percent: parsed.data.progress_percent ?? cur?.progress_percent ?? 0,
                  provider_progress_percent:
                    parsed.data.provider_progress_percent ?? cur?.provider_progress_percent ?? 0,
                  // Never display contradictory live speed on stalled/paused/terminal jobs
                  speed_bps:
                    lockedCanceled || isStalled || ["completed", "failed", "canceled"].includes(nextStatus)
                      ? 0
                      : rawSpeed,
                  last_measured_speed_bps:
                    parsed.data.last_measured_speed_bps ?? cur?.last_measured_speed_bps ?? rawSpeed,
                  average_speed_bps: parsed.data.average_speed_bps ?? cur?.average_speed_bps ?? 0,
                  eta_seconds:
                    lockedCanceled || isStalled
                      ? null
                      : parsed.data.eta_seconds !== undefined
                      ? parsed.data.eta_seconds
                      : cur?.eta_seconds,
                  seconds_since_progress:
                    parsed.data.seconds_since_progress !== undefined
                      ? parsed.data.seconds_since_progress
                      : cur?.seconds_since_progress,
                  queue_duration_ms: parsed.data.queue_duration_ms ?? cur?.queue_duration_ms ?? 0,
                  retry_count: parsed.data.retry_count ?? cur?.retry_count ?? 0,
                  expected_sha256: parsed.data.expected_sha256 ?? cur?.expected_sha256,
                  verified_sha256: parsed.data.verified_sha256 ?? cur?.verified_sha256,
                  verification_status:
                    parsed.data.verification_status ?? cur?.verification_status ?? "pending",
                  failure_reason:
                    parsed.data.failure_reason !== undefined ? parsed.data.failure_reason : cur?.failure_reason,
                  structured_error:
                    parsed.data.structured_error !== undefined
                      ? parsed.data.structured_error
                      : cur?.structured_error,
                  created_at: cur?.created_at ?? nowIso,
                  updated_at: nowIso,
                };
                next.set(merged.id, merged);
                if (
                  (merged.status === "completed" || merged.status === "failed") &&
                  cur?.status !== merged.status
                ) {
                  completedOrFailed = merged;
                }
                return next;
              });

              if (completedOrFailed) {
                notifyTerminalTransition(completedOrFailed);
              }
            }
          } catch {
            // Ignore malformed frame
          }
        };

        es.addEventListener("stream.ready", () => {
          attempt = 0;
          setStreamConnected(true);
        });
        es.addEventListener("system.heartbeat", () => {
          setStreamConnected(true);
        });

        for (const evName of [
          "transfer.created",
          "transfer.queued",
          "transfer.started",
          "transfer.progress",
          "transfer.speed.updated",
          "transfer.paused",
          "transfer.resumed",
          "transfer.retrying",
          "transfer.stalled",
          "transfer.verifying",
          "transfer.completed",
          "transfer.failed",
          "transfer.canceled",
        ]) {
          es.addEventListener(evName, handleTransferEvent);
        }

        es.addEventListener("vfs.updated", () => {
          setVfsRevision((v) => v + 1);
        });

        es.addEventListener("activity.muse", () => {
          setMusePulseCount((c) => c + 1);
        });

        es.addEventListener("activity.muse_cleared", () => {
          setMusePulseCount((c) => c + 1);
        });

        es.addEventListener("transfer.history_cleared", (ev: MessageEvent) => {
          try {
            const parsed = JSON.parse(ev.data) as LiveEventEnvelope<{ deleted_ids?: string[] }>;
            const ids = parsed?.data?.deleted_ids || [];
            if (ids.length > 0) {
              setById((prev) => {
                const next = new Map(prev);
                for (const id of ids) next.delete(id);
                return next;
              });
            } else {
              void refreshTransfers();
            }
          } catch {
            void refreshTransfers();
          }
        });

        es.onerror = () => {
          setStreamConnected(false);
          es?.close();
          es = null;
          if (!disposed) {
            attempt += 1;
            const backoff = Math.min(12000, 800 * 2 ** Math.min(attempt, 4)) + Math.random() * 400;
            retryTimer = setTimeout(() => void connectSse(), backoff);
          }
        };
      } catch {
        setStreamConnected(false);
        if (!disposed) {
          attempt += 1;
          const backoff = Math.min(15000, 1200 * 2 ** Math.min(attempt, 4));
          retryTimer = setTimeout(() => void connectSse(), backoff);
        }
      }
    };

    void connectSse();

    const fallbackTimer = setInterval(() => {
      void refreshTransfers();
    }, 18000);

    return () => {
      disposed = true;
      es?.close();
      if (retryTimer) clearTimeout(retryTimer);
      clearInterval(fallbackTimer);
    };
  }, [authenticated, client, notifyTerminalTransition, refreshTransfers]);

  const upsertOptimisticTransfer = useCallback(
    (partial: Partial<TransferJobDTO> & { id: string; filename: string; total_bytes: number }) => {
      const nowIso = new Date().toISOString();
      mergeJobList([
        {
          job_type: "upload",
          status: "receiving",
          phase: "receiving",
          transferred_bytes: 0,
          progress_percent: 0,
          speed_bps: 0,
          queue_duration_ms: 0,
          retry_count: 0,
          verification_status: "pending",
          created_at: nowIso,
          updated_at: nowIso,
          ...partial,
        },
      ]);
    },
    [mergeJobList]
  );

  const pauseJob = useCallback(
    async (jobId: string) => {
      const updated = await client.pauseTransfer(jobId);
      mergeJobList([updated]);
    },
    [client, mergeJobList]
  );

  const resumeJob = useCallback(
    async (jobId: string) => {
      canceledIdsRef.current.delete(jobId);
      const updated = await client.resumeTransfer(jobId);
      mergeJobList([updated]);
    },
    [client, mergeJobList]
  );

  const cancelJob = useCallback(
    async (jobId: string) => {
      canceledIdsRef.current.add(jobId);
      const snapshot = byIdRef.current.get(jobId);
      if (snapshot) {
        mergeJobList([
          {
            ...snapshot,
            status: "canceled",
            phase: "canceled",
            speed_bps: 0,
            eta_seconds: null,
            is_stalled: false,
            failure_reason: snapshot.failure_reason || "Transfer canceled by user",
            updated_at: new Date().toISOString(),
          },
        ]);
        onCancelDesktopTransfer?.({
          id: snapshot.id,
          filename: snapshot.filename,
          virtual_file_id: snapshot.virtual_file_id,
        });
      } else {
        onCancelDesktopTransfer?.({ id: jobId, filename: "" });
      }
      const updated = await client.cancelTransfer(jobId);
      mergeJobList([{ ...updated, status: "canceled", phase: "canceled", speed_bps: 0, eta_seconds: null }]);
    },
    [client, mergeJobList, onCancelDesktopTransfer]
  );

  const clearHistoryAdvanced = useCallback(
    async (input: ClearHistoryRequestDTO) => {
      const res = await client.clearTransferHistoryAdvanced(input);
      if (res.deleted_ids?.length) {
        setById((prev) => {
          const next = new Map(prev);
          for (const id of res.deleted_ids) next.delete(id);
          return next;
        });
      } else {
        await refreshTransfers();
      }
      return res.cleared_count ?? 0;
    },
    [client, refreshTransfers]
  );

  const clearHistory = useCallback(
    async (statusFilter?: string, includeStalled = false) => {
      return clearHistoryAdvanced({ status: statusFilter ?? null, include_stalled: includeStalled });
    },
    [clearHistoryAdvanced]
  );

  const deleteTransferRecord = useCallback(
    async (jobId: string) => {
      await client.deleteTransferRecord(jobId);
      setById((prev) => {
        const next = new Map(prev);
        next.delete(jobId);
        return next;
      });
    },
    [client]
  );

  const transfers = useMemo(() => {
    return Array.from(byId.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [byId]);

  const activeTransfers = useMemo(() => {
    return transfers.filter((t) => ACTIVE_SET.has(t.status));
  }, [transfers]);

  const { aggregateUploadBps, aggregateDownloadBps } = useMemo(() => {
    let up = 0;
    let dl = 0;
    for (const t of activeTransfers) {
      if (t.is_stalled) continue;
      if (t.job_type === "download") dl += t.speed_bps || 0;
      else up += t.speed_bps || 0;
    }
    return { aggregateUploadBps: up, aggregateDownloadBps: dl };
  }, [activeTransfers]);

  const dismissRecentCompleted = useCallback(() => setRecentCompletedJob(null), []);

  const value = useMemo<TransferStoreValue>(
    () => ({
      transfers,
      activeTransfers,
      recentCompletedJob,
      dismissRecentCompleted,
      aggregateUploadBps,
      aggregateDownloadBps,
      streamConnected,
      vfsRevision,
      musePulseCount,
      islandExpanded,
      setIslandExpanded,
      refreshTransfers,
      pauseJob,
      resumeJob,
      cancelJob,
      clearHistory,
      clearHistoryAdvanced,
      deleteTransferRecord,
      upsertOptimisticTransfer,
    }),
    [
      transfers,
      activeTransfers,
      recentCompletedJob,
      dismissRecentCompleted,
      aggregateUploadBps,
      aggregateDownloadBps,
      streamConnected,
      vfsRevision,
      musePulseCount,
      islandExpanded,
      refreshTransfers,
      pauseJob,
      resumeJob,
      cancelJob,
      clearHistory,
      clearHistoryAdvanced,
      deleteTransferRecord,
      upsertOptimisticTransfer,
    ]
  );

  return <TransferStoreContext.Provider value={value}>{children}</TransferStoreContext.Provider>;
}

export function useTransferStore(): TransferStoreValue {
  const ctx = useContext(TransferStoreContext);
  if (!ctx) throw new Error("useTransferStore must be used inside TransferStoreProvider");
  return ctx;
}
