# DriveBank Desktop v3.1.1 — HyperDisk X & Liquid Glass Edition

**Release Date**: 2026-12-01  
**Target Platforms**: Windows 10 x64 (19041+) & Windows 11 x64  
**License**: Apache-2.0

## What's Fixed & New in v3.1.1
- **Recycle Bin Permanent Empty (`HTTP 500`) Fix**: Eliminated PostgreSQL `ON DELETE CASCADE` `StaleDataError` race across multi-item/nested folder permanent deletes (`DELETE /api/v1/files/trash/empty`, `DELETE /api/v1/files/trash/{trash_id}`), added migration `0007_trash_record_set_null`, and mapped Google Drive transient HTTP errors cleanly into `ProviderError`.
- **1-Click Zero-Auth `Mount H:` Flow**: Clicking **Mount H:** in HyperDisk X automatically provisions an expiring, device-bound `dbk_hd_*` credential from your active DriveBank session without requiring a manual prior authorization click, reports backend version mismatches clearly if connected to `< v3.1.0`, and strips raw Electron IPC wrapper prefixes in UI alerts.
- **DriveBank HyperDisk X (`H:`) + Preserved `Z:`**: Stream applications, installers, and creative asset libraries over WinFsp (`--vfs-cache-mode full`, `--file-perms 0777`) with NTFS sparse caching measured via Win32 `GetCompressedFileSizeW`, unprivileged Hybrid Directory Junctions, and predictive P0–P4 streaming.
- **Ed25519 + SHA-256 Verified Auto-Updates**: All installer binaries (`DriveBank-Setup-v3.1.1-x64.exe`, `DriveBank-v3.1.1-x64.msi`, `DriveBank-Portable-v3.1.1-x64.exe`) and `sbom-v3.1.1.spdx.json` are signed and verifiable via `SHA256SUMS.txt` and `release-manifest.json`.

## Security & Authenticode Disclosure
- Community open-source installers without a commercial OV/EV Authenticode certificate may display a Windows Defender SmartScreen prompt (*"Windows protected your PC"*) on initial install.
- Verify installer integrity against `SHA256SUMS.txt` (`Get-FileHash .\DriveBank-Setup-v3.1.1-x64.exe -Algorithm SHA256`) before selecting **More info → Run anyway**. Internal auto-updates enforce detached Ed25519 + SHA-256 cryptographic verification.
