# Changelog

All notable changes to **DriveBank** are documented in this file.
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [3.1.2] — 2026-12-01 — Marquee Drag-Select Explorer & Proxy-Safe WebDAV Hardening

### Added & Fixed
- **Finder-Style Click-and-Hold Drag Selection (Marquee / Rubber-Band)**: Left-click and drag across empty space or rows in **Explorer** (`List` virtualized view & `Grid` view) to smoothly draw a translucent Liquid Glass selection rectangle selecting multiple **files and folders** at once (with `Ctrl/Cmd` additive drag support, folder checkboxes, `Ctrl+A` selecting both files and folders, and bulk `Trash (N)` / `Delete` key support).
- **Proxy-Safe WebDAV Loopback Hardening**: Enforced `Accept-Encoding: identity` and transparent `gzip`/`deflate`/`br` XML decompression in `loopbackBridgeWorkerSource.ts`, plus added `/api/v1/hyperdisk/files/*/range` to `Caddyfile` compression exclusions so reverse proxies never trigger `gzip: invalid header` / WinFsp I/O errors on `H:\`.

---

## [3.1.1] — 2026-12-01 — Recycle Bin Cascade Fix, 1-Click HyperDisk Mount & Animated Liquid Glass README

### Fixed & Improved
- **Recycle Bin Permanent Empty (`HTTP 500`) Root-Cause Fix**: Eliminated PostgreSQL `ON DELETE CASCADE` `StaleDataError` race in `DELETE /api/v1/files/trash/empty` and `DELETE /api/v1/files/trash/{trash_id}` by detaching `TrashRecord` links cleanly before deleting `VirtualFile` / deep nested `VirtualFolder` rows, adding migration `0007_trash_record_set_null`, and mapping unexpected `httpx.HTTPError` Google Drive failures cleanly into `ProviderError`.
- **Zero-Click-Auth `Mount H:` Flow**: Clicking `Mount H:` inside HyperDisk X while signed into DriveBank now automatically provisions a scoped `dbk_hd_*` workstation credential via DPAPI without forcing a manual prior click on `Authorize HyperDisk Once`, cleanly checks server `capabilities.hyperdisk_x` on `404`/`<3.1.0` backends, and strips raw Electron IPC wrapper prefixes from error banners.
- **GitHub CI Fix**: Added repository root `.` to `[tool.pytest.ini_options].pythonpath` in `pyproject.toml` so `pytest -q` resolves `scripts.*` cleanly on clean runners.
- **Apple Liquid Glass Animated WebP README**: Replaced static/cached SVG paths with hardware-composited animated Apple Liquid Glass `.webp` visuals and cache-busted v3.1.1 assets.

---

## [3.1.0] — 2026-12-01 — DriveBank HyperDisk X & Liquid Glass Release

### Highlights
- **DriveBank HyperDisk X (`H:`)**: Integrated cloud-backed Windows virtual application volume using WinFsp, unmodified upstream `rclone`, worker-thread authenticated localhost WebDAV bridge (`loopbackBridgeWorkerSource.ts`), and NTFS sparse-file caching measured via Win32 `GetCompressedFileSizeW` while preserving existing `Z:` Drive independently.
- **Zero-Repeated-Google-Login Scoped Credentials (`dbk_hd_*`)**: Workstation credentials bound to `X-HyperDisk-Device-Id`, `/DriveBank/HyperDisk` folder scope, expiration, read/write policy, instant revocation, and Windows DPAPI persistence, plus revision-aware `/api/v1/hyperdisk/files/{id}/range` and upgraded WebDAV (`OPTIONS, PROPFIND, GET, HEAD, PUT, MKCOL, MOVE, COPY, DELETE`, `ETag`, `If-Match`, `If-Range`).
- **HyperInstall, Hybrid Optimized Junctions & Space Reclaim**: Real `.exe`/`.msi` and portable app installs into `H:\Applications\`, write-back drain and dirty-file safety guards, header-only PE32/PE32+ analyzer, unprivileged NTFS Directory Junction asset streaming when Developer Mode is off, predictive Startup/Markov/Sequential prefetching with P0 yield, and cloud-verified disk space reclamation.
- **9-Tab Liquid Glass HyperDisk X UI**: HyperDisk Home, Application Library, Install Manager, Optimize & Prepare, Smart Cache, Live Performance, Compatibility Center, Disk Space Analyzer, and Settings integrated natively into `DriveBankApp`.

---

## [3.0.0] — 2026-11-30 — Liquid Glass Open Source Edition

### Highlights
- **Apple Liquid Glass & macOS Tahoe UI Overhaul**: Cohesive OLED Dark (`#000000`) & Daylight (`#F5F5F7`) optical glass surfaces across Web and Windows 10/11 Desktop, quiet ambient mesh glow, 45° specular rims, shared `layoutId` spring navigation indicators, floating glass toasts, iOS switches, bundled SIL-OFL `Inter Variable` + `Manrope Variable` typography, tabular telemetry numerals, and reduced-transparency / reduced-motion accessibility modes.
- **Physical & Virtual Google Drive Folder Routing**:
  - Added explicit `PHYSICAL_PROVIDER_FOLDER` and `VIRTUAL_POOLED_FOLDER` destination types across VFS, allocator, REST API, MCP, SDKs, CLI, and UI.
  - Fixed subfolder creation and direct uploads inside existing connected Google Drive folders (`/DriveBank/All Drives/<Account>/...`) so files are created with the real Google Drive folder ID as parent, verified against Google Drive `parents` metadata, and never silently pooled to another account.
  - Added Google Drive shortcut (`application/vnd.google-apps.shortcut`) resolution and `canAddChildren` capability enforcement with actionable `507` insufficient-capacity diagnostics.
- **Granular AI Agent & Muse Folder Access (`Grant agent access`)**:
  - Added `ConnectorFolderGrant` model, migration `0004_v3_liquid_glass_platform`, right-click `Grant agent access` Liquid Glass permissions dialog in File Explorer, immediate grant revocation, and `Authorized Folders` management table in Connector Settings.
  - Added support for both `dbk_muse_...` and generic `dbk_agent_...` scoped connector credentials.
- **27-Tool Remote MCP, REST, Python/TS SDK & CLI Suite**:
  - Added 6 folder-discovery and routing tools (`drivebank_list_authorized_folders`, `drivebank_get_folder_info`, `drivebank_list_folder_contents`, `drivebank_search_folders`, `drivebank_resolve_folder`, `drivebank_get_authorized_destinations`) alongside all 21 preserved V2 tools.
- **Full-Window Apple Finder File Explorer**:
  - Rebuilt File Explorer with collision-free `.apple-finder-grid` rows, beveled `AppleFolderEmblem` folder glyphs, two-tier folder/file metadata rows, circular selection rings, toggleable Locations sidebar, tree navigation, back/forward history, breadcrumbs, global search (`Ctrl+F`), recursive folder upload, Grid / virtualized List (5,000+ items) / Miller Column views, multi-select, keyboard shortcuts (`Ctrl+A/C/X/V`, `F2`, `Delete`, `Escape`), drag-and-drop, spring context menus, inline previews, and right-hand Inspector.
- **Non-Destructive Clear Transfer History & Clear Agent Activity**:
  - Added toolbar `Clear History` (Transfer Center) and `Clear Activity` (Agent Activity) with Liquid Glass confirmation modals supporting status, connector, selection, date-range, and configurable retention clearing while preserving Google Drive files, active sessions, idempotency keys, and tamper-evident `AuditEvent` hash chains.
- **Floating Transfer Island, Accurate Stall Telemetry & Polyphonic Chimes**:
  - Added interactive header `Transfer Island` (`Idle`, `Active`, `Verified` states) and 12-second live speed expiry so stalled transfers never display contradictory non-zero live speeds.
  - Synthesized 5 original polyphonic 44.1 kHz `.wav` notification chimes with SSE-reconnect deduplication and `Settings -> Notifications` controls.
- **Animated Splash, 7-Screen Onboarding & Ed25519-Signed Windows Auto-Updater**:
  - Added real-stage `SplashScreen` and 7-screen `OnboardingWizard` with zero hardcoded personal URLs or emails.
  - Implemented detached **Ed25519 + SHA-256** verification in the Windows Electron updater (`apps/desktop/src/main/updater.ts`) with active-transfer deferral and `DriveBank-Setup-v3.0.0-x64.exe`, `DriveBank-v3.0.0-x64.msi`, and `DriveBank-Portable-v3.0.0-x64.exe` packaging.
- **Open-Source Self-Hosting & Governance**:
  - Published under **Apache License 2.0** with portable Docker Compose, interactive `scripts/install.sh`, `backup.sh`, `restore.sh`, SPDX SBOM generation, GitHub Actions CI/Release workflows, and comprehensive documentation under `docs/`.

---

## [2.0.0] — Prior Internal Release
- Introduced zero-staging Turbo streaming transfer engine, persistent HTTP connection pooling, Server-Sent Events (`/api/v1/events/stream`), Windows Electron shell with DPAPI vault and WebDAV/WinFsp virtual drive (`Z:`), and 21-tool MCP server.
