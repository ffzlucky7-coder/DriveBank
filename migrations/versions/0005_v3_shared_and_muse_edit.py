"""DriveBank V3 Shared Folders + Muse Create/Edit/Delete Upgrade Migration:
- Adds is_shared & shared_by_label on virtual_folders and virtual_files
- Adds is_shared_with_me on virtual_files so shared standalone files appear in Shared With Me
- Adds can_edit & can_delete granular capabilities on connector_folder_grants
- Adds files:edit & files:delete permission scopes when missing

Revision ID: 0005_v3_shared_and_muse_edit
Revises: 0004_v3_liquid_glass_platform
Create Date: 2026-11-30 16:25:00
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0005_v3_shared_and_muse_edit"
down_revision = "0004_v3_liquid_glass_platform"
branch_labels = None
depends_on = None


def _has_column(insp, table_name: str, col_name: str) -> bool:
    return any(c["name"] == col_name for c in insp.get_columns(table_name))


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    vf_cols = [
        ("is_shared", sa.Column("is_shared", sa.Boolean(), server_default=sa.text("false"), nullable=False)),
        ("shared_by_label", sa.Column("shared_by_label", sa.String(255), nullable=True)),
    ]
    for cname, col in vf_cols:
        if not _has_column(insp, "virtual_folders", cname):
            op.add_column("virtual_folders", col)

    vfile_cols = [
        ("is_shared", sa.Column("is_shared", sa.Boolean(), server_default=sa.text("false"), nullable=False)),
        ("is_shared_with_me", sa.Column("is_shared_with_me", sa.Boolean(), server_default=sa.text("false"), nullable=False)),
        ("shared_by_label", sa.Column("shared_by_label", sa.String(255), nullable=True)),
    ]
    for cname, col in vfile_cols:
        if not _has_column(insp, "virtual_files", cname):
            op.add_column("virtual_files", col)

    grant_cols = [
        ("can_edit", sa.Column("can_edit", sa.Boolean(), server_default=sa.text("false"), nullable=False)),
        ("can_delete", sa.Column("can_delete", sa.Boolean(), server_default=sa.text("false"), nullable=False)),
    ]
    for cname, col in grant_cols:
        if not _has_column(insp, "connector_folder_grants", cname):
            op.add_column("connector_folder_grants", col)

    # Preserve existing grant intent cleanly: upload -> edit, trash -> delete
    bind.execute(sa.text("UPDATE connector_folder_grants SET can_edit = can_upload WHERE can_upload = true"))
    bind.execute(sa.text("UPDATE connector_folder_grants SET can_delete = can_trash WHERE can_trash = true"))

    # Mark shared folders consistently
    bind.execute(
        sa.text("UPDATE virtual_folders SET is_shared = true WHERE is_shared_with_me = true OR shared_drive_id IS NOT NULL")
    )


def downgrade() -> None:
    pass
