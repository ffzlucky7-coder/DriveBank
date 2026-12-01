"""DriveBank TrashRecord FK Cascade Hardening:
- Switch trash_records FK actions (virtual_file_id, virtual_folder_id, project_id) from CASCADE to SET NULL
  so permanent deletion preserves TrashRecord audit rows cleanly without PostgreSQL StaleDataError races.

Revision ID: 0007_trash_record_set_null
Revises: 0006_v3_hyperdisk_x
Create Date: 2026-12-01 11:15:00
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0007_trash_record_set_null"
down_revision = "0006_v3_hyperdisk_x"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return

    insp = sa.inspect(bind)
    if not insp.has_table("trash_records"):
        return

    fk_targets = {
        "virtual_file_id": ("virtual_files", "id"),
        "virtual_folder_id": ("virtual_folders", "id"),
        "project_id": ("projects", "id"),
    }
    for fk in insp.get_foreign_keys("trash_records"):
        cols = fk.get("constrained_columns") or []
        name = fk.get("name")
        if len(cols) == 1 and cols[0] in fk_targets and name:
            ref_table, ref_col = fk_targets[cols[0]]
            op.drop_constraint(name, "trash_records", type_="foreignkey")
            op.create_foreign_key(
                name,
                "trash_records",
                ref_table,
                [cols[0]],
                [ref_col],
                ondelete="SET NULL",
            )


def downgrade() -> None:
    pass
