# Security Architecture

DriveBank V3 implements defense-in-depth across cloud storage brokerage, AI agent authorization, desktop credential storage, and software updates.

---

## 1. Envelope Encryption & Key Hierarchy

- **Master Key (`DRIVEBANK_MASTER_KEY`)**: Loaded exclusively from runtime environment/secret storage; never persisted in the database or source repository.
- **HKDF-SHA256 Context Separation**: `EnvelopeCipher` (`services/api/drivebank_api/core/security.py`) derives distinct 256-bit keys per domain context (`oauth_refresh`, `oauth_access`, `oauth_pkce`, `mfa_totp`) and key version (`v1:`, `v2:`).
- **AES-256-GCM Authenticated Encryption**: Every secret uses a fresh 96-bit cryptographic nonce and binds the context string as Additional Authenticated Data (AAD), preventing cross-column ciphertext substitution.

---

## 2. Authentication, Sessions & Windows DPAPI

- **Administrator Passwords**: Hashed with `scrypt` (`N=16384, r=8, p=1`) + 16-byte random salt.
- **Optional TOTP 2FA**: RFC 6238 authenticator verification with replay window bounds.
- **CSRF & Cookie Hardening**: Web sessions enforce `HttpOnly`, `SameSite=Lax`, `Secure` (in HTTPS production), and `X-CSRF-Token` validation on state-mutating cookie requests.
- **Windows Desktop Vault**: Session tokens on Windows are encrypted with **Windows DPAPI** (`safeStorage`), unreadable by other OS users or offline disk copies without the user's Windows logon credentials.

---

## 3. AI Agent Isolation & Physical Folder Enforcement

- **Hashed Scoped Tokens**: `dbk_muse_<prefix>_<secret>` and `dbk_agent_<prefix>_<secret>` tokens are never stored in plaintext; only SHA-256 digests are stored in `muse_connectors.secret_hash`.
- **Default-Deny Folder Boundary**: Unless an administrator explicitly toggles `allow_all_drives`, a connector can only read or write inside its workspace project paths or folders explicitly granted via `ConnectorFolderGrant`.
- **Capability Matrix**: Every folder grant independently enforces `can_read`, `can_upload`, `can_create_subfolders`, `can_rename`, `can_move`, `can_trash`, `can_restore`, and `recursive` ancestor inheritance.
- **No Silent Rerouting**: Uploads targeting a `PHYSICAL_PROVIDER_FOLDER` never fall back to pooled accounts; if the target account lacks `read_write` permission, `canAddChildren`, or free quota, DriveBank fails closed with an actionable `403` or `507` error.

---

## 4. Separation of Presentation History vs. Audit Integrity

- Clearing transfer history (`POST /api/v1/storage/transfers/clear`) or agent activity (`POST /api/v1/connectors/muse-activity/clear`) sets `history_cleared_at` on finished presentation rows only.
- Active uploads/downloads, active capacity reservations, resumable upload sessions, idempotency keys, cloud files, and the **SHA-256 hash-chained `audit_events` ledger** (`prev_hash -> event_hash`) remain intact and verifiable.

---

## 5. Ed25519 + SHA-256 Desktop Update Verification

- Official Windows release manifests (`release-manifest.json`) and installer binaries are detached-signed offline with **Ed25519**.
- The private signing key never enters the repository or CI logs; only `DRIVEBANK_UPDATE_PUBLIC_KEY_PEM` is compiled into the desktop client (`apps/desktop/src/main/updater.ts`).
- Downloaded installers must match the signed byte size, SHA-256 digest, and Ed25519 signature before execution; mismatches are immediately deleted.
