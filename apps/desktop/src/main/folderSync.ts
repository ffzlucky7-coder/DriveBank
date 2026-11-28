import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { SyncRule } from "./vault";
import { logDesktopEvent } from "./vault";
import { computeSha256Stream, type DesktopTransferManager } from "./transferEngine";

const IGNORED_NAMES = new Set([".git", "node_modules", "__pycache__", "Thumbs.db", ".DS_Store"]);

function shouldIgnore(name: string): boolean {
  return IGNORED_NAMES.has(name) || name.endsWith(".tmp") || name.endsWith(".part") || name.startsWith("~$");
}

export interface SyncActionPreview {
  action: "upload_new" | "upload_conflict_copy" | "download_new" | "download_conflict_copy";
  filename: string;
  localPath: string;
  remoteFileId?: string;
}

export class DesktopFolderSyncEngine {
  private watchers = new Map<string, fs.FSWatcher>();

  constructor(
    private readonly getCredentials: () => { serverUrl: string; token: string },
    private readonly transferManager: DesktopTransferManager
  ) {}

  async runSyncRule(rule: SyncRule, dryRun = false): Promise<{ actions: SyncActionPreview[] }> {
    const { serverUrl, token } = this.getCredentials();
    if (!token) throw new Error("Sign in to DriveBank Desktop before running folder synchronization.");
    await fsp.mkdir(rule.localPath, { recursive: true });

    const apiBase = `${serverUrl.replace(/\/+$/, "")}/api/v1`;
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    let remoteFiles: Array<{ id: string; name: string; size_bytes?: number; sha256_checksum?: string }> = [];
    const listRes = await fetch(`${apiBase}/files/list?path=${encodeURIComponent(rule.remotePath)}&limit=500`, { headers });
    if (listRes.ok) {
      const data = (await listRes.json()) as { files: typeof remoteFiles };
      remoteFiles = data.files || [];
    } else if (!dryRun && listRes.status === 404) {
      const idx = rule.remotePath.lastIndexOf("/");
      const parentPath = rule.remotePath.slice(0, idx) || "/DriveBank";
      const folderName = rule.remotePath.slice(idx + 1);
      await fetch(`${apiBase}/files/folders`, {
        method: "POST",
        headers,
        body: JSON.stringify({ parent_path: parentPath, name: folderName }),
      });
    }

    const remoteByName = new Map(remoteFiles.map((f) => [f.name, f]));
    const dirEntries = await fsp.readdir(rule.localPath, { withFileTypes: true });
    const localEntries = dirEntries.filter((d) => d.isFile() && !shouldIgnore(d.name));

    const actions: SyncActionPreview[] = [];

    if (rule.mode === "upload-only" || rule.mode === "two-way") {
      for (const entry of localEntries) {
        const fullLocal = path.join(rule.localPath, entry.name);
        const localSha = await computeSha256Stream(fullLocal);
        const rf = remoteByName.get(entry.name);
        if (!rf) {
          actions.push({ action: "upload_new", filename: entry.name, localPath: fullLocal });
        } else if (rf.sha256_checksum && rf.sha256_checksum !== localSha) {
          const ext = path.extname(entry.name);
          const stem = path.basename(entry.name, ext);
          const ts = new Date().toISOString().replace(/[:.]/g, "-");
          const conflictName = `${stem}.conflict-${ts}${ext}`;
          const conflictLocal = path.join(rule.localPath, conflictName);
          if (!dryRun) await fsp.copyFile(fullLocal, conflictLocal);
          actions.push({ action: "upload_conflict_copy", filename: conflictName, localPath: conflictLocal });
        }
      }
    }

    if (rule.mode === "download-only" || rule.mode === "two-way") {
      for (const [rname, rf] of remoteByName.entries()) {
        if (shouldIgnore(rname)) continue;
        const fullLocal = path.join(rule.localPath, rname);
        const exists = await fsp.stat(fullLocal).then(
          () => true,
          () => false
        );
        if (!exists) {
          actions.push({ action: "download_new", filename: rname, localPath: fullLocal, remoteFileId: rf.id });
        }
      }
    }

    if (!dryRun) {
      for (const act of actions) {
        if (act.action === "upload_new" || act.action === "upload_conflict_copy") {
          await this.transferManager.enqueueUpload(act.localPath, rule.remotePath);
        } else if (act.remoteFileId) {
          // Bounded-memory stream to disk — NEVER buffer entire files in Electron RAM!
          const dlRes = await fetch(`${apiBase}/files/${act.remoteFileId}/download`, { headers });
          if (dlRes.ok && dlRes.body) {
            const partPath = `${act.localPath}.part`;
            const out = fs.createWriteStream(partPath);
            const nodeIn = Readable.fromWeb(dlRes.body as unknown as import("node:stream/web").ReadableStream);
            await pipeline(nodeIn, out);
            await fsp.rename(partPath, act.localPath);
          }
        }
      }
    }

    return { actions };
  }

  configureWatchers(rules: SyncRule[]): void {
    for (const w of this.watchers.values()) {
      try {
        w.close();
      } catch {
        // Ignore
      }
    }
    this.watchers.clear();
    for (const rule of rules) {
      if (rule.realtime && fs.existsSync(rule.localPath)) {
        try {
          let timer: NodeJS.Timeout | null = null;
          const watcher = fs.watch(rule.localPath, () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
              void this.runSyncRule(rule, false).catch((err) => {
                logDesktopEvent("warn", "folderSync", `Realtime sync error: ${String(err)}`);
              });
            }, 2500);
          });
          watcher.on("error", (err) => {
            logDesktopEvent("warn", "folderSync", `Watcher error on ${rule.localPath}: ${String(err)}`);
          });
          this.watchers.set(rule.id, watcher);
        } catch (err) {
          logDesktopEvent("warn", "folderSync", `Cannot watch ${rule.localPath}: ${String(err)}`);
        }
      }
    }
  }
}
