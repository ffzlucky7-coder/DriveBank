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

export type HyperDiskExecutionMode = "cloud_direct" | "hybrid_optimized" | "full_local";

export type HyperDiskCompatibilityClassification =
  | "verified_compatible"
  | "requires_prepare"
  | "experimental"
  | "requires_hybrid_mode"
  | "unsupported_anti_cheat"
  | "unsupported_kernel_drm"
  | "incompatible";

export type HyperDiskCacheLimitPreset = "10gb" | "20gb" | "30gb" | "40gb" | "50gb" | "100gb" | "custom";

export type HyperDiskAdaptiveProfile = "balanced" | "low_bandwidth" | "high_bandwidth";

export interface HyperDiskCredentialDTO {
  id: string;
  name: string;
  device_id: string;
  device_name: string;
  credential_prefix: string;
  authorized_folder_id: string;
  authorized_virtual_path: string;
  allow_write: boolean;
  mount_drive_letter: string;
  status: string;
  expires_at: string;
  revoked_at?: string | null;
  last_used_at?: string | null;
  created_at: string;
}

export interface HyperDiskProvisionResponseDTO {
  credential: HyperDiskCredentialDTO;
  token: string;
  webdav_base_url: string;
}

export interface HyperDiskPoolStatusDTO {
  verified_aggregate_bytes: number;
  used_bytes: number;
  available_bytes: number;
  connected_accounts_count: number;
  healthy_accounts_count: number;
  authorized_virtual_path: string;
  applications_virtual_path: string;
  supports_range_reads: boolean;
  revision_aware_etag: boolean;
  webdav_methods: string[];
  generated_at: string;
}

export interface HyperDiskResolvedFileDTO {
  file_id: string;
  virtual_path: string;
  name: string;
  size_bytes: number;
  version_number: number;
  etag: string;
  sha256_checksum?: string | null;
  mime_type: string;
  modified_at: string;
  provider_kind: string;
  supports_range_reads: boolean;
}

export interface HyperDiskAppProfileDTO {
  id: string;
  app_key: string;
  name: string;
  virtual_path: string;
  executable_rel_path?: string | null;
  execution_mode: HyperDiskExecutionMode | string;
  compatibility_level: HyperDiskCompatibilityClassification | string;
  logical_bytes: number;
  install_status: string;
  manifest_json: Record<string, unknown>;
  manifest_sha256: string;
  created_at: string;
  updated_at: string;
}

export interface HyperDiskVolumeCandidateDTO {
  rootPath: string;
  volumeLabel: string;
  fileSystem: string;
  supportsSparseFiles: boolean;
  totalBytes: number;
  freeBytes: number;
  isHealthyCacheTarget: boolean;
  rejectReason?: string | null;
}

export interface HyperDiskSettingsDTO {
  enabled: boolean;
  driveLetter: string;
  volumeLabel: string;
  mountAtStartup: boolean;
  autoReconnect: boolean;
  cacheDir: string;
  cacheLimitPreset: HyperDiskCacheLimitPreset;
  customCacheLimitBytes: number;
  safetyOverrunMarginPercent: number;
  adaptiveProfile: HyperDiskAdaptiveProfile;
  bandwidthTargetMbps: number;
  prefetchBudgetPercent: number;
  prefetchMaxMbps: number;
  predictiveStreamingEnabled: boolean;
  experimentalCloudDirectEnabled: boolean;
  authorizedVirtualPath: string;
  deviceId: string;
  deviceName: string;
}

export interface HyperDiskMountHealthDTO {
  state: "unmounted" | "starting" | "mounted" | "degraded" | "recovering" | "error";
  driveLetter: string;
  volumeLabel: string;
  mountPath: string;
  webdavLoopbackUrl?: string | null;
  rcUrl?: string | null;
  rclonePath?: string | null;
  rcloneVersion?: string | null;
  winfspInstalled: boolean;
  winfspVersion?: string | null;
  developerModeEnabled: boolean;
  canCreateFileSymlinks: boolean;
  canCreateJunctions: boolean;
  mountedSince?: string | null;
  reconnectCount: number;
  lastError?: string | null;
  hasCredential: boolean;
  credentialPrefix?: string | null;
  credentialExpiresAt?: string | null;
  dirtyFilesCount: number;
  pendingUploadBytes: number;
  isWriteBackIdle: boolean;
  poolStatus?: HyperDiskPoolStatusDTO | null;
}

export interface HyperDiskCachedFileDTO {
  relPath: string;
  logicalBytes: number;
  physicalBytes: number;
  sparsenessPercent: number;
  isDirty: boolean;
  isPinned: boolean;
  lastAccessedAt: string;
}

export interface HyperDiskCacheFolderBreakdownDTO {
  folderPath: string;
  fileCount: number;
  logicalBytes: number;
  physicalCacheBytes: number;
  pinnedCount: number;
}

export interface HyperDiskCacheStatsDTO {
  cacheDir: string;
  volumeRoot: string;
  volumeFileSystem: string;
  supportsSparseFiles: boolean;
  logicalReferencedBytes: number;
  physicalCacheBytes: number;
  cacheLimitBytes: number;
  volumeTotalBytes: number;
  volumeFreeBytes: number;
  netSavedBytes: number;
  cachedFileCount: number;
  sparseFileCount: number;
  dirtyFileCount: number;
  pinnedFileCount: number;
  pinnedBytes: number;
  safetyGuardTripped: boolean;
  safetyGuardReason?: string | null;
  evictionsCount: number;
  perFolderBreakdown: HyperDiskCacheFolderBreakdownDTO[];
  topCachedFiles: HyperDiskCachedFileDTO[];
}

export interface HyperDiskTelemetrySampleDTO {
  ts: string;
  relPath: string;
  offset: number;
  size: number;
  cacheHit: boolean;
  latencyMs: number;
  source: "app" | "prefetch";
}

export interface HyperDiskTelemetrySnapshotDTO {
  telemetryEnabled: boolean;
  logPath?: string | null;
  sampledAt: string;
  appReadsCount: number;
  prefetchReadsCount: number;
  cacheHitsCount: number;
  cacheMissesCount: number;
  cacheHitRatioPercent: number | null;
  p50ReadLatencyMs: number | null;
  p95ReadLatencyMs: number | null;
  p99ReadLatencyMs: number | null;
  liveBandwidthMbps: number | null;
  prefetchBandwidthMbps: number | null;
  p0Paused: boolean;
  prefetchQueueDepth: number;
  prefetchAccuracyPercent: number | null;
  prefetchAutoDisabled: boolean;
  cpuPercent: number | null;
  ramUsedMb: number | null;
  ramTotalMb: number | null;
  gpuSummary: string | null;
  recentSamples: HyperDiskTelemetrySampleDTO[];
}

export interface HyperDiskAppEntryDTO {
  appKey: string;
  name: string;
  installPath: string;
  virtualPath: string;
  executableRelPath?: string | null;
  category: "application" | "portable_tool" | "creative_assets" | "custom";
  executionMode: HyperDiskExecutionMode;
  compatibility: HyperDiskCompatibilityClassification;
  compatibilityReasons: string[];
  peArchitecture?: "x64" | "x86" | "arm64" | "managed_dotnet" | "unknown" | null;
  missingDependencies: string[];
  logicalBytes: number;
  localDiskUsedBytes: number;
  cloudOnlySavedBytes: number;
  pinnedBytes: number;
  installStatus: "installed" | "installing" | "syncing" | "dirty" | "preparing" | "local_only" | "error";
  verified60sCloudDirect: boolean;
  lastLaunchedAt?: string | null;
  lastLaunchDurationSec?: number | null;
  lastLaunchStatus?: string | null;
  lastPrepareAt?: string | null;
  dirtyCount: number;
  manifestSha256?: string | null;
}

export interface HyperDiskInstallTaskDTO {
  id: string;
  appName: string;
  installerPath: string;
  targetFolderName: string;
  targetDrivePath: string;
  virtualPath: string;
  category: "application" | "portable_tool" | "creative_assets" | "custom";
  status: "staging" | "running_installer" | "syncing_cloud" | "verifying" | "ready" | "failed" | "reclaimed";
  startedAt: string;
  finishedAt?: string | null;
  installerExitCode?: number | null;
  filesWritten: number;
  bytesWritten: number;
  bytesSynced: number;
  dirtyFilesRemaining: number;
  errorMessage?: string | null;
  logs: string[];
}

export interface HyperDiskPrepareProgressDTO {
  appKey: string;
  stage: "idle" | "analyzing" | "prefetching" | "pinning" | "verifying" | "ready" | "failed";
  percent: number;
  bytesPrepared: number;
  bytesTotal: number;
  activeFile?: string | null;
  etaSeconds?: number | null;
  message?: string | null;
}

export interface HyperDiskSpaceAnalysisDTO {
  analyzedAt: string;
  totalAppLogicalBytes: number;
  totalPhysicalLocalBytes: number;
  totalVerifiedCloudSavedBytes: number;
  reclaimableVerifiedBytes: number;
  applications: Array<{
    appKey: string;
    name: string;
    executionMode: HyperDiskExecutionMode;
    logicalBytes: number;
    physicalCacheBytes: number;
    reclaimableBytes: number;
    verifiedSynced: boolean;
    blockReason?: string | null;
  }>;
}

export interface HyperDiskSnapshotDTO {
  settings: HyperDiskSettingsDTO;
  mount: HyperDiskMountHealthDTO;
  cache: HyperDiskCacheStatsDTO;
  telemetry: HyperDiskTelemetrySnapshotDTO;
  apps: HyperDiskAppEntryDTO[];
  installTasks: HyperDiskInstallTaskDTO[];
  prepareProgress: HyperDiskPrepareProgressDTO | null;
  volumes: HyperDiskVolumeCandidateDTO[];
  spaceAnalysis: HyperDiskSpaceAnalysisDTO | null;
  diagnosticsNotes: string[];
}
