# DriveBank Ultimate — Architecture & Database Design

## 1. System Topology

```
Google Drive Accounts (01..30+)
       │  Official OAuth 2.0 (PKCE S256) + Drive v3 REST / Resumable Upload Streams
       ▼
DriveBank Provider Engine (Encrypted Refresh Locking, Shared-Pool Deduplication, Changes Sync)
       │
       ▼
Unified Virtual Filesystem (/DriveBank/All Drives, /Projects, /Shared Assets, /Recycle Bin)
       │
       ├──► Smart Storage Allocator (7 Policies + Atomic Reservations)
       ├──► Streaming Transfer Engine (Bounded 256KB-8MB Buffers + SHA-256 Verification)
       │
       ▼
Authenticated Edge (Caddy TLS 1.3 -> FastAPI /api/v1, Streamable HTTP /mcp, RFC 4918 /webdav)
       │
       ├──► Next.js Enterprise Web Console (/)
       ├──► DriveBank Desktop Windows x64 Client (DPAPI Vault + System Tray + Folder Sync + Z: Drive)
       └──► Meta Muse AI Workspaces (Remote MCP, REST API, Python SDK, TypeScript SDK, CLI)
```

## 2. Database Schema (24 Core Tables)

All relationships enforce foreign keys, optimistic concurrency (`version_lock`), workspace isolation (`workspace_slug`), and Alembic migrations (`migrations/`):

- **Identity & Access**: `users`, `roles`, `permissions`, `user_roles`, `role_permissions`, `sessions`, `oauth_flow_states`
- **Google Drive Pool**: `google_accounts`, `encrypted_credentials`, `storage_quotas`, `storage_reservations`, `sync_cursors`
- **Virtual Filesystem**: `virtual_folders`, `virtual_files`, `provider_file_mappings`, `file_versions`, `replication_records`, `trash_records`
- **Muse Ecosystem**: `projects`, `project_manifests`, `connectors`, `connector_permissions`
- **Transfers & Operations**: `transfer_jobs`, `upload_sessions`, `audit_events`, `system_settings`

## 3. Storage Aggregation Invariants

- Google Drive storage quotas cannot physically merge across accounts; DriveBank provides a strict **virtual namespace & policy-driven object placement bank**.
- Accounts sharing an organizational or family storage pool (`shared_pool_fingerprint`) are counted **once** in aggregate capacity.
- Accounts where Google omits a numeric quota (`quota_known = false`) report `Unknown Quota` rather than fabricated terabytes.
- Single files cannot exceed the selected provider account's available free space or Google Drive's 5 TB single-object limit.
