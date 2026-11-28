# Developer & Architecture Guide

## Monorepo Structure

```text
DriveBank/
├── apps/
│   ├── web/                  # Next.js 15 Cloud Crystal Web Workspace
│   └── desktop/              # Windows 10/11 Electron Shell, DPAPI Vault, Virtual Drive & Ed25519 Updater
├── packages/
│   ├── shared/               # TypeScript DTOs & RBAC Contracts (@drivebank/shared)
│   ├── typescript-sdk/       # Universal TypeScript/Node/Browser SDK (@drivebank/sdk)
│   ├── python-sdk/           # Python SDK with Resumable Streaming (drivebank_sdk)
│   ├── cli/                  # Typer Rich CLI (drivebank_cli)
│   └── muse-bridge/          # High-level AI Agent & Muse Checkpoint Bridge
├── services/
│   ├── api/                  # FastAPI Core Server, VFS, Allocator, Turbo Transfer, WebDAV & SSE
│   ├── mcp/                  # 27-Tool Streamable HTTP & Stdio MCP Server
│   ├── worker/               # Incremental Google Drive Delta Indexer
│   └── scheduler/            # Reservation TTL & Retention Maintenance
├── migrations/               # Alembic Database Migrations (0001 .. 0004)
├── assets/                   # Original SVG Branding, Icons, SIL-OFL Variable Fonts & Synthesized WAV Chimes
├── infrastructure/           # Dockerfiles, Caddyfile & Reference Cloud Terraform
├── scripts/                  # install.sh, backup.sh, restore.sh, SBOM & Ed25519 Release Signer
└── tests/                    # Unit, Integration, 27-Tool MCP/SDK/CLI & Security Pytest Suites
```

---

## Local Development Workflow

### 1. Backend API & Automated Tests
```bash
python -m venv .venv
source .venv/bin/activate  # Windows: .\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"

# Run the complete unit + integration + E2E subprocess suite (SQLite async test harness):
pytest -q

# Start local API server on http://127.0.0.1:8000:
uvicorn drivebank_api.main:app --reload --port 8000
```

### 2. Web Workspace (`apps/web`)
```bash
npm install
npm run build:shared
npm run build:sdk
npm --workspace=@drivebank/web run dev
```

### 3. Windows Desktop Application (`apps/desktop`)
```bash
npm run build:desktop
npx electron apps/desktop --smoke-test

# Package Windows x64 NSIS, Portable & MSI installers into apps/desktop/release-build/:
npm run dist:win
npm run dist:msi
```

### 4. Regenerating Brand, Icon & Audio Assets
All SVG/PNG/ICO brand assets and 44.1 kHz PCM `.wav` chimes are deterministically synthesized from code:
```bash
python scripts/generate_brand_and_sound_assets.py
```
