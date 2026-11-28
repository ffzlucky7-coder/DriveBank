export type AllocationPolicy =
  | "max_available"
  | "balanced"
  | "round_robin"
  | "priority"
  | "project_affinity"
  | "dedicated_account"
  | "file_type_affinity";

export type DestinationType = "PHYSICAL_PROVIDER_FOLDER" | "VIRTUAL_POOLED_FOLDER";

export type ConnectorPermissionScope =
  | "storage:read"
  | "files:list"
  | "files:read"
  | "files:write"
  | "files:edit"
  | "files:upload"
  | "files:download"
  | "files:rename"
  | "files:move"
  | "files:copy"
  | "files:trash"
  | "files:delete"
  | "files:restore"
  | "projects:create"
  | "projects:manage";

export const ALL_CONNECTOR_PERMISSIONS: ConnectorPermissionScope[] = [
  "storage:read",
  "files:list",
  "files:read",
  "files:write",
  "files:edit",
  "files:upload",
  "files:download",
  "files:rename",
  "files:move",
  "files:copy",
  "files:trash",
  "files:delete",
  "files:restore",
  "projects:create",
  "projects:manage",
];

export type FolderGrantCapability =
  | "read"
  | "upload"
  | "create_subfolder"
  | "edit"
  | "rename"
  | "move"
  | "trash"
  | "delete"
  | "restore";

export type TransferState =
  | "queued"
  | "preparing"
  | "waiting_for_client"
  | "receiving"
  | "uploading_to_google_drive"
  | "downloading"
  | "paused"
  | "retrying"
  | "verifying"
  | "completed"
  | "failed"
  | "canceled"
  | "stalled"
  | "reauthorization_required"
  | "active";

export interface ServerVersionCompatibilityDTO {
  product: string;
  edition: string;
  version: string;
  api_protocol_version: string;
  min_desktop_version: string;
  min_server_version: string;
  mcp_protocol_version: string;
  capabilities: {
    physical_folder_routing: boolean;
    folder_agent_grants: boolean;
    non_destructive_history_clear: boolean;
    ed25519_signed_updates: boolean;
    zero_staging_turbo_stream: boolean;
    webdav_virtual_drive: boolean;
  };
  generated_at: string;
}

export interface StorageSummary {
  verified_aggregate_bytes: number;
  used_bytes: number;
  available_bytes: number;
  reserved_bytes: number;
  pending_upload_reservations_bytes: number;
  replication_overhead_bytes: number;
  connected_accounts_count: number;
  healthy_accounts_count: number;
  degraded_accounts_count: number;
  unknown_quota_accounts_count: number;
  shared_pools_deduplicated_count: number;
  active_connectors_count: number;
  active_transfers_count: number;
  total_indexed_files: number;
  total_indexed_folders: number;
  default_allocation_policy: AllocationPolicy;
  generated_at: string;
}

export interface GoogleAccountDTO {
  id: string;
  email: string;
  display_name: string;
  avatar_url?: string | null;
  status: "healthy" | "degraded" | "revoked" | "disabled" | "reauth_required" | "rate_limited";
  oauth_status: string;
  access_mode: "read_only" | "read_write";
  is_enabled: boolean;
  priority: number;
  reserve_bytes: number;
  dedicated_workspace?: string | null;
  file_type_affinity?: string | null;
  shared_pool_fingerprint?: string | null;
  quota_known: boolean;
  limit_bytes?: number | null;
  usage_bytes: number;
  available_bytes?: number | null;
  active_reserved_bytes: number;
  last_sync_at?: string | null;
  last_health_check_at?: string | null;
  indexed_files_count: number;
  sync_state: string;
  error_message?: string | null;
  created_at: string;
}

export interface FolderGrantDTO {
  grant_id: string;
  connector_id: string;
  connector_name: string;
  connector_slug: string;
  workspace_slug?: string | null;
  can_read: boolean;
  can_upload: boolean;
  can_create_subfolders: boolean;
  can_edit: boolean;
  can_rename: boolean;
  can_move: boolean;
  can_trash: boolean;
  can_delete: boolean;
  can_restore: boolean;
  recursive: boolean;
  granted_at: string;
  last_activity_at?: string | null;
}

export interface VirtualFolderDTO {
  id: string;
  parent_id?: string | null;
  name: string;
  virtual_path: string;
  namespace: string;
  destination_type?: DestinationType;
  workspace_slug?: string | null;
  project_id?: string | null;
  google_account_id?: string | null;
  account_email?: string | null;
  provider_folder_id?: string | null;
  is_shared?: boolean;
  is_shared_with_me?: boolean;
  shared_by_label?: string | null;
  shared_drive_id?: string | null;
  capabilities?: Record<string, unknown>;
  is_starred?: boolean;
  is_system_root: boolean;
  is_trashed: boolean;
  authorized_connectors_count?: number;
  files_count?: number;
  subfolders_count?: number;
  total_bytes?: number;
  created_at: string;
  updated_at: string;
}

export interface VirtualFileDTO {
  id: string;
  folder_id: string;
  virtual_path: string;
  destination_type?: DestinationType;
  project_id?: string | null;
  google_account_id?: string | null;
  account_email?: string | null;
  account_display_name?: string | null;
  provider_file_id?: string | null;
  web_view_link?: string | null;
  thumbnail_link?: string | null;
  is_shared?: boolean;
  is_shared_with_me?: boolean;
  shared_by_label?: string | null;
  capabilities?: Record<string, unknown>;
  is_starred?: boolean;
  last_opened_at?: string | null;
  name: string;
  mime_type: string;
  size_bytes: number;
  sha256_checksum?: string | null;
  ownership: string;
  write_authorized: boolean;
  sync_status: string;
  is_trashed: boolean;
  provider_available: boolean;
  is_google_native: boolean;
  replica_count?: number;
  version_number: number;
  created_at: string;
  modified_at: string;
}

export interface TransferStructuredError {
  code: string;
  message?: string | null;
  retryable?: boolean;
  confirmed_offset?: number;
}

export interface TransferJobDTO {
  id: string;
  idempotency_key?: string | null;
  client_request_id?: string | null;
  job_type: "upload" | "download" | "cross_account_move" | "cross_account_copy" | "replication" | "folder_sync";
  status: TransferState;
  phase?: TransferState | string;
  phase_detail?: string;
  stall_reason?: string | null;
  is_stalled?: boolean;
  workspace_slug?: string | null;
  connector_id?: string | null;
  connector_name?: string | null;
  connector_slug?: string | null;
  virtual_file_id?: string | null;
  destination_folder_id?: string | null;
  destination_path?: string | null;
  destination_type?: DestinationType | string;
  provider_folder_id?: string | null;
  source_account_id?: string | null;
  target_account_id?: string | null;
  provider_account_email?: string | null;
  filename: string;
  total_bytes: number;
  client_bytes_sent?: number;
  received_bytes?: number;
  provider_confirmed_bytes?: number;
  downloaded_bytes?: number;
  transferred_bytes: number;
  progress_percent: number;
  provider_progress_percent?: number;
  speed_bps: number;
  instant_speed_bps?: number;
  last_measured_speed_bps?: number;
  average_speed_bps?: number;
  eta_seconds?: number | null;
  seconds_since_progress?: number | null;
  elapsed_seconds?: number;
  queue_duration_ms: number;
  retry_count: number;
  expected_sha256?: string | null;
  verified_sha256?: string | null;
  verification_status: string;
  failure_reason?: string | null;
  structured_error?: TransferStructuredError | null;
  last_heartbeat_at?: string | null;
  last_progress_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthorizedFolderSummaryDTO {
  grant_id: string;
  folder_id: string;
  folder_name: string;
  virtual_path: string;
  destination_type: DestinationType | string;
  provider_account_alias?: string | null;
  google_account_id?: string | null;
  capabilities: string[];
  permissions_matrix?: {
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
  };
  recursive: boolean;
  granted_at: string;
  last_activity_at?: string | null;
}

export interface MuseConnectorDTO {
  id: string;
  name: string;
  slug: string;
  agent_kind?: "muse" | "generic_agent" | "mcp_client" | string;
  integration_type: "mcp" | "rest" | "sdk_cli" | "universal";
  workspace_slug: string;
  allowed_project_ids: string[];
  allowed_account_ids?: string[];
  authorized_folders?: AuthorizedFolderSummaryDTO[];
  authorized_folders_count?: number;
  allow_all_drives?: boolean;
  allow_cross_workspace?: boolean;
  credential_prefix: string;
  permissions: ConnectorPermissionScope[];
  read_only_mode: boolean;
  max_file_size_bytes: number;
  rate_limit_rpm: number;
  transfer_budget_bytes: number;
  bytes_transferred_total: number;
  status: "active" | "revoked" | "expired" | "suspended";
  expires_at?: string | null;
  last_activity_at?: string | null;
  created_at: string;
}

export interface MuseProjectDTO {
  id: string;
  slug: string;
  name: string;
  description?: string | null;
  workspace_slug: string;
  root_folder_id: string;
  virtual_path: string;
  preferred_account_id?: string | null;
  allocation_policy: AllocationPolicy;
  replication_enabled: boolean;
  status: string;
  total_bytes: number;
  file_count: number;
  latest_manifest_version?: number | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectManifestEntry {
  relative_path: string;
  virtual_file_id: string;
  size_bytes: number;
  sha256_checksum: string;
  version_number: number;
  modified_at: string;
  upload_verification_status: "verified" | "pending" | "failed";
}

export interface ProjectManifestPayload {
  project_id: string;
  project_slug: string;
  workspace_slug: string;
  owner: string;
  version: number;
  generated_at: string;
  files: ProjectManifestEntry[];
}

export interface LiveEventEnvelope<T = Record<string, unknown>> {
  seq_id?: string;
  event_type: string;
  workspace_slug?: string;
  timestamp: string;
  data: T;
}

export interface MuseActivityConnectorCard {
  id: string;
  name: string;
  slug: string;
  agent_kind?: string;
  workspace_slug: string;
  status: string;
  connection_state: "live" | "standby" | string;
  last_activity_at?: string | null;
  bytes_transferred_total: number;
  transfer_budget_bytes: number;
  active_transfers_count: number;
  active_speed_bps: number;
  authorized_folders_count?: number;
  projects: Array<{ id: string; name: string; slug: string; file_count: number; total_bytes: number }>;
  current_project?: string | null;
}

export interface MuseActivityResponse {
  generated_at: string;
  aggregate_upload_speed_bps: number;
  aggregate_download_speed_bps: number;
  active_transfers_count: number;
  sse_subscribers_count: number;
  retention_days?: number;
  connectors: MuseActivityConnectorCard[];
  active_transfers: TransferJobDTO[];
  recent_transfers: TransferJobDTO[];
  recent_operations: Array<{
    id: string;
    event_type: string;
    actor_id?: string | null;
    actor_label: string;
    workspace_slug?: string | null;
    action: string;
    outcome: string;
    details: Record<string, unknown>;
    created_at: string;
  }>;
}

export interface PerformanceTelemetryDTO {
  generated_at: string;
  uptime_seconds: number;
  host: {
    cpu_percent: number;
    process_rss_mb: number;
    system_total_mb: number;
    system_available_mb: number;
    system_used_percent: number;
  };
  latencies: {
    database_query_ms: number;
    redis_ping_ms: number | null;
  };
  throughput: {
    active_uploads_count: number;
    active_downloads_count: number;
    upload_speed_bps: number;
    download_speed_bps: number;
    recent_retry_count: number;
    sse_subscribers_count: number;
  };
  storage_buffers: {
    staging_bytes: number;
    staging_files_count: number;
    cache_bytes: number;
    cache_files_count: number;
    adaptive_chunk_small_mb: number;
    adaptive_chunk_large_mb: number;
  };
  bottleneck: {
    code: string;
    label: string;
    detail: string;
  };
}

export interface BenchmarkResultDTO {
  tested_at: string;
  account_email: string;
  payload_bytes: number;
  chunk_size_bytes: number;
  upload_init_latency_ms: number;
  upload_duration_seconds: number;
  upload_speed_bps: number;
  upload_speed_mbps: number;
  download_ttfb_ms: number;
  download_duration_seconds: number;
  download_speed_bps: number;
  download_speed_mbps: number;
  sha256_verified: boolean;
  probe_cleaned_up: boolean;
}

export interface ClearHistoryRequestDTO {
  status?: string | null;
  job_ids?: string[];
  connector_id?: string | null;
  before?: string | null;
  after?: string | null;
  include_stalled?: boolean;
}

export interface ClearMuseActivityRequestDTO {
  connector_id?: string | null;
  event_ids?: string[];
  transfer_ids?: string[];
  before?: string | null;
  after?: string | null;
  include_transfers?: boolean;
}

export interface NotificationPreferencesDTO {
  soundsEnabled: boolean;
  desktopNotificationsEnabled: boolean;
  museNotificationsEnabled: boolean;
  uploadCompleteSound: boolean;
  downloadCompleteSound: boolean;
  verificationSound: boolean;
  failureSound: boolean;
  largeTransfersOnly: boolean;
  largeTransferThresholdMb: number;
  volume: number;
  quietMode: boolean;
}

export interface ReleaseArtifactEntryDTO {
  filename: string;
  kind: "nsis_installer" | "msi_installer" | "portable" | "sbom" | string;
  arch: string;
  size_bytes: number;
  sha256: string;
  download_url: string;
  ed25519_signature_base64: string;
}

export interface ReleaseManifestDTO {
  product: string;
  version: string;
  channel: "stable" | "beta";
  published_at: string;
  min_server_version: string;
  api_protocol_version: string;
  release_notes_markdown: string;
  signing_key_id: string;
  manifest_ed25519_signature_base64: string;
  artifacts: ReleaseArtifactEntryDTO[];
}
