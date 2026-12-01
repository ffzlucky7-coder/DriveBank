<div align="center">

<img src="assets/branding/readme-banner.png" alt="DriveBank V3 — Apple Liquid Glass Open Source Cloud Storage Platform" width="100%" />

<br />

<h1><strong>DriveBank V3 &middot; Liquid Glass Edition</strong></h1>

<h3><strong>All your drives. Shared folders. AI-native Workspace.</strong></h3>

<p>
  <strong>Multi-account Google Drive pool</strong> &nbsp;&bull;&nbsp;
  <strong>Apple Liquid Glass UI &amp; Finder rows</strong> &nbsp;&bull;&nbsp;
  <strong>Shared Drives &amp; Shared with me</strong> &nbsp;&bull;&nbsp;
  <strong>Native Windows 10/11 + <code>Z:</code> Drive</strong> &nbsp;&bull;&nbsp;
  <strong>30-tool AI Agent &amp; Muse MCP hub</strong>
</p>

<br />

[![Release v3.1.0](https://img.shields.io/badge/RELEASE-V3.1.0%20HYPERDISK%20X-0A84FF?style=for-the-badge&labelColor=000000)](https://github.com/lucky-kuntal/DriveBank/releases/tag/v3.1.0)
[![License Apache-2.0](https://img.shields.io/badge/LICENSE-APACHE%202.0-30D158?style=for-the-badge&labelColor=000000)](LICENSE)
[![Windows 10/11 x64](https://img.shields.io/badge/WINDOWS%2010%20%2F%2011-NATIVE%20X64-64D2FF?style=for-the-badge&labelColor=000000)](https://github.com/lucky-kuntal/DriveBank/releases/latest)
[![MCP 30 Tools](https://img.shields.io/badge/AI%20%26%20MUSE%20MCP-30%20TOOLS-BF5AF2?style=for-the-badge&labelColor=000000)](docs/agent-connectors.md)

<br />

[**⬇ Download Windows x64 (`v3.1.0`)**](https://github.com/lucky-kuntal/DriveBank/releases/tag/v3.1.0) &nbsp;&bull;&nbsp;
[**Quick Start**](docs/getting-started.md) &nbsp;&bull;&nbsp;
[**Self-Hosting**](docs/self-hosting.md) &nbsp;&bull;&nbsp;
[**Google OAuth**](docs/google-oauth.md) &nbsp;&bull;&nbsp;
[**AI &amp; Muse MCP**](docs/agent-connectors.md) &nbsp;&bull;&nbsp;
[**Security**](docs/security-architecture.md)

</div>

---

## ⚡ **Download DriveBank V3.1.0 for Windows 10 &amp; 11 (x64)**

Install the native **Apple Liquid Glass** desktop experience with **HyperDisk X (`H:`)**, Windows DPAPI credential protection, mountable **`DriveBank (Z:)`** virtual drive, bidirectional local folder sync, and **Ed25519 + SHA-256** cryptographically verified auto-updates:

| Edition | Direct Installer Link | Description |
| :--- | :--- | :--- |
| **Windows Setup (`.exe`)** | [**`DriveBank-Setup-v3.1.0-x64.exe`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.0/DriveBank-Setup-v3.1.0-x64.exe) | **Recommended** — Branded NSIS wizard, Start Menu &amp; Desktop shortcuts, `drivebank://` protocol &amp; verified auto-updater |
| **Windows MSI (`.msi`)** | [**`DriveBank-v3.1.0-x64.msi`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.0/DriveBank-v3.1.0-x64.msi) | Standard Windows Installer package for workstation &amp; enterprise deployment |
| **Portable (`.exe`)** | [**`DriveBank-Portable-v3.1.0-x64.exe`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.0/DriveBank-Portable-v3.1.0-x64.exe) | Single-file zero-install standalone executable |
| **Integrity &amp; SBOM** | [**`SHA256SUMS.txt`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.0/SHA256SUMS.txt) &middot; [**`release-manifest.json`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.0/release-manifest.json) | Full-binary SHA-256 digests, detached Ed25519 signatures &amp; SPDX 2.3 SBOM |

> **SmartScreen &amp; Cryptographic Verification**: Open-source builds distributed without a paid commercial OV/EV Authenticode certificate may show a Windows SmartScreen prompt on initial install. Verify your download (`Get-FileHash .\DriveBank-Setup-v3.1.0-x64.exe -Algorithm SHA256` against `SHA256SUMS.txt`) and click **More info &rarr; Run anyway**. DriveBank's built-in updater independently enforces detached **Ed25519** + **SHA-256** verification before launching any update.

---

## ✨ **Designed Like a Native Apple Product — Built Like Cloud Infrastructure**

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🧊 Apple iOS 26 Liquid Glass &amp; Finder List UI</h3>
      <p>Monochrome OLED/Daylight canvas (<code>#FFFFFF</code> / <code>#000000</code>) with 5-layer optical glass surfaces, 45&deg; specular rims, <strong>Apple Finder</strong> default sortable list rows, crisp semantic squircle tiles, and adaptive <code>Liquid / Performance / Off</code> rendering tiers.</p>
    </td>
    <td width="50%" valign="top">
      <h3>🤝 Full Shared Drives &amp; Shared-With-Me Explorer</h3>
      <p>Indexes folders and files shared <strong>with</strong> your connected Google accounts (including Team Shared Drives) AND items shared <strong>by</strong> your accounts, with instant <code>All / Shared with me / Shared by me</code> filters and owner attribution.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🤖 Scoped 30-Tool AI &amp; Muse Create / Edit / Delete</h3>
      <p>Right-click any existing Google Drive folder &rarr; <strong>Grant Agent Access</strong>. Issue least-privilege <code>dbk_muse_&hellip;</code> / <code>dbk_agent_&hellip;</code> tokens to <strong>create files</strong>, <strong>edit in-place</strong> (targeted snippet diff or full overwrite with zero Drive duplicates), <strong>rename</strong>, <strong>move</strong>, <strong>trash</strong>, and <strong>permanently delete</strong>.</p>
    </td>
    <td width="50%" valign="top">
      <h3>🚀 Zero-Staging Turbo Transfer Engine</h3>
      <p>Streams multi-gigabyte files directly between workstations/agents and Google Drive using aligned 8&ndash;32 MiB resumable chunks, inline <strong>SHA-256</strong> verification, byte-accurate offset recovery, and non-contradictory 12s stall detection.</p>
    </td>
  </tr>
</table>

---

## 🖼️ **Product Showcase**

*(Rendered from an isolated synthetic studio workspace — zero personal accounts or private data.)*

### **3-Pane File Explorer — Cloud Crystal (Light) &amp; Midnight Glass (Dark)**
<p align="center">
  <img src="assets/screenshots/explorer-light.png" alt="DriveBank V3 File Explorer — Cloud Crystal Light Mode" width="49%" />
  <img src="assets/screenshots/explorer-dark.png" alt="DriveBank V3 File Explorer — Midnight Glass Dark Mode" width="49%" />
</p>

### **Granular AI Agent Folder Permissions &amp; 7-Step Guided Onboarding**
<p align="center">
  <img src="assets/screenshots/grant-agent-access.png" alt="Grant Agent Access Liquid Glass Modal" width="49%" />
  <img src="assets/screenshots/onboarding-wizard.png" alt="DriveBank V3 7-Step Onboarding Wizard" width="49%" />
</p>

### **Non-Destructive History Governance (`Clear History` &amp; `Clear Activity`)**
<p align="center">
  <img src="assets/screenshots/transfers-clear-history.png" alt="Transfer Center Clear History Confirmation Modal" width="49%" />
  <img src="assets/screenshots/agent-activity-clear.png" alt="Muse & Agent Activity Clear Activity Modal" width="49%" />
</p>

### **Unified Multi-Account Pool Telemetry &amp; Desktop Preferences**
<p align="center">
  <img src="assets/screenshots/overview-dark.png" alt="Midnight Glass Storage Pool Overview" width="49%" />
  <img src="assets/screenshots/settings-updates-sounds.png" alt="Appearance, Polyphonic Chimes & Verified Updates" width="49%" />
</p>

---

## 🚀 **1-Command Self-Hosting (Docker Compose)**

Host your own private DriveBank V3 server on any Linux VPS, cloud VM (`2 vCPU / 2–4 GiB RAM`), or homelab:

```bash
git clone https://github.com/lucky-kuntal/DriveBank.git
cd DriveBank
chmod +x scripts/install.sh
./scripts/install.sh
```

`install.sh` checks Docker &amp; Compose v2, generates fresh 256-bit `DRIVEBANK_MASTER_KEY` and `DRIVEBANK_JWT_SECRET` secrets in `.env` (`chmod 0600`) without touching existing deployments, runs PostgreSQL Alembic migrations, and verifies API health.

**Local Evaluation Mode (No Domain / TLS Required):**
```bash
cp .env.example .env
python3 scripts/generate_secrets.py   # Paste generated secrets into .env
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```
Open **`http://localhost:3000`** (or connect **DriveBank Desktop** to **`http://localhost:8000`**) to launch the **7-Screen Onboarding Wizard**. Follow [**docs/google-oauth.md**](docs/google-oauth.md) to attach your own Google Cloud OAuth 2.0 Web Client.

---

## 🔌 **Connect Meta Muse, Claude, Cursor &amp; Custom AI Agents**

### **Remote Streamable HTTP MCP (`30 Verified Tools`)**
```json
{
  "mcpServers": {
    "drivebank": {
      "type": "streamable-http",
      "url": "https://drivebank.example.com/mcp",
      "headers": {
        "Authorization": "Bearer dbk_agent_YOUR_SCOPED_CONNECTOR_TOKEN"
      }
    }
  }
}
```

### **Python SDK — Direct Upload into an Authorized Physical Google Drive Folder**
```python
from drivebank_sdk import DriveBankClient

client = DriveBankClient(base_url="https://drivebank.example.com", token="dbk_agent_...")

# 1. Discover existing Google Drive folders shared via 'Grant Agent Access'
dest = client.list_authorized_folders()[0]

# 2. Stream directly into that real Google Drive folder with SHA-256 verification
uploaded = client.upload_file("Scene01_Master_4K.mov", folder_id=dest["folder_id"])
print(uploaded["google_account_id"], uploaded["sha256_checksum"])
```

---

## 🏗️ **System Architecture**

```mermaid
flowchart LR
  subgraph Clients["Workstations & AI Agents"]
    Win["Windows 10/11 Desktop\n(Electron + DPAPI + Z: Drive)"]
    Web["Cloud Crystal Web UI\n(Next.js 15)"]
    Agents["Muse & AI Agents\n(27-Tool MCP / REST / SDKs / CLI)"]
  end

  subgraph Core["Self-Hosted DriveBank V3 Stack"]
    Caddy["Caddy 2 TLS 1.3 Proxy\n(Unbuffered Stream)"]
    API["FastAPI Core Broker\n(Physical & Pooled VFS + Turbo Stream + WebDAV)"]
    MCP["Streamable HTTP MCP\n(Scoped Folder Grants)"]
    PG[("PostgreSQL 16\nMetadata & Hash-Chained Audit")]
    Redis[("Redis 7\nLive SSE Telemetry")]
  end

  subgraph Cloud["Connected Google Drive Accounts"]
    GD1["Google Drive A\n(Physical & Pooled)"]
    GD2["Google Drive B\n(Physical & Pooled)"]
  end

  Win <--> Caddy
  Web <--> Caddy
  Agents <--> Caddy
  Caddy --> API
  Caddy --> MCP
  API <--> PG
  API <--> Redis
  MCP <--> PG
  API <-->|"OAuth 2.0 PKCE + Resumable PUT"| GD1
  API <-->|"OAuth 2.0 PKCE + Resumable PUT"| GD2
```

---

## 🛡️ **Security &amp; Governance Highlights**

- **Envelope Encryption at Rest**: OAuth refresh/access tokens, PKCE verifiers, and TOTP secrets are encrypted with **AES-256-GCM** using domain-separated **HKDF-SHA256** keys (`services/api/drivebank_api/core/security.py`).
- **Windows DPAPI Vault**: Desktop session tokens are encrypted locally via OS-bound `CryptProtectData`.
- **Non-Destructive Presentation Clears vs. Immutable Security Audit**: `Clear History` and `Clear Activity` only hide finished presentation rows (`history_cleared_at`) while preserving cloud files, active sessions, idempotency keys, and the **SHA-256 hash-chained `audit_events` ledger**.
- **Google Drive Quota Honesty**: Respects Google Drive's real per-account API limits (~750 GB/day upload quota per account) and surfaces clear `403` / `429` / `507` diagnostics without silent cross-account redirection on physical folders.

---

## 📚 **Documentation**

| Guide | Topic |
| :--- | :--- |
| [**Getting Started**](docs/getting-started.md) | 5-minute tour, onboarding wizard, Physical vs. Pooled folders |
| [**Windows 10/11 Desktop**](docs/windows-desktop.md) | NSIS/MSI/Portable setup, `Z:` virtual drive, folder sync &amp; updates |
| [**HyperDisk X Engine**](docs/hyperdisk/ARCHITECTURE_AND_ADAPTER_EVALUATION.md) | Cloud-backed SSD (`H:`), NTFS sparse cache, predictive streaming &amp; HyperInstall |
| [**HyperDisk Benchmarks & Compat**](docs/hyperdisk/BENCHMARK_AND_GOOGLE_DRIVE_REPORT.md) | Multi-speed latency benchmarks, WinFsp compatibility &amp; Google Drive notes |
| [**Self-Hosting Guide**](docs/self-hosting.md) | Linux Docker Compose setup, Caddy HTTPS, backups &amp; upgrades |
| [**Google OAuth 2.0 Setup**](docs/google-oauth.md) | Configuring your own Google Cloud Console OAuth credentials |
| [**AI Agent &amp; Muse Connectors**](docs/agent-connectors.md) | `Grant Agent Access`, 30 MCP tools, Python/TS SDKs &amp; CLI |
| [**Security Architecture**](docs/security-architecture.md) | Cryptography, RBAC, SSRF guards, audit chains &amp; Ed25519 updates |
| [**Developer Workflow**](docs/development.md) | Monorepo structure, local dev server, test suite &amp; packaging |

---

## 📄 **License**

Licensed under the **Apache License, Version 2.0** — see [**LICENSE**](LICENSE), [**NOTICE**](NOTICE), and [**THIRD_PARTY_NOTICES.md**](THIRD_PARTY_NOTICES.md).
