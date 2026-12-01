# DriveBank Desktop v3.1.0 — HyperDisk X & Liquid Glass Edition

**Release Date**: 2026-12-01  
**Target Platforms**: Windows 10 x64 (19041+) & Windows 11 x64  
**License**: Apache-2.0

## Highlights
- **DriveBank HyperDisk X (`H:`) Cloud-Backed Application Volume**: Stream installed applications, portable tools, and creative asset libraries over WinFsp (`--vfs-cache-mode full`, `--file-perms 0777`) with NTFS sparse caching, crash auto-recovery, restart mount adoption, and full preservation of `DriveBank (Z:)`.
- **Zero-Repeated-Google-Login Workstation Auth (`dbk_hd_*`)**: Provision expiring, revocable, device-bound HyperDisk credentials from your existing DriveBank session without re-authorizing Google accounts on desktop or exposing Google refresh tokens.
- **HyperInstall & Safe Space Reclamation**: Install Windows setups (`.exe`/`.msi`) or portable folders directly to `H:\Applications\`, track dirty write-back completion, switch between **Hybrid Optimized** (unprivileged NTFS Directory Junctions), **Cloud Direct** (60s verification gated), and **Full Local**, and safely reclaim cached SSD space after cloud verification.
- **Predictive Streaming & Smart Cache**: Rotation-safe `-vv` telemetry attribution, Startup/Markov/Sequential range prefetching with P0 interactive I/O priority yield, `GetCompressedFileSizeW` physical NTFS allocation reporting, and `DiskSafetyGuard` volume checks.
- **Ed25519 + SHA-256 Verified Auto-Updates**: All installer binaries (`DriveBank-Setup-v3.1.0-x64.exe`, `DriveBank-v3.1.0-x64.msi`, `DriveBank-Portable-v3.1.0-x64.exe`) and `sbom-v3.1.0.spdx.json` are signed and verifiable via `SHA256SUMS.txt` and `release-manifest.json`.

## Security & Authenticode Disclosure
- Community open-source installers without a commercial OV/EV Authenticode certificate may display a Windows Defender SmartScreen prompt (*"Windows protected your PC"*) on initial install.
- Verify installer integrity against `SHA256SUMS.txt` (`Get-FileHash .\DriveBank-Setup-v3.1.0-x64.exe -Algorithm SHA256`) before selecting **More info → Run anyway**. Internal auto-updates enforce detached Ed25519 + SHA-256 cryptographic verification.
