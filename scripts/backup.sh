#!/usr/bin/env bash
# ==============================================================================
# DriveBank V3 — Verified PostgreSQL Backup Utility
# Creates a gzip-verified SQL dump with 0600 permissions.
# ==============================================================================
set -euo pipefail

BACKUP_DIR="${DRIVEBANK_BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

STAMP=$(date -u +"%Y%m%dT%H%M%SZ")
OUT_FILE="${BACKUP_DIR}/drivebank_db_${STAMP}.sql.gz"

PG_USER=$(grep -E '^POSTGRES_USER=' .env 2>/dev/null | cut -d= -f2 || echo "drivebank")
PG_DB=$(grep -E '^POSTGRES_DB=' .env 2>/dev/null | cut -d= -f2 || echo "drivebank")

umask 077
docker compose exec -T drivebank-postgres pg_dump -U "${PG_USER:-drivebank}" -d "${PG_DB:-drivebank}" --clean --if-exists | gzip -9 > "$OUT_FILE"
gzip -t "$OUT_FILE"
chmod 600 "$OUT_FILE"

echo "Verified backup written to: $OUT_FILE ($(du -h "$OUT_FILE" | awk '{print $1}'))"
echo "Reminder: Keep a separate secure backup of your .env DRIVEBANK_MASTER_KEY so encrypted OAuth tokens remain recoverable."
