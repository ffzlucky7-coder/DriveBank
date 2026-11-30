# DriveBank Desktop v3.0.0 — Liquid Glass Open Source Edition

**Release Date**: 2026-11-30  
**Target Platforms**: Windows 10 x64 (19041+) & Windows 11 x64  
**License**: Apache-2.0

## Highlights
- **Floating macOS Tahoe Liquid Glass & Animated Mesh Canvas**: Frosted floating sidebar & header pills (`backdrop-filter: blur(34px) saturate(210%)`) over drifting GPU-composited Apple Mesh Gradients, shared `layoutId` Framer Motion spring pills, properly themed dark/light floating toasts, iOS switches, and bundled SIL-OFL `Inter Variable` + `Manrope Variable` typography.
- **Redesigned File Explorer & Collapsible Sidebar Branches**: Interactive hierarchical folder tree with animated collapse/expand chevrons, double-click preview/inspector (preventing unintended multi-GB downloads), beveled macOS `AppleFolderEmblem` glyphs, Grid/List/Columns views, and right Inspector.
- **Real Download Cancellation, Agent Connector Delete & Empty Recycle Bin**: Immediate Electron HTTP stream & `.part` cleanup on cancel, SSE cancellation locking, permanent delete/cleanup for temporary probe & revoked connectors, and single/bulk **Delete All Permanently** in Recycle Bin with confirmation modals.
- **Explicit Physical & Pooled Google Drive Folder Routing**: Browse and upload directly into existing Google Drive folders (`PHYSICAL_PROVIDER_FOLDER`) with verified Google Drive `parents` confirmation, or pool files across multiple accounts (`VIRTUAL_POOLED_FOLDER`).
- **Granular AI Agent Folder Sharing (`Grant agent access`)**: Per-folder least-privilege capabilities and 1-click revocation for Meta Muse (`dbk_muse_…`) and generic MCP agents (`dbk_agent_…`) across 27 MCP tools.
- **Windows DPAPI Vault, Embedded Squircle PE Icon & Ed25519 Verified Auto-Updates**: Custom 7-size Windows `.exe` icon embedded natively via pure-JS `resedit`, `CryptProtectData` credential vault, WinFsp + WebDAV `Z:` drive, and detached **Ed25519 + SHA-256** update verification.

## Security & Authenticode Disclosure
- Community open-source installers without a commercial OV/EV Authenticode certificate may display a Windows Defender SmartScreen prompt (*"Windows protected your PC"*) on initial install.
- Verify installer integrity against `SHA256SUMS.txt` (`Get-FileHash .\DriveBank-Setup-v3.0.0-x64.exe -Algorithm SHA256`) before selecting **More info → Run anyway**. Internal auto-updates enforce detached Ed25519 + SHA-256 cryptographic verification.
