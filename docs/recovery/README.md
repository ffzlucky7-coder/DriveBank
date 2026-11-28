# Disaster Recovery & Backup Verification Guide

## 1. Metadata Backup vs. Provider File-Content Backup

- **Important Distinction**: `infrastructure/scripts/backup-postgres.sh` creates AES-256 encrypted PostgreSQL dumps containing virtual filesystem hierarchies, file mappings, project manifests, audit chains, and envelope-encrypted OAuth credentials. It backs up **platform metadata**, NOT the 50–150 TB of underlying media bytes stored inside Google Drive accounts.
- For critical Muse project media bytes, enable **Secondary Account Replication** (`replication_enabled = true`) on the project so DriveBank maintains SHA-256 verified copies across two independent Google Drive accounts.

## 2. Restoring Encrypted PostgreSQL Metadata Backup

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:DRIVEBANK_MASTER_KEY \
  -in /var/backups/drivebank/drivebank_meta_<TIMESTAMP>.dump.enc \
  | docker exec -i drivebank-postgres pg_restore -U drivebank -d drivebank --clean --if-exists
```

## 3. Account Revocation / Outage Recovery

- If a Google Drive account's token is revoked or rate-limited, DriveBank preserves all indexed metadata, marks primary un-replicated files `inaccessible`, seamlessly serves replicated files from their verified secondary account, routes new uploads to remaining healthy accounts, and allows one-click **Reauthorize** in `Google Accounts`.
