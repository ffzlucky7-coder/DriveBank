# Security Policy — DriveBank V3 (Liquid Glass Open Source Edition)

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Use **GitHub Private Vulnerability Reporting** on the official repository:
- https://github.com/lucky-kuntal/DriveBank/security/advisories/new

Include a clear description of the issue, reproduction steps, affected component (`services/api`, `services/mcp`, `apps/desktop`, `apps/web`, or SDKs), and potential impact. We aim to acknowledge reports within 72 hours.

---

## Security Architecture Summary

1. **Transport Security & Reverse Proxy**:
   - External traffic is served over HTTPS (TLS 1.2 / TLS 1.3) with HSTS (`Strict-Transport-Security`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and strict Content Security Policy headers.
2. **Credential Protection at Rest**:
   - Google OAuth 2.0 refresh tokens, short-lived access tokens, PKCE `code_verifier` values, and administrator TOTP secrets are encrypted at rest using **AES-256-GCM** envelope encryption with per-context **HKDF-SHA256** key derivation (`services/api/drivebank_api/core/security.py`).
   - Administrator passwords use memory-hard **scrypt** (`n=2^14, r=8, p=1`) with constant-time `hmac.compare_digest` verification.
   - Windows Desktop (`@drivebank/desktop`) encrypts session tokens locally via **Windows DPAPI** (`CryptProtectData` / Electron `safeStorage`).
   - AI Agent & Muse Connector tokens (`dbk_muse_<prefix>_<secret>` and `dbk_agent_<prefix>_<secret>`) are displayed once upon creation or rotation; only SHA-256 digests are persisted in PostgreSQL.
3. **Zero Provider Credential Exposure to AI Agents**:
   - Connected AI agents and MCP clients never receive Google OAuth client secrets, refresh tokens, or raw Google access tokens.
   - Direct streaming transfers use short-lived, single-use signed upload/download tickets.
4. **Least-Privilege Folder Grants & Routing Isolation**:
   - Connectors default to least privilege and cannot access existing Google Drive folders unless explicitly granted via `ConnectorFolderGrant` (`Grant agent access`) with per-folder capability flags (`can_read`, `can_upload`, `can_create_subfolders`, `can_rename`, `can_move`, `can_trash`, `can_restore`, `recursive`).
   - `PHYSICAL_PROVIDER_FOLDER` uploads verify account ownership, `read_write` mode, provider `canAddChildren` capability, and returned Google Drive `parents` metadata—never silently rerouting to another account.
5. **Cryptographically Verified Desktop Auto-Updates**:
   - Release manifests (`release-manifest.json`) and installer binaries (`DriveBank-Setup-v3.0.0-x64.exe`, `.msi`, `.exe`) are signed offline using **Ed25519**.
   - Only the Ed25519 public key is embedded in `apps/desktop/src/main/updater.ts`. The desktop updater verifies both the detached Ed25519 signature and the full-file SHA-256 digest before executing any installer, and defers installation while transfers are active.
6. **Tamper-Evident Security Audit Chain**:
   - Every authentication, OAuth change, connector grant/revocation, and history-clear action appends a SHA-256 hash-chained `AuditEvent` (`prev_hash -> event_hash`).
   - User-facing `Clear History` and `Clear Activity` actions only set presentation visibility timestamps and never delete security audit records.
7. **SSRF, Path Traversal & Network Isolation**:
   - Outbound provider HTTP calls enforce `validate_outbound_url_no_ssrf` blocking RFC1918, loopback, link-local, and cloud metadata (`169.254.169.254`) addresses.
   - Virtual paths enforce `normalize_virtual_path` and `sanitize_virtual_name` rejecting `..`, null bytes, and separator injection.
   - PostgreSQL and Redis bind strictly to internal container networks in production (`docker-compose.yml`).
