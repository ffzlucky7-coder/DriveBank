from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.database import get_db
from drivebank_api.middleware.auth import ActorContext, get_current_actor
from drivebank_api.models.entities import (
    Project,
    ProjectManifest,
    VirtualFile,
    VirtualFolder,
)
from drivebank_api.services.audit import record_audit
from drivebank_api.services.vfs import (
    VFSError,
    create_muse_project,
    save_project_manifest_record,
)

router = APIRouter(prefix="/projects", tags=["muse-projects"])


class CreateProjectRequest(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    workspace_slug: Optional[str] = None
    description: Optional[str] = None
    preferred_account_id: Optional[str] = None
    allocation_policy: str = Field(
        default="project_affinity",
        pattern="^(max_available|balanced|round_robin|priority|project_affinity|dedicated_account|file_type_affinity)$",
    )
    replication_enabled: bool = False


class ManifestEntryInput(BaseModel):
    relative_path: str
    virtual_file_id: str
    size_bytes: Optional[int] = None
    sha256_checksum: Optional[str] = None


class SaveManifestRequest(BaseModel):
    entries: Optional[List[ManifestEntryInput]] = None


async def _serialize_project(db: AsyncSession, p: Project) -> dict:
    root = (await db.execute(select(VirtualFolder).where(VirtualFolder.id == p.root_folder_id))).scalar_one_or_none()
    latest_ver = (
        await db.execute(
            select(func.max(ProjectManifest.version)).where(ProjectManifest.project_id == p.id)
        )
    ).scalar_one_or_none()
    return {
        "id": p.id,
        "slug": p.slug,
        "name": p.name,
        "description": p.description,
        "workspace_slug": p.workspace_slug,
        "root_folder_id": p.root_folder_id,
        "virtual_path": root.virtual_path if root else f"/DriveBank/Projects/{p.workspace_slug}/{p.name}",
        "preferred_account_id": p.preferred_account_id,
        "allocation_policy": p.allocation_policy,
        "replication_enabled": p.replication_enabled,
        "status": p.status,
        "total_bytes": int(p.total_bytes),
        "file_count": p.file_count,
        "latest_manifest_version": int(latest_ver) if latest_ver is not None else None,
        "created_at": p.created_at.isoformat(),
        "updated_at": p.updated_at.isoformat(),
    }


@router.get("")
async def list_projects(
    workspace_slug: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    actor.require_permission("files:list")
    q = select(Project).where(Project.status != "trashed").order_by(Project.updated_at.desc())
    if not actor.is_admin and not actor.allow_cross_workspace and actor.workspace_slug:
        q = q.where(Project.workspace_slug == actor.workspace_slug)
    elif workspace_slug:
        q = q.where(Project.workspace_slug == workspace_slug)

    rows = (await db.execute(q)).scalars().all()
    if not actor.is_admin and not actor.allow_cross_workspace and actor.allowed_project_ids:
        rows = [r for r in rows if r.id in actor.allowed_project_ids]
    return [await _serialize_project(db, p) for p in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_project_endpoint(
    payload: CreateProjectRequest,
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    actor.require_permission("projects:create")
    effective_ws = payload.workspace_slug or actor.workspace_slug or "Muse-Default"
    if (
        not actor.is_admin
        and not actor.allow_cross_workspace
        and payload.workspace_slug
        and actor.workspace_slug
        and payload.workspace_slug != actor.workspace_slug
    ):
        raise HTTPException(status_code=403, detail="Cannot create project outside assigned Muse workspace.")

    try:
        proj, _folder = await create_muse_project(
            db,
            name=payload.name,
            workspace_slug=effective_ws,
            description=payload.description,
            preferred_account_id=payload.preferred_account_id,
            allocation_policy=payload.allocation_policy,
            replication_enabled=payload.replication_enabled,
            owner_user_id=actor.actor_id if actor.is_admin else None,
            owner_connector_id=actor.actor_id if actor.actor_type == "connector" else None,
        )
        await record_audit(
            db,
            event_type="project.created",
            actor_type=actor.actor_type,
            actor_id=actor.actor_id,
            actor_label=actor.actor_label,
            workspace_slug=effective_ws,
            target_type="project",
            target_id=proj.id,
            action="create_project",
            outcome="success",
            details={"slug": proj.slug, "name": proj.name},
        )
        await db.commit()
        await db.refresh(proj)
    except (VFSError, ValueError) as exc:
        await db.rollback()
        raise HTTPException(status_code=400, detail=str(exc))

    return await _serialize_project(db, proj)


@router.get("/{project_id}")
async def get_project_details(
    project_id: str,
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    actor.require_permission("files:list")
    proj = (
        await db.execute(select(Project).where((Project.id == project_id) | (Project.slug == project_id)))
    ).scalar_one_or_none()
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found.")
    if not actor.is_admin and not actor.allow_cross_workspace and actor.workspace_slug and proj.workspace_slug != actor.workspace_slug:
        raise HTTPException(status_code=403, detail="Workspace isolation: project belongs to another workspace.")
    if not actor.is_admin and not actor.allow_cross_workspace and actor.allowed_project_ids and proj.id not in actor.allowed_project_ids:
        raise HTTPException(status_code=403, detail="Connector is not authorized for this project.")

    data = await _serialize_project(db, proj)
    subfolders = (
        await db.execute(
            select(VirtualFolder).where(VirtualFolder.project_id == proj.id, VirtualFolder.is_trashed.is_(False))
        )
    ).scalars().all()
    data["folders"] = [{"id": sf.id, "name": sf.name, "virtual_path": sf.virtual_path} for sf in subfolders]
    return data


@router.post("/{project_id}/manifest", status_code=status.HTTP_201_CREATED)
async def save_project_manifest(
    project_id: str,
    payload: SaveManifestRequest,
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    actor.require_permission("projects:manage")
    proj = (
        await db.execute(select(Project).where((Project.id == project_id) | (Project.slug == project_id)))
    ).scalar_one_or_none()
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found.")
    if not actor.is_admin and not actor.allow_cross_workspace and actor.workspace_slug and proj.workspace_slug != actor.workspace_slug:
        raise HTTPException(status_code=403, detail="Workspace isolation: cannot modify another workspace's project.")

    root = (await db.execute(select(VirtualFolder).where(VirtualFolder.id == proj.root_folder_id))).scalar_one()
    proj_folders = {
        f.id: f.virtual_path
        for f in (
            await db.execute(
                select(VirtualFolder).where(
                    (VirtualFolder.id == root.id) | (VirtualFolder.project_id == proj.id)
                )
            )
        ).scalars().all()
    }

    verified_entries = []
    if payload.entries:
        for item in payload.entries:
            vf = (
                await db.execute(select(VirtualFile).where(VirtualFile.id == item.virtual_file_id))
            ).scalar_one_or_none()
            if vf is None or vf.is_trashed:
                raise HTTPException(
                    status_code=422,
                    detail=f"Cannot record unuploaded or missing virtual_file_id '{item.virtual_file_id}' in project manifest.",
                )
            verified_entries.append(
                {
                    "relative_path": item.relative_path,
                    "virtual_file_id": vf.id,
                    "size_bytes": int(vf.size_bytes),
                    "sha256_checksum": vf.sha256_checksum or "",
                    "version_number": vf.version_number,
                    "modified_at": vf.modified_at.isoformat(),
                    "upload_verification_status": "verified" if vf.sha256_checksum else "pending",
                }
            )
    else:
        files = (
            await db.execute(
                select(VirtualFile).where(
                    VirtualFile.folder_id.in_(list(proj_folders.keys())),
                    VirtualFile.is_trashed.is_(False),
                )
            )
        ).scalars().all()
        prefix = root.virtual_path.rstrip("/") + "/"
        for vf in files:
            fpath = f"{proj_folders.get(vf.folder_id, root.virtual_path).rstrip('/')}/{vf.name}"
            rel = fpath[len(prefix):] if fpath.startswith(prefix) else vf.name
            verified_entries.append(
                {
                    "relative_path": rel,
                    "virtual_file_id": vf.id,
                    "size_bytes": int(vf.size_bytes),
                    "sha256_checksum": vf.sha256_checksum or "",
                    "version_number": vf.version_number,
                    "modified_at": vf.modified_at.isoformat(),
                    "upload_verification_status": "verified" if vf.sha256_checksum else "pending",
                }
            )

    rec = await save_project_manifest_record(
        db,
        project=proj,
        owner_identity=actor.actor_label,
        entries=verified_entries,
        connector_id=actor.actor_id if actor.actor_type == "connector" else None,
    )
    await db.commit()
    return {
        "manifest_id": rec.id,
        "version": rec.version,
        "manifest_sha256": rec.manifest_sha256,
        "manifest": rec.manifest_json,
    }


@router.get("/{project_id}/manifest")
async def get_project_manifest(
    project_id: str,
    version: Optional[int] = Query(default=None),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    actor.require_permission("files:read")
    proj = (
        await db.execute(select(Project).where((Project.id == project_id) | (Project.slug == project_id)))
    ).scalar_one_or_none()
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found.")
    if not actor.is_admin and actor.workspace_slug and proj.workspace_slug != actor.workspace_slug:
        raise HTTPException(status_code=403, detail="Workspace isolation: access denied.")

    stmt = select(ProjectManifest).where(ProjectManifest.project_id == proj.id)
    if version is not None:
        stmt = stmt.where(ProjectManifest.version == version)
    else:
        stmt = stmt.order_by(ProjectManifest.version.desc()).limit(1)
    rec = (await db.execute(stmt)).scalar_one_or_none()
    if not rec:
        raise HTTPException(status_code=404, detail="No manifest saved for this project yet.")
    return {
        "manifest_id": rec.id,
        "version": rec.version,
        "manifest_sha256": rec.manifest_sha256,
        "created_at": rec.created_at.isoformat(),
        "manifest": rec.manifest_json,
    }
