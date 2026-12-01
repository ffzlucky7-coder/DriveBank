"""DriveBank HyperDisk X Migration:
- Adds hyperdisk_credentials for scoped zero-repeated-login workstation mounts
- Adds hyperdisk_app_profiles for verified HyperInstall manifests and compatibility metadata

Revision ID: 0006_v3_hyperdisk_x
Revises: 0005_v3_shared_and_muse_edit
Create Date: 2026-12-01 09:25:00
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0006_v3_hyperdisk_x"
down_revision = "0005_v3_shared_and_muse_edit"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    if not insp.has_table("hyperdisk_credentials"):
        op.create_table(
            "hyperdisk_credentials",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("name", sa.String(255), nullable=False),
            sa.Column("device_id", sa.String(128), nullable=False),
            sa.Column("device_name", sa.String(255), nullable=False, server_default="Windows Workstation"),
            sa.Column("credential_prefix", sa.String(32), nullable=False, unique=True),
            sa.Column("secret_hash", sa.String(128), nullable=False),
            sa.Column(
                "authorized_folder_id",
                sa.String(36),
                sa.ForeignKey("virtual_folders.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("authorized_virtual_path", sa.String(2048), nullable=False, server_default="/DriveBank/HyperDisk"),
            sa.Column("allow_write", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("mount_drive_letter", sa.String(8), nullable=False, server_default="H:"),
            sa.Column("status", sa.String(32), nullable=False, server_default="active"),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_ip", sa.String(64), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_hd_cred_user", "hyperdisk_credentials", ["user_id"])
        op.create_index("ix_hd_cred_device", "hyperdisk_credentials", ["device_id"])
        op.create_index("ix_hd_cred_prefix", "hyperdisk_credentials", ["credential_prefix"], unique=True)
        op.create_index("ix_hd_cred_status_user", "hyperdisk_credentials", ["status", "user_id"])

    if not insp.has_table("hyperdisk_app_profiles"):
        op.create_table(
            "hyperdisk_app_profiles",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("app_key", sa.String(128), nullable=False, unique=True),
            sa.Column("name", sa.String(255), nullable=False),
            sa.Column("virtual_path", sa.String(2048), nullable=False),
            sa.Column("executable_rel_path", sa.String(1024), nullable=True),
            sa.Column("execution_mode", sa.String(32), nullable=False, server_default="hybrid_optimized"),
            sa.Column("compatibility_level", sa.String(64), nullable=False, server_default="experimental"),
            sa.Column("logical_bytes", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("install_status", sa.String(32), nullable=False, server_default="installed"),
            sa.Column("manifest_json", sa.JSON(), nullable=False),
            sa.Column("manifest_sha256", sa.String(64), nullable=True),
            sa.Column("created_by_user_id", sa.String(36), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_hd_app_key", "hyperdisk_app_profiles", ["app_key"], unique=True)


def downgrade() -> None:
    op.drop_table("hyperdisk_app_profiles")
    op.drop_table("hyperdisk_credentials")
