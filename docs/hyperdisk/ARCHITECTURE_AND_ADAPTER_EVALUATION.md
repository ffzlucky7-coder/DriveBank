# DriveBank HyperDisk X — Architecture & Storage Adapter Evaluation

## 1. Pooled Storage Adapter Evaluation (Section 08 & Section 27)

DriveBank manages a **unified multi-account storage namespace** (`/DriveBank/All Drives/...`, `/DriveBank/Projects/...`, `/DriveBank/HyperDisk/...`) backed by encrypted Google OAuth refresh tokens on the DriveBank API server (`EncryptedCredential`) and `LocalSandboxProvider` in isolated test mode.

We evaluated the three candidate storage adapter designs:

| Criterion | Approach A: Enhanced DriveBank WebDAV + Local Loopback Adapter | Approach B: Custom Compiled Go `rclone` Backend Fork | Approach C: Direct Provider-Specific Mounts (OAuth on Client) |
|---|---|---|---|
| **Unified Multi-Account Pool** | **Yes** — exposes DriveBank's virtual folders & multi-account allocation transparently. | Partial — requires custom Go code mirroring DriveBank REST/VFS models. | **No** — splits into single Google accounts; breaks DriveBank pooling & manifests. |
| **OAuth Secret Safety** | **Strong** — Google refresh tokens stay encrypted on backend; client uses scoped `dbk_hd_*` token in DPAPI. | Strong if calling DriveBank API; high code cost. | **Weak** — requires storing Google OAuth secrets/tokens in client `rclone.conf`. |
| **Range-Read Compatibility** | **Native** — HTTP `206 Partial Content`, `Content-Range`, `ETag`, `If-Match`, `If-Range`. | Native, same HTTP semantics underneath. | Native Google Drive `alt=media` ranges. |
| **Write & Atomic Rename** | **Full** — `PUT`, `MKCOL`, `MOVE`, `COPY`, `DELETE` mapped to DriveBank VFS + Google Drive. | Requires maintaining full VFS write/move semantics in Go. | Direct Drive API only (bypasses DriveBank DB index & reservations). |
| **Binary Verification & Maintenance** | **Zero fork** — uses official unmodified upstream `rclone.exe` (`SHA256SUMS` verified). | High — must cross-compile, audit, and ship custom `rclone.exe` on every release. | Zero fork. |
| **Network Hops & Latency** | Extra hop when DriveBank server is on GCE VM (`Client -> GCE -> Google Drive`) vs local (`Client -> localhost -> Disk/Drive`). | Same extra hop if talking to DriveBank API. | 1 hop (`Client -> Google Drive`), **but** sacrifices DriveBank unified namespace & token isolation. |
| **Google Cloud Egress Impact** | Proxied bytes incur GCE egress (~$0.08–$0.12/GB depending on region) if API is hosted on GCE; sparse caching + `--buffer-size 0` cuts wasted egress by **~4–10x** vs default rclone. | Same GCE egress if API-proxied. | Zero GCE data egress, **but** exposes account-wide Google tokens to desktop clients. |

### Selected Architecture: **Enhanced DriveBank Revision-Aware WebDAV + Range API + Local Loopback HyperDisk Bridge**

1. **Zero-Repeated-Google-Login Scoped Credential (`dbk_hd_*`)**:
   - Users already signed into DriveBankDesktop/API provision a **HyperDisk Scoped Credential** bound to:
     - `device_id` and `device_name`
     - `authorized_folder_id` / `authorized_virtual_path` (e.g., `/DriveBank/HyperDisk`)
     - `allow_write` permission flag & `mount_drive_letter`
     - Explicit `expires_at` and instant server-side revocation (`DELETE /api/v1/hyperdisk/credentials/{id}`).
   - Stored locally only inside **Windows DPAPI** (`safeStorage` via `vault.ts`), never on CLI args or logs.
2. **Backend Revision-Aware WebDAV & Range Read API**:
   - Upgrade `/webdav` with `MOVE`, `COPY`, `ETag`, `Last-Modified`, `If-Match`, `If-None-Match`, `If-Range`, suffix ranges, and lightweight folder `PROPFIND` without redundant full-pool summaries.
   - Add `/api/v1/hyperdisk/files/{id}/range` and `/api/v1/hyperdisk/files/resolve` for revision-verified partial streaming (`X-DriveBank-Revision` + `ETag` precondition checks so ranges from different versions are never mixed).
3. **Desktop Local Loopback Bridge + `rclone mount` + WinFsp**:
   - DriveBank Desktop runs a lightweight loopback HyperDisk Bridge (`127.0.0.1:<stable-port>`) that attaches device identity headers, enforces local P0 bandwidth priority/throttling, tracks active installation dirty paths, and forwards WebDAV/Range requests to the DriveBank backend using the DPAPI-protected `dbk_hd_*` token.
   - `rclone mount` attaches to a stable local config entry (`hyperdisk:`) pointing to the local bridge, ensuring `vfs`/`vfsMeta` cache directories remain stable across restarts and remounts (`--vfs-cache-mode full`, `--file-perms 0777`, `--dir-perms 0777`, `--volname "DriveBank HyperDisk X"`).
   - **Existing `Z:` drive (`WindowsVirtualDriveBridge`) remains 100% preserved and independent**, while **HyperDisk X mounts on `H:`** (or user-selected free drive letter).

## 2. Layered Data & Control Flow

```
Windows App / Installer (Local CPU / GPU / RAM)
   │  Win32 File I/O (CreateFile, ReadFile, WriteFile, Rename, CreateProcess)
   ▼
WinFsp Kernel/User Filesystem (H:\HyperDisk\Applications\...)
   │
   ▼
rclone VFS (--vfs-cache-mode full, --file-perms 0777, NTFS sparse files)
   ├──► Local NTFS Sparse Cache (<Healthiest NTFS Volume>\DriveBankHyperDiskCache\<mountId>\{vfs,vfsMeta})
   │       ├── CacheInspector (vfsMeta range index + Win32 GetCompressedFileSizeW physical bytes)
   │       ├── DiskSafetyGuard (dynamic budget, 10% overrun margin, Windows reserve, pressure guard)
   │       └── CacheMaintenance (.drivebank-hyperdisk-cache marker + dirty-file protection)
   ├──► LogTailer + Parser (-vv telemetry -> AccessEvent + ReadAttributionRegistry)
   │       └── Predictive Streaming Engine (Startup + Markov + Sequential + P0..P4 Scheduler)
   └──► Local HyperDisk Loopback Bridge (127.0.0.1, Device ID + Write-Back Tracker)
           ▼
     DriveBank Backend API (/webdav + /api/v1/hyperdisk/*)
           ▼
     DriveBank Storage Pool (Encrypted Google OAuth -> Google Drive v3 Range / Resumable API)
```

## 3. Native Services Inside DriveBank Desktop

1. **HyperDisk Mount Supervisor** (`mountSupervisor.ts`): Capability probing against installed `rclone.exe`, WinFsp verification, readiness polling (drive path + loopback `rc/noop`), backoff crash restart (max 5 in 10 min), sleep/resume verification via Electron `powerMonitor`, persisted mount adoption, and idle/upload-safe unmount.
2. **Win32 Sparse & System Bridge** (`win32Bridge.ts`): Persistent PowerShell-hosted `kernel32.dll` P/Invoke worker (`GetCompressedFileSizeW`, `GetVolumeInformationW`, `GetDiskFreeSpaceExW`, `GetSystemTimes`, `GlobalMemoryStatusEx`, GPU counter, Developer Mode check, WinFsp version, Application EventLog crash inspection).
3. **Cache Manager & Disk Safety Guard** (`cacheManager.ts`): Volume evaluator choosing healthiest local NTFS volume with `FILE_SUPPORTS_SPARSE_FILES` (rejecting FAT/FAT32/exFAT and virtual mounts), dynamic presets (`10/20/30/40/50/100 GB` + Custom), marker-verified cleanup, and pin keeping.
4. **Read Telemetry & Attribution Engine** (`telemetry.ts`): Rotation-safe rclone `-vv` parser + prefetch range/time-window attribution registry + bounded metric ring buffer (p50/p95/p99 latency, throughput, stalls, hit/miss).
5. **Predictive Streaming Engine & Profile Store** (`streamingEngine.ts`, `predictors.ts`, `prefetchScheduler.ts`, `profileStore.ts`): Per-app atomic JSON/NDJSON profile store, Startup/Markov/Sequential predictors, accuracy accounting & auto-disable, P0–P4 priority scheduler + NetworkGovernor.
6. **Compatibility & PE Analyzer** (`compatibility.ts`, `peInspector.ts`): Header-only PE32/PE32+ import/arch/CLR parser (reading KB ranges, not whole binaries), missing DLL & redistributable detection, installer/anti-cheat/launcher detection, classification into the 7 official compatibility labels.
7. **Execution Mode Orchestrator** (`executionModes.ts`, `launcher.ts`):
   - **Mode A — Cloud Direct** (explicit experimental guard until 60s verified run)
   - **Mode B — Hybrid Optimized** (copies executables/DLLs/configs locally; uses file symlinks when Developer Mode/Admin available, or unprivileged **NTFS Directory Junctions** for asset folders when standard non-admin user)
   - **Mode C — Full Local** (approval-gated space-verified copy)
8. **HyperInstall & Write-Back Recovery Manager** (`hyperInstall.ts`): Pre-install capacity & NTFS validation, installation session tracking (`H:\HyperDisk\Applications\<AppName>`), active dirty-file & pending-upload protection via `vfs/stats` + `vfsMeta`, cloud verification manifest, incremental upload awareness, and clean uninstallation/reclamation.
9. **Disk Space Analyzer** (`spaceAnalyzer.ts`): Scans local directories/apps/archives for safe cloud offloading opportunities with cloud-verification prerequisite before recommending local reclamation.
