from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Table,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from drivebank_api.core.database import Base

DESTINATION_PHYSICAL_PROVIDER_FOLDER = "PHYSICAL_PROVIDER_FOLDER"
DESTINATION_VIRTUAL_POOLED_FOLDER = "VIRTUAL_POOLED_FOLDER"


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    return datetime.now(timezone.utc)


user_roles = Table(
    "user_roles",
    Base.metadata,
    Column("user_id", String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Column("role_id", String(36), ForeignKey("roles.id", ondelete="CASCADE"), primary_key=True),
)

role_permissions = Table(
    "role_permissions",
    Base.metadata,
    Column("role_id", String(36), ForeignKey("roles.id", ondelete="CASCADE"), primary_key=True),
    Column("permission_id", String(36), ForeignKey("permissions.id", ondelete="CASCADE"), primary_key=True),
)


# 1. users
class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(512), nullable=False)
    full_name: Mapped[str] = mapped_column(String(255), default="Administrator")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_superadmin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    totp_secret_enc: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    failed_login_attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    locked_until: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)

    roles: Mapped[list["Role"]] = relationship("Role", secondary=user_roles, lazy="selectin")


# 2. roles
class Role(Base):
    __tablename__ = "roles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    description: Mapped[str] = mapped_column(String(255), default="")
    is_system: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)

    permissions: Mapped[list["Permission"]] = relationship("Permission", secondary=role_permissions, lazy="selectin")


# 3. permissions
class Permission(Base):
    __tablename__ = "permissions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scope: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    description: Mapped[str] = mapped_column(String(255), default="")


# 4. sessions
class SessionRecord(Base):
    __tablename__ = "sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    csrf_token: Mapped[str] = mapped_column(String(128), nullable=False)
    ip_address: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    device_name: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, nullable=False)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


# 5. google_accounts
class GoogleAccount(Base):
    __tablename__ = "google_accounts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    google_sub: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    avatar_url: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    provider_kind: Mapped[str] = mapped_column(String(32), default="google", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="healthy", index=True, nullable=False)
    oauth_status: Mapped[str] = mapped_column(String(64), default="authorized", nullable=False)
    access_mode: Mapped[str] = mapped_column(String(32), default="read_only", nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, index=True, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    reserve_bytes: Mapped[int] = mapped_column(BigInteger, default=1073741824, nullable=False)
    dedicated_workspace: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    file_type_affinity: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    shared_pool_fingerprint: Mapped[Optional[str]] = mapped_column(String(128), index=True, nullable=True)
    rate_limited_until: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_sync_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_health_check_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)

    credential: Mapped[Optional["EncryptedCredential"]] = relationship(
        "EncryptedCredential", back_populates="account", uselist=False, cascade="all, delete-orphan", lazy="selectin"
    )
    quota: Mapped[Optional["StorageQuota"]] = relationship(
        "StorageQuota", back_populates="account", uselist=False, cascade="all, delete-orphan", lazy="selectin"
    )
    sync_cursor: Mapped[Optional["SyncCursor"]] = relationship(
        "SyncCursor", back_populates="account", uselist=False, cascade="all, delete-orphan", lazy="selectin"
    )


# 6. encrypted_credentials
class EncryptedCredential(Base):
    __tablename__ = "encrypted_credentials"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    google_account_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    key_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    encrypted_refresh_token: Mapped[str] = mapped_column(Text, nullable=False)
    encrypted_access_token: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    token_expiry: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    scopes_json: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    publishing_mode: Mapped[str] = mapped_column(String(32), default="testing", nullable=False)
    refresh_lock_owner: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    refresh_lock_until: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    rotated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)

    account: Mapped["GoogleAccount"] = relationship("GoogleAccount", back_populates="credential")


# 7. storage_quotas
class StorageQuota(Base):
    __tablename__ = "storage_quotas"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    google_account_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    quota_known: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    limit_bytes: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    usage_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    usage_in_drive_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    usage_in_trash_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    max_upload_size_bytes: Mapped[int] = mapped_column(BigInteger, default=5497558138880, nullable=False)
    verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)

    account: Mapped["GoogleAccount"] = relationship("GoogleAccount", back_populates="quota")


# 8. storage_reservations
class StorageReservation(Base):
    __tablename__ = "storage_reservations"
    __table_args__ = (
        Index("ix_storage_reservations_acct_status", "google_account_id", "status"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    google_account_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="CASCADE"), nullable=False
    )
    connector_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("connectors.id", ondelete="SET NULL"), nullable=True
    )
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    upload_session_id: Mapped[Optional[str]] = mapped_column(String(36), index=True, nullable=True)
    reserved_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", index=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    released_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


# 9. virtual_folders
class VirtualFolder(Base):
    __tablename__ = "virtual_folders"
    __table_args__ = (
        Index("ix_virtual_folders_parent_trashed", "parent_id", "is_trashed"),
        Index("ix_virtual_folders_vpath", "virtual_path"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    parent_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("virtual_folders.id", ondelete="CASCADE"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    virtual_path: Mapped[str] = mapped_column(String(2048), nullable=False)
    namespace: Mapped[str] = mapped_column(String(32), default="workspace", index=True, nullable=False)
    destination_type: Mapped[str] = mapped_column(
        String(32), default=DESTINATION_VIRTUAL_POOLED_FOLDER, index=True, nullable=False
    )
    workspace_slug: Mapped[Optional[str]] = mapped_column(String(128), index=True, nullable=True)
    project_id: Mapped[Optional[str]] = mapped_column(String(36), index=True, nullable=True)
    google_account_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="SET NULL"), index=True, nullable=True
    )
    provider_folder_id: Mapped[Optional[str]] = mapped_column(String(255), index=True, nullable=True)
    shortcut_target_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    shared_drive_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    capabilities_json: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    is_shared: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_shared_with_me: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    shared_by_label: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    is_starred: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    is_system_root: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_trashed: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    version_lock: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    created_by_user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    created_by_connector_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)

    @property
    def is_physical_provider_folder(self) -> bool:
        return bool(
            self.destination_type == DESTINATION_PHYSICAL_PROVIDER_FOLDER
            or (self.google_account_id and self.provider_folder_id)
        )


# 10. virtual_files
class VirtualFile(Base):
    __tablename__ = "virtual_files"
    __table_args__ = (
        Index("ix_virtual_files_folder_trashed", "folder_id", "is_trashed"),
        Index("ix_virtual_files_name_search", "name"),
        Index("ix_virtual_files_project", "project_id", "is_trashed"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    folder_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("virtual_folders.id", ondelete="CASCADE"), nullable=False
    )
    project_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="SET NULL"), nullable=True
    )
    workspace_slug: Mapped[Optional[str]] = mapped_column(String(128), index=True, nullable=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(255), default="application/octet-stream", index=True, nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    sha256_checksum: Mapped[Optional[str]] = mapped_column(String(64), index=True, nullable=True)
    md5_checksum: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    thumbnail_link: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    ownership: Mapped[str] = mapped_column(String(32), default="user_uploaded", nullable=False)
    write_authorized: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    effective_capabilities_json: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    sync_status: Mapped[str] = mapped_column(String(32), default="synced", index=True, nullable=False)
    is_shared: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_shared_with_me: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    shared_by_label: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    is_starred: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    is_trashed: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    trashed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    provider_available: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_google_native: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    export_mime_types_json: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    version_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    version_lock: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    last_opened_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    modified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)
    indexed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)

    mappings: Mapped[list["ProviderFileMapping"]] = relationship(
        "ProviderFileMapping", back_populates="virtual_file", cascade="all, delete-orphan", lazy="selectin"
    )


# 11. provider_file_mappings
class ProviderFileMapping(Base):
    __tablename__ = "provider_file_mappings"
    __table_args__ = (
        UniqueConstraint("google_account_id", "provider_file_id", "virtual_file_id", name="uq_provider_mapping"),
        Index("ix_provider_mapping_acct_pfid", "google_account_id", "provider_file_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    virtual_file_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("virtual_files.id", ondelete="CASCADE"), index=True, nullable=False
    )
    google_account_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="CASCADE"), index=True, nullable=False
    )
    provider_file_id: Mapped[str] = mapped_column(String(255), nullable=False)
    provider_parent_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    storage_key: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    web_view_link: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    etag: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    shortcut_target_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    shared_drive_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)

    virtual_file: Mapped["VirtualFile"] = relationship("VirtualFile", back_populates="mappings")


# 12. file_versions
class FileVersion(Base):
    __tablename__ = "file_versions"
    __table_args__ = (
        UniqueConstraint("virtual_file_id", "version_number", name="uq_file_version_num"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    virtual_file_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("virtual_files.id", ondelete="CASCADE"), index=True, nullable=False
    )
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    provider_revision_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    storage_key: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    sha256_checksum: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_by: Mapped[str] = mapped_column(String(128), default="system", nullable=False)
    keep_forever: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


# 13. projects
class Project(Base):
    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    slug: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    workspace_slug: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    root_folder_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("virtual_folders.id", ondelete="RESTRICT"), nullable=False
    )
    preferred_account_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="SET NULL"), nullable=True
    )
    allocation_policy: Mapped[str] = mapped_column(String(64), default="project_affinity", nullable=False)
    owner_user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    owner_connector_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    replication_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", index=True, nullable=False)
    total_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    file_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)


# 14. project_manifests
class ProjectManifest(Base):
    __tablename__ = "project_manifests"
    __table_args__ = (
        UniqueConstraint("project_id", "version", name="uq_project_manifest_ver"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    owner_identity: Mapped[str] = mapped_column(String(255), nullable=False)
    manifest_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    manifest_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    created_by_connector_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("connectors.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


# 15. connectors
class Connector(Base):
    __tablename__ = "connectors"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    slug: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    integration_type: Mapped[str] = mapped_column(String(32), default="universal", nullable=False)
    workspace_slug: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    allowed_project_ids_json: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    allowed_account_ids_json: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    allow_all_drives: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    allow_cross_workspace: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    credential_prefix: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    secret_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    read_only_mode: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    max_file_size_bytes: Mapped[int] = mapped_column(BigInteger, default=53687091200, nullable=False)
    rate_limit_rpm: Mapped[int] = mapped_column(Integer, default=300, nullable=False)
    transfer_budget_bytes: Mapped[int] = mapped_column(BigInteger, default=1099511627776, nullable=False)
    bytes_transferred_total: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", index=True, nullable=False)
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    rotated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_activity_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_ip: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_by_user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)

    permissions: Mapped[list["ConnectorPermission"]] = relationship(
        "ConnectorPermission", back_populates="connector", cascade="all, delete-orphan", lazy="selectin"
    )
    folder_grants: Mapped[list["ConnectorFolderGrant"]] = relationship(
        "ConnectorFolderGrant", back_populates="connector", cascade="all, delete-orphan", lazy="selectin"
    )


# 16. connector_permissions
class ConnectorPermission(Base):
    __tablename__ = "connector_permissions"
    __table_args__ = (
        UniqueConstraint("connector_id", "permission_scope", name="uq_connector_perm"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    connector_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("connectors.id", ondelete="CASCADE"), index=True, nullable=False
    )
    permission_scope: Mapped[str] = mapped_column(String(64), nullable=False)
    granted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)

    connector: Mapped["Connector"] = relationship("Connector", back_populates="permissions")


# 16b. connector_folder_grants (Granular V3 Physical & Virtual Folder Sharing with Agents/Muse)
class ConnectorFolderGrant(Base):
    __tablename__ = "connector_folder_grants"
    __table_args__ = (
        UniqueConstraint("connector_id", "folder_id", name="uq_connector_folder_grant"),
        Index("ix_conn_folder_grant_folder", "folder_id", "revoked_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    connector_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("connectors.id", ondelete="CASCADE"), index=True, nullable=False
    )
    folder_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("virtual_folders.id", ondelete="CASCADE"), index=True, nullable=False
    )
    can_read: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    can_upload: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    can_edit: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    can_create_subfolders: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    can_rename: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    can_move: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    can_trash: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    can_delete: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    can_restore: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    recursive: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    granted_by_user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    granted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    last_activity_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    connector: Mapped["Connector"] = relationship("Connector", back_populates="folder_grants")


# 17. transfer_jobs
class TransferJob(Base):
    __tablename__ = "transfer_jobs"
    __table_args__ = (
        Index("ix_transfer_jobs_status_created", "status", "created_at"),
        Index("ix_transfer_jobs_ws_status_updated", "workspace_slug", "status", "updated_at"),
        Index("ix_transfer_jobs_conn_created", "requested_by_connector_id", "created_at"),
        Index("ix_transfer_jobs_logical_fp_status", "logical_fingerprint", "status"),
        Index("ix_transfer_jobs_dest_folder", "destination_folder_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    idempotency_key: Mapped[Optional[str]] = mapped_column(String(128), unique=True, nullable=True)
    client_request_id: Mapped[Optional[str]] = mapped_column(String(128), index=True, nullable=True)
    logical_fingerprint: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    job_type: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="queued", index=True, nullable=False)
    phase: Mapped[str] = mapped_column(String(48), default="queued", nullable=False)
    workspace_slug: Mapped[Optional[str]] = mapped_column(String(128), index=True, nullable=True)
    virtual_file_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("virtual_files.id", ondelete="SET NULL"), nullable=True
    )
    destination_folder_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    source_account_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="SET NULL"), nullable=True
    )
    target_account_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="SET NULL"), nullable=True
    )
    reservation_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("storage_reservations.id", ondelete="SET NULL"), nullable=True
    )
    requested_by_user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    requested_by_connector_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    total_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    client_bytes_sent: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    received_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    provider_confirmed_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    downloaded_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    transferred_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    instant_speed_bps: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    speed_bps: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    average_speed_bps: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    queue_duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    retry_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    max_retries: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    expected_sha256: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    verified_sha256: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    verification_status: Mapped[str] = mapped_column(String(32), default="pending", nullable=False)
    delete_source_after_verify: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    stall_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    failure_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    structured_error_json: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    history_cleared_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), index=True, nullable=True)
    muse_activity_cleared_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), index=True, nullable=True)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_heartbeat_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_progress_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    eta_seconds: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)


# 18. upload_sessions
class UploadSession(Base):
    __tablename__ = "upload_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    transfer_job_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("transfer_jobs.id", ondelete="CASCADE"), index=True, nullable=False
    )
    target_account_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="CASCADE"), nullable=False
    )
    reservation_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("storage_reservations.id", ondelete="CASCADE"), nullable=False
    )
    folder_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("virtual_folders.id", ondelete="CASCADE"), nullable=False
    )
    project_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    workspace_slug: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(255), default="application/octet-stream", nullable=False)
    total_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    received_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    provider_confirmed_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    chunk_size_bytes: Mapped[int] = mapped_column(Integer, default=16777216, nullable=False)
    expected_sha256: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    provider_resumable_uri_enc: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    temp_staging_path: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    single_use_token_hash: Mapped[Optional[str]] = mapped_column(String(128), index=True, nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="open", index=True, nullable=False)
    last_chunk_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)


# 19. sync_cursors
class SyncCursor(Base):
    __tablename__ = "sync_cursors"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    google_account_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    start_page_token: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    current_page_token: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    channel_id: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    channel_resource_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    channel_expiration: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    initial_index_completed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    indexed_files_count: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    indexed_folders_count: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    sync_state: Mapped[str] = mapped_column(String(32), default="idle", nullable=False)
    last_polled_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_reconciled_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)

    account: Mapped["GoogleAccount"] = relationship("GoogleAccount", back_populates="sync_cursor")


# 20. replication_records
class ReplicationRecord(Base):
    __tablename__ = "replication_records"
    __table_args__ = (
        UniqueConstraint("virtual_file_id", "replica_account_id", name="uq_file_replica_acct"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    virtual_file_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("virtual_files.id", ondelete="CASCADE"), index=True, nullable=False
    )
    primary_account_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="CASCADE"), nullable=False
    )
    replica_account_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("google_accounts.id", ondelete="CASCADE"), nullable=False
    )
    replica_provider_file_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    replica_storage_key: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    replica_size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    sha256_checksum: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="pending", index=True, nullable=False)
    verified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)


# 21. trash_records
class TrashRecord(Base):
    __tablename__ = "trash_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    item_type: Mapped[str] = mapped_column(String(32), nullable=False)
    virtual_file_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("virtual_files.id", ondelete="SET NULL"), index=True, nullable=True
    )
    virtual_folder_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("virtual_folders.id", ondelete="SET NULL"), index=True, nullable=True
    )
    project_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="SET NULL"), nullable=True
    )
    workspace_slug: Mapped[Optional[str]] = mapped_column(String(128), index=True, nullable=True)
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    original_parent_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    original_path: Mapped[str] = mapped_column(String(2048), nullable=False)
    trashed_by_user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    trashed_by_connector_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    reason: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    restore_deadline_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    permanently_deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    permanently_deleted_by_user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


# 22. audit_events
class AuditEvent(Base):
    __tablename__ = "audit_events"
    __table_args__ = (
        Index("ix_audit_events_created", "created_at"),
        Index("ix_audit_events_actor", "actor_type", "actor_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    event_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    severity: Mapped[str] = mapped_column(String(16), default="info", nullable=False)
    actor_type: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    actor_label: Mapped[str] = mapped_column(String(255), nullable=False)
    workspace_slug: Mapped[Optional[str]] = mapped_column(String(128), index=True, nullable=True)
    target_type: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    target_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    action: Mapped[str] = mapped_column(String(128), nullable=False)
    outcome: Mapped[str] = mapped_column(String(32), nullable=False)
    ip_address: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    details_redacted_json: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    prev_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    event_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    activity_cleared_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), index=True, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


# 23. system_settings
class SystemSetting(Base):
    __tablename__ = "system_settings"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    value_json: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    is_secret: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    updated_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)


# Ephemeral OAuth PKCE State
class OAuthFlowState(Base):
    __tablename__ = "oauth_flow_states"

    state: Mapped[str] = mapped_column(String(128), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    code_verifier_enc: Mapped[str] = mapped_column(Text, nullable=False)
    redirect_uri: Mapped[str] = mapped_column(String(1024), nullable=False)
    requested_access_mode: Mapped[str] = mapped_column(String(32), default="read_only", nullable=False)
    reauthorize_account_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, nullable=False)
    consumed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


# 24. hyperdisk_credentials (Scoped Workstation Mount Credentials — Zero Repeated Google Login)
class HyperDiskCredential(Base):
    __tablename__ = "hyperdisk_credentials"
    __table_args__ = (
        Index("ix_hd_cred_status_user", "status", "user_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    device_id: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    device_name: Mapped[str] = mapped_column(String(255), default="Windows Workstation", nullable=False)
    credential_prefix: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    secret_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    authorized_folder_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("virtual_folders.id", ondelete="SET NULL"), nullable=True
    )
    authorized_virtual_path: Mapped[str] = mapped_column(String(2048), default="/DriveBank/HyperDisk", nullable=False)
    allow_write: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    mount_drive_letter: Mapped[str] = mapped_column(String(8), default="H:", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="active", index=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True, nullable=False)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_ip: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


# 25. hyperdisk_app_profiles (Cloud-Persisted HyperInstall & Compatibility Manifests)
class HyperDiskAppProfile(Base):
    __tablename__ = "hyperdisk_app_profiles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    app_key: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    virtual_path: Mapped[str] = mapped_column(String(2048), nullable=False)
    executable_rel_path: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    execution_mode: Mapped[str] = mapped_column(String(32), default="hybrid_optimized", nullable=False)
    compatibility_level: Mapped[str] = mapped_column(String(64), default="experimental", nullable=False)
    logical_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    install_status: Mapped[str] = mapped_column(String(32), default="installed", nullable=False)
    manifest_json: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    manifest_sha256: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_by_user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now, nullable=False)
