# DriveBank Desktop v3.0.0 — Liquid Glass Open Source Edition

**Release Date**: 2026-11-30  
**Target Platforms**: Windows 10 x64 (19041+) & Windows 11 x64  
**License**: Apache-2.0

## Highlights
- **Apple Liquid Glass & macOS Finder Design System**: True OLED dark (`#000000`) & macOS daylight (`#F5F5F7`) optical glass surfaces with ambient mesh depth, 45° specular rims, shared `layoutId` Framer Motion spring pills, floating glass toasts, iOS-style switches, and bundled SIL-OFL `Inter Variable` + `Manrope Variable` typography.
- **Redesigned File Explorer & Finder Folder Rows**: Collision-free Finder list grid with beveled macOS `AppleFolderEmblem` glyphs, two-tier folder/file rows, circular Apple selection rings, collapsible Locations sidebar, spring context menus, Grid/List/Columns views, and right Inspector.
- **Explicit Physical & Pooled Google Drive Folder Routing**: Browse and upload directly into existing Google Drive folders (`PHYSICAL_PROVIDER_FOLDER`) with verified Google Drive `parents` confirmation, or pool files across multiple accounts (`VIRTUAL_POOLED_FOLDER`).
- **Granular AI Agent Folder Sharing (`Grant agent access`)**: Per-folder least-privilege capabilities and 1-click revocation for Meta Muse (`dbk_muse_…`) and generic MCP agents (`dbk_agent_…`) across 27 MCP tools.
- **Transfer Island, Polyphonic Chimes & Full Governance**: Floating live Transfer Island, accurate 12s stall telemetry, non-destructive `Clear History` & `Clear Activity` modals, and synthesized completion chimes.
- **Windows DPAPI Vault, `Z:` Virtual Drive & Ed25519 Verified Auto-Updates**: OS-bound `CryptProtectData` credential vault, WinFsp + WebDAV virtual drive (`Z:`), bidirectional folder sync, and detached **Ed25519 + SHA-256** update verification with active-transfer deferral.

## Security & Authenticode Disclosure
- Community open-source installers without a commercial OV/EV Authenticode certificate may display a Windows Defender SmartScreen prompt (*"Windows protected your PC"*) on initial install.
- Verify installer integrity against `SHA256SUMS.txt` (`Get-FileHash .\DriveBank-Setup-v3.0.0-x64.exe -Algorithm SHA256`) before selecting **More info → Run anyway**. Internal auto-updates enforce detached Ed25519 + SHA-256 cryptographic verification.
