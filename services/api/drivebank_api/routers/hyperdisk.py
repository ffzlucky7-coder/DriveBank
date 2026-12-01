from __future__ import annotations

import email.utils
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any, AsyncIterator, Dict, Optional, Tuple

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.config import get_settings
from drivebank_api.core.database import get_db
from drivebank_api.core.security import (
    generate_hyperdisk_credential,
    normalize_virtual_path,
    utcnow,
)
from drivebank_api.middleware.auth import ActorContext, get_current_actor, require_admin
from drivebank_api.models.entities import (
    GoogleAccount,
    HyperDiskAppProfile,
    HyperDiskCredential,
    ProviderFileMapping,
    VirtualFile,
    VirtualFolder,
)
from drivebank_api.providers.google_drive import ProviderError, get_provider_for_account
from drivebank_api.services.allocator import compute_storage_summary
from drivebank_api.services.audit import record_audit
from drivebank_api.services.vfs import VFSError, ensure_virtual_folder_chain

router = APIRouter(prefix="/hyperdisk", tags=["hyperdisk-x"])


class CreateHyperDiskCredentialRequest(BaseModel):
    name: str = Field(default="HyperDisk X Workstation", min_length=2, max_length=255)
    device_id: str = Field(min_length=4, max_length=128)
    device_name: str = Field(default="Windows Workstation", min_length=2, max_length=255)
    authorized_virtual_path: str = Field(default="/DriveBank/HyperDisk", max_length=1024)
    allow_write: bool = True
    mount_drive_letter: str = Field(default="H:", pattern=r"^[D-Z]:?$")
    expires_in_days: int = Field(default=30, ge=1, le=365)


class ProvisionLocalRequest(BaseModel):
    device_id: str = Field(min_length=4, max_length=128)
    device_name: str = Field(default="Windows Workstation", min_length=2, max_length=255)
    authorized_virtual_path: str = Field(default="/DriveBank/HyperDisk", max_length=1024)
    mount_drive_letter: str = Field(default="H:", pattern=r"^[D-Z]:?$")
    allow_write: bool = True
    expires_in_days: int = Field(default=30, ge=1, le=365)
    rotate_existing: bool = True


class SyncAppManifestRequest(BaseModel):
    app_key: str = Field(min_length=2, max_length=128)
    name: str = Field(min_length=1, max_length=255)
    virtual_path: str = Field(min_length=1, max_length=2048)
    executable_rel_path: Optional[str] = Field(default=None, max_length=1024)
    execution_mode: str = Field(default="hybrid_optimized", max_length=32)
    compatibility_level: str = Field(default="experimental", max_length=64)
    logical_bytes: int = Field(default=0, ge=0)
    install_status: str = Field(default="installed", max_length=32)
    manifest_json: Dict[str, Any] = Field(default_factory=dict)


def _format_drive_letter(raw: str) -> str:
    ch = re.sub(r"[^A-Za-z]", "", raw or "H").upper()[:1] or "H"
    return f"{ch}:"


def _file_etag(vf: VirtualFile) -> str:
    sha_prefix = (vf.sha256_checksum or "nosha")[:16]
    return f'"{vf.id}-v{int(vf.version_number or 1)}-{sha_prefix}-{int(vf.size_bytes or 0)}"'


def _http_date(dt: Optional[datetime]) -> str:
    ref = dt or utcnow()
    if ref.tzinfo is None:
        ref = ref.replace(tzinfo=timezone.utc)
    return email.utils.formatdate(ref.timestamp(), usegmt=True)


def _etag_matches(header_value: Optional[str], current_etag: str) -> bool:
    if not header_value:
        return False
    val = header_value.strip()
    if val == "*":
        return True
    cur_norm = current_etag.removeprefix("W/").strip()
    for candidate in val.split(","):
        if candidate.strip().removeprefix("W/").strip() == cur_norm:
            return True
    return False


def _serialize_credential(c: HyperDiskCredential) -> Dict[str, Any]:
    return {
        "id": c.id,
        "name": c.name,
        "device_id": c.device_id,
        "device_name": c.device_name,
        "credential_prefix": f"dbk_hd_{c.credential_prefix}_••••••••",
        "authorized_folder_id": c.authorized_folder_id,
        "authorized_virtual_path": c.authorized_virtual_path,
        "allow_write": bool(c.allow_write),
        "mount_drive_letter": c.mount_drive_letter,
        "status": c.status,
        "expires_at": c.expires_at.isoformat(),
        "revoked_at": c.revoked_at.isoformat() if c.revoked_at else None,
        "last_used_at": c.last_used_at.isoformat() if c.last_used_at else None,
        "created_at": c.created_at.isoformat(),
    }


async def _ensure_hyperdisk_root_folders(db: AsyncSession, target_vpath: str, user_id: str) -> VirtualFolder:
    norm = normalize_virtual_path(target_vpath)
    if norm == "/DriveBank/HyperDisk" or norm.startswith("/DriveBank/HyperDisk/"):
        folder = await ensure_virtual_folder_chain(db, "/DriveBank/HyperDisk", workspace_slug="default", user_id=user_id)
        await ensure_virtual_folder_chain(
            db, "/DriveBank/HyperDisk/Applications", workspace_slug="default", user_id=user_id
        )
        if norm != "/DriveBank/HyperDisk":
            folder = await ensure_virtual_folder_chain(db, norm, workspace_slug="default", user_id=user_id)
        return folder
    return await ensure_virtual_folder_chain(db, norm, workspace_slug="default", user_id=user_id)


@router.get("/pool-status")
async def get_hyperdisk_pool_status(
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    actor.require_permission("storage:read")
    summary = await compute_storage_summary(db, workspace_slug=actor.workspace_slug)
    authorized_path = (
        actor.hyperdisk_credential.authorized_virtual_path
        if actor.hyperdisk_credential
        else "/DriveBank/HyperDisk"
    )
    return {
        "verified_aggregate_bytes": int(summary.get("verified_aggregate_bytes", 0)),
        "used_bytes": int(summary.get("used_bytes", 0)),
        "available_bytes": int(summary.get("available_bytes", 0)),
        "connected_accounts_count": int(summary.get("connected_accounts_count", 0)),
        "healthy_accounts_count": int(summary.get("healthy_accounts_count", 0)),
        "authorized_virtual_path": authorized_path,
        "applications_virtual_path": f"{authorized_path.rstrip('/')}/Applications",
        "supports_range_reads": True,
        "revision_aware_etag": True,
        "webdav_methods": ["OPTIONS", "PROPFIND", "GET", "HEAD", "PUT", "MKCOL", "MOVE", "COPY", "DELETE"],
        "generated_at": utcnow().isoformat(),
    }


@router.get("/credentials")
async def list_hyperdisk_credentials(
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(HyperDiskCredential)
            .where(HyperDiskCredential.user_id == actor.actor_id)
            .order_by(HyperDiskCredential.created_at.desc())
            .limit(100)
        )
    ).scalars().all()
    return [_serialize_credential(c) for c in rows]


@router.post("/credentials", status_code=status.HTTP_201_CREATED)
async def create_hyperdisk_credential(
    payload: CreateHyperDiskCredentialRequest,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    try:
        folder = await _ensure_hyperdisk_root_folders(db, payload.authorized_virtual_path, actor.actor_id)
    except (ValueError, VFSError) as exc:
        await db.rollback()
        raise HTTPException(status_code=getattr(exc, "status_code", 400), detail=str(exc))

    raw_token, prefix, secret_hash = generate_hyperdisk_credential()
    now = utcnow()
    cred = HyperDiskCredential(
        user_id=actor.actor_id,
        name=payload.name.strip(),
        device_id=payload.device_id.strip(),
        device_name=payload.device_name.strip(),
        credential_prefix=prefix,
        secret_hash=secret_hash,
        authorized_folder_id=folder.id,
        authorized_virtual_path=folder.virtual_path,
        allow_write=bool(payload.allow_write),
        mount_drive_letter=_format_drive_letter(payload.mount_drive_letter),
        status="active",
        expires_at=now + timedelta(days=payload.expires_in_days),
    )
    db.add(cred)
    await db.flush()
    await record_audit(
        db,
        event_type="hyperdisk.credential_created",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        target_type="hyperdisk_credential",
        target_id=cred.id,
        action="create_hyperdisk_credential",
        outcome="success",
        details={
            "device_id": cred.device_id,
            "authorized_virtual_path": cred.authorized_virtual_path,
            "allow_write": cred.allow_write,
            "mount_drive_letter": cred.mount_drive_letter,
        },
    )
    await db.commit()
    return {
        "credential": _serialize_credential(cred),
        "token": raw_token,
        "webdav_base_url": f"{get_settings().drivebank_public_url.rstrip('/')}/webdav",
    }


@router.post("/credentials/provision-local")
async def provision_local_hyperdisk_credential(
    payload: ProvisionLocalRequest,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Zero-repeated-Google-login workstation provisioning bound to device identity & HyperDisk folder."""
    try:
        folder = await _ensure_hyperdisk_root_folders(db, payload.authorized_virtual_path, actor.actor_id)
    except (ValueError, VFSError) as exc:
        await db.rollback()
        raise HTTPException(status_code=getattr(exc, "status_code", 400), detail=str(exc))

    now = utcnow()
    if payload.rotate_existing:
        existing = (
            await db.execute(
                select(HyperDiskCredential).where(
                    HyperDiskCredential.user_id == actor.actor_id,
                    HyperDiskCredential.device_id == payload.device_id.strip(),
                    HyperDiskCredential.status == "active",
                    HyperDiskCredential.revoked_at.is_(None),
                )
            )
        ).scalars().all()
        for old in existing:
            old.status = "revoked"
            old.revoked_at = now

    raw_token, prefix, secret_hash = generate_hyperdisk_credential()
    cred = HyperDiskCredential(
        user_id=actor.actor_id,
        name=f"HyperDisk X ({payload.device_name.strip()})",
        device_id=payload.device_id.strip(),
        device_name=payload.device_name.strip(),
        credential_prefix=prefix,
        secret_hash=secret_hash,
        authorized_folder_id=folder.id,
        authorized_virtual_path=folder.virtual_path,
        allow_write=bool(payload.allow_write),
        mount_drive_letter=_format_drive_letter(payload.mount_drive_letter),
        status="active",
        expires_at=now + timedelta(days=payload.expires_in_days),
    )
    db.add(cred)
    await db.flush()
    await record_audit(
        db,
        event_type="hyperdisk.credential_provisioned",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        target_type="hyperdisk_credential",
        target_id=cred.id,
        action="provision_local_hyperdisk_credential",
        outcome="success",
        details={
            "device_id": cred.device_id,
            "authorized_virtual_path": cred.authorized_virtual_path,
            "mount_drive_letter": cred.mount_drive_letter,
        },
    )
    await db.commit()
    return {
        "credential": _serialize_credential(cred),
        "token": raw_token,
        "webdav_base_url": f"{get_settings().drivebank_public_url.rstrip('/')}/webdav",
    }


@router.delete("/credentials/{credential_id}")
async def revoke_hyperdisk_credential(
    credential_id: str,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    cred = (
        await db.execute(select(HyperDiskCredential).where(HyperDiskCredential.id == credential_id))
    ).scalar_one_or_none()
    if not cred:
        raise HTTPException(status_code=404, detail="HyperDisk credential not found.")
    cred.status = "revoked"
    cred.revoked_at = utcnow()
    await record_audit(
        db,
        event_type="hyperdisk.credential_revoked",
        severity="warning",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        target_type="hyperdisk_credential",
        target_id=cred.id,
        action="revoke_hyperdisk_credential",
        outcome="success",
        details={"device_id": cred.device_id},
    )
    await db.commit()
    return {"revoked": True, "credential_id": cred.id}


@router.get("/files/resolve")
async def resolve_hyperdisk_file_metadata(
    path: str = Query(min_length=1, max_length=2048),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    actor.require_permission("files:read")
    norm = normalize_virtual_path(path)
    if "/" not in norm.lstrip("/"):
        raise HTTPException(status_code=404, detail="File not found.")
    parent_vpath, fname = norm.rsplit("/", 1)
    pfolder = (
        await db.execute(
            select(VirtualFolder).where(
                VirtualFolder.virtual_path == parent_vpath, VirtualFolder.is_trashed.is_(False)
            )
        )
    ).scalar_one_or_none()
    if not pfolder:
        raise HTTPException(status_code=404, detail="Parent folder not found.")
    vf = (
        await db.execute(
            select(VirtualFile)
            .where(VirtualFile.folder_id == pfolder.id, VirtualFile.name == fname, VirtualFile.is_trashed.is_(False))
            .limit(1)
        )
    ).scalar_one_or_none()
    if not vf:
        raise HTTPException(status_code=404, detail="Virtual file not found.")
    actor.assert_file_access(vf, pfolder, write=False)
    primary = next((m for m in vf.mappings if m.is_primary), vf.mappings[0] if vf.mappings else None)
    acct_kind = "google"
    if primary:
        acct = (
            await db.execute(select(GoogleAccount).where(GoogleAccount.id == primary.google_account_id))
        ).scalar_one_or_none()
        if acct:
            acct_kind = acct.provider_kind
    return {
        "file_id": vf.id,
        "virtual_path": norm,
        "name": vf.name,
        "size_bytes": int(vf.size_bytes),
        "version_number": int(vf.version_number or 1),
        "etag": _file_etag(vf),
        "sha256_checksum": vf.sha256_checksum,
        "mime_type": vf.mime_type,
        "modified_at": vf.modified_at.isoformat(),
        "provider_kind": acct_kind,
        "supports_range_reads": not vf.is_google_native,
    }


@router.get("/files/{file_id}/range")
async def revision_aware_range_read(
    file_id: str,
    request: Request,
    range_hdr: Optional[str] = Header(default=None, alias="Range"),
    if_match: Optional[str] = Header(default=None, alias="If-Match"),
    if_none_match: Optional[str] = Header(default=None, alias="If-None-Match"),
    if_range: Optional[str] = Header(default=None, alias="If-Range"),
    expected_version: Optional[int] = Query(default=None, ge=1),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    """Revision-aware HTTP 206 partial-content streaming endpoint for HyperDisk X."""
    actor.require_permission("files:download")
    vf = (await db.execute(select(VirtualFile).where(VirtualFile.id == file_id))).scalar_one_or_none()
    if not vf or vf.is_trashed:
        raise HTTPException(status_code=404, detail="File not found.")
    pfolder = (await db.execute(select(VirtualFolder).where(VirtualFolder.id == vf.folder_id))).scalar_one()
    actor.assert_file_access(vf, pfolder, write=False)

    current_ver = int(vf.version_number or 1)
    if expected_version is not None and current_ver != expected_version:
        raise HTTPException(
            status_code=412,
            detail=f"File revision mismatch: expected v{expected_version}, current is v{current_ver}.",
        )

    etag = _file_etag(vf)
    last_mod = _http_date(vf.modified_at)
    if if_match and not _etag_matches(if_match, etag):
        raise HTTPException(status_code=412, detail="ETag precondition failed.")
    if if_none_match and _etag_matches(if_none_match, etag):
        return Response(status_code=304, headers={"ETag": etag, "Last-Modified": last_mod})

    file_size = int(vf.size_bytes)
    file_mime = vf.mime_type
    eff_range_hdr = range_hdr
    if eff_range_hdr and if_range:
        if not _etag_matches(if_range, etag) and if_range.strip() != last_mod:
            eff_range_hdr = None

    byte_range: Optional[Tuple[int, int]] = None
    if eff_range_hdr:
        m = re.match(r"^bytes=(\d*)-(\d*)$", eff_range_hdr.strip(), re.IGNORECASE)
        if m and (m.group(1) or m.group(2)):
            if file_size <= 0:
                return Response(
                    status_code=416,
                    headers={"Content-Range": "bytes */0", "ETag": etag, "X-DriveBank-Revision": str(current_ver)},
                )
            if not m.group(1):
                s_b = max(0, file_size - int(m.group(2)))
                e_b = file_size - 1
            else:
                s_b = int(m.group(1))
                e_b = int(m.group(2)) if m.group(2) else file_size - 1
            if s_b >= file_size or s_b > e_b:
                return Response(
                    status_code=416,
                    headers={
                        "Content-Range": f"bytes */{file_size}",
                        "ETag": etag,
                        "X-DriveBank-Revision": str(current_ver),
                    },
                )
            byte_range = (s_b, min(e_b, file_size - 1))

    resp_headers = {
        "Accept-Ranges": "bytes",
        "ETag": etag,
        "Last-Modified": last_mod,
        "X-DriveBank-File-Id": vf.id,
        "X-DriveBank-Revision": str(current_ver),
    }

    if file_size == 0:
        async def _empty() -> AsyncIterator[bytes]:
            if False:
                yield b""

        return StreamingResponse(_empty(), status_code=200, media_type=file_mime, headers={**resp_headers, "Content-Length": "0"})

    candidates = sorted(vf.mappings, key=lambda mp: (not mp.is_primary))
    chosen_acct: Optional[GoogleAccount] = None
    chosen_map: Optional[ProviderFileMapping] = None
    access_token: Optional[str] = None
    for mp in candidates:
        acct = (
            await db.execute(select(GoogleAccount).where(GoogleAccount.id == mp.google_account_id))
        ).scalar_one_or_none()
        if not acct or not acct.is_enabled or acct.status in {"revoked", "disabled", "reauth_required"}:
            continue
        prov = get_provider_for_account(acct)
        try:
            access_token = await prov.prepare_download_token(db, acct)
            chosen_acct = acct
            chosen_map = mp
            break
        except ProviderError:
            continue

    if not chosen_acct or not chosen_map or not access_token:
        await db.commit()
        raise HTTPException(status_code=503, detail="Underlying storage account unavailable.")

    prov = get_provider_for_account(chosen_acct)
    pfid = chosen_map.provider_file_id
    skey = chosen_map.storage_key
    await db.commit()
    await db.close()

    if chosen_acct.provider_kind == "sandbox":
        raw_stream = prov.stream_download_with_token(
            access_token, provider_file_id=pfid, storage_key=skey, byte_range=byte_range
        )
    else:
        raw_stream = prov.stream_download_with_token(
            access_token, provider_file_id=pfid, byte_range=byte_range
        )

    async def _cancellable_stream() -> AsyncIterator[bytes]:
        async for chunk in raw_stream:
            if await request.is_disconnected():
                break
            yield chunk

    if byte_range is not None:
        s_b, e_b = byte_range
        return StreamingResponse(
            _cancellable_stream(),
            status_code=206,
            media_type=file_mime,
            headers={
                **resp_headers,
                "Content-Range": f"bytes {s_b}-{e_b}/{file_size}",
                "Content-Length": str(e_b - s_b + 1),
            },
        )
    return StreamingResponse(
        _cancellable_stream(),
        status_code=200,
        media_type=file_mime,
        headers={**resp_headers, "Content-Length": str(file_size)},
    )


@router.get("/applications")
async def list_hyperdisk_app_profiles(
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    actor.require_permission("files:list")
    rows = (
        await db.execute(select(HyperDiskAppProfile).order_by(HyperDiskAppProfile.updated_at.desc()).limit(200))
    ).scalars().all()
    return [
        {
            "id": p.id,
            "app_key": p.app_key,
            "name": p.name,
            "virtual_path": p.virtual_path,
            "executable_rel_path": p.executable_rel_path,
            "execution_mode": p.execution_mode,
            "compatibility_level": p.compatibility_level,
            "logical_bytes": int(p.logical_bytes),
            "install_status": p.install_status,
            "manifest_json": p.manifest_json,
            "manifest_sha256": p.manifest_sha256,
            "created_at": p.created_at.isoformat(),
            "updated_at": p.updated_at.isoformat(),
        }
        for p in rows
    ]


@router.post("/applications/sync-manifest")
async def sync_hyperdisk_app_manifest(
    payload: SyncAppManifestRequest,
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    actor.require_permission("files:write")
    canonical = json.dumps(payload.manifest_json, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    existing = (
        await db.execute(select(HyperDiskAppProfile).where(HyperDiskAppProfile.app_key == payload.app_key))
    ).scalar_one_or_none()
    now = utcnow()
    if existing:
        existing.name = payload.name
        existing.virtual_path = normalize_virtual_path(payload.virtual_path)
        existing.executable_rel_path = payload.executable_rel_path
        existing.execution_mode = payload.execution_mode
        existing.compatibility_level = payload.compatibility_level
        existing.logical_bytes = payload.logical_bytes
        existing.install_status = payload.install_status
        existing.manifest_json = payload.manifest_json
        existing.manifest_sha256 = digest
        existing.updated_at = now
        prof = existing
    else:
        prof = HyperDiskAppProfile(
            app_key=payload.app_key,
            name=payload.name,
            virtual_path=normalize_virtual_path(payload.virtual_path),
            executable_rel_path=payload.executable_rel_path,
            execution_mode=payload.execution_mode,
            compatibility_level=payload.compatibility_level,
            logical_bytes=payload.logical_bytes,
            install_status=payload.install_status,
            manifest_json=payload.manifest_json,
            manifest_sha256=digest,
            created_by_user_id=actor.actor_id,
        )
        db.add(prof)
    await db.commit()
    return {
        "id": prof.id,
        "app_key": prof.app_key,
        "manifest_sha256": prof.manifest_sha256,
        "updated_at": prof.updated_at.isoformat(),
    }
