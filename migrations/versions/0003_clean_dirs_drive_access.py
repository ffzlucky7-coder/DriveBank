"""Clean unused default empty folders & add Muse cross-drive/workspace access columns.

Revision ID: 0003_clean_dirs_drive_access
Revises: 0002_v2_turbo_telemetry
Create Date: 2026-11-27 17:10:00
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0003_clean_dirs_drive_access"
down_revision = "0002_v2_turbo_telemetry"
branch_labels = None
depends_on = None


def _has_column(insp, table_name: str, col_name: str) -> bool:
    return any(c["name"] == col_name for c in insp.get_columns(table_name))


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    if not _has_column(insp, "connectors", "allow_all_drives"):
        op.add_column(
            "connectors",
            sa.Column("allow_all_drives", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        )
    if not _has_column(insp, "connectors", "allow_cross_workspace"):
        op.add_column(
            "connectors",
            sa.Column("allow_cross_workspace", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        )
    if not _has_column(insp, "connectors", "allowed_account_ids_json"):
        op.add_column(
            "connectors",
            sa.Column("allowed_account_ids_json", sa.JSON(), nullable=True),
        )
        bind.execute(sa.text("UPDATE connectors SET allowed_account_ids_json = '[]' WHERE allowed_account_ids_json IS NULL"))

    # 1. Permanently remove unused empty pre-created root folders on Z:\ (/DriveBank/<name>)
    bind.execute(
        sa.text(
            "DELETE FROM virtual_folders "
            "WHERE virtual_path IN ("
            "  '/DriveBank/Audio Library',"
            "  '/DriveBank/Backups',"
            "  '/DriveBank/Exports',"
            "  '/DriveBank/Image Library',"
            "  '/DriveBank/Raw Footage',"
            "  '/DriveBank/Recycle Bin',"
            "  '/DriveBank/Shared Assets',"
            "  '/DriveBank/Video Renders'"
            ") "
            "AND NOT EXISTS (SELECT 1 FROM virtual_files vf WHERE vf.folder_id = virtual_folders.id) "
            "AND NOT EXISTS (SELECT 1 FROM virtual_folders ch WHERE ch.parent_id = virtual_folders.id) "
            "AND NOT EXISTS (SELECT 1 FROM upload_sessions us WHERE us.folder_id = virtual_folders.id AND us.status IN ('open', 'uploading'))"
        )
    )

    # 2. Permanently remove unused empty auto-created standard subfolders inside Muse projects
    bind.execute(
        sa.text(
            "DELETE FROM virtual_folders "
            "WHERE namespace = 'projects' "
            "AND project_id IS NOT NULL "
            "AND name IN ('source', 'assets', 'images', 'audio', 'footage', 'renders', 'exports', 'checkpoints') "
            "AND NOT EXISTS (SELECT 1 FROM virtual_files vf WHERE vf.folder_id = virtual_folders.id) "
            "AND NOT EXISTS (SELECT 1 FROM virtual_folders ch WHERE ch.parent_id = virtual_folders.id) "
            "AND NOT EXISTS (SELECT 1 FROM upload_sessions us WHERE us.folder_id = virtual_folders.id AND us.status IN ('open', 'uploading'))"
        )
    )


def downgrade() -> None:
    pass
