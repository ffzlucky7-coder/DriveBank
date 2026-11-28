#!/usr/bin/env bash
# ==============================================================================
# DriveBank V3 (Liquid Glass Open Source Edition) — Interactive Setup Assistant
# Safe, non-destructive installer & upgrader for Linux / Docker Compose hosts.
# ==============================================================================
set -euo pipefail

BOLD="\033[1m"
BLUE="\033[38;5;33m"
GREEN="\033[38;5;41m"
YELLOW="\033[38;5;214m"
RED="\033[38;5;196m"
RESET="\033[0m"

echo -e "${BLUE}${BOLD}======================================================================${RESET}"
echo -e "${BLUE}${BOLD}  DriveBank V3.0.0 — Liquid Glass Open Source Setup Assistant         ${RESET}"
echo -e "${BLUE}${BOLD}  All your drives. One intelligent workspace.                         ${RESET}"
echo -e "${BLUE}${BOLD}======================================================================${RESET}"

# 1. Pre-flight system checks
echo -e "\n${BOLD}[1/5] Checking host environment...${RESET}"
if ! command -v docker >/dev/null 2>&1; then
  echo -e "${RED}Error: Docker is not installed. Install Docker Engine first: https://docs.docker.com/engine/install/${RESET}"
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo -e "${RED}Error: Docker Compose v2 plugin ('docker compose') is required.${RESET}"
  exit 1
fi

if command -v free >/dev/null 2>&1; then
  TOTAL_RAM_MB=$(free -m | awk '/^Mem:/{print $2}')
  if [ "${TOTAL_RAM_MB:-2048}" -lt 1500 ]; then
    echo -e "${YELLOW}Warning: Detected ${TOTAL_RAM_MB} MiB RAM. At least 2 GiB RAM (or 2 GiB swap) is recommended.${RESET}"
  else
    echo -e "  • Memory: ${TOTAL_RAM_MB} MiB OK"
  fi
fi

FREE_DISK_KB=$(df -k . | awk 'NR==2 {print $4}')
if [ "${FREE_DISK_KB:-10485760}" -lt 5242880 ]; then
  echo -e "${YELLOW}Warning: Less than 5 GiB free disk space available in current filesystem.${RESET}"
else
  echo -e "  • Disk space: $((FREE_DISK_KB / 1024 / 1024)) GiB free OK"
fi

# 2. Generate or preserve .env (NEVER overwrite existing secrets!)
echo -e "\n${BOLD}[2/5] Configuring environment & cryptographic keys...${RESET}"
if [ -f .env ]; then
  echo -e "${GREEN}  • Existing .env detected — preserving your encryption keys, database credentials, and OAuth configuration.${RESET}"
else
  MODE="${DRIVEBANK_INSTALL_MODE:-}"
  if [ -z "$MODE" ] && [ -t 0 ]; then
    read -r -p "Deployment mode [1 = Public HTTPS Domain, 2 = Local Evaluation on localhost] (default: 2): " MODE_CHOICE
    if [ "${MODE_CHOICE:-2}" = "1" ]; then
      MODE="production"
    else
      MODE="local"
    fi
  fi
  MODE="${MODE:-local}"

  DOMAIN="localhost"
  PUBLIC_URL="http://localhost:8000"
  COOKIE_SECURE="false"
  if [ "$MODE" = "production" ]; then
    if [ -t 0 ]; then
      read -r -p "Enter your domain name (e.g., drivebank.example.com): " INPUT_DOMAIN
      DOMAIN="${INPUT_DOMAIN:-drivebank.example.com}"
    else
      DOMAIN="${DRIVEBANK_DOMAIN:-drivebank.example.com}"
    fi
    PUBLIC_URL="https://${DOMAIN}"
    COOKIE_SECURE="true"
  fi

  OAUTH_ID="${GOOGLE_OAUTH_CLIENT_ID:-YOUR_CLIENT_ID.apps.googleusercontent.com}"
  OAUTH_SECRET="${GOOGLE_OAUTH_CLIENT_SECRET:-YOUR_GOOGLE_OAUTH_CLIENT_SECRET}"
  if [ -t 0 ]; then
    read -r -p "Google OAuth Client ID (press Enter to configure later): " INPUT_OAUTH_ID
    if [ -n "${INPUT_OAUTH_ID:-}" ]; then
      OAUTH_ID="$INPUT_OAUTH_ID"
      read -r -s -p "Google OAuth Client Secret: " INPUT_OAUTH_SECRET
      echo ""
      OAUTH_SECRET="${INPUT_OAUTH_SECRET:-$OAUTH_SECRET}"
    fi
  fi

  GEN_SECRET() {
    if command -v openssl >/dev/null 2>&1; then
      openssl rand -hex 32
    else
      python3 -c "import secrets; print(secrets.token_hex(32))"
    fi
  }

  MASTER_KEY=$(GEN_SECRET)
  JWT_SECRET=$(GEN_SECRET)
  PG_PASS=$(GEN_SECRET | cut -c1-32)
  REDIS_PASS=$(GEN_SECRET | cut -c1-32)

  umask 077
  cat > .env <<EOF
DRIVEBANK_ENV=${MODE}
DRIVEBANK_APP_NAME="DriveBank"
DRIVEBANK_VERSION=3.0.0
DRIVEBANK_DOMAIN=${DOMAIN}
DRIVEBANK_PUBLIC_URL=${PUBLIC_URL}
DRIVEBANK_API_URL=${PUBLIC_URL}/api/v1
DRIVEBANK_MCP_URL=${PUBLIC_URL}/mcp

DRIVEBANK_MASTER_KEY=${MASTER_KEY}
DRIVEBANK_JWT_SECRET=${JWT_SECRET}
DRIVEBANK_SESSION_COOKIE_SECURE=${COOKIE_SECURE}
DRIVEBANK_CORS_ORIGINS=${PUBLIC_URL},http://localhost:3000,http://localhost:8000,app://drivebank

POSTGRES_USER=drivebank
POSTGRES_PASSWORD=${PG_PASS}
POSTGRES_DB=drivebank
DATABASE_URL=postgresql+asyncpg://drivebank:${PG_PASS}@drivebank-postgres:5432/drivebank
REDIS_PASSWORD=${REDIS_PASS}
REDIS_URL=redis://:${REDIS_PASS}@drivebank-redis:6379/0

GOOGLE_OAUTH_CLIENT_ID=${OAUTH_ID}
GOOGLE_OAUTH_CLIENT_SECRET=${OAUTH_SECRET}
GOOGLE_OAUTH_REDIRECT_URI=${PUBLIC_URL}/api/v1/google-accounts/oauth/callback
GOOGLE_OAUTH_PUBLISHING_STATUS=testing

DRIVEBANK_STAGING_DIR=/var/lib/drivebank/staging
DRIVEBANK_CACHE_DIR=/var/lib/drivebank/cache
DRIVEBANK_RELEASES_DIR=/var/lib/drivebank/releases
DRIVEBANK_MAX_LOCAL_CACHE_BYTES=10737418240
DRIVEBANK_UPLOAD_CHUNK_BYTES=8388608
DRIVEBANK_RESERVATION_TTL_SECONDS=7200
DRIVEBANK_DEFAULT_ALLOCATION_POLICY=max_available
DRIVEBANK_TRANSFER_HISTORY_RETENTION_DAYS=30
DRIVEBANK_MUSE_ACTIVITY_RETENTION_DAYS=30
EOF
  chmod 600 .env
  echo -e "${GREEN}  • Generated secure .env (chmod 0600) with fresh AES-256-GCM master key and DB credentials.${RESET}"
fi

# 3. Build and start services
echo -e "\n${BOLD}[3/5] Building & starting DriveBank V3 containers...${RESET}"
ENV_MODE=$(grep -E '^DRIVEBANK_ENV=' .env | cut -d= -f2 || echo "production")
if [ "$ENV_MODE" = "local" ] || [ "$ENV_MODE" = "development" ]; then
  docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
  HEALTH_URL="http://127.0.0.1:8000/api/v1/version"
  WEB_URL="http://localhost:3000"
else
  docker compose -f docker-compose.yml up -d --build
  HEALTH_URL="http://127.0.0.1:80/api/v1/version"
  WEB_URL=$(grep -E '^DRIVEBANK_PUBLIC_URL=' .env | cut -d= -f2 || echo "https://localhost")
fi

# 4. Run database migrations explicitly (idempotent)
echo -e "\n${BOLD}[4/5] Verifying PostgreSQL schema migrations...${RESET}"
docker compose exec -T drivebank-api alembic upgrade head

# 5. Health check
echo -e "\n${BOLD}[5/5] Verifying API health...${RESET}"
for i in $(seq 1 20); do
  if docker compose exec -T drivebank-api python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/api/v1/version').read().decode())" >/dev/null 2>&1; then
    echo -e "${GREEN}  • DriveBank V3 API is healthy and ready!${RESET}"
    break
  fi
  sleep 2
done

echo -e "\n${GREEN}${BOLD}DriveBank V3.0.0 is running!${RESET}"
echo -e "  • Web Workspace & Onboarding Wizard : ${BOLD}${WEB_URL}${RESET}"
echo -e "  • Google OAuth Redirect URI         : $(grep -E '^GOOGLE_OAUTH_REDIRECT_URI=' .env | cut -d= -f2)"
echo -e "  • Backup command                    : ./scripts/backup.sh"
echo -e "  • Documentation                     : docs/self-hosting.md"
