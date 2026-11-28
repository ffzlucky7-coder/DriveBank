from __future__ import annotations

import secrets
from typing import Any, Dict, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.config import get_settings
from drivebank_api.core.security import (
    compute_audit_hash,
    hash_password,
    redact_sensitive,
    utcnow,
)
from drivebank_api.models.entities import (
    AuditEvent,
    Permission,
    Role,
    SystemSetting,
    User,
    VirtualFolder,
)

ALL_PERMISSIONS = [
    ("admin:*", "Full administrative control"),
    ("accounts:manage", "Connect, configure, reauthorize, and disconnect Google Drive accounts"),
    ("security:manage", "Manage sessions, MFA, connectors, and audit logs"),
    ("storage:read", "Read aggregate and per-workspace storage summaries"),
    ("files:list", "List virtual folders and files"),
    ("files:read", "Inspect file metadata, versions, and text content"),
    ("files:write", "Create folders and write text files"),
    ("files:edit", "Edit and overwrite existing files and text content"),
    ("files:upload", "Create upload sessions and upload binary files"),
    ("files:download", "Stream and download files"),
    ("files:rename", "Rename files and folders"),
    ("files:move", "Move files and folders"),
    ("files:copy", "Copy files and folders"),
    ("files:trash", "Move items to Recycle Bin (trash-first)"),
    ("files:delete", "Permanently delete authorized files when explicitly enabled"),
    ("files:restore", "Restore items from Recycle Bin"),
    ("projects:create", "Create Muse project workspaces"),
    ("projects:manage", "Save and update Muse project manifests and checkpoints"),
]

SYSTEM_ROOT_FOLDERS = [
    ("All Drives", "all_drives"),
    ("Projects", "projects"),
]


async def record_audit(
    db: AsyncSession,
    *,
    event_type: str,
    actor_type: str,
    actor_label: str,
    action: str,
    outcome: str,
    severity: str = "info",
    actor_id: Optional[str] = None,
    workspace_slug: Optional[str] = None,
    target_type: Optional[str] = None,
    target_id: Optional[str] = None,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None,
) -> AuditEvent:
    last_q = await db.execute(
        select(AuditEvent.event_hash).order_by(AuditEvent.created_at.desc()).limit(1)
    )
    prev_hash = last_q.scalar_one_or_none()
    safe_details = redact_sensitive(details or {})
    now = utcnow()
    event_hash = compute_audit_hash(
        prev_hash,
        {
            "event_type": event_type,
            "actor_type": actor_type,
            "actor_id": actor_id,
            "action": action,
            "outcome": outcome,
            "target_id": target_id,
            "details": safe_details,
            "ts": now.isoformat(),
        },
    )
    ev = AuditEvent(
        event_type=event_type,
        severity=severity,
        actor_type=actor_type,
        actor_id=actor_id,
        actor_label=actor_label,
        workspace_slug=workspace_slug,
        target_type=target_type,
        target_id=target_id,
        action=action,
        outcome=outcome,
        ip_address=ip_address,
        user_agent=user_agent,
        details_redacted_json=safe_details,
        prev_hash=prev_hash,
        event_hash=event_hash,
        created_at=now,
    )
    db.add(ev)
    await db.flush()
    return ev


async def bootstrap_system(db: AsyncSession) -> None:
    """Idempotently initialize RBAC permissions, roles, root VFS folders, settings, and bootstrap admin."""
    existing_perms = {
        p.scope: p for p in (await db.execute(select(Permission))).scalars().all()
    }
    for scope, desc in ALL_PERMISSIONS:
        if scope not in existing_perms:
            p = Permission(scope=scope, description=desc)
            db.add(p)
            existing_perms[scope] = p
    await db.flush()

    existing_roles = {
        r.name: r for r in (await db.execute(select(Role))).scalars().all()
    }
    role_defs = {
        "owner": [s for s, _ in ALL_PERMISSIONS],
        "admin": [s for s, _ in ALL_PERMISSIONS if s != "admin:*"],
        "operator": [
            "storage:read", "files:list", "files:read", "files:write", "files:edit",
            "files:upload", "files:download", "files:rename", "files:move",
            "files:copy", "files:trash", "files:delete", "files:restore",
            "projects:create", "projects:manage",
        ],
        "viewer": ["storage:read", "files:list", "files:read", "files:download"],
    }
    for rname, pscopes in role_defs.items():
        if rname not in existing_roles:
            role = Role(
                name=rname,
                description=f"System {rname} role",
                is_system=True,
                permissions=[existing_perms[s] for s in pscopes],
            )
            db.add(role)
            existing_roles[rname] = role
        else:
            role = existing_roles[rname]
            have = {p.scope for p in role.permissions}
            for s in pscopes:
                if s not in have and s in existing_perms:
                    role.permissions.append(existing_perms[s])
    await db.flush()

    # Bootstrap root /DriveBank VFS hierarchy
    root_q = await db.execute(
        select(VirtualFolder).where(VirtualFolder.virtual_path == "/DriveBank")
    )
    root = root_q.scalar_one_or_none()
    if root is None:
        root = VirtualFolder(
            parent_id=None,
            name="DriveBank",
            virtual_path="/DriveBank",
            namespace="system",
            is_system_root=True,
        )
        db.add(root)
        await db.flush()

    existing_children = {
        f.name: f
        for f in (
            await db.execute(
                select(VirtualFolder).where(VirtualFolder.parent_id == root.id)
            )
        ).scalars().all()
    }
    for fname, ns in SYSTEM_ROOT_FOLDERS:
        if fname not in existing_children:
            db.add(
                VirtualFolder(
                    parent_id=root.id,
                    name=fname,
                    virtual_path=f"/DriveBank/{fname}",
                    namespace=ns,
                    is_system_root=True,
                )
            )
    await db.flush()

    # Default system settings
    settings = get_settings()
    default_settings = {
        "default_allocation_policy": {"policy": settings.drivebank_default_allocation_policy},
        "trash_retention_days": {"days": 30},
        "transfer_history_retention_days": {"days": settings.drivebank_transfer_history_retention_days},
        "muse_activity_retention_days": {"days": settings.drivebank_muse_activity_retention_days},
        "bulk_delete_confirmation_threshold": {"count": 10},
        "max_local_cache_bytes": {"bytes": settings.drivebank_max_local_cache_bytes},
        "sync_propagate_deletions": {"enabled": False},
        "notification_preferences": {
            "sounds_enabled": True,
            "upload_complete_sound": True,
            "download_complete_sound": True,
            "failure_sound": True,
            "desktop_notifications": True,
            "muse_notifications": True,
            "large_transfers_only": False,
            "volume": 0.7,
            "quiet_mode": False,
        },
    }
    for skey, sval in default_settings.items():
        sq = await db.execute(select(SystemSetting).where(SystemSetting.key == skey))
        if sq.scalar_one_or_none() is None:
            db.add(SystemSetting(key=skey, value_json=sval, is_secret=False))

    # Bootstrap initial admin user if no users exist yet and password configured
    user_count_q = await db.execute(select(User).limit(1))
    if user_count_q.scalar_one_or_none() is None:
        init_pw = settings.drivebank_bootstrap_admin_password
        if init_pw and init_pw != "CHANGE_ME_STRONG_INITIAL_PASSWORD":
            admin = User(
                email=settings.drivebank_bootstrap_admin_email.lower().strip(),
                password_hash=hash_password(init_pw),
                full_name="DriveBank Administrator",
                is_active=True,
                is_superadmin=True,
                roles=[existing_roles["owner"]],
            )
            db.add(admin)
            await db.flush()
            await record_audit(
                db,
                event_type="auth.bootstrap_admin",
                actor_type="system",
                actor_label="bootstrap",
                action="create_initial_admin",
                outcome="success",
                target_type="user",
                target_id=admin.id,
                details={"email": admin.email},
            )
    await db.commit()
