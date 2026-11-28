# Getting Started with DriveBank V3

**DriveBank V3 — Liquid Glass Open Source Edition** (*"All your drives. One intelligent workspace."*) unifies multiple Google Drive accounts into one Cloud Crystal workspace with explicit physical and virtual folder routing, zero-staging Turbo streaming transfers, a Windows 10/11 virtual drive (`Z:`), and a 27-tool MCP/REST/SDK suite for Muse and authenticated AI agents.

---

## Choose Your Path

| Goal | Recommended Guide |
| :--- | :--- |
| **Install the Windows 10/11 Desktop App** and connect to an existing DriveBank server | [Windows Desktop Guide](windows-desktop.md) |
| **Self-Host Your Own DriveBank Server** on Linux, Docker Compose, or a Cloud VM | [Self-Hosting Guide](self-hosting.md) |
| **Create Google OAuth 2.0 Credentials** to connect your Google Drive accounts | [Google OAuth Setup](google-oauth.md) |
| **Grant Muse or AI Agents Access to Existing Google Drive Folders** | [Agent & Muse Connectors](agent-connectors.md) |
| **Inspect Cryptographic & Access-Control Design** | [Security Architecture](security-architecture.md) |
| **Run Locally from Source or Contribute** | [Developer Workflow](development.md) |

---

## 5-Minute Quick Start (Self-Hosted Server + Web Workspace)

1. **Clone the repository**:
   ```bash
   git clone https://github.com/lucky-kuntal/DriveBank.git
   cd DriveBank
   ```

2. **Run the interactive setup assistant**:
   ```bash
   chmod +x scripts/install.sh
   ./scripts/install.sh
   ```
   - Select **Mode 2 (`Local Evaluation`)** to run immediately on `http://localhost:3000` (Web) and `http://localhost:8000` (API), or **Mode 1 (`Public HTTPS Domain`)** for automatic TLS 1.3 via Caddy.
   - `install.sh` generates cryptographically random `DRIVEBANK_MASTER_KEY`, `DRIVEBANK_JWT_SECRET`, PostgreSQL, and Redis secrets in `.env` (`chmod 0600`) without overwriting any existing `.env`.

3. **Complete the 7-Screen Onboarding Wizard**:
   - Open your browser (or launch **DriveBank Desktop** on Windows) and step through:
     1. **Welcome** — Overview of DriveBank V3 capabilities
     2. **Server Connection** — Automatic compatibility & health verification
     3. **Administrator Vault** — Create your primary scrypt-hashed admin account (optional TOTP 2FA)
     4. **Connect Google Drive** — Authorize 1 or more Google Drive accounts via OAuth 2.0 + PKCE
     5. **Personalize** — Choose `System` / `Light` / `Dark` Cloud Crystal theme, completion chimes, and `Z:` drive preferences
     6. **AI Agent Setup** — Optionally issue a least-privilege `dbk_muse_…` or `dbk_agent_…` token
     7. **Workspace Ready** — Enter the 3-pane File Explorer

---

## Understanding Physical vs. Virtual Folders

DriveBank V3 never confuses physical cloud folders with pooled virtual folders:

- **`PHYSICAL_PROVIDER_FOLDER`** (marked with a **Physical** badge):
  - Lives under `/DriveBank/All Drives/<Account Alias>/...` and maps `1:1` to an actual Google Drive folder ID (`provider_folder_id`) on a specific Google account.
  - Files uploaded here—via Web, Windows Desktop, MCP, SDK, or CLI—are written **directly into that exact Google Drive folder** and verified against Google Drive's returned `parents` metadata. DriveBank never silently pools or redirects physical folder uploads to another account.
- **`VIRTUAL_POOLED_FOLDER`** (marked with a **Pooled** badge):
  - Lives under `/DriveBank/Projects/...` or custom virtual paths and distributes files across your eligible `read_write` Google Drive accounts using your configured allocation policy (`max_available`, `round_robin`, `priority_order`, `file_type_affinity`, etc.).
