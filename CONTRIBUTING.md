# Contributing to DriveBank

Thank you for contributing to **DriveBank V3 — Liquid Glass Open Source Edition**!

## Core Engineering Principles

1. **Zero Personal Infrastructure or Secret Leakage**:
   - Never commit personal email addresses, Google Cloud project IDs, production domains, IP addresses, OAuth client secrets, connector tokens (`dbk_muse_...` / `dbk_agent_...`), private signing keys (`.pem` / `.key`), or `.env` files.
   - Use neutral placeholders (`admin@example.com`, `https://drivebank.example.com`) in documentation, tests, and screenshots.
2. **Data Integrity & Non-Destructive Operations**:
   - File deletions default to Recycle Bin (`trash_records`).
   - Clearing transfer or agent activity history must only set presentation-visibility timestamps (`history_cleared_at`) and must never delete cloud files, active upload sessions, idempotency records, or tamper-evident `AuditEvent` hash chains.
   - Physical Google Drive folder destinations (`PHYSICAL_PROVIDER_FOLDER`) must never silently fall back to cross-account storage pooling.
3. **Permissive Open-Source Asset Hygiene**:
   - Only introduce dependencies and assets compatible with **Apache-2.0** (e.g., Apache-2.0, MIT, BSD, ISC, SIL OFL 1.1). Update `THIRD_PARTY_NOTICES.md` when adding dependencies.

## Local Development Setup

### Prerequisites
- **Python 3.11+**
- **Node.js 20 LTS+** & `npm`
- **Docker & Docker Compose v2** (optional, for PostgreSQL/Redis container stack)

### Running Backend & Test Suite
```bash
python -m venv .venv
# Linux / macOS:
source .venv/bin/activate
# Windows PowerShell:
# .\.venv\Scripts\Activate.ps1

pip install -e ".[dev]"
pytest -q
```

### Running Web & Electron Desktop Workspace
```bash
npm install
npm run build:shared
npm run build:sdk
npm run typecheck
npm run build:web
npm run build:desktop
```

## Submitting Pull Requests

1. Create a descriptive feature or bugfix branch from `main`.
2. Add or update integration/unit tests in `tests/` covering your change.
3. Verify `pytest -q` and `npm run typecheck` pass with zero errors.
4. Open a Pull Request describing the motivation, architectural changes, and verification steps.

By submitting a contribution, you agree that your contribution is licensed under the **Apache License 2.0** (`LICENSE`).
