<div align="center">

<a href="https://github.com/lucky-kuntal/DriveBank/releases/tag/v3.1.2">
  <img src="assets/branding/drivebank-hero-v311.webp" alt="DriveBank V3.1.2 HyperDisk X — Animated Apple Liquid Glass Showcase" width="100%" />
</a>

<br /><br />

[![Release v3.1.2](https://img.shields.io/badge/RELEASE-V3.1.2%20HYPERDISK%20X-0A84FF?style=flat-square&logo=github&logoColor=white&labelColor=090D16)](https://github.com/lucky-kuntal/DriveBank/releases/tag/v3.1.2)
[![License Apache-2.0](https://img.shields.io/badge/LICENSE-APACHE%202.0-111827?style=flat-square&logo=apache&logoColor=white&labelColor=090D16)](LICENSE)
[![Windows x64](https://img.shields.io/badge/WINDOWS%2010%20%2F%2011-WINFSP%20H%3A%20%2B%20Z%3A-111827?style=flat-square&logo=windows&logoColor=64D2FF&labelColor=090D16)](https://github.com/lucky-kuntal/DriveBank/releases/latest)
[![AI Muse MCP](https://img.shields.io/badge/AI%20%26%20MUSE%20MCP-30%20TOOLS-111827?style=flat-square&logo=anthropic&logoColor=white&labelColor=090D16)](docs/agent-connectors.md)
[![Ed25519 Signed](https://img.shields.io/badge/UPDATES-ED25519%20%2B%20SHA--256-065F46?style=flat-square&logo=letsencrypt&logoColor=30D158&labelColor=090D16)](releases/release-manifest.json)

<br />

[**Download v3.1.2 (Windows x64)**](#-download-drivebank-v312-for-windows-10--11-x64) &nbsp;&middot;&nbsp;
[**HyperDisk X Engine**](#-hyperdisk-x-architecture--live-flow) &nbsp;&middot;&nbsp;
[**Verified Benchmarks**](#-verified-performance--sparse-storage-benchmarks) &nbsp;&middot;&nbsp;
[**1-Command Self-Host**](#-1-command-self-hosting-docker-compose) &nbsp;&middot;&nbsp;
[**AI & Muse MCP**](#-connect-meta-muse-claude-cursor--custom-ai-agents) &nbsp;&middot;&nbsp;
[**Docs Hub**](#-documentation)

<br />

<img src="assets/branding/liquid-divider-v311.svg" alt="" width="100%" />

</div>

## ⚡ **Download DriveBank V3.1.2 for Windows 10 & 11 (x64)**

Install the native **Apple Liquid Glass** desktop platform featuring **HyperDisk X (`H:`)**, preserved **`DriveBank (Z:)`** virtual drive, Finder-style marquee drag selection (`List` & `Grid` for files and folders), 1-click **Windows DPAPI** workstation credentialing, bidirectional folder sync, and **Ed25519 + SHA-256** cryptographically verified auto-updates:

| Installer / Artifact | Direct GitHub Download | Size | Full SHA-256 Digest (`SHA256SUMS.txt`) |
| :--- | :--- | ---: | :--- |
| **Windows Setup (`.exe`)** *(Recommended)* | [**`DriveBank-Setup-v3.1.2-x64.exe`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.2/DriveBank-Setup-v3.1.2-x64.exe) | 79.5 MiB | `aa7d63238151ce13acbff257566b336d1cd6bbabfb775cf49a98c1152c7026ed` |
| **Windows MSI Package (`.msi`)** | [**`DriveBank-v3.1.2-x64.msi`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.2/DriveBank-v3.1.2-x64.msi) | 89.3 MiB | `4f0dd06579c7b511e9796437551e16b2f5d4b8376e2277554f25fbecde3740ca` |
| **Standalone Portable (`.exe`)** | [**`DriveBank-Portable-v3.1.2-x64.exe`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.2/DriveBank-Portable-v3.1.2-x64.exe) | 79.1 MiB | `d9373f66a96e7a0987ccda2d828858d7c008bfbcdc68e40796e3f26386e4c779` |
| **Signed Manifest & SBOM (`SPDX 2.3`)** | [**`release-manifest.json`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.2/release-manifest.json) &middot; [**`sbom-v3.1.2.spdx.json`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.2/sbom-v3.1.2.spdx.json) &middot; [**`SHA256SUMS.txt`**](https://github.com/lucky-kuntal/DriveBank/releases/download/v3.1.2/SHA256SUMS.txt) | 15.1 KiB | `da3dd8760df859af6ee65f567ae9395eb8b012c08d6509d28b3c1a555cf55e4e` |

> [!IMPORTANT]
> **SmartScreen & Server Compatibility**: Community open-source installers without a paid OV/EV Authenticode certificate may show an initial Windows Defender SmartScreen prompt (*"Windows protected your PC"*). Verify the SHA-256 digest (`Get-FileHash .\DriveBank-Setup-v3.1.2-x64.exe -Algorithm SHA256`), then choose **More info &rarr; Run anyway**. Install [**WinFsp**](https://winfsp.dev/) before mounting `H:` / `Z:`, and ensure your self-hosted backend runs **DriveBank v3.1.2+** (`docker compose up -d --build` with Alembic migrations `0006` + `0007` and `Caddyfile` `/webdav/*` exemption) for HyperDisk X endpoints.

---

## 🔥 **What Makes DriveBank V3.1.2 Different**

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>💾 HyperDisk X (<code>H:\</code>) + Sparse NTFS Cache</h3>
      <p>Mount your pooled Google Drive storage as a real Windows application volume alongside your preserved <strong>DriveBank (<code>Z:\</code>)</strong> drive. Querying physical allocation via Win32 <code>GetCompressedFileSizeW</code> keeps sparse reads tiny (<strong>192 KiB physical for 24 MiB logical</strong>) while <code>DiskSafetyGuard</code> blocks non-NTFS volumes (<code>FAT</code>/<code>FAT32</code>).</p>
    </td>
    <td width="50%" valign="top">
      <h3>📦 HyperInstall + Unprivileged Hybrid Mode</h3>
      <p>Execute real Windows installers (<code>.exe</code>/<code>.msi</code>) or portable apps directly into <code>H:\Applications\</code> with write-back queue monitoring and dirty-file protection. <strong>Hybrid Optimized</strong> keeps core binaries local (<strong>8.56 KiB out of 48 MiB</strong>) and links heavy asset trees via unprivileged <strong>NTFS Directory Junctions</strong> (no Developer Mode required).</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🧠 Predictive P0–P4 Streaming &amp; PE32+ Scan</h3>
      <p>Rotation-safe <code>-vv</code> rclone telemetry powers first-60s startup learning, Markov file transitions, and sequential lookahead with strict <strong>P0 interactive I/O priority yield</strong>. A header-only PE32/PE32+/<code>.NET</code> scanner inspects architecture, missing VC++ runtimes, and anti-cheat drivers cleanly.</p>
    </td>
    <td width="50%" valign="top">
      <h3>🔐 1-Click Zero-Google-Re-Login (<code>dbk_hd_*</code>)</h3>
      <p>Click <strong>Mount H:</strong> once while signed into DriveBank to auto-provision an expiring, device-bound HyperDisk workstation token (<code>dbk_hd_*</code> + <code>X-HyperDisk-Device-Id</code>) sealed in Windows DPAPI (<code>safeStorage</code>). Google OAuth refresh secrets never leave encrypted AES-256-GCM backend storage.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🧊 Apple Liquid Glass &amp; Finder File Explorer</h3>
      <p>Monochrome OLED Dark (<code>#000000</code>) &amp; Cloud Crystal (<code>#F5F5F7</code>) 5-layer optical glass, quiet mesh glow, sortable Apple Finder list/grid/column views, floating <strong>Transfer Island</strong>, synthesized polyphonic chimes, hardened PostgreSQL Recycle Bin purge, and <strong>9 dedicated HyperDisk X tabs</strong>.</p>
    </td>
    <td width="50%" valign="top">
      <h3>🤖 30-Tool AI Muse MCP &amp; Physical Routing</h3>
      <p>Right-click any Drive folder &rarr; <strong>Grant Agent Access</strong> to issue least-privilege <code>dbk_muse_*</code> / <code>dbk_agent_*</code> tokens for reading, creating, targeted in-place editing, moving, and trashing across real <code>PHYSICAL_PROVIDER_FOLDER</code> or pooled <code>VIRTUAL_POOLED_FOLDER</code> destinations.</p>
    </td>
  </tr>
</table>

<br />

<img src="assets/branding/liquid-divider-v311.svg" alt="" width="100%" />

## 📊 **Verified Performance & Sparse Storage Benchmarks**

<div align="center">
  <img src="assets/branding/drivebank-benchmarks-v311.webp" alt="DriveBank HyperDisk X Animated Benchmark Telemetry" width="100%" />
</div>

<details>
<summary><strong>Expand raw measured numbers, test methodology, Stage 1/2 HyperInstall metrics &amp; Google Drive notes</strong></summary>

Measured on Windows 11 x64 (`WinFsp 2026`, `rclone v1.76.0`) over an isolated HTTP/WebDAV `SimCloud` origin throttling RTT (`40 ms` / `150 ms`) and link bandwidth (`10 / 30 / 70 / 100 Mbps`) reading `393,216` bytes across non-contiguous startup offsets of a `24.00 MiB` (`25,165,824` B) asset archive (`Native SSD Baseline = 0.51 ms`):

| Network Profile | Engine Configuration | Cold Start (ms) | Warm Hit (ms) | Upstream Pull (Bytes) | Read Amplification |
| :--- | :--- | ---: | ---: | ---: | ---: |
| 10 Mbps · 40 ms | **HyperDisk X Cold (`Balanced`)** | **1,874.95 ms** | 13.18 ms | 327,680 B | **0.83x** |
| 10 Mbps · 40 ms | Default rclone (`128M` / `16M`) | 16,669.17 ms | 16.60 ms | 327,680 B | 0.83x |
| 30 Mbps · 40 ms | **HyperDisk X Cold (`LowBW 2M`)** | **592.22 ms** | 11.55 ms | **720,896 B** | **1.83x** |
| 30 Mbps · 40 ms | Default rclone (`128M` / `16M`) | 5,421.80 ms | 16.10 ms | 1,114,112 B | 2.83x |
| 70 Mbps · 40 ms | **HyperDisk X Cold (`Balanced`)** | **250.54 ms** | 11.07 ms | **720,896 B** | **1.83x** |
| 70 Mbps · 40 ms | Default rclone (`128M` / `16M`) | 2,227.05 ms | 11.98 ms | 2,686,976 B | 6.83x |
| 100 Mbps · 150 ms | **HyperDisk X Cold (`Balanced`)** | **836.51 ms** | 12.57 ms | **720,896 B** | **1.83x** |
| 100 Mbps · 150 ms | Default rclone (`128M` / `16M`) | 1,602.39 ms | 13.59 ms | 5,177,344 B | **13.17x** |

- **HyperInstall Stage 1 (`Stage1Suite`)**: `50,340,410` B logical -> **`8,762` B** local Hybrid runtime (`unprivileged Directory Junction` on `Assets\`) -> verified `AppRunner.exe` + `AppCore.dll` launch -> **`50,340,410` B** cloud-verified SSD space reclaim cleanly executed.
- **HyperInstall Stage 2 (Native x64)**: `rclone.exe` (`85,647,905` B) imported, scanned (`peArchitecture: "x64"`), and executed cleanly straight from `H:\`.
- **Backend & Live VM Disclosure**: All 21 pytest unit, integration, security, Alembic migration (`0007_trash_record_set_null`), and HTTP `206` WebDAV/Range tests pass cleanly against FastAPI + `LocalSandboxProvider`. Upgrade existing self-hosted `3.0.0` VMs via `git pull && docker compose up -d --build` (which runs `alembic upgrade head` automatically) to enable live `/api/v1/hyperdisk/*` routes and PostgreSQL Recycle Bin cascades.

</details>

<br />

<img src="assets/branding/liquid-divider-v311.svg" alt="" width="100%" />

## 🏗️ **HyperDisk X Architecture & Live Flow**

<div align="center">
  <img src="assets/branding/drivebank-pipeline-v311.webp" alt="DriveBank HyperDisk X Animated Zero-Trust Pipeline" width="100%" />
</div>

<details>
<summary><strong>View Full Infrastructure Mermaid Topology &amp; 9 HyperDisk X Desktop Modules</strong></summary>

### 9 Integrated HyperDisk X Tabs (`apps/web/src/components/hyperdisk/`)
1. **HyperDisk Home**: 1-click DPAPI auto-provisioning & `H:` mount/unmount, pool capacity & write-back drain status.
2. **Application Library**: Execution mode toggles (`Hybrid Optimized`, `Cloud Direct`, `Full Local`), PE architecture badges, launch & remove controls.
3. **Install Manager (`HyperInstall`)**: Installs `.exe`/`.msi` setups or portable folders into `H:\Applications\` with live sync & upload telemetry.
4. **Optimize & Prepare**: Pre-warms learned startup range traces + pins critical runtime executables/DLLs safely.
5. **Smart Cache**: Fixed-drive Win32 NTFS/sparse evaluator, presets (`10`–`100 GB` / `Custom`), `GetCompressedFileSizeW` gauge & clean LRU eviction.
6. **Live Performance**: Real CPU/RAM/GPU + `-vv` parsed `p50/p95/p99` latencies, hit ratio, prefetch bandwidth & P0 yield status.
7. **Compatibility Center**: WinFsp/Developer-Mode/VC++ host readiness + 7-tier app compatibility & PE32+ import diagnostics.
8. **Disk Space Analyzer**: Verifies cloud manifests & zero dirty ranges before authorizing local cache reclamation.
9. **Settings**: Adaptive low/balanced/high-bandwidth VFS presets, drive letter picker (excluding `Z:`), startup mount & gated Cloud Direct toggle.

```mermaid
flowchart LR
  subgraph Clients["Windows Workstation & Web"]
    Win["DriveBank Desktop (Electron + DPAPI)\nH: HyperDisk X + Preserved Z: Drive"]
    Web["Apple Liquid Glass UI (Next.js 15)"]
    Agents["Muse & AI Agents (30-Tool MCP / SDK / CLI)"]
  end

  subgraph Core["Self-Hosted DriveBank V3.1 Stack"]
    Caddy["Caddy 2 TLS 1.3 Reverse Proxy"]
    API["FastAPI Core Broker\nWebDAV (PROPFIND/MOVE/COPY/ETag) + Range API"]
    MCP["Streamable HTTP MCP"]
    PG[("PostgreSQL 16 + Alembic 0007")]
    Redis[("Redis 7 Telemetry")]
  end

  subgraph Cloud["Pooled Google Drives"]
    GD1["Google Drive A"]
    GD2["Google Drive B"]
  end

  Win <--> Caddy
  Web <--> Caddy
  Agents <--> Caddy
  Caddy --> API
  Caddy --> MCP
  API <--> PG
  API <--> Redis
  MCP <--> PG
  API <-->|"OAuth 2.0 PKCE + Ranges"| GD1
  API <-->|"OAuth 2.0 PKCE + Ranges"| GD2
```

</details>

<br />

<img src="assets/branding/liquid-divider-v311.svg" alt="" width="100%" />

## 🖼️ **Liquid Glass Showcase**

*(Captured from a clean synthetic studio workspace — zero personal accounts or sensitive credentials.)*

<p align="center">
  <img src="assets/screenshots/explorer-light.png" alt="DriveBank V3 File Explorer — Cloud Crystal Light Mode" width="49%" />
  <img src="assets/screenshots/explorer-dark.png" alt="DriveBank V3 File Explorer — Midnight Glass Dark Mode" width="49%" />
</p>

<details>
<summary><strong>Explore More Screens: Pool Overview, Grant Agent Access, Transfer Clear &amp; Onboarding</strong></summary>

<p align="center">
  <img src="assets/screenshots/overview-dark.png" alt="Midnight Glass Storage Pool Overview" width="49%" />
  <img src="assets/screenshots/settings-updates-sounds.png" alt="Appearance, Polyphonic Chimes & Verified Updates" width="49%" />
</p>
<p align="center">
  <img src="assets/screenshots/grant-agent-access.png" alt="Grant Agent Access Liquid Glass Modal" width="49%" />
  <img src="assets/screenshots/onboarding-wizard.png" alt="DriveBank 7-Step Onboarding Wizard" width="49%" />
</p>
<p align="center">
  <img src="assets/screenshots/transfers-clear-history.png" alt="Transfer Center Clear History Confirmation Modal" width="49%" />
  <img src="assets/screenshots/agent-activity-clear.png" alt="Muse & Agent Activity Clear Activity Modal" width="49%" />
</p>

</details>

<br />

<img src="assets/branding/liquid-divider-v311.svg" alt="" width="100%" />

## 🚀 **1-Command Self-Hosting (Docker Compose)**

Deploy or upgrade your DriveBank backend server on any Linux VPS (`2 vCPU / 2–4 GiB RAM`) in one step (`Dockerfile.api` automatically runs `alembic upgrade head`):

```bash
git clone https://github.com/lucky-kuntal/DriveBank.git
cd DriveBank
chmod +x scripts/install.sh
./scripts/install.sh
```

**Upgrading an Existing Server to `3.1.2`:**
```bash
cd /opt/drivebank
git pull origin main
docker compose up -d --build
```

**Local Evaluation Mode (No Domain / TLS Required):**
```bash
cp .env.example .env
python3 scripts/generate_secrets.py   # Paste generated secrets into .env
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```
Open **`http://localhost:3000`** (or point **DriveBank Desktop** to **`http://localhost:8000`**) to run the **7-Screen Onboarding Wizard** and attach your Google OAuth 2.0 Web Client via [**docs/google-oauth.md**](docs/google-oauth.md).

---

## 🔌 **Connect Meta Muse, Claude, Cursor & Custom AI Agents**

<details>
<summary><strong>Streamable HTTP MCP Config (`30 Tools`) &amp; Python SDK Snippet</strong></summary>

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

```python
from drivebank_sdk import DriveBankClient

client = DriveBankClient(base_url="https://drivebank.example.com", token="dbk_agent_...")
dest = client.list_authorized_folders()[0]
uploaded = client.upload_file("Scene01_Master_4K.mov", folder_id=dest["folder_id"])
print(uploaded["google_account_id"], uploaded["sha256_checksum"])
```

</details>

---

## 📚 **Documentation**

| Guide | Topic |
| :--- | :--- |
| [**HyperDisk X Architecture & Adapters**](docs/hyperdisk/ARCHITECTURE_AND_ADAPTER_EVALUATION.md) | WebDAV + Range API vs Go/direct approaches, layered services & egress notes |
| [**Filesystem Compatibility Report**](docs/hyperdisk/FILESYSTEM_COMPATIBILITY_REPORT.md) | Live WinFsp + rclone matrix, sparse NTFS (`192 KiB / 24 MiB`), crash recovery |
| [**Benchmark & Google Drive Evaluation**](docs/hyperdisk/BENCHMARK_AND_GOOGLE_DRIVE_REPORT.md) | Multi-speed latency tables, stream-amplification tuning & VM rollout notes |
| [**App Compatibility Matrix & Limits**](docs/hyperdisk/COMPATIBILITY_MATRIX_AND_LIMITATIONS.md) | 7-level PE32+ classification, Stage 1/2 HyperInstall & honest limits |
| [**Installer, Security & Rollback**](docs/hyperdisk/INSTALLER_AND_ROLLBACK.md) | DPAPI `dbk_hd_*` tokens, dirty write-back guard & clean uninstallation |
| [**Source Audit & Provenance**](docs/hyperdisk/CLOUD_SSD_AUDIT_AND_PROVENANCE.md) | Clean-room Apache-2.0 gating vs CloudPlayX/Cloud-SSD audit |
| [**Getting Started**](docs/getting-started.md) &middot; [**Windows Desktop**](docs/windows-desktop.md) | Onboarding wizard, `Z:` drive, bidirectional sync & updates |
| [**Self-Hosting**](docs/self-hosting.md) &middot; [**Google OAuth**](docs/google-oauth.md) | Docker Compose, Caddy TLS, Google Cloud OAuth setup & backups |
| [**AI Agent MCP**](docs/agent-connectors.md) &middot; [**Security**](docs/security-architecture.md) &middot; [**Dev Workflow**](docs/development.md) | Scoped folder grants, cryptography, audit chains & packaging |

---

## 🛡️ **Security & License**

- **Envelope Encryption at Rest**: OAuth tokens, PKCE verifiers & TOTP secrets encrypted via **AES-256-GCM + HKDF-SHA256** ([security.py](services/api/drivebank_api/core/security.py)); desktop tokens sealed via **Windows DPAPI**.
- **License**: Licensed under the [**Apache License, Version 2.0**](LICENSE) — see [**NOTICE**](NOTICE) and [**THIRD_PARTY_NOTICES.md**](THIRD_PARTY_NOTICES.md).
