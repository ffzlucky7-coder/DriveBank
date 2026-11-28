#!/usr/bin/env bash
# ==============================================================================
# DriveBank V3 — PostgreSQL Restore Utility
# Usage: ./scripts/restore.sh ./backups/drivebank_db_YYYYMMDDTHHMMSSZ.sql.gz
# ==============================================================================
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <path-to-backup.sql.gz>"
  exit 1
fi

BACKUP_FILE="$1"
if [ ! -f "$BACKUP_FILE" ]; then
  echo "Error: Backup file not found: $BACKUP_FILE"
  exit 1
fi

gzip -t "$BACKUP_FILE"

if [ "${DRIVEBANK_CONFIRM_RESTORE:-}" != "yes" ]; then
  read -r -p "Restore database from '$BACKUP_FILE'? Existing database rows will be replaced [y/N]: " CONFIRM
  if [[ ! "${CONFIRM:-N}" =~ ^[Yy]$ ]]; then
    echo "Restore canceled."
    exit 0
  fi
fi

PG_USER=$(grep -E '^POSTGRES_USER=' .env 2>/dev/null | cut -d= -f2 || echo "drivebank")
PG_DB=$(grep -E '^POSTGRES_DB=' .env 2>/dev/null | cut -d= -f2 || echo "drivebank")

gunzip -c "$BACKUP_FILE" | docker compose exec -T drivebank-postgres psql -v ON_ERROR_STOP=1 -U "${PG_USER:-drivebank}" -d "${PG_DB:-drivebank}"
docker compose exec -T drivebank-api alembic upgrade head

echo "Database successfully restored from $BACKUP_FILE and migrated to head."
