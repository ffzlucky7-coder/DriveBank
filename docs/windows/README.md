# DriveBank Desktop for Windows 10/11 (x64)

## 1. Installation & SmartScreen Disclosure

- **Installer**: `releases/DriveBank-Setup-x64.exe` (Per-user NSIS installer; requires no Administrator elevation, creates Start Menu + Desktop shortcuts, registers `drivebank://` protocol, and registers clean uninstaller in Windows Settings -> Installed Apps).
- **Portable Build**: `releases/DriveBank-Portable-x64.exe`.
- **Integrity Verification**: Always verify SHA-256 against `releases/SHA256SUMS.txt`:
  ```powershell
  Get-FileHash .\releases\DriveBank-Setup-x64.exe -Algorithm SHA256
  ```
- **Unsigned Binary Disclosure**: Until an OV/EV Authenticode code-signing certificate is configured in CI, Windows SmartScreen may display *"Windows protected your PC"*. Do **not** disable Windows Defender or SmartScreen; verify the SHA-256 hash before running. DriveBank Desktop's updater strictly blocks automatic silent installation of unsigned updates.

## 2. Windows Virtual Drive (`DriveBank Cloud Z:`)

- DriveBank Desktop embeds an authenticated loopback RFC 4918 WebDAV bridge (`127.0.0.1:<port>/webdav`) backed by your DriveBank session token stored in **Windows DPAPI** (`CryptProtectData`).
- Prerequisite for Windows Explorer drive-letter mounting: the built-in Windows **`WebClient`** service must be running (`Start-Service WebClient` in an elevated PowerShell prompt), or WinFsp may be used where approved.
