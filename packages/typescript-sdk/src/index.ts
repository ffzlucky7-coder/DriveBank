import type {
  AllocationPolicy,
  AuthorizedFolderSummaryDTO,
  BenchmarkResultDTO,
  ClearHistoryRequestDTO,
  ClearMuseActivityRequestDTO,
  DestinationType,
  FolderGrantDTO,
  GoogleAccountDTO,
  LiveEventEnvelope,
  MuseActivityResponse,
  MuseConnectorDTO,
  MuseProjectDTO,
  PerformanceTelemetryDTO,
  ProjectManifestPayload,
  ReleaseManifestDTO,
  ServerVersionCompatibilityDTO,
  StorageSummary,
  TransferJobDTO,
  VirtualFileDTO,
  VirtualFolderDTO,
} from "@drivebank/shared";

export interface DriveBankClientOptions {
  baseUrl: string;
  token?: string;
  csrfToken?: string;
  credentials?: RequestCredentials;
}

export interface BrowserUploadProgress {
  uploadSessionId: string;
  transferJobId: string;
  receivedBytes: number;
  providerConfirmedBytes: number;
  totalBytes: number;
  speedBps: number;
}

export interface AuthorizedDestinationItem {
  folder_id: string;
  name: string;
  virtual_path: string;
  destination_type: DestinationType;
  account_alias: string;
  google_account_id?: string | null;
  provider_folder_id?: string | null;
  grant_source: string;
  effective_capabilities: {
    can_read: boolean;
    can_upload: boolean;
    can_create_subfolders: boolean;
    can_rename: boolean;
    can_move: boolean;
    can_trash: boolean;
    can_restore: boolean;
    recursive: boolean;
  };
}

export class DriveBankClient {
  private readonly baseUrl: string;
  private token?: string;
  private csrfToken?: string;
  private readonly credentialsMode: RequestCredentials;

  constructor(options: DriveBankClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.csrfToken = options.csrfToken;
    this.credentialsMode = options.credentials ?? "include";
  }

  setAuth(token?: string, csrfToken?: string): void {
    this.token = token;
    this.csrfToken = csrfToken;
  }

  get apiUrl(): string {
    return `${this.baseUrl}/api/v1`;
  }

  get publicBaseUrl(): string {
    return this.baseUrl;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (this.token) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }
    if (this.csrfToken) {
      headers.set("X-CSRF-Token", this.csrfToken);
    }
    if (init.body && typeof init.body === "string" && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const res = await fetch(`${this.apiUrl}${path}`, {
      ...init,
      headers,
      credentials: this.credentialsMode,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        msg = err.detail || msg;
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(msg);
    }
    if (res.status === 204) {
      return {} as T;
    }
    return (await res.json()) as T;
  }

  async getVersionInfo(): Promise<ServerVersionCompatibilityDTO> {
    return this.request("/version");
  }

  async getLatestRelease(channel: "stable" | "beta" = "stable"): Promise<ReleaseManifestDTO> {
    return this.request(`/releases/latest?channel=${encodeURIComponent(channel)}`);
  }

  async getSetupStatus(): Promise<{ setup_required: boolean; users_count: number }> {
    return this.request("/auth/setup-status");
  }

  async setupAdmin(email: string, password: string, fullName: string) {
    return this.request("/auth/setup", {
      method: "POST",
      body: JSON.stringify({ email, password, full_name: fullName }),
    });
  }

  async login(email: string, password: string, totpCode?: string, deviceName = "DriveBank Client") {
    const data = await this.request<{
      access_token: string;
      csrf_token: string;
      expires_at: string;
      user: { id: string; email: string; full_name: string; mfa_enabled: boolean; roles: string[] };
    }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, totp_code: totpCode || null, device_name: deviceName }),
    });
    this.token = data.access_token;
    this.csrfToken = data.csrf_token;
    return data;
  }

  async logout() {
    return this.request("/auth/logout", { method: "POST" });
  }

  async getMe() {
    return this.request<{
      actor_type: string;
      actor_id: string;
      actor_label: string;
      is_admin: boolean;
      workspace_slug?: string | null;
      permissions: string[];
    }>("/auth/me");
  }

  async getStorageSummary(): Promise<
    StorageSummary & {
      project_distribution: Array<{ id: string; name: string; workspace_slug: string; total_bytes: number; file_count: number }>;
      internal_metadata_latency_ms: number;
    }
  > {
    return this.request("/storage/summary");
  }

  async listGoogleAccounts(): Promise<GoogleAccountDTO[]> {
    return this.request("/google-accounts");
  }

  async startGoogleOAuth(accessMode: "read_only" | "read_write", reauthorizeAccountId?: string) {
    return this.request<{ authorization_url: string; state: string; publishing_status: string }>(
      "/google-accounts/oauth/start",
      {
        method: "POST",
        body: JSON.stringify({
          access_mode: accessMode,
          reauthorize_account_id: reauthorizeAccountId ?? null,
        }),
      }
    );
  }

  async updateGoogleAccount(accountId: string, patch: Record<string, unknown>): Promise<GoogleAccountDTO> {
    return this.request(`/google-accounts/${accountId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  async syncGoogleAccount(accountId: string, full = false) {
    return this.request(`/google-accounts/${accountId}/sync${full ? "?full=true" : ""}`, { method: "POST" });
  }

  async disconnectGoogleAccount(accountId: string) {
    return this.request(`/google-accounts/${accountId}`, { method: "DELETE" });
  }

  async getFolderTree(): Promise<VirtualFolderDTO[]> {
    return this.request("/files/tree");
  }

  async getAuthorizedDestinations(): Promise<{ count: number; destinations: AuthorizedDestinationItem[] }> {
    return this.request("/files/authorized-destinations");
  }

  async getExplorerSpecialView(
    viewName: "home" | "starred" | "recent" | "shared",
    limit = 100,
    scope: "all" | "with_me" | "by_me" = "all"
  ): Promise<{
    view: string;
    scope?: string;
    folders: VirtualFolderDTO[];
    files: VirtualFileDTO[];
  }> {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (viewName === "shared") qs.set("scope", scope);
    return this.request(`/files/views/${viewName}?${qs.toString()}`);
  }

  async searchFolders(query: string, destinationType?: DestinationType, accountId?: string, limit = 50): Promise<{
    query: string;
    count: number;
    folders: VirtualFolderDTO[];
  }> {
    const qs = new URLSearchParams({ q: query, limit: String(limit) });
    if (destinationType) qs.set("destination_type", destinationType);
    if (accountId) qs.set("account_id", accountId);
    return this.request(`/files/folders/search?${qs.toString()}`);
  }

  async resolveFolder(params: { folderId?: string; path?: string }): Promise<VirtualFolderDTO> {
    const qs = new URLSearchParams();
    if (params.folderId) qs.set("folder_id", params.folderId);
    if (params.path) qs.set("path", params.path);
    return this.request(`/files/folders/resolve?${qs.toString()}`);
  }

  async getFolderInfo(folderId: string): Promise<VirtualFolderDTO> {
    return this.request(`/files/folders/${folderId}/info`);
  }

  async listFolderGrants(folderId: string): Promise<{
    folder_id: string;
    virtual_path: string;
    grants: FolderGrantDTO[];
  }> {
    return this.request(`/files/folders/${folderId}/grants`);
  }

  async upsertFolderGrant(
    folderId: string,
    input: {
      connector_id: string;
      can_read: boolean;
      can_upload: boolean;
      can_create_subfolders: boolean;
      can_edit?: boolean;
      can_rename: boolean;
      can_move: boolean;
      can_trash: boolean;
      can_delete?: boolean;
      can_restore: boolean;
      recursive: boolean;
    }
  ): Promise<{ folder_id: string; virtual_path: string; grants: FolderGrantDTO[] }> {
    return this.request(`/files/folders/${folderId}/grants`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async revokeFolderGrant(folderId: string, connectorId: string): Promise<{ revoked: boolean; folder_id: string; connector_id: string }> {
    return this.request(`/files/folders/${folderId}/grants/${connectorId}`, {
      method: "DELETE",
    });
  }

  async toggleFolderStar(folderId: string, starred?: boolean): Promise<{ folder_id: string; is_starred: boolean }> {
    const qs = starred !== undefined ? `?starred=${starred ? "true" : "false"}` : "";
    return this.request(`/files/folders/${folderId}/star${qs}`, { method: "POST" });
  }

  async toggleFileStar(fileId: string, starred?: boolean): Promise<{ file_id: string; is_starred: boolean }> {
    const qs = starred !== undefined ? `?starred=${starred ? "true" : "false"}` : "";
    return this.request(`/files/${fileId}/star${qs}`, { method: "POST" });
  }

  async listFolder(params: {
    path?: string;
    folderId?: string;
    accountId?: string;
    mimePrefix?: string;
    sortBy?: string;
    sortDir?: string;
    limit?: number;
    offset?: number;
  }) {
    const qs = new URLSearchParams();
    if (params.path) qs.set("path", params.path);
    if (params.folderId) qs.set("folder_id", params.folderId);
    if (params.accountId) qs.set("account_id", params.accountId);
    if (params.mimePrefix) qs.set("mime_prefix", params.mimePrefix);
    if (params.sortBy) qs.set("sort_by", params.sortBy);
    if (params.sortDir) qs.set("sort_dir", params.sortDir);
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.offset) qs.set("offset", String(params.offset));
    return this.request<{
      folder: VirtualFolderDTO;
      breadcrumbs: Array<{ name: string; virtual_path: string }>;
      folders: VirtualFolderDTO[];
      files: VirtualFileDTO[];
      pagination: { total: number; limit: number; offset: number };
    }>(`/files/list?${qs.toString()}`);
  }

  async searchFiles(query: string, accountId?: string, mimePrefix?: string) {
    const qs = new URLSearchParams({ q: query });
    if (accountId) qs.set("account_id", accountId);
    if (mimePrefix) qs.set("mime_prefix", mimePrefix);
    return this.request<{ query: string; results: VirtualFileDTO[]; count: number }>(`/files/search?${qs.toString()}`);
  }

  async getFileDetails(fileId: string): Promise<VirtualFileDTO & { mappings: Array<{ google_account_id: string; account_email?: string | null; provider_file_id: string; is_primary: boolean }> }> {
    return this.request(`/files/${fileId}`);
  }

  async createFolder(name: string, parentPath?: string, parentId?: string): Promise<VirtualFolderDTO> {
    return this.request("/files/folders", {
      method: "POST",
      body: JSON.stringify({ name, parent_path: parentPath, parent_id: parentId }),
    });
  }

  async deleteFolder(folderId: string): Promise<{ deleted: boolean; permanent: boolean; trashed_files: number }> {
    return this.request(`/files/folders/${folderId}`, {
      method: "DELETE",
    });
  }

  async uploadBrowserFile(
    file: File | Blob,
    filename: string,
    folderPath: string,
    options?: {
      folderId?: string;
      allocationPolicy?: AllocationPolicy;
      idempotencyKey?: string;
      signal?: AbortSignal;
      onSessionCreated?: (sessionId: string, transferJobId: string) => void;
      onProgress?: (transferred: number, total: number, detail?: BrowserUploadProgress) => void;
    }
  ): Promise<{ file: VirtualFileDTO; transfer_job_id: string; verified_sha256: string }> {
    const idempotencyKey =
      options?.idempotencyKey ??
      `web-${options?.folderId ?? folderPath}-${filename}-${file.size}-${(file as File).lastModified ?? 0}`;
    const session = await this.request<{
      upload_session_id: string;
      transfer_job_id: string;
      received_bytes?: number;
      provider_confirmed_bytes?: number;
      chunk_size_bytes: number;
    }>("/files/upload-sessions", {
      method: "POST",
      signal: options?.signal,
      body: JSON.stringify({
        folder_id: options?.folderId ?? null,
        destination_folder_id: options?.folderId ?? null,
        folder_path: options?.folderId ? null : folderPath,
        filename,
        total_bytes: file.size,
        mime_type: file.type || "application/octet-stream",
        allocation_policy: options?.allocationPolicy ?? null,
        idempotency_key: idempotencyKey,
      }),
    });

    options?.onSessionCreated?.(session.upload_session_id, session.transfer_job_id);
    const chunkSize = session.chunk_size_bytes || 16 * 1024 * 1024;
    let offset = session.received_bytes ?? 0;
    const t0 = performance.now();

    if (file.size === 0) {
      return this.request(`/files/upload-sessions/${session.upload_session_id}/finalize`, {
        method: "POST",
        signal: options?.signal,
      });
    }

    while (offset < file.size) {
      const slice = file.slice(offset, Math.min(file.size, offset + chunkSize));
      const headers = new Headers({ "Content-Type": "application/octet-stream" });
      if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
      if (this.csrfToken) headers.set("X-CSRF-Token", this.csrfToken);

      let attempt = 0;
      let uploaded = false;
      while (!uploaded) {
        try {
          const chunkRes = await fetch(
            `${this.apiUrl}/files/upload-sessions/${session.upload_session_id}/chunks?offset=${offset}`,
            {
              method: "PUT",
              headers,
              body: slice,
              credentials: this.credentialsMode,
              signal: options?.signal,
            }
          );
          if (!chunkRes.ok) {
            if (chunkRes.status === 409 && attempt < 3) {
              const rec = await this.recoverUploadSession(session.upload_session_id);
              offset = rec.received_bytes;
              uploaded = true;
              break;
            }
            throw new Error(`Chunk upload HTTP ${chunkRes.status} at byte ${offset}`);
          }
          const chunkJson = (await chunkRes.json()) as {
            received_bytes: number;
            provider_confirmed_bytes?: number;
          };
          offset = chunkJson.received_bytes;
          const elapsedSec = Math.max(0.05, (performance.now() - t0) / 1000);
          const speedBps = Math.round(offset / elapsedSec);
          options?.onProgress?.(offset, file.size, {
            uploadSessionId: session.upload_session_id,
            transferJobId: session.transfer_job_id,
            receivedBytes: offset,
            providerConfirmedBytes: chunkJson.provider_confirmed_bytes ?? offset,
            totalBytes: file.size,
            speedBps,
          });
          uploaded = true;
        } catch (err) {
          if (options?.signal?.aborted) throw err;
          attempt += 1;
          if (attempt >= 4) throw err;
          await new Promise((r) => setTimeout(r, Math.min(4000, 400 * 2 ** attempt)));
          try {
            const rec = await this.recoverUploadSession(session.upload_session_id);
            offset = rec.received_bytes;
            break;
          } catch {
            // continue retry
          }
        }
      }
    }

    return this.request(`/files/upload-sessions/${session.upload_session_id}/finalize`, {
      method: "POST",
      signal: options?.signal,
    });
  }

  async recoverUploadSession(sessionId: string): Promise<{
    upload_session_id: string;
    transfer_job_id: string;
    status: string;
    received_bytes: number;
    provider_confirmed_bytes: number;
    total_bytes: number;
    chunk_size_bytes: number;
  }> {
    return this.request(`/files/upload-sessions/${sessionId}/recover`, { method: "POST" });
  }

  async readText(fileId: string): Promise<{ file_id: string; name: string; content: string }> {
    return this.request(`/files/${fileId}/text`);
  }

  async writeText(
    folderPath: string,
    filename: string,
    content: string,
    folderId?: string,
    options?: { mimeType?: string; overwrite?: boolean }
  ): Promise<VirtualFileDTO> {
    return this.request("/files/text", {
      method: "POST",
      body: JSON.stringify({
        folder_path: folderId ? null : folderPath,
        folder_id: folderId ?? null,
        filename,
        content,
        mime_type: options?.mimeType ?? "text/plain; charset=utf-8",
        overwrite: options?.overwrite ?? true,
      }),
    });
  }

  async editText(
    fileId: string,
    patch: {
      content?: string;
      edits?: Array<{ old_text: string; new_text: string; replace_all?: boolean }>;
      mime_type?: string;
    }
  ): Promise<VirtualFileDTO & { applied_edits?: number }> {
    return this.request(`/files/${fileId}/text`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  async deleteFile(fileId: string, permanent = false): Promise<{ deleted: boolean; permanent: boolean; file_id: string }> {
    return this.request(`/files/${fileId}${permanent ? "?permanent=true" : ""}`, { method: "DELETE" });
  }

  async renameOrMoveFile(fileId: string, patch: { new_name?: string; destination_path?: string; destination_folder_id?: string }): Promise<VirtualFileDTO> {
    return this.request(`/files/${fileId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  async copyFile(fileId: string, destinationPath?: string, newName?: string, destinationFolderId?: string): Promise<VirtualFileDTO> {
    return this.request(`/files/${fileId}/copy`, {
      method: "POST",
      body: JSON.stringify({
        destination_path: destinationPath,
        destination_folder_id: destinationFolderId,
        new_name: newName,
      }),
    });
  }

  async trashFile(fileId: string) {
    return this.request(`/files/${fileId}/trash`, { method: "POST" });
  }

  async restoreFile(fileId: string) {
    return this.request(`/files/${fileId}/restore`, { method: "POST" });
  }

  async bulkFileOperation(input: {
    action: "trash" | "restore" | "move";
    file_ids: string[];
    destination_folder_id?: string;
    dry_run?: boolean;
    confirm_destructive?: boolean;
  }) {
    return this.request<{ action: string; processed_count?: number; matched_count?: number; requires_confirmation?: boolean }>(
      "/files/bulk",
      { method: "POST", body: JSON.stringify(input) }
    );
  }

  async getDownloadTicket(fileId: string): Promise<{ download_url: string; filename: string; size_bytes: number; sha256_checksum?: string | null }> {
    return this.request(`/files/${fileId}/download-ticket`, { method: "POST" });
  }

  async listTrash() {
    return this.request<
      Array<{
        id: string;
        item_type: string;
        virtual_file_id?: string | null;
        item_name: string;
        size_bytes: number;
        original_path: string;
        restore_deadline_at: string;
        created_at: string;
      }>
    >("/files/trash/list");
  }

  async permanentDeleteTrash(trashId: string, force = true) {
    return this.request(`/files/trash/${trashId}?confirm=true&force=${force ? "true" : "false"}`, { method: "DELETE" });
  }

  async emptyTrash(): Promise<{ emptied: boolean; deleted_count: number }> {
    return this.request("/files/trash/empty?confirm=true", { method: "DELETE" });
  }

  async listTransfers(status?: string, limit = 120, connectorId?: string): Promise<TransferJobDTO[]> {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (status) qs.set("status", status);
    if (connectorId) qs.set("connector_id", connectorId);
    return this.request(`/transfers?${qs.toString()}`);
  }

  async getTransfer(jobId: string): Promise<TransferJobDTO> {
    return this.request(`/transfers/${jobId}`);
  }

  async pauseTransfer(jobId: string): Promise<TransferJobDTO> {
    return this.request(`/transfers/${jobId}/pause`, { method: "POST" });
  }

  async resumeTransfer(jobId: string): Promise<TransferJobDTO> {
    return this.request(`/transfers/${jobId}/resume`, { method: "POST" });
  }

  async cancelTransfer(jobId: string): Promise<TransferJobDTO> {
    return this.request(`/transfers/${jobId}/cancel`, { method: "POST" });
  }

  async clearTransferHistory(status?: string, includeStalled = false): Promise<{ cleared_count: number; deleted_ids: string[] }> {
    return this.clearTransferHistoryAdvanced({ status: status ?? null, include_stalled: includeStalled });
  }

  async clearTransferHistoryAdvanced(input: ClearHistoryRequestDTO): Promise<{ cleared_count: number; deleted_ids: string[] }> {
    return this.request("/transfers/history/clear", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async deleteTransferRecord(jobId: string): Promise<{ deleted: boolean; id: string }> {
    return this.request(`/transfers/${jobId}`, { method: "DELETE" });
  }

  async clearMuseActivityHistory(connectorId?: string, includeTransfers = true): Promise<{ cleared_operations: number; cleared_transfers: number }> {
    return this.clearMuseActivityAdvanced({ connector_id: connectorId ?? null, include_transfers: includeTransfers });
  }

  async clearMuseActivityAdvanced(input: ClearMuseActivityRequestDTO): Promise<{
    cleared_operations: number;
    cleared_transfers: number;
    cleared_event_ids: string[];
    cleared_transfer_ids: string[];
  }> {
    return this.request("/activity/muse/clear", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async createEventStreamTicket(): Promise<{ stream_ticket: string; expires_at: string }> {
    return this.request("/events/ticket", { method: "POST" });
  }

  async getRecentEvents(sinceId?: string, limit = 80): Promise<{ count: number; events: LiveEventEnvelope[] }> {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (sinceId) qs.set("since_id", sinceId);
    return this.request(`/events/recent?${qs.toString()}`);
  }

  async getMuseActivity(connectorId?: string, limit = 60): Promise<MuseActivityResponse> {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (connectorId) qs.set("connector_id", connectorId);
    return this.request(`/activity/muse?${qs.toString()}`);
  }

  async listConnectors(): Promise<MuseConnectorDTO[]> {
    return this.request("/connectors");
  }

  async listConnectorAuthorizedFolders(connectorId: string): Promise<AuthorizedFolderSummaryDTO[]> {
    return this.request(`/connectors/${connectorId}/authorized-folders`);
  }

  async revokeConnectorAuthorizedFolder(connectorId: string, folderId: string): Promise<{ revoked: boolean; connector_id: string; folder_id: string }> {
    return this.request(`/connectors/${connectorId}/authorized-folders/${folderId}`, {
      method: "DELETE",
    });
  }

  async createConnector(input: {
    name: string;
    workspace_slug: string;
    integration_type: string;
    agent_kind?: "muse" | "agent";
    permissions: string[];
    read_only_mode: boolean;
    allow_all_drives?: boolean;
    allow_cross_workspace?: boolean;
    allowed_account_ids?: string[];
    expires_in_days?: number;
  }) {
    return this.request<{
      connector: MuseConnectorDTO;
      scoped_credential_once: string;
      security_warning: string;
      setup: Record<string, unknown>;
    }>("/connectors", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async updateConnector(
    connectorId: string,
    patch: {
      name?: string;
      allow_all_drives?: boolean;
      allow_cross_workspace?: boolean;
      allowed_account_ids?: string[];
      read_only_mode?: boolean;
      permissions?: string[];
    }
  ): Promise<MuseConnectorDTO> {
    return this.request(`/connectors/${connectorId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  async rotateConnector(connectorId: string) {
    return this.request<{ connector: MuseConnectorDTO; scoped_credential_once: string; setup: Record<string, unknown> }>(
      `/connectors/${connectorId}/rotate`,
      { method: "POST" }
    );
  }

  async revokeConnector(connectorId: string) {
    return this.request(`/connectors/${connectorId}/revoke`, { method: "POST" });
  }

  async deleteConnector(connectorId: string, force = true): Promise<{ deleted: boolean; connector_id: string }> {
    return this.request(`/connectors/${connectorId}?force=${force ? "true" : "false"}`, { method: "DELETE" });
  }

  async cleanupConnectors(input?: {
    connector_ids?: string[];
    include_revoked?: boolean;
    include_temp_probes?: boolean;
  }): Promise<{ deleted_count: number; deleted_ids: string[] }> {
    return this.request("/connectors/cleanup", {
      method: "POST",
      body: JSON.stringify(input || { include_revoked: true, include_temp_probes: true }),
    });
  }

  async getConnectorSetupGuide(connectorId: string) {
    return this.request<Record<string, unknown>>(`/connectors/${connectorId}/setup-guide`);
  }

  async listProjects(workspaceSlug?: string): Promise<MuseProjectDTO[]> {
    const qs = workspaceSlug ? `?workspace_slug=${encodeURIComponent(workspaceSlug)}` : "";
    return this.request(`/projects${qs}`);
  }

  async createProject(input: {
    name: string;
    workspace_slug: string;
    description?: string;
    allocation_policy?: AllocationPolicy;
    replication_enabled?: boolean;
  }): Promise<MuseProjectDTO> {
    return this.request("/projects", { method: "POST", body: JSON.stringify(input) });
  }

  async getProjectManifest(projectId: string): Promise<{ version: number; manifest_sha256: string; manifest: ProjectManifestPayload }> {
    return this.request(`/projects/${projectId}/manifest`);
  }

  async saveProjectManifest(projectId: string) {
    return this.request(`/projects/${projectId}/manifest`, { method: "POST", body: "{}" });
  }

  async listSessions() {
    return this.request<Array<{ id: string; device_name?: string; ip_address?: string; is_current: boolean; last_seen_at: string; expires_at: string }>>("/security/sessions");
  }

  async revokeSession(sessionId: string) {
    return this.request(`/security/sessions/${sessionId}`, { method: "DELETE" });
  }

  async listAuditEvents(limit = 100) {
    return this.request<{ count: number; events: Array<Record<string, unknown>> }>(`/security/audit-events?limit=${limit}`);
  }

  async enrollMfa() {
    return this.request<{ secret: string; provisioning_uri: string }>("/security/mfa/enroll", { method: "POST" });
  }

  async verifyMfa(code: string) {
    return this.request<{ mfa_enabled: boolean }>("/security/mfa/verify", {
      method: "POST",
      body: JSON.stringify({ code }),
    });
  }

  async getSettings() {
    return this.request<Record<string, unknown>>("/settings");
  }

  async updateSettings(patch: Record<string, unknown>) {
    return this.request<Record<string, unknown>>("/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  async getDiagnostics() {
    return this.request<Record<string, unknown>>("/diagnostics");
  }

  async getPerformanceTelemetry(): Promise<PerformanceTelemetryDTO> {
    return this.request("/diagnostics/performance");
  }

  async runControlledBenchmark(sizeMb = 16): Promise<BenchmarkResultDTO> {
    return this.request("/diagnostics/benchmark", {
      method: "POST",
      body: JSON.stringify({ size_mb: sizeMb }),
    });
  }

  async getHyperDiskPoolStatus(): Promise<import("@drivebank/shared").HyperDiskPoolStatusDTO> {
    return this.request("/hyperdisk/pool-status");
  }

  async listHyperDiskCredentials(): Promise<import("@drivebank/shared").HyperDiskCredentialDTO[]> {
    return this.request("/hyperdisk/credentials");
  }

  async createHyperDiskCredential(input: {
    name?: string;
    device_id: string;
    device_name?: string;
    authorized_virtual_path?: string;
    allow_write?: boolean;
    mount_drive_letter?: string;
    expires_in_days?: number;
  }): Promise<import("@drivebank/shared").HyperDiskProvisionResponseDTO> {
    return this.request("/hyperdisk/credentials", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async provisionLocalHyperDiskCredential(input: {
    device_id: string;
    device_name?: string;
    authorized_virtual_path?: string;
    mount_drive_letter?: string;
    allow_write?: boolean;
    expires_in_days?: number;
    rotate_existing?: boolean;
  }): Promise<import("@drivebank/shared").HyperDiskProvisionResponseDTO> {
    return this.request("/hyperdisk/credentials/provision-local", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async revokeHyperDiskCredential(credentialId: string): Promise<{ revoked: boolean; credential_id: string }> {
    return this.request(`/hyperdisk/credentials/${encodeURIComponent(credentialId)}`, {
      method: "DELETE",
    });
  }

  async resolveHyperDiskFile(virtualPath: string): Promise<import("@drivebank/shared").HyperDiskResolvedFileDTO> {
    return this.request(`/hyperdisk/files/resolve?path=${encodeURIComponent(virtualPath)}`);
  }

  async listHyperDiskApplications(): Promise<import("@drivebank/shared").HyperDiskAppProfileDTO[]> {
    return this.request("/hyperdisk/applications");
  }

  async syncHyperDiskAppManifest(input: {
    app_key: string;
    name: string;
    virtual_path: string;
    executable_rel_path?: string | null;
    execution_mode?: string;
    compatibility_level?: string;
    logical_bytes?: number;
    install_status?: string;
    manifest_json?: Record<string, unknown>;
  }): Promise<{ id: string; app_key: string; manifest_sha256: string; updated_at: string }> {
    return this.request("/hyperdisk/applications/sync-manifest", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }
}
