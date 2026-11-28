"""DriveBank V3 Liquid Glass Platform Migration:
- Explicit destination_type (PHYSICAL_PROVIDER_FOLDER vs VIRTUAL_POOLED_FOLDER), capabilities, shortcuts & starred flags
- Granular connector_folder_grants table for agent/Muse existing Google Drive folder sharing
- Non-destructive presentation history visibility (history_cleared_at / activity_cleared_at) preserving idempotency & hash-chained audit logs
- Instantaneous speed & stall reason telemetry columns

Revision ID: 0004_v3_liquid_glass_platform
Revises: 0003_clean_dirs_drive_access
Create Date: 2026-11-28 10:25:00
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0004_v3_liquid_glass_platform"
down_revision = "0003_clean_dirs_drive_access"
branch_labels = None
depends_on = None


def _has_table(insp, table_name: str) -> bool:
    return table_name in insp.get_table_names()


def _has_column(insp, table_name: str, col_name: str) -> bool:
    return any(c["name"] == col_name for c in insp.get_columns(table_name))


def _has_index(insp, table_name: str, idx_name: str) -> bool:
    return any(i["name"] == idx_name for i in insp.get_indexes(table_name))


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    vf_folder_cols = [
        ("destination_type", sa.Column("destination_type", sa.String(32), server_default="VIRTUAL_POOLED_FOLDER", nullable=False)),
        ("shortcut_target_id", sa.Column("shortcut_target_id", sa.String(255), nullable=True)),
        ("shared_drive_id", sa.Column("shared_drive_id", sa.String(255), nullable=True)),
        ("capabilities_json", sa.Column("capabilities_json", sa.JSON(), nullable=True)),
        ("is_shared_with_me", sa.Column("is_shared_with_me", sa.Boolean(), server_default=sa.text("false"), nullable=False)),
        ("is_starred", sa.Column("is_starred", sa.Boolean(), server_default=sa.text("false"), nullable=False)),
    ]
    for cname, col in vf_folder_cols:
        if not _has_column(insp, "virtual_folders", cname):
            op.add_column("virtual_folders", col)

    bind.execute(sa.text("UPDATE virtual_folders SET capabilities_json = '{}' WHERE capabilities_json IS NULL"))
    bind.execute(
        sa.text(
            "UPDATE virtual_folders "
            "SET destination_type = 'PHYSICAL_PROVIDER_FOLDER' "
            "WHERE google_account_id IS NOT NULL AND provider_folder_id IS NOT NULL"
        )
    )

    vf_file_cols = [
        ("thumbnail_link", sa.Column("thumbnail_link", sa.String(1024), nullable=True)),
        ("is_starred", sa.Column("is_starred", sa.Boolean(), server_default=sa.text("false"), nullable=False)),
        ("last_opened_at", sa.Column("last_opened_at", sa.DateTime(timezone=True), nullable=True)),
    ]
    for cname, col in vf_file_cols:
        if not _has_column(insp, "virtual_files", cname):
            op.add_column("virtual_files", col)

    tj_cols = [
        ("instant_speed_bps", sa.Column("instant_speed_bps", sa.BigInteger(), server_default="0", nullable=False)),
        ("stall_reason", sa.Column("stall_reason", sa.Text(), nullable=True)),
        ("history_cleared_at", sa.Column("history_cleared_at", sa.DateTime(timezone=True), nullable=True)),
        ("muse_activity_cleared_at", sa.Column("muse_activity_cleared_at", sa.DateTime(timezone=True), nullable=True)),
    ]
    for cname, col in tj_cols:
        if not _has_column(insp, "transfer_jobs", cname):
            op.add_column("transfer_jobs", col)

    if not _has_column(insp, "audit_events", "activity_cleared_at"):
        op.add_column("audit_events", sa.Column("activity_cleared_at", sa.DateTime(timezone=True), nullable=True))

    insp = sa.inspect(bind)
    if not _has_table(insp, "connector_folder_grants"):
        op.create_table(
            "connector_folder_grants",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("connector_id", sa.String(36), sa.ForeignKey("connectors.id", ondelete="CASCADE"), nullable=False),
            sa.Column("folder_id", sa.String(36), sa.ForeignKey("virtual_folders.id", ondelete="CASCADE"), nullable=False),
            sa.Column("can_read", sa.Boolean(), server_default=sa.text("true"), nullable=False),
            sa.Column("can_upload", sa.Boolean(), server_default=sa.text("false"), nullable=False),
            sa.Column("can_create_subfolders", sa.Boolean(), server_default=sa.text("false"), nullable=False),
            sa.Column("can_rename", sa.Boolean(), server_default=sa.text("false"), nullable=False),
            sa.Column("can_move", sa.Boolean(), server_default=sa.text("false"), nullable=False),
            sa.Column("can_trash", sa.Boolean(), server_default=sa.text("false"), nullable=False),
            sa.Column("can_restore", sa.Boolean(), server_default=sa.text("false"), nullable=False),
            sa.Column("recursive", sa.Boolean(), server_default=sa.text("false"), nullable=False),
            sa.Column("granted_by_user_id", sa.String(36), nullable=True),
            sa.Column("granted_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("last_activity_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
            sa.UniqueConstraint("connector_id", "folder_id", name="uq_connector_folder_grant"),
        )

    insp = sa.inspect(bind)
    idx_specs = [
        ("virtual_folders", "ix_virtual_folders_dest_type", ["destination_type"]),
        ("virtual_folders", "ix_virtual_folders_starred", ["is_starred"]),
        ("virtual_files", "ix_virtual_files_starred", ["is_starred"]),
        ("transfer_jobs", "ix_transfer_jobs_history_cleared", ["history_cleared_at"]),
        ("transfer_jobs", "ix_transfer_jobs_muse_cleared", ["muse_activity_cleared_at"]),
        ("audit_events", "ix_audit_events_activity_cleared", ["activity_cleared_at"]),
        ("connector_folder_grants", "ix_conn_folder_grant_conn", ["connector_id"]),
        ("connector_folder_grants", "ix_conn_folder_grant_folder", ["folder_id", "revoked_at"]),
    ]
    for tbl, iname, cols in idx_specs:
        if not _has_index(insp, tbl, iname):
            op.create_index(iname, tbl, cols)


def downgrade() -> None:
    pass
