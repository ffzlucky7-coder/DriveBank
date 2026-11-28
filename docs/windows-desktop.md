# Windows 10 & Windows 11 Desktop Guide

DriveBank V3 ships native x64 installers for **Windows 10 (19041+)** and **Windows 11**:

| Artifact | Best For |
| :--- | :--- |
| `DriveBank-Setup-v3.0.0-x64.exe` | Standard per-user NSIS installer with Start Menu & Desktop shortcuts and verified auto-updates |
| `DriveBank-v3.0.0-x64.msi` | Enterprise / Group Policy MSI deployment |
| `DriveBank-Portable-v3.0.0-x64.exe` | Zero-install standalone executable |

Download the latest installers and `SHA256SUMS.txt` from [GitHub Releases](https://github.com/lucky-kuntal/DriveBank/releases).

---

## Verify Checksums Before Installing

In Windows PowerShell:

```powershell
Get-FileHash .\DriveBank-Setup-v3.0.0-x64.exe -Algorithm SHA256
```

Compare the output hash against `SHA256SUMS.txt` attached to the release.

### Windows SmartScreen & Open-Source Signing Disclosure

Open-source community builds distributed without a commercial OV/EV Windows Authenticode certificate may display a **Windows protected your PC (Microsoft Defender SmartScreen)** prompt on first launch. After verifying the SHA-256 checksum above, click **More info → Run anyway**.

Independently of Windows Authenticode, **DriveBank's built-in auto-updater strictly enforces detached Ed25519 cryptographic signature verification and SHA-256 digest verification** (`apps/desktop/src/main/updater.ts`) before launching any update binary. Unsigned or tampered update packages are unconditionally rejected.

---

## Native Windows Capabilities

1. **Windows DPAPI Credential Vault**:
   - Session tokens are encrypted locally using Windows Data Protection API (`CryptProtectData` via Electron `safeStorage`) bound to your Windows user profile.
2. **Windows Explorer Virtual Drive (`Z:`)**:
   - Open **Sync & Z: Drive** in the left navigation rail, choose your preferred drive letter (`Z:`, `Y:`, `X:`, `W:`, `V:`, `M:`), and click **Mount DriveBank**.
   - Supports WinFsp / Rclone high-throughput mounting when installed, with automatic authenticated local WebDAV loopback bridge fallback so Windows File Explorer works out of the box.
3. **Automatic Local Folder Synchronization**:
   - Pair any local Windows directory with a DriveBank path in **Two-Way**, **Upload-Only**, or **Download-Only** mode with streaming SHA-256 comparison and dry-run previews.
4. **System Tray, Chimes & Active-Transfer Update Guard**:
   - Minimizes cleanly to the Windows notification area, plays subtle polyphonic crystal completion chimes (configurable or mutable in **Settings → Notifications**), and defers software update restarts whenever uploads or downloads are in progress.
