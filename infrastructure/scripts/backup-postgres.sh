#!/usr/bin/env bash
set -euo pipefail
# Encrypted daily PostgreSQL metadata backup (note: backs up VFS metadata & encrypted credentials, NOT multi-TB provider file bytes)
TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
BACKUP_DIR="/var/backups/drivebank"
mkdir -p "${BACKUP_DIR}"
docker exec drivebank-postgres pg_dump -U "${POSTGRES_USER:-drivebank}" -Fc "${POSTGRES_DB:-drivebank}" \
  | openssl enc -aes-256-cbc -pbkdf2 -pass env:DRIVEBANK_MASTER_KEY \
  > "${BACKUP_DIR}/drivebank_meta_${TIMESTAMP}.dump.enc"
find "${BACKUP_DIR}" -name "drivebank_meta_*.dump.enc" -mtime +14 -delete
echo "Encrypted metadata backup written: ${BACKUP_DIR}/drivebank_meta_${TIMESTAMP}.dump.enc"
