"""Initial DriveBank Ultimate production schema (all 24 core tables + RBAC joins).

Revision ID: 0001_initial_drivebank_schema
Revises:
Create Date: 2026-11-26 14:25:00
"""
from __future__ import annotations

from alembic import op
from drivebank_api.core.database import Base
import drivebank_api.models  # noqa: F401

revision = "0001_initial_drivebank_schema"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    Base.metadata.create_all(bind=bind)


def downgrade() -> None:
    bind = op.get_bind()
    Base.metadata.drop_all(bind=bind)
