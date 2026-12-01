# DriveBank Desktop v3.1.2 — HyperDisk X & Liquid Glass Edition

**Release Date**: 2026-12-01  
**Target Platforms**: Windows 10 x64 (19041+) & Windows 11 x64  
**License**: Apache-2.0

## What's Fixed & New in v3.1.2
- **Finder-Style Left-Click-Hold Drag Selection (`List` & `Grid`)**: Drag a translucent Apple Liquid Glass rubber-band rectangle across **files and folders** in Explorer to select multiple items simultaneously (`Ctrl`/`Cmd` additive selection, multi-folder checkboxes, `Ctrl+A`, and bulk `Trash` / `Delete`).
- **Proxy-Safe WebDAV Loopback Hardening**: Forces `Accept-Encoding: identity` in `loopbackBridgeWorkerSource.ts`, safely decodes compressed XML if any proxy returns `gzip`/`deflate`/`br`, and excludes `/api/v1/hyperdisk/files/*/range` in `Caddyfile` so Windows Explorer `H:\` (`WinFsp` + `rclone`) never fails with `gzip: invalid header` / I/O errors.
- **Includes all v3.1.1 Fixes**: Hardened PostgreSQL Recycle Bin permanent purge (`DELETE /api/v1/files/trash/empty` + `0007_trash_record_set_null`), 1-click DPAPI `Mount H:` auto-provisioning, and Ed25519 + SHA-256 verified updates alongside preserved `Z:`.

## Security & Authenticode Disclosure
- Community open-source installers without a commercial OV/EV Authenticode certificate may trigger a Windows Defender SmartScreen prompt (*"Windows protected your PC"*) on initial install.
- Verify installer integrity against `SHA256SUMS.txt` (`Get-FileHash .\DriveBank-Setup-v3.1.2-x64.exe -Algorithm SHA256`) before selecting **More info → Run anyway**. Internal auto-updates enforce detached Ed25519 + SHA-256 cryptographic verification.
