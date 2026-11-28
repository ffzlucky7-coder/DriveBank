# Self-Hosting DriveBank V3

DriveBank V3 is designed for clean, reproducible self-hosting on any Linux x64/ARM64 server, VM, or homelab running Docker Engine and Docker Compose v2. Your server streams chunks directly between clients and Google Drive (`Zero-Staging Turbo Pipeline`), so an inexpensive **2 vCPU / 2–4 GiB RAM** VM with **30–80 GiB SSD** can orchestrate multi-terabyte Google Drive pools.

---

## Architecture Overview

- **`drivebank-proxy` (`caddy:2.8-alpine`)**: Automatic Let's Encrypt / ZeroSSL TLS 1.3 termination, HTTP/3, HSTS, and unbuffered streaming (`flush_interval -1`) for `/api/*`, `/mcp`, and `/webdav`.
- **`drivebank-web` (`Next.js 15 standalone`)**: Cloud Crystal Web Workspace (`:3000` internal).
- **`drivebank-api` (`FastAPI + Uvicorn`)**: REST API, OAuth 2.0 PKCE broker, VFS & Physical/Pooled router, WebDAV server, and SSE live event bus (`:8000` internal).
- **`drivebank-mcp` (`FastAPI Streamable HTTP MCP`)**: Dedicated 27-tool Model Context Protocol endpoint (`:8001` internal).
- **`drivebank-worker` & `drivebank-scheduler`**: Incremental Google Drive `changes.list` delta sync, reservation TTL cleanup, and configurable presentation-history retention.
- **`drivebank-postgres` (`postgres:16-alpine`) & `drivebank-redis` (`redis:7-alpine`)**: Isolated on the internal Docker bridge network (`drivebank_internal`).

---

## Option A — Interactive Installer (Recommended)

```bash
git clone https://github.com/lucky-kuntal/DriveBank.git
cd DriveBank
chmod +x scripts/install.sh scripts/backup.sh scripts/restore.sh
./scripts/install.sh
```

### DNS & Firewall Requirements for Public HTTPS
1. Point an `A` (and optional `AAAA`) DNS record for your domain (e.g. `drivebank.example.com`) to your server's public IP.
2. Allow inbound **TCP `80`**, **TCP `443`**, and **UDP `443`**. Keep PostgreSQL (`5432`) and Redis (`6379`) closed to the public internet.

---

## Option B — Manual Docker Compose Configuration

```bash
cp .env.example .env
python3 scripts/generate_secrets.py   # Copy generated secrets into .env
chmod 600 .env
```

Edit `.env` to set `DRIVEBANK_DOMAIN`, `DRIVEBANK_PUBLIC_URL`, `GOOGLE_OAUTH_CLIENT_ID`, and `GOOGLE_OAUTH_CLIENT_SECRET`, then launch:

```bash
# Production with automatic Caddy HTTPS:
docker compose up -d --build

# Or local evaluation on http://localhost:3000 & http://localhost:8000:
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

Verify health:

```bash
curl -fsSL https://drivebank.example.com/api/v1/version
```

---

## Backups, Upgrades & Rollbacks

### Creating a Verified Backup
Always back up before upgrading:

```bash
./scripts/backup.sh
```

Store both the resulting `./backups/drivebank_db_*.sql.gz` archive **and** a secure offline copy of `DRIVEBANK_MASTER_KEY` from `.env` (required to decrypt stored OAuth refresh tokens).

### Non-Destructive Upgrade
```bash
./scripts/backup.sh
git fetch --tags origin
git checkout v3.0.0
docker compose up -d --build
docker compose exec -T drivebank-api alembic upgrade head
```

### Restoring from Backup
```bash
./scripts/restore.sh ./backups/drivebank_db_YYYYMMDDTHHMMSSZ.sql.gz
```
