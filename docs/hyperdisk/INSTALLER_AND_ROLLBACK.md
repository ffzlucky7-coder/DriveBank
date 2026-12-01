# DriveBank HyperDisk X — Installer, Operations, Security & Rollback Guide

## 1. Zero-Repeated-Login Authentication & Credential Security

1. Users sign in once through DriveBank's existing authenticated desktop/web session (existing Google Drive OAuth tokens remain encrypted exclusively on the backend).
2. Clicking **Authorize HyperDisk Once** exchanges the active session for a device-bound, expiring credential (`dbk_hd_<prefix>_<secret>`), stored on Windows exclusively via Electron `safeStorage` (DPAPI) in `hyperdisk-state.json`.
3. Every HyperDisk API and loopback-proxied WebDAV request enforces `X-HyperDisk-Device-Id` binding, folder prefix scoping (`/DriveBank/HyperDisk`), read/write enforcement, expiry validation, and instant revocation via `DELETE /api/v1/hyperdisk/credentials/{id}`.
4. Secrets and bearer headers are filtered automatically by `redactor.ts` and `redact_sensitive()` and verified clean by `tests/security/test_secret_scan_and_migrations.py`.

---

## 2. HyperInstall Pipeline & Crash / Dirty-File Protection

- **Installation Targets**: `H:\Applications\<AppFolder>` backed by `/DriveBank/HyperDisk/Applications/<AppFolder>`.
- **Write-Back Integrity**:
  - `HyperInstallManager` tracks active filesystem writes, `vfs/stats` upload queue counts, and `vfsMeta` dirty flags.
  - `HyperDiskMountSupervisor.unmount(false)` drains active dirty queues before `core/quit`, blocking accidental unmounts while uploads are in progress unless forced.
  - `HyperDiskCacheManager.evictSafeEntries()` enforces `.drivebank-hyperdisk-cache` directory marker checks and **strictly refuses to evict any dirty (`Dirty: true`) or un-uploaded file**.
  - `Space Analyzer` blocks local reclamation whenever `manifestSha256` is absent or any dirty range remains pending.
- **Crash & Sleep Recovery**:
  - `rclone.exe` unexpected exits trigger exponential backoff reconnection while preserving cache state.
  - `powerMonitor` `resume` events verify mount health and flush stale VFS directory caches automatically.

---

## 3. Packaging, Prerequisites & Rollback

### Prerequisites on Windows Client
- **WinFsp** (`https://winfsp.dev/`, GPLv3 with FLOSS exception) installed on Windows.
- **rclone v1.68+** (`rclone.org`, MIT License), auto-discovered from bundled `resources/bin/rclone.exe`, WinGet Packages (`Rclone.Rclone`), Chocolatey, or `PATH`.
- **NTFS sparse-capable SSD volume** for local cache (automatically preferring the NTFS volume with highest free space; non-NTFS volumes such as `FAT` / `FAT32` / `exFAT` are rejected by `DiskSafetyGuard`).

### Preserving Existing Z: Drive & Safe Rollback
- DriveBank HyperDisk X runs cleanly alongside DriveBank's existing `Z:` Drive (`virtualDrive.ts`, default `H:` excluding `Z:`).
- Removing an application via **Remove Locally** preserves its cloud copy under `/DriveBank/HyperDisk/Applications/` while reclaiming local cache and hybrid links cleanly.
- To roll back HyperDisk X completely: safely unmount `H:` in HyperDisk Home, optionally revoke the workstation credential in DriveBank, and delete `%LOCALAPPDATA%\DriveBank\HyperDisk` without affecting any Google Drive account authorizations or `Z:` Drive configuration.
