"""DriveBank V2 Turbo Engine & Telemetry Schema Migration + Orphan Reconciliation.

Revision ID: 0002_v2_turbo_telemetry
Revises: 0001_initial_drivebank_schema
Create Date: 2026-11-26 19:10:00
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0002_v2_turbo_telemetry"
down_revision = "0001_initial_drivebank_schema"
branch_labels = None
depends_on = None


def _has_column(insp, table_name: str, col_name: str) -> bool:
    return any(c["name"] == col_name for c in insp.get_columns(table_name))


def _has_index(insp, table_name: str, idx_name: str) -> bool:
    return any(i["name"] == idx_name for i in insp.get_indexes(table_name))


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    tj_cols = [
        ("client_request_id", sa.Column("client_request_id", sa.String(128), nullable=True)),
        ("logical_fingerprint", sa.Column("logical_fingerprint", sa.String(128), nullable=True)),
        ("phase", sa.Column("phase", sa.String(48), server_default="queued", nullable=False)),
        ("client_bytes_sent", sa.Column("client_bytes_sent", sa.BigInteger(), server_default="0", nullable=False)),
        ("received_bytes", sa.Column("received_bytes", sa.BigInteger(), server_default="0", nullable=False)),
        ("provider_confirmed_bytes", sa.Column("provider_confirmed_bytes", sa.BigInteger(), server_default="0", nullable=False)),
        ("downloaded_bytes", sa.Column("downloaded_bytes", sa.BigInteger(), server_default="0", nullable=False)),
        ("average_speed_bps", sa.Column("average_speed_bps", sa.BigInteger(), server_default="0", nullable=False)),
        ("structured_error_json", sa.Column("structured_error_json", sa.JSON(), nullable=True)),
        ("last_heartbeat_at", sa.Column("last_heartbeat_at", sa.DateTime(timezone=True), nullable=True)),
        ("last_progress_at", sa.Column("last_progress_at", sa.DateTime(timezone=True), nullable=True)),
    ]
    for cname, col in tj_cols:
        if not _has_column(insp, "transfer_jobs", cname):
            op.add_column("transfer_jobs", col)

    us_cols = [
        ("provider_confirmed_bytes", sa.Column("provider_confirmed_bytes", sa.BigInteger(), server_default="0", nullable=False)),
        ("last_chunk_at", sa.Column("last_chunk_at", sa.DateTime(timezone=True), nullable=True)),
    ]
    for cname, col in us_cols:
        if not _has_column(insp, "upload_sessions", cname):
            op.add_column("upload_sessions", col)

    insp = sa.inspect(bind)
    idx_specs = [
        ("transfer_jobs", "ix_transfer_jobs_client_request_id", ["client_request_id"]),
        ("transfer_jobs", "ix_transfer_jobs_ws_status_updated", ["workspace_slug", "status", "updated_at"]),
        ("transfer_jobs", "ix_transfer_jobs_conn_created", ["requested_by_connector_id", "created_at"]),
        ("transfer_jobs", "ix_transfer_jobs_logical_fp_status", ["logical_fingerprint", "status"]),
        ("transfer_jobs", "ix_transfer_jobs_dest_folder", ["destination_folder_id"]),
    ]
    for tbl, iname, cols in idx_specs:
        if not _has_index(insp, tbl, iname):
            op.create_index(iname, tbl, cols)

    # Backfill completed V1 jobs so received_bytes & provider_confirmed_bytes reflect total_bytes
    bind.execute(
        sa.text(
            "UPDATE transfer_jobs "
            "SET phase = status, received_bytes = transferred_bytes, provider_confirmed_bytes = transferred_bytes, average_speed_bps = speed_bps "
            "WHERE status = 'completed' AND received_bytes = 0"
        )
    )

    # Reconcile pre-V2 orphaned upload sessions that failed with container-local /app/.drivebank_data paths
    bind.execute(
        sa.text(
            "UPDATE storage_reservations "
            "SET status = 'released', released_at = CURRENT_TIMESTAMP "
            "WHERE status = 'active' AND upload_session_id IN ("
            "  SELECT id FROM upload_sessions WHERE status = 'open' AND received_bytes = 0 AND temp_staging_path LIKE '/app/.drivebank_data/%'"
            ")"
        )
    )
    bind.execute(
        sa.text(
            "UPDATE upload_sessions "
            "SET status = 'aborted', single_use_token_hash = NULL "
            "WHERE status = 'open' AND received_bytes = 0 AND temp_staging_path LIKE '/app/.drivebank_data/%'"
        )
    )
    bind.execute(
        sa.text(
            "UPDATE transfer_jobs "
            "SET status = 'failed', phase = 'failed', "
            "failure_reason = 'Reconciled pre-V2 orphaned session (superseded by verified completed upload); reservation released.' "
            "WHERE status = 'active' AND transferred_bytes = 0 AND id IN ("
            "  SELECT transfer_job_id FROM upload_sessions WHERE status = 'aborted'"
            ")"
        )
    )

    # Restore any muse_generated / user_uploaded file whose folder_id was overwritten by V1 indexer back to its UploadSession folder_id
    bind.execute(
        sa.text(
            "UPDATE virtual_files "
            "SET folder_id = ("
            "  SELECT us.folder_id FROM transfer_jobs tj "
            "  JOIN upload_sessions us ON us.transfer_job_id = tj.id "
            "  WHERE tj.virtual_file_id = virtual_files.id LIMIT 1"
            ") "
            "WHERE ownership IN ('muse_generated', 'user_uploaded') "
            "AND EXISTS ("
            "  SELECT 1 FROM transfer_jobs tj "
            "  JOIN upload_sessions us ON us.transfer_job_id = tj.id "
            "  WHERE tj.virtual_file_id = virtual_files.id AND us.folder_id != virtual_files.folder_id"
            ")"
        )
    )


def downgrade() -> None:
    pass
