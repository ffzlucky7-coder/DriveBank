from __future__ import annotations

from datetime import datetime, timedelta
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.config import get_settings
from drivebank_api.core.database import get_db
from drivebank_api.core.security import (
    generate_connector_credential,
    sanitize_virtual_name,
    utcnow,
)
from drivebank_api.middleware.auth import ActorContext, get_current_actor, require_admin
from drivebank_api.models.entities import (
    Connector,
    ConnectorFolderGrant,
    ConnectorPermission,
    DESTINATION_PHYSICAL_PROVIDER_FOLDER,
    DESTINATION_VIRTUAL_POOLED_FOLDER,
    GoogleAccount,
    VirtualFolder,
)
from drivebank_api.services.allocator import compute_storage_summary
from drivebank_api.services.audit import record_audit
from drivebank_api.services.vfs import ensure_virtual_folder_chain, slugify

router = APIRouter(prefix="/connectors", tags=["agent-connectors"])

VALID_CONNECTOR_SCOPES = {
    "storage:read",
    "files:list",
    "files:read",
    "files:write",
    "files:edit",
    "files:upload",
    "files:download",
    "files:rename",
    "files:move",
    "files:copy",
    "files:trash",
    "files:delete",
    "files:restore",
    "projects:create",
    "projects:manage",
}


class CreateConnectorRequest(BaseModel):
    name: str = Field(min_length=2, max_length=255)
    workspace_slug: str = Field(min_length=2, max_length=128)
    integration_type: str = Field(default="universal", pattern="^(mcp|rest|sdk_cli|universal)$")
    agent_kind: str = Field(default="muse", pattern="^(muse|agent)$")
    permissions: List[str] = Field(
        default_factory=lambda: [
            "storage:read",
            "files:list",
            "files:read",
            "files:write",
            "files:edit",
            "files:upload",
            "files:download",
            "files:rename",
            "files:move",
            "files:copy",
            "files:trash",
            "files:delete",
            "files:restore",
            "projects:create",
            "projects:manage",
        ]
    )
    allowed_project_ids: List[str] = Field(default_factory=list)
    allowed_account_ids: List[str] = Field(default_factory=list)
    allow_all_drives: bool = False
    allow_cross_workspace: bool = False
    read_only_mode: bool = False
    max_file_size_bytes: int = Field(default=53_687_091_200, ge=1024)
    rate_limit_rpm: int = Field(default=300, ge=10, le=5000)
    transfer_budget_bytes: int = Field(default=1_099_511_627_776, ge=1024)
    expires_in_days: Optional[int] = Field(default=90, ge=1, le=3650)


class UpdateConnectorRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=255)
    allow_all_drives: Optional[bool] = None
    allow_cross_workspace: Optional[bool] = None
    allowed_account_ids: Optional[List[str]] = None
    allowed_project_ids: Optional[List[str]] = None
    read_only_mode: Optional[bool] = None
    permissions: Optional[List[str]] = None


async def _serialize_authorized_folders(db: AsyncSession, connector_id: str) -> list[dict]:
    grants = (
        await db.execute(
            select(ConnectorFolderGrant)
            .where(
                ConnectorFolderGrant.connector_id == connector_id,
                ConnectorFolderGrant.revoked_at.is_(None),
            )
            .order_by(ConnectorFolderGrant.granted_at.desc())
        )
    ).scalars().all()
    if not grants:
        return []
    fids = [g.folder_id for g in grants]
    folders = {
        f.id: f
        for f in (await db.execute(select(VirtualFolder).where(VirtualFolder.id.in_(fids)))).scalars().all()
    }
    acct_ids = {f.google_account_id for f in folders.values() if f.google_account_id}
    accts = (
        {
            a.id: f"{a.display_name} ({a.email})"
            for a in (await db.execute(select(GoogleAccount).where(GoogleAccount.id.in_(acct_ids)))).scalars().all()
        }
        if acct_ids
        else {}
    )
    out: list[dict] = []
    for g in grants:
        vf = folders.get(g.folder_id)
        if not vf or vf.is_trashed:
            continue
        caps = []
        if g.can_read:
            caps.append("read")
        if g.can_upload:
            caps.append("upload")
        if getattr(g, "can_edit", False) or g.can_upload:
            caps.append("edit")
        if g.can_create_subfolders:
            caps.append("create_subfolders")
        if g.can_rename:
            caps.append("rename")
        if g.can_move:
            caps.append("move")
        if g.can_trash:
            caps.append("trash")
        if getattr(g, "can_delete", False):
            caps.append("delete")
        if g.can_restore:
            caps.append("restore")
        out.append(
            {
                "grant_id": g.id,
                "folder_id": vf.id,
                "folder_name": vf.name,
                "virtual_path": vf.virtual_path,
                "destination_type": (
                    DESTINATION_PHYSICAL_PROVIDER_FOLDER
                    if vf.is_physical_provider_folder
                    else DESTINATION_VIRTUAL_POOLED_FOLDER
                ),
                "provider_account_alias": accts.get(vf.google_account_id or "", "DriveBank Pooled Storage"),
                "google_account_id": vf.google_account_id,
                "capabilities": caps,
                "permissions_matrix": {
                    "can_read": bool(g.can_read),
                    "can_upload": bool(g.can_upload),
                    "can_edit": bool(getattr(g, "can_edit", False) or g.can_upload),
                    "can_create_subfolders": bool(g.can_create_subfolders),
                    "can_rename": bool(g.can_rename),
                    "can_move": bool(g.can_move),
                    "can_trash": bool(g.can_trash),
                    "can_delete": bool(getattr(g, "can_delete", False) or g.can_trash),
                    "can_restore": bool(g.can_restore),
                    "recursive": bool(g.recursive),
                },
                "recursive": bool(g.recursive),
                "granted_at": g.granted_at.isoformat(),
                "last_activity_at": g.last_activity_at.isoformat() if g.last_activity_at else None,
            }
        )
    return out


async def _serialize_connector_async(db: AsyncSession, c: Connector) -> dict:
    auth_folders = await _serialize_authorized_folders(db, c.id)
    return {
        "id": c.id,
        "name": c.name,
        "slug": c.slug,
        "integration_type": c.integration_type,
        "workspace_slug": c.workspace_slug,
        "allowed_project_ids": list(c.allowed_project_ids_json or []),
        "allowed_account_ids": list(c.allowed_account_ids_json or []),
        "allow_all_drives": bool(c.allow_all_drives),
        "allow_cross_workspace": bool(c.allow_cross_workspace),
        "authorized_folders": auth_folders,
        "authorized_folders_count": len(auth_folders),
        "credential_prefix": f"dbk_muse_{c.credential_prefix}_••••••••",
        "permissions": sorted(p.permission_scope for p in c.permissions),
        "read_only_mode": c.read_only_mode,
        "max_file_size_bytes": int(c.max_file_size_bytes),
        "rate_limit_rpm": c.rate_limit_rpm,
        "transfer_budget_bytes": int(c.transfer_budget_bytes),
        "bytes_transferred_total": int(c.bytes_transferred_total),
        "status": c.status,
        "expires_at": c.expires_at.isoformat() if c.expires_at else None,
        "last_activity_at": c.last_activity_at.isoformat() if c.last_activity_at else None,
        "created_at": c.created_at.isoformat(),
    }


def _build_setup_instructions(c: Connector, token_placeholder: str = "<STORE_IN_SECURE_CREDENTIALS_VAULT>") -> dict:
    settings = get_settings()
    pub = settings.drivebank_public_url.rstrip("/")
    mcp_url = f"{pub}/mcp"
    return {
        "connector_slug": c.slug,
        "workspace_slug": c.workspace_slug,
        "mcp_remote_config": {
            "description": "Connect in Muse or any standards-compliant MCP client (Streamable HTTP JSON-RPC 2.0)",
            "server_url": mcp_url,
            "authentication_header": "Authorization",
            "authentication_scheme": f"Bearer {token_placeholder}",
            "secret_storage_note": "Store the raw token ONLY inside a secure credentials vault or DRIVEBANK_TOKEN environment variable, never in plain prompt text.",
        },
        "agent_cli_bootstrap": (
            f"export DRIVEBANK_URL=\"{pub}\"\n"
            f"# Inject DRIVEBANK_TOKEN via your environment secret store\n"
            f"drivebank status && drivebank projects --workspace {c.workspace_slug}"
        ),
        "python_sdk_snippet": (
            "import os\n"
            "from drivebank_sdk import DriveBankClient\n\n"
            f"client = DriveBankClient(base_url=\"{pub}\", token=os.environ[\"DRIVEBANK_TOKEN\"])\n"
            "destinations = client.get_authorized_destinations()\n"
        ),
        "typescript_sdk_snippet": (
            "import { DriveBankClient } from '@drivebank/sdk';\n\n"
            f"const client = new DriveBankClient({{ baseUrl: '{pub}', token: process.env.DRIVEBANK_TOKEN! }});\n"
            "const destinations = await client.getAuthorizedDestinations();\n"
        ),
    }


@router.get("")
async def list_connectors(
    _actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(Connector).order_by(Connector.created_at.desc()))).scalars().all()
    return [await _serialize_connector_async(db, c) for c in rows]


@router.get("/{connector_id}/authorized-folders")
async def list_connector_authorized_folders(
    connector_id: str,
    _actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    conn = (await db.execute(select(Connector).where(Connector.id == connector_id))).scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=404, detail="Connector not found.")
    return await _serialize_authorized_folders(db, connector_id)


@router.delete("/{connector_id}/authorized-folders/{folder_id}")
async def revoke_connector_folder_from_settings(
    connector_id: str,
    folder_id: str,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    grant = (
        await db.execute(
            select(ConnectorFolderGrant).where(
                ConnectorFolderGrant.connector_id == connector_id,
                ConnectorFolderGrant.folder_id == folder_id,
                ConnectorFolderGrant.revoked_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if not grant:
        raise HTTPException(status_code=404, detail="Active folder access grant not found.")
    grant.revoked_at = utcnow()
    await record_audit(
        db,
        event_type="connector.folder_revoked",
        severity="warning",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        target_type="folder_grant",
        target_id=folder_id,
        action="revoke_folder_access",
        outcome="success",
        details={"connector_id": connector_id, "folder_id": folder_id},
    )
    await db.commit()
    return {"revoked": True, "connector_id": connector_id, "folder_id": folder_id}


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_connector(
    payload: CreateConnectorRequest,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    invalid = set(payload.permissions) - VALID_CONNECTOR_SCOPES
    if invalid:
        raise HTTPException(status_code=400, detail=f"Unsupported connector permission scopes: {sorted(invalid)}")

    clean_ws = sanitize_virtual_name(payload.workspace_slug)
    base_slug = slugify(payload.name)
    dup = (await db.execute(select(Connector).where(Connector.slug == base_slug))).scalar_one_or_none()
    slug = f"{base_slug}-{utcnow().strftime('%H%M%S')}" if dup else base_slug

    await ensure_virtual_folder_chain(db, f"/DriveBank/Projects/{clean_ws}", workspace_slug=clean_ws, user_id=actor.actor_id)

    raw_token, prefix, secret_hash = generate_connector_credential(prefix_kind=payload.agent_kind)
    expires_at: Optional[datetime] = (
        utcnow() + timedelta(days=payload.expires_in_days) if payload.expires_in_days else None
    )

    conn = Connector(
        name=payload.name.strip(),
        slug=slug,
        integration_type=payload.integration_type,
        workspace_slug=clean_ws,
        allowed_project_ids_json=payload.allowed_project_ids,
        allowed_account_ids_json=payload.allowed_account_ids,
        allow_all_drives=payload.allow_all_drives,
        allow_cross_workspace=payload.allow_cross_workspace,
        credential_prefix=prefix,
        secret_hash=secret_hash,
        read_only_mode=payload.read_only_mode,
        max_file_size_bytes=payload.max_file_size_bytes,
        rate_limit_rpm=payload.rate_limit_rpm,
        transfer_budget_bytes=payload.transfer_budget_bytes,
        status="active",
        expires_at=expires_at,
        created_by_user_id=actor.actor_id,
    )
    db.add(conn)
    await db.flush()

    effective_scopes = (
        [s for s in payload.permissions if s in {"storage:read", "files:list", "files:read", "files:download"}]
        if payload.read_only_mode
        else payload.permissions
    )
    for sc in sorted(set(effective_scopes)):
        db.add(ConnectorPermission(connector_id=conn.id, permission_scope=sc))

    await record_audit(
        db,
        event_type="connector.created",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        workspace_slug=clean_ws,
        target_type="connector",
        target_id=conn.id,
        action="create_agent_connector",
        outcome="success",
        details={"slug": slug, "workspace_slug": clean_ws, "scopes": effective_scopes, "agent_kind": payload.agent_kind},
    )
    await db.commit()
    await db.refresh(conn)

    return {
        "connector": await _serialize_connector_async(db, conn),
        "scoped_credential_once": raw_token,
        "security_warning": "Copy this scoped credential now and store it in your agent's secure credentials vault. DriveBank stores only its SHA-256 hash and will never display it again.",
        "setup": _build_setup_instructions(conn),
    }


@router.patch("/{connector_id}")
async def update_connector_access(
    connector_id: str,
    payload: UpdateConnectorRequest,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    conn = (await db.execute(select(Connector).where(Connector.id == connector_id))).scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=404, detail="Connector not found.")

    if payload.name is not None:
        conn.name = payload.name.strip()
    if payload.allow_all_drives is not None:
        conn.allow_all_drives = payload.allow_all_drives
    if payload.allow_cross_workspace is not None:
        conn.allow_cross_workspace = payload.allow_cross_workspace
    if payload.allowed_account_ids is not None:
        conn.allowed_account_ids_json = list(dict.fromkeys(payload.allowed_account_ids))
    if payload.allowed_project_ids is not None:
        conn.allowed_project_ids_json = list(dict.fromkeys(payload.allowed_project_ids))
    if payload.read_only_mode is not None:
        conn.read_only_mode = payload.read_only_mode
    if payload.permissions is not None:
        invalid = set(payload.permissions) - VALID_CONNECTOR_SCOPES
        if invalid:
            raise HTTPException(status_code=400, detail=f"Unsupported connector permission scopes: {sorted(invalid)}")
        conn.permissions.clear()
        await db.flush()
        for sc in sorted(set(payload.permissions)):
            conn.permissions.append(ConnectorPermission(connector_id=conn.id, permission_scope=sc))

    await record_audit(
        db,
        event_type="connector.updated",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        workspace_slug=conn.workspace_slug,
        target_type="connector",
        target_id=conn.id,
        action="update_connector_access",
        outcome="success",
        details={
            "allow_all_drives": conn.allow_all_drives,
            "allow_cross_workspace": conn.allow_cross_workspace,
            "allowed_account_ids": conn.allowed_account_ids_json,
            "read_only_mode": conn.read_only_mode,
        },
    )
    await db.commit()
    await db.refresh(conn)
    return await _serialize_connector_async(db, conn)


@router.post("/{connector_id}/rotate")
async def rotate_connector_credential(
    connector_id: str,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    conn = (await db.execute(select(Connector).where(Connector.id == connector_id))).scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=404, detail="Connector not found.")
    if conn.status == "revoked":
        raise HTTPException(status_code=409, detail="Cannot rotate a revoked connector.")

    raw_token, prefix, secret_hash = generate_connector_credential()
    conn.credential_prefix = prefix
    conn.secret_hash = secret_hash
    conn.rotated_at = utcnow()
    conn.status = "active"

    await record_audit(
        db,
        event_type="connector.rotated",
        severity="warning",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        workspace_slug=conn.workspace_slug,
        target_type="connector",
        target_id=conn.id,
        action="rotate_connector_secret",
        outcome="success",
    )
    await db.commit()
    await db.refresh(conn)
    return {
        "connector": await _serialize_connector_async(db, conn),
        "scoped_credential_once": raw_token,
        "setup": _build_setup_instructions(conn),
    }


@router.post("/{connector_id}/revoke")
async def revoke_connector(
    connector_id: str,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    conn = (await db.execute(select(Connector).where(Connector.id == connector_id))).scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=404, detail="Connector not found.")
    conn.status = "revoked"
    conn.revoked_at = utcnow()

    await record_audit(
        db,
        event_type="connector.revoked",
        severity="warning",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        workspace_slug=conn.workspace_slug,
        target_type="connector",
        target_id=conn.id,
        action="revoke_connector",
        outcome="success",
    )
    await db.commit()
    return {"revoked": True, "connector_id": conn.id}


class CleanupConnectorsRequest(BaseModel):
    connector_ids: Optional[List[str]] = None
    include_revoked: bool = True
    include_temp_probes: bool = True


@router.post("/cleanup")
async def cleanup_connectors(
    payload: CleanupConnectorsRequest,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Permanently delete revoked connectors and/or temporary E2E probe connectors."""
    rows = (await db.execute(select(Connector))).scalars().all()
    to_delete: list[Connector] = []
    target_id_set = set(payload.connector_ids or [])

    for conn in rows:
        if target_id_set and conn.id in target_id_set:
            to_delete.append(conn)
            continue
        if payload.include_revoked and conn.status == "revoked":
            to_delete.append(conn)
            continue
        if payload.include_temp_probes and (
            conn.name.startswith("Temp-V3-E2E-Probe")
            or conn.workspace_slug.startswith("v3-e2e-probe")
            or conn.slug.startswith("temp-v3-e2e-probe")
        ):
            to_delete.append(conn)

    deleted_ids: list[str] = []
    for conn in to_delete:
        cid = conn.id
        cname = conn.name
        cws = conn.workspace_slug
        await db.execute(delete(ConnectorFolderGrant).where(ConnectorFolderGrant.connector_id == cid))
        await db.execute(delete(ConnectorPermission).where(ConnectorPermission.connector_id == cid))
        await db.delete(conn)
        deleted_ids.append(cid)
        await record_audit(
            db,
            event_type="connector.deleted",
            severity="warning",
            actor_type="admin",
            actor_id=actor.actor_id,
            actor_label=actor.actor_label,
            workspace_slug=cws,
            target_type="connector",
            target_id=cid,
            action="cleanup_delete_connector",
            outcome="success",
            details={"name": cname},
        )

    await db.commit()
    return {"deleted_count": len(deleted_ids), "deleted_ids": deleted_ids}


@router.delete("/{connector_id}")
async def delete_connector_permanently(
    connector_id: str,
    force: bool = Query(default=True),
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    conn = (await db.execute(select(Connector).where(Connector.id == connector_id))).scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=404, detail="Connector not found.")
    if conn.status == "active" and not force:
        raise HTTPException(status_code=409, detail="Revoke active connector or pass force=true to delete.")

    cname = conn.name
    cws = conn.workspace_slug
    await db.execute(delete(ConnectorFolderGrant).where(ConnectorFolderGrant.connector_id == connector_id))
    await db.execute(delete(ConnectorPermission).where(ConnectorPermission.connector_id == connector_id))
    await db.delete(conn)
    await record_audit(
        db,
        event_type="connector.deleted",
        severity="warning",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        workspace_slug=cws,
        target_type="connector",
        target_id=connector_id,
        action="delete_connector",
        outcome="success",
        details={"name": cname},
    )
    await db.commit()
    return {"deleted": True, "connector_id": connector_id}


@router.get("/{connector_id}/setup-guide")
async def get_connector_setup_guide(
    connector_id: str,
    _actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    conn = (await db.execute(select(Connector).where(Connector.id == connector_id))).scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=404, detail="Connector not found.")
    return _build_setup_instructions(conn)


@router.post("/self-test")
async def connector_self_test(
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    actor.require_permission("storage:read")
    summary = await compute_storage_summary(db, workspace_slug=actor.workspace_slug)
    return {
        "ok": True,
        "actor_type": actor.actor_type,
        "actor_label": actor.actor_label,
        "workspace_slug": actor.workspace_slug,
        "read_only_mode": actor.read_only_mode,
        "permissions": sorted(actor.permissions),
        "authorized_folder_grants_count": len(actor.folder_grants),
        "verified_available_bytes": summary["available_bytes"],
        "connected_accounts_count": summary["connected_accounts_count"],
    }
