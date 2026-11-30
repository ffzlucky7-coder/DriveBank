import { app, Notification } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { logDesktopEvent } from "./vault";

export interface LocalTransferTask {
  id: string;
  kind: "upload" | "download";
  localPath: string;
  remoteFolderPath?: string;
  remoteFileId?: string;
  serverTransferJobId?: string;
  filename: string;
  totalBytes: number;
  transferredBytes: number;
  providerConfirmedBytes: number;
  speedBps: number;
  uploadSessionId?: string;
  chunkSizeBytes: number;
  sha256?: string;
  status: "queued" | "active" | "paused" | "completed" | "failed" | "canceled";
  error?: string;
  updatedAt: string;
}

function getJournalPath(): string {
  return path.join(app.getPath("userData"), "transfers_journal.json");
}

export function computeSha256Stream(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

async function readChunkAsync(filePath: string, offset: number, length: number): Promise<Buffer> {
  const fh = await fsp.open(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(length);
    const { bytesRead } = await fh.read(buf, 0, length, offset);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export class DesktopTransferManager {
  private tasks: LocalTransferTask[] = [];
  private processing = false;
  private persistTimer: NodeJS.Timeout | null = null;
  private abortControllers = new Map<string, AbortController>();
  private onStateChanged?: () => void;

  constructor(private readonly getCredentials: () => { serverUrl: string; token: string }) {
    this.loadJournal();
  }

  setStateListener(listener: () => void): void {
    this.onStateChanged = listener;
  }

  private loadJournal(): void {
    try {
      const p = getJournalPath();
      if (!fs.existsSync(p)) return;
      const raw = JSON.parse(fs.readFileSync(p, "utf-8")) as LocalTransferTask[];
      this.tasks = raw.map((t) =>
        t.status === "active"
          ? { ...t, status: "queued", speedBps: 0, updatedAt: new Date().toISOString() }
          : { ...t, providerConfirmedBytes: t.providerConfirmedBytes ?? t.transferredBytes, speedBps: 0 }
      );
    } catch {
      this.tasks = [];
    }
  }

  private schedulePersist(): void {
    this.onStateChanged?.();
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      const snapshot = JSON.stringify(this.tasks.slice(0, 200), null, 2);
      const target = getJournalPath();
      const tmp = `${target}.tmp`;
      void fsp
        .writeFile(tmp, snapshot, "utf-8")
        .then(() => fsp.rename(tmp, target))
        .catch((err) => logDesktopEvent("warn", "transferEngine", `Journal flush warning: ${String(err)}`));
    }, 600);
  }

  listTasks(): LocalTransferTask[] {
    return [...this.tasks];
  }

  hasActiveTasks(): boolean {
    return this.tasks.some((t) => t.status === "active" || t.status === "queued");
  }

  async enqueueUpload(localPath: string, remoteFolderPath: string): Promise<LocalTransferTask> {
    const st = await fsp.stat(localPath);
    const fname = path.basename(localPath);

    // Deduplicate identical active/queued local upload!
    const existing = this.tasks.find(
      (t) =>
        t.kind === "upload" &&
        t.localPath === localPath &&
        t.remoteFolderPath === remoteFolderPath &&
        (t.status === "queued" || t.status === "active" || t.status === "paused")
    );
    if (existing) {
      if (existing.status === "paused") {
        existing.status = "queued";
        void this.pump();
      }
      return existing;
    }

    const task: LocalTransferTask = {
      id: crypto.randomUUID(),
      kind: "upload",
      localPath,
      remoteFolderPath,
      filename: fname,
      totalBytes: st.size,
      transferredBytes: 0,
      providerConfirmedBytes: 0,
      speedBps: 0,
      chunkSizeBytes: 16 * 1024 * 1024,
      status: "queued",
      updatedAt: new Date().toISOString(),
    };
    this.tasks.unshift(task);
    this.schedulePersist();
    void this.pump();
    return task;
  }

  enqueueDownload(remoteFileId: string, filename: string, totalBytes: number, destinationDir: string): LocalTransferTask {
    const destPath = path.join(destinationDir, filename);
    const task: LocalTransferTask = {
      id: crypto.randomUUID(),
      kind: "download",
      localPath: destPath,
      remoteFileId,
      filename,
      totalBytes,
      transferredBytes: 0,
      providerConfirmedBytes: 0,
      speedBps: 0,
      chunkSizeBytes: 16 * 1024 * 1024,
      status: "queued",
      updatedAt: new Date().toISOString(),
    };
    this.tasks.unshift(task);
    this.schedulePersist();
    void this.pump();
    return task;
  }

  pauseTask(taskId: string): LocalTransferTask | null {
    const t = this.tasks.find((x) => x.id === taskId);
    if (!t) return null;
    if (t.status === "active" || t.status === "queued") {
      t.status = "paused";
      t.speedBps = 0;
      t.updatedAt = new Date().toISOString();
      this.abortControllers.get(taskId)?.abort();
      this.schedulePersist();
    }
    return t;
  }

  resumeTask(taskId: string): LocalTransferTask | null {
    const t = this.tasks.find((x) => x.id === taskId);
    if (!t) return null;
    if (t.status === "paused" || t.status === "failed") {
      t.status = "queued";
      t.error = undefined;
      t.updatedAt = new Date().toISOString();
      this.schedulePersist();
      void this.pump();
    }
    return t;
  }

  async cancelTask(taskId: string): Promise<LocalTransferTask | null> {
    const t = this.tasks.find((x) => x.id === taskId);
    if (!t) return null;
    t.status = "canceled";
    t.speedBps = 0;
    t.updatedAt = new Date().toISOString();
    this.abortControllers.get(taskId)?.abort();
    if (t.serverTransferJobId) {
      const { serverUrl, token } = this.getCredentials();
      if (token) {
        await fetch(`${serverUrl.replace(/\/+$/, "")}/api/v1/transfers/${t.serverTransferJobId}/cancel`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => {});
      }
    }
    this.schedulePersist();
    return t;
  }

  async cancelMatchingTransfer(criteria: {
    serverJobId?: string;
    filename?: string;
    remoteFileId?: string;
  }): Promise<LocalTransferTask[]> {
    const cancelled: LocalTransferTask[] = [];
    for (const t of this.tasks) {
      if (t.status !== "active" && t.status !== "queued" && t.status !== "paused") continue;
      const matches =
        (criteria.serverJobId && t.serverTransferJobId === criteria.serverJobId) ||
        (criteria.remoteFileId && t.remoteFileId === criteria.remoteFileId) ||
        (criteria.filename && t.filename === criteria.filename && t.kind === "download");
      if (matches) {
        t.status = "canceled";
        t.speedBps = 0;
        t.updatedAt = new Date().toISOString();
        this.abortControllers.get(t.id)?.abort();
        if (t.kind === "download") {
          void fsp.unlink(`${t.localPath}.part`).catch(() => {});
        }
        cancelled.push(t);
      }
    }
    if (cancelled.length > 0) {
      this.schedulePersist();
    }
    return cancelled;
  }

  resumeAll(): void {
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (true) {
        const next = this.tasks.find((t) => t.status === "queued");
        if (!next) break;
        if (next.kind === "download") {
          await this.executeDownloadTask(next);
        } else {
          await this.executeUploadTask(next);
        }
      }
    } finally {
      this.processing = false;
    }
  }

  private async executeUploadTask(task: LocalTransferTask): Promise<void> {
    const { serverUrl, token } = this.getCredentials();
    if (!token) {
      task.status = "paused";
      task.error = "Sign in to DriveBank Desktop to resume upload";
      this.schedulePersist();
      return;
    }

    const controller = new AbortController();
    this.abortControllers.set(task.id, controller);
    const apiBase = `${serverUrl.replace(/\/+$/, "")}/api/v1`;
    const authHeaders = { Authorization: `Bearer ${token}` };
    task.status = "active";
    task.error = undefined;
    this.schedulePersist();

    try {
      if (!task.sha256) {
        task.sha256 = await computeSha256Stream(task.localPath);
      }

      if (!task.uploadSessionId) {
        const res = await fetch(`${apiBase}/files/upload-sessions`, {
          method: "POST",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            folder_path: task.remoteFolderPath || "/DriveBank",
            filename: task.filename,
            total_bytes: task.totalBytes,
            expected_sha256: task.sha256,
            idempotency_key: `desktop-${task.id}`,
          }),
        });
        if (!res.ok) throw new Error(`Upload session start failed (HTTP ${res.status})`);
        const data = (await res.json()) as {
          upload_session_id: string;
          transfer_job_id: string;
          chunk_size_bytes: number;
          received_bytes: number;
          provider_confirmed_bytes?: number;
        };
        task.uploadSessionId = data.upload_session_id;
        task.serverTransferJobId = data.transfer_job_id;
        task.chunkSizeBytes = data.chunk_size_bytes || 16 * 1024 * 1024;
        task.transferredBytes = data.received_bytes || 0;
        task.providerConfirmedBytes = data.provider_confirmed_bytes ?? task.transferredBytes;
        this.schedulePersist();
      } else {
        const recRes = await fetch(`${apiBase}/files/upload-sessions/${task.uploadSessionId}/recover`, {
          method: "POST",
          headers: authHeaders,
          signal: controller.signal,
        });
        if (recRes.ok) {
          const stData = (await recRes.json()) as {
            received_bytes: number;
            provider_confirmed_bytes?: number;
          };
          task.transferredBytes = stData.received_bytes;
          task.providerConfirmedBytes = stData.provider_confirmed_bytes ?? stData.received_bytes;
        }
      }

      while (task.transferredBytes < task.totalBytes) {
        if (task.status !== "active") return;
        const len = Math.min(task.chunkSizeBytes, task.totalBytes - task.transferredBytes);
        const chunk = await readChunkAsync(task.localPath, task.transferredBytes, len);
        const tChunk0 = performance.now();

        const putRes = await fetch(
          `${apiBase}/files/upload-sessions/${task.uploadSessionId}/chunks?offset=${task.transferredBytes}`,
          {
            method: "PUT",
            headers: { ...authHeaders, "Content-Type": "application/octet-stream" },
            body: new Uint8Array(chunk),
            signal: controller.signal,
          }
        );
        if (!putRes.ok) throw new Error(`Chunk upload HTTP ${putRes.status}`);
        const putJson = (await putRes.json()) as {
          received_bytes: number;
          provider_confirmed_bytes?: number;
        };
        const dtSec = Math.max(0.05, (performance.now() - tChunk0) / 1000);
        task.speedBps = Math.round(len / dtSec);
        task.transferredBytes = putJson.received_bytes;
        task.providerConfirmedBytes = putJson.provider_confirmed_bytes ?? putJson.received_bytes;
        task.updatedAt = new Date().toISOString();
        this.schedulePersist();
      }

      const finRes = await fetch(`${apiBase}/files/upload-sessions/${task.uploadSessionId}/finalize`, {
        method: "POST",
        headers: authHeaders,
        signal: controller.signal,
      });
      if (!finRes.ok) throw new Error(`Upload finalization HTTP ${finRes.status}`);

      task.status = "completed";
      task.providerConfirmedBytes = task.totalBytes;
      task.speedBps = 0;
      task.updatedAt = new Date().toISOString();
      this.schedulePersist();

      if (Notification.isSupported()) {
        new Notification({
          title: "DriveBank Transfer Verified",
          body: `${task.filename} uploaded & SHA-256 verified.`,
        }).show();
      }
    } catch (err) {
      const curStatus = task.status as string;
      if (controller.signal.aborted || curStatus === "paused" || curStatus === "canceled") return;
      task.status = "failed";
      task.speedBps = 0;
      task.error = err instanceof Error ? err.message : "Transfer failed";
      task.updatedAt = new Date().toISOString();
      logDesktopEvent("error", "transferEngine", `Upload failed (${task.filename}): ${task.error}`);
      this.schedulePersist();
    } finally {
      this.abortControllers.delete(task.id);
    }
  }

  private async executeDownloadTask(task: LocalTransferTask): Promise<void> {
    const { serverUrl, token } = this.getCredentials();
    if (!token || !task.remoteFileId) {
      task.status = "paused";
      task.error = "Missing authentication or file ID";
      this.schedulePersist();
      return;
    }

    const controller = new AbortController();
    this.abortControllers.set(task.id, controller);
    task.status = "active";
    task.error = undefined;
    this.schedulePersist();

    const apiBase = `${serverUrl.replace(/\/+$/, "")}/api/v1`;
    const partPath = `${task.localPath}.part`;
    try {
      await fsp.mkdir(path.dirname(task.localPath), { recursive: true });
      let startByte = 0;
      try {
        const st = await fsp.stat(partPath);
        if (st.size > 0 && st.size < task.totalBytes) startByte = st.size;
      } catch {
        startByte = 0;
      }

      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (startByte > 0) headers["Range"] = `bytes=${startByte}-`;

      const res = await fetch(`${apiBase}/files/${task.remoteFileId}/download?track=true`, {
        headers,
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`Download HTTP ${res.status}`);

      const remoteJobId = res.headers.get("x-drivebank-transfer-job-id");
      if (remoteJobId) {
        task.serverTransferJobId = remoteJobId;
      }

      if ((task.status as string) === "canceled") {
        controller.abort();
        return;
      }

      task.transferredBytes = res.status === 206 ? startByte : 0;
      const outStream = fs.createWriteStream(partPath, { flags: res.status === 206 ? "a" : "w" });
      const nodeStream = Readable.fromWeb(res.body as unknown as import("node:stream/web").ReadableStream);

      let lastTick = performance.now();
      let bytesSinceTick = 0;
      nodeStream.on("data", (chunk: Buffer) => {
        if ((task.status as string) === "canceled" || controller.signal.aborted) {
          nodeStream.destroy();
          return;
        }
        task.transferredBytes += chunk.length;
        task.providerConfirmedBytes = task.transferredBytes;
        bytesSinceTick += chunk.length;
        const now = performance.now();
        if (now - lastTick >= 450) {
          task.speedBps = Math.round(bytesSinceTick / ((now - lastTick) / 1000));
          lastTick = now;
          bytesSinceTick = 0;
          task.updatedAt = new Date().toISOString();
          this.schedulePersist();
        }
      });

      await pipeline(nodeStream, outStream, { signal: controller.signal });
      if ((task.status as string) === "canceled") {
        void fsp.unlink(partPath).catch(() => {});
        return;
      }
      await fsp.rename(partPath, task.localPath);
      task.status = "completed";
      task.speedBps = 0;
      task.updatedAt = new Date().toISOString();
      this.schedulePersist();
    } catch (err) {
      const curStatus = task.status as string;
      if (controller.signal.aborted || curStatus === "paused" || curStatus === "canceled") {
        task.speedBps = 0;
        if (curStatus === "canceled") {
          void fsp.unlink(partPath).catch(() => {});
        }
        this.schedulePersist();
        return;
      }
      task.status = "failed";
      task.speedBps = 0;
      task.error = err instanceof Error ? err.message : "Download failed";
      logDesktopEvent("error", "transferEngine", `Download failed (${task.filename}): ${task.error}`);
      this.schedulePersist();
    } finally {
      this.abortControllers.delete(task.id);
    }
  }
}
