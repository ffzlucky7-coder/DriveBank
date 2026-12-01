from __future__ import annotations

import hashlib
import os
import re
import secrets
import time
import uuid
from datetime import timedelta
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

import aiofiles
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.config import get_settings
from drivebank_api.core.security import (
    normalize_virtual_path,
    sanitize_virtual_name,
    sha256_hex,
    utcnow,
)
from drivebank_api.models.entities import (
    DESTINATION_PHYSICAL_PROVIDER_FOLDER,
    DESTINATION_VIRTUAL_POOLED_FOLDER,
    FileVersion,
    GoogleAccount,
    Project,
    ProjectManifest,
    ProviderFileMapping,
    ReplicationRecord,
    SystemSetting,
    TransferJob,
    TrashRecord,
    UploadSession,
    VirtualFile,
    VirtualFolder,
)
from drivebank_api.providers.google_drive import ProviderError, get_provider_for_account
from drivebank_api.services.allocator import (
    AllocationError,
    allocate_storage_reservation,
    release_reservation,
)

PROJECT_STANDARD_DIRS: List[str] = []

PROTECTED_SYSTEM_PATHS = {
    "/DriveBank",
    "/DriveBank/All Drives",
    "/DriveBank/Projects",
}


class VFSError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


def slugify(text: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", text.strip()).strip("-").lower()
    return cleaned or f"item-{uuid.uuid4().hex[:6]}"


async def resolve_folder_by_path_or_id(
    db: AsyncSession,
    *,
    folder_id: Optional[str] = None,
    virtual_path: Optional[str] = None,
) -> VirtualFolder:
    if folder_id:
        folder = (
            await db.execute(select(VirtualFolder).where(VirtualFolder.id == folder_id))
        ).scalar_one_or_none()
        if not folder:
            raise VFSError(f"Virtual folder '{folder_id}' not found.", status_code=404)
        return folder

    norm = normalize_virtual_path(virtual_path or "/DriveBank")
    folder = (
        await db.execute(
            select(VirtualFolder).where(
                VirtualFolder.virtual_path == norm,
                VirtualFolder.is_trashed.is_(False),
            ).limit(1)
        )
    ).scalar_one_or_none()
    if not folder:
        raise VFSError(f"Virtual path '{norm}' not found.", status_code=404)
    return folder


async def ensure_physical_folder_bound(db: AsyncSession, folder: VirtualFolder) -> VirtualFolder:
    """
    Guarantees that any folder inside a connected Google Drive mount (`/DriveBank/All Drives/<Account>/...`)
    has an authoritative `google_account_id`, real `provider_folder_id` on Google Drive, and
    `destination_type = PHYSICAL_PROVIDER_FOLDER`. Self-heals any unlinked subfolder created by V2.
    """
    if folder.google_account_id and folder.provider_folder_id:
        changed = False
        if folder.destination_type != DESTINATION_PHYSICAL_PROVIDER_FOLDER:
            folder.destination_type = DESTINATION_PHYSICAL_PROVIDER_FOLDER
            changed = True
        if folder.provider_folder_id == "root" and not folder.capabilities_json:
            folder.capabilities_json = {"canAddChildren": True, "canEdit": True}
            changed = True
        elif folder.provider_folder_id != "root" and not folder.capabilities_json:
            acct_chk = (
                await db.execute(select(GoogleAccount).where(GoogleAccount.id == folder.google_account_id))
            ).scalar_one_or_none()
            if acct_chk and acct_chk.is_enabled and acct_chk.status == "healthy":
                try:
                    prov_chk = get_provider_for_account(acct_chk)
                    if hasattr(prov_chk, "get_provider_item_metadata"):
                        meta = await prov_chk.get_provider_item_metadata(db, acct_chk, folder.provider_folder_id)
                        if meta is not None:
                            folder.capabilities_json = dict(meta.capabilities or {})
                            folder.is_shared_with_me = bool(meta.shared_with_me)
                            if meta.shortcut_target_id:
                                folder.shortcut_target_id = meta.shortcut_target_id
                            if meta.shared_drive_id:
                                folder.shared_drive_id = meta.shared_drive_id
                            changed = True
                except Exception:
                    pass
        if changed:
            await db.flush()
        return folder

    if not (folder.namespace == "all_drives" or folder.virtual_path.startswith("/DriveBank/All Drives/")):
        return folder
    if folder.virtual_path == "/DriveBank/All Drives":
        return folder

    # Walk ancestor chain up to the physical Google Drive mount folder
    chain: List[VirtualFolder] = []
    cur: Optional[VirtualFolder] = folder
    anchor: Optional[VirtualFolder] = None
    while cur is not None:
        if cur.virtual_path in {"/DriveBank/All Drives", "/DriveBank"}:
            break
        if cur.google_account_id and cur.provider_folder_id:
            anchor = cur
            break
        chain.append(cur)
        if not cur.parent_id:
            break
        cur = (await db.execute(select(VirtualFolder).where(VirtualFolder.id == cur.parent_id))).scalar_one_or_none()

    if anchor is None or not anchor.google_account_id:
        # Check if the top folder directly under /DriveBank/All Drives/<MountName> matches a connected GoogleAccount
        top_node = chain[-1] if chain else None
        if top_node is not None:
            accts_all = (await db.execute(select(GoogleAccount).where(GoogleAccount.is_enabled.is_(True)))).scalars().all()
            matched_acct = next(
                (
                    a
                    for a in accts_all
                    if top_node.name in {a.display_name, a.email, f"{a.display_name} ({a.email})", f"{a.email}"}
                    or a.email in top_node.name
                ),
                None,
            )
            if matched_acct is not None:
                top_node.google_account_id = matched_acct.id
                top_node.provider_folder_id = "root"
                top_node.destination_type = DESTINATION_PHYSICAL_PROVIDER_FOLDER
                top_node.capabilities_json = {"canAddChildren": True, "canEdit": True}
                anchor = top_node
                chain.pop()
                await db.flush()

    if anchor is None or not anchor.google_account_id:
        raise VFSError(
            f"Physical Google Drive mount not found for path '{folder.virtual_path}'. Select a connected Google Drive folder.",
            status_code=404,
        )

    acct = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == anchor.google_account_id))).scalar_one_or_none()
    if not acct or not acct.is_enabled or acct.status != "healthy":
        raise VFSError(
            f"Target Google Drive account is unavailable ({acct.status if acct else 'missing'}). Reauthorize in Google Accounts.",
            status_code=409,
        )
    if acct.access_mode != "read_write":
        raise VFSError(
            f"Google Drive account '{acct.email}' is in read-only mode. Switch to Read-Write mode to create subfolders or upload.",
            status_code=403,
        )

    provider = get_provider_for_account(acct)
    parent_pfid = anchor.shortcut_target_id or anchor.provider_folder_id or "root"
    for node in reversed(chain):
        try:
            created_pfid = await provider.create_provider_folder(
                db, acct, node.name, parent_provider_id=parent_pfid
            )
        except ProviderError as exc:
            raise VFSError(str(exc), status_code=exc.status_code) from exc
        node.google_account_id = acct.id
        node.provider_folder_id = created_pfid
        node.destination_type = DESTINATION_PHYSICAL_PROVIDER_FOLDER
        node.capabilities_json = {"canAddChildren": True, "canEdit": True, "canTrash": True}
        parent_pfid = created_pfid
    await db.flush()
    return folder


async def create_child_virtual_or_physical_folder(
    db: AsyncSession,
    parent: VirtualFolder,
    raw_name: str,
    *,
    workspace_slug: Optional[str] = None,
    user_id: Optional[str] = None,
    connector_id: Optional[str] = None,
) -> VirtualFolder:
    """
    Creates a child folder:
    - Under a PHYSICAL_PROVIDER_FOLDER: creates (or binds existing) real Google Drive subfolder inside `parent.provider_folder_id`.
    - Under a VIRTUAL_POOLED_FOLDER: creates a logical DriveBank pooled folder.
    """
    clean_name = sanitize_virtual_name(raw_name)
    await ensure_physical_folder_bound(db, parent)

    existing = (
        await db.execute(
            select(VirtualFolder).where(
                VirtualFolder.parent_id == parent.id,
                VirtualFolder.name == clean_name,
            ).limit(1)
        )
    ).scalar_one_or_none()
    if existing is not None:
        if existing.is_trashed:
            existing.is_trashed = False
        await ensure_physical_folder_bound(db, existing)
        await db.flush()
        return existing

    target_vpath = f"{parent.virtual_path.rstrip('/')}/{clean_name}"
    if parent.is_physical_provider_folder and parent.google_account_id:
        caps = parent.capabilities_json or {}
        if caps.get("canAddChildren") is False:
            raise VFSError(
                f"Google Drive folder '{parent.name}' does not permit creating subfolders (canAddChildren=false).",
                status_code=403,
            )
        acct = (
            await db.execute(select(GoogleAccount).where(GoogleAccount.id == parent.google_account_id))
        ).scalar_one_or_none()
        if not acct or not acct.is_enabled or acct.status != "healthy":
            raise VFSError("Target Google Drive account is unavailable or requires reauthorization.", status_code=409)
        if acct.access_mode != "read_write":
            raise VFSError(
                f"Google Drive account '{acct.email}' is in read-only mode. Enable Read-Write access first.",
                status_code=403,
            )
        provider = get_provider_for_account(acct)
        effective_parent_pfid = parent.shortcut_target_id or parent.provider_folder_id or "root"
        try:
            created_pfid = await provider.create_provider_folder(
                db, acct, clean_name, parent_provider_id=effective_parent_pfid
            )
        except ProviderError as exc:
            raise VFSError(str(exc), status_code=exc.status_code) from exc

        nf = VirtualFolder(
            parent_id=parent.id,
            name=clean_name,
            virtual_path=target_vpath,
            namespace="all_drives",
            destination_type=DESTINATION_PHYSICAL_PROVIDER_FOLDER,
            google_account_id=acct.id,
            provider_folder_id=created_pfid,
            shared_drive_id=parent.shared_drive_id,
            capabilities_json={"canAddChildren": True, "canEdit": True, "canTrash": True},
            created_by_user_id=user_id,
            created_by_connector_id=connector_id,
        )
        db.add(nf)
        await db.flush()
        return nf

    nf = VirtualFolder(
        parent_id=parent.id,
        name=clean_name,
        virtual_path=target_vpath,
        namespace=parent.namespace if parent.namespace != "system" else "workspace",
        destination_type=DESTINATION_VIRTUAL_POOLED_FOLDER,
        workspace_slug=workspace_slug or parent.workspace_slug,
        project_id=parent.project_id,
        created_by_user_id=user_id,
        created_by_connector_id=connector_id,
    )
    db.add(nf)
    await db.flush()
    return nf


async def ensure_virtual_folder_chain(
    db: AsyncSession,
    virtual_path: str,
    *,
    workspace_slug: Optional[str] = None,
    project_id: Optional[str] = None,
    user_id: Optional[str] = None,
    connector_id: Optional[str] = None,
) -> VirtualFolder:
    norm = normalize_virtual_path(virtual_path)
    if norm in {"/DriveBank", "/DriveBank/All Drives", "/DriveBank/Projects"}:
        return await resolve_folder_by_path_or_id(db, virtual_path=norm)

    segments = [s for s in norm.split("/") if s]
    current = await resolve_folder_by_path_or_id(db, virtual_path="/DriveBank")
    for idx, seg in enumerate(segments[1:], start=1):
        clean_seg = sanitize_virtual_name(seg)
        existing = (
            await db.execute(
                select(VirtualFolder).where(
                    VirtualFolder.parent_id == current.id,
                    VirtualFolder.name == clean_seg,
                    VirtualFolder.is_trashed.is_(False),
                ).limit(1)
            )
        ).scalar_one_or_none()
        if existing is None:
            # Never auto-create fake Google Account root mounts directly under /DriveBank/All Drives!
            if current.virtual_path == "/DriveBank/All Drives":
                raise VFSError(
                    f"Connected Google Drive mount '{clean_seg}' does not exist under /DriveBank/All Drives. "
                    f"Use drivebank_list_authorized_folders to get the exact folder_id or virtual_path.",
                    status_code=404,
                )
            existing = await create_child_virtual_or_physical_folder(
                db,
                current,
                clean_seg,
                workspace_slug=workspace_slug,
                user_id=user_id,
                connector_id=connector_id,
            )
            if project_id and not existing.project_id and not existing.is_physical_provider_folder:
                existing.project_id = project_id
                await db.flush()
        else:
            await ensure_physical_folder_bound(db, existing)
        current = existing
    return current


async def create_muse_project(
    db: AsyncSession,
    *,
    name: str,
    workspace_slug: str,
    description: Optional[str] = None,
    preferred_account_id: Optional[str] = None,
    allocation_policy: str = "project_affinity",
    replication_enabled: bool = False,
    owner_user_id: Optional[str] = None,
    owner_connector_id: Optional[str] = None,
) -> Tuple[Project, VirtualFolder]:
    clean_name = sanitize_virtual_name(name)
    clean_ws = sanitize_virtual_name(workspace_slug)
    proj_slug = f"{slugify(clean_ws)}-{slugify(clean_name)}"
    dup = (await db.execute(select(Project).where(Project.slug == proj_slug))).scalar_one_or_none()
    if dup:
        proj_slug = f"{proj_slug}-{uuid.uuid4().hex[:6]}"

    ws_folder = await ensure_virtual_folder_chain(
        db,
        f"/DriveBank/Projects/{clean_ws}",
        workspace_slug=clean_ws,
        user_id=owner_user_id,
        connector_id=owner_connector_id,
    )
    proj_folder = VirtualFolder(
        parent_id=ws_folder.id,
        name=clean_name,
        virtual_path=f"{ws_folder.virtual_path}/{clean_name}",
        namespace="projects",
        workspace_slug=clean_ws,
        created_by_user_id=owner_user_id,
        created_by_connector_id=owner_connector_id,
    )
    db.add(proj_folder)
    await db.flush()

    proj = Project(
        slug=proj_slug,
        name=clean_name,
        description=description,
        workspace_slug=clean_ws,
        root_folder_id=proj_folder.id,
        preferred_account_id=preferred_account_id,
        allocation_policy=allocation_policy,
        owner_user_id=owner_user_id,
        owner_connector_id=owner_connector_id,
        replication_enabled=replication_enabled,
        status="active",
    )
    db.add(proj)
    await db.flush()
    proj_folder.project_id = proj.id

    for sub in PROJECT_STANDARD_DIRS:
        db.add(
            VirtualFolder(
                parent_id=proj_folder.id,
                name=sub,
                virtual_path=f"{proj_folder.virtual_path}/{sub}",
                namespace="projects",
                workspace_slug=clean_ws,
                project_id=proj.id,
                created_by_user_id=owner_user_id,
                created_by_connector_id=owner_connector_id,
            )
        )
    await db.flush()
    return proj, proj_folder


async def start_upload_session(
    db: AsyncSession,
    *,
    folder: VirtualFolder,
    filename: str,
    total_bytes: int,
    mime_type: str = "application/octet-stream",
    expected_sha256: Optional[str] = None,
    allocation_policy: Optional[str] = None,
    explicit_account_id: Optional[str] = None,
    idempotency_key: Optional[str] = None,
    user_id: Optional[str] = None,
    connector_id: Optional[str] = None,
) -> Tuple[UploadSession, TransferJob, str]:
    clean_filename = sanitize_virtual_name(filename)

    if idempotency_key:
        existing_job = (
            await db.execute(
                select(TransferJob).where(TransferJob.idempotency_key == idempotency_key)
            )
        ).scalar_one_or_none()
        if existing_job:
            existing_sess = (
                await db.execute(
                    select(UploadSession).where(UploadSession.transfer_job_id == existing_job.id)
                )
            ).scalar_one_or_none()
            if existing_sess:
                return existing_sess, existing_job, ""

    project = None
    if folder.project_id:
        project = (
            await db.execute(select(Project).where(Project.id == folder.project_id))
        ).scalar_one_or_none()

    account, reservation = await allocate_storage_reservation(
        db,
        file_size_bytes=total_bytes,
        filename=clean_filename,
        mime_type=mime_type,
        policy=allocation_policy,
        workspace_slug=folder.workspace_slug,
        project=project,
        explicit_account_id=explicit_account_id or folder.google_account_id,
        user_id=user_id,
        connector_id=connector_id,
    )

    now = utcnow()
    job = TransferJob(
        idempotency_key=idempotency_key,
        job_type="upload",
        status="active",
        workspace_slug=folder.workspace_slug,
        destination_folder_id=folder.id,
        target_account_id=account.id,
        reservation_id=reservation.id,
        requested_by_user_id=user_id,
        requested_by_connector_id=connector_id,
        filename=clean_filename,
        total_bytes=total_bytes,
        transferred_bytes=0,
        expected_sha256=expected_sha256,
        verification_status="pending",
        started_at=now,
    )
    db.add(job)
    await db.flush()

    settings = get_settings()
    single_use_token = secrets.token_urlsafe(32)
    staging_path = Path(settings.drivebank_staging_dir) / f"upload_{uuid.uuid4().hex}.part"
    session = UploadSession(
        transfer_job_id=job.id,
        target_account_id=account.id,
        reservation_id=reservation.id,
        folder_id=folder.id,
        project_id=folder.project_id,
        workspace_slug=folder.workspace_slug,
        filename=clean_filename,
        mime_type=mime_type,
        total_bytes=total_bytes,
        received_bytes=0,
        chunk_size_bytes=settings.drivebank_upload_chunk_bytes,
        expected_sha256=expected_sha256,
        temp_staging_path=str(staging_path),
        single_use_token_hash=sha256_hex(single_use_token),
        status="open",
        expires_at=now + timedelta(seconds=settings.drivebank_reservation_ttl_seconds),
    )
    db.add(session)
    await db.flush()
    reservation.upload_session_id = session.id
    # Create empty staging file
    staging_path.parent.mkdir(parents=True, exist_ok=True)
    staging_path.touch()
    await db.flush()
    return session, job, single_use_token


async def append_upload_chunk(
    db: AsyncSession,
    session: UploadSession,
    *,
    offset: int,
    chunk_stream: AsyncIterator[bytes],
) -> UploadSession:
    if session.status in {"completed", "aborted", "expired"}:
        raise VFSError(f"Upload session is {session.status}.", status_code=409)
    if offset != session.received_bytes:
        raise VFSError(
            f"Invalid chunk offset {offset}; expected {session.received_bytes}.",
            status_code=409,
        )

    staging_path = Path(session.temp_staging_path or "")
    staging_path.parent.mkdir(parents=True, exist_ok=True)
    if offset == 0 and not staging_path.exists():
        staging_path.touch()
    job = (
        await db.execute(select(TransferJob).where(TransferJob.id == session.transfer_job_id))
    ).scalar_one()

    t0 = time.perf_counter()
    written = 0
    session.status = "uploading"
    async with aiofiles.open(staging_path, "r+b") as fh:
        await fh.seek(offset)
        async for data in chunk_stream:
            if not data:
                continue
            if session.received_bytes + written + len(data) > session.total_bytes:
                raise VFSError("Uploaded bytes exceed declared session total_bytes.", status_code=413)
            await fh.write(data)
            written += len(data)

    elapsed = max(0.001, time.perf_counter() - t0)
    session.received_bytes += written
    job.transferred_bytes = session.received_bytes
    job.speed_bps = int(written / elapsed)
    remaining = max(0, session.total_bytes - session.received_bytes)
    job.eta_seconds = int(remaining / max(1, job.speed_bps)) if remaining > 0 else 0
    await db.flush()
    return session


async def finalize_upload_session(
    db: AsyncSession, session: UploadSession
) -> Tuple[VirtualFile, TransferJob]:
    if session.status == "completed":
        job = (
            await db.execute(select(TransferJob).where(TransferJob.id == session.transfer_job_id))
        ).scalar_one()
        vf = (
            await db.execute(select(VirtualFile).where(VirtualFile.id == job.virtual_file_id))
        ).scalar_one()
        return vf, job

    if session.received_bytes != session.total_bytes:
        raise VFSError(
            f"Cannot finalize incomplete upload ({session.received_bytes}/{session.total_bytes} bytes received).",
            status_code=409,
        )

    staging_path = Path(session.temp_staging_path or "")
    if session.total_bytes == 0 and not staging_path.exists():
        staging_path.parent.mkdir(parents=True, exist_ok=True)
        staging_path.touch()
    job = (
        await db.execute(select(TransferJob).where(TransferJob.id == session.transfer_job_id))
    ).scalar_one()
    account = (
        await db.execute(select(GoogleAccount).where(GoogleAccount.id == session.target_account_id))
    ).scalar_one()
    folder = (
        await db.execute(select(VirtualFolder).where(VirtualFolder.id == session.folder_id))
    ).scalar_one()

    job.status = "verifying"
    session.status = "finalizing"
    await db.flush()

    # Compute streaming SHA-256 over staged file using bounded 256 KB buffer
    hasher = hashlib.sha256()
    chunk_sz = get_settings().drivebank_stream_chunk_bytes
    async with aiofiles.open(staging_path, "rb") as fh:
        while True:
            buf = await fh.read(chunk_sz)
            if not buf:
                break
            hasher.update(buf)
    actual_sha256 = hasher.hexdigest()

    expected = session.expected_sha256 or job.expected_sha256
    if expected and expected.lower() != actual_sha256.lower():
        job.status = "failed"
        job.verification_status = "mismatch"
        job.failure_reason = f"SHA-256 mismatch: expected {expected}, computed {actual_sha256}"
        session.status = "aborted"
        await release_reservation(db, session.reservation_id, "released")
        staging_path.unlink(missing_ok=True)
        await db.flush()
        raise VFSError(job.failure_reason, status_code=422)

    provider = get_provider_for_account(account)
    try:
        provider_fid, _prov_sha = await provider.upload_stream_from_path(
            db,
            account,
            local_path=staging_path,
            filename=session.filename,
            mime_type=session.mime_type,
            total_bytes=session.total_bytes,
            parent_provider_id=folder.provider_folder_id if folder.google_account_id == account.id else None,
        )
    except ProviderError as exc:
        job.retry_count += 1
        job.status = "failed"
        job.failure_reason = str(exc)
        await release_reservation(db, session.reservation_id, "released")
        await db.flush()
        raise VFSError(str(exc), status_code=exc.status_code)
    finally:
        # Always clean temporary staging file after provider upload finishes
        staging_path.unlink(missing_ok=True)

    ownership = "muse_generated" if job.requested_by_connector_id else "user_uploaded"
    vfile = VirtualFile(
        folder_id=folder.id,
        project_id=session.project_id,
        workspace_slug=session.workspace_slug,
        name=session.filename,
        mime_type=session.mime_type,
        size_bytes=session.total_bytes,
        sha256_checksum=actual_sha256,
        ownership=ownership,
        write_authorized=True,
        effective_capabilities_json={"canEdit": True, "canTrash": True, "canDownload": True},
        sync_status="synced",
        is_trashed=False,
        provider_available=True,
        version_number=1,
    )
    db.add(vfile)
    await db.flush()

    db.add(
        ProviderFileMapping(
            virtual_file_id=vfile.id,
            google_account_id=account.id,
            provider_file_id=provider_fid,
            provider_parent_id=folder.provider_folder_id,
            is_primary=True,
        )
    )
    db.add(
        FileVersion(
            virtual_file_id=vfile.id,
            version_number=1,
            provider_revision_id=provider_fid,
            size_bytes=session.total_bytes,
            sha256_checksum=actual_sha256,
            created_by=job.requested_by_connector_id or job.requested_by_user_id or "system",
        )
    )
    await db.flush()
    await db.refresh(vfile, attribute_names=["mappings"])

    if session.project_id:
        proj = (await db.execute(select(Project).where(Project.id == session.project_id))).scalar_one_or_none()
        if proj:
            proj.total_bytes += session.total_bytes
            proj.file_count += 1
            if proj.replication_enabled:
                await _maybe_replicate_file(db, vfile, account)
                await db.refresh(vfile, attribute_names=["mappings"])

    await release_reservation(db, session.reservation_id, "committed")
    session.status = "completed"
    session.single_use_token_hash = None
    job.virtual_file_id = vfile.id
    job.status = "completed"
    job.verified_sha256 = actual_sha256
    job.verification_status = "verified"
    job.completed_at = utcnow()
    job.eta_seconds = 0
    await db.flush()
    return vfile, job


async def _maybe_replicate_file(
    db: AsyncSession, vfile: VirtualFile, primary_account: GoogleAccount
) -> Optional[ReplicationRecord]:
    """Create a verified secondary copy on an independent healthy account when project replication is enabled."""
    try:
        secondary_acct, res = await allocate_storage_reservation(
            db,
            file_size_bytes=vfile.size_bytes,
            filename=vfile.name,
            mime_type=vfile.mime_type,
            policy="max_available",
            exclude_account_ids={primary_account.id},
        )
    except AllocationError:
        return None

    primary_map = next((m for m in vfile.mappings if m.is_primary), None)
    if not primary_map:
        await release_reservation(db, res.id, "released")
        return None

    src_provider = get_provider_for_account(primary_account)
    dst_provider = get_provider_for_account(secondary_acct)
    tmp_path = Path(get_settings().drivebank_staging_dir) / f"rep_{uuid.uuid4().hex}.part"
    hasher = hashlib.sha256()
    try:
        async with aiofiles.open(tmp_path, "wb") as fh:
            async for chunk in src_provider.stream_download(
                db, primary_account, provider_file_id=primary_map.provider_file_id, storage_key=primary_map.storage_key
            ):
                hasher.update(chunk)
                await fh.write(chunk)
        digest = hasher.hexdigest()
        if vfile.sha256_checksum and digest != vfile.sha256_checksum:
            raise VFSError("Primary checksum mismatch during replication.")
        rep_fid, _ = await dst_provider.upload_stream_from_path(
            db,
            secondary_acct,
            local_path=tmp_path,
            filename=vfile.name,
            mime_type=vfile.mime_type,
            total_bytes=vfile.size_bytes,
        )
        rec = ReplicationRecord(
            virtual_file_id=vfile.id,
            primary_account_id=primary_account.id,
            replica_account_id=secondary_acct.id,
            replica_provider_file_id=rep_fid,
            replica_size_bytes=vfile.size_bytes,
            sha256_checksum=digest,
            status="verified",
            verified_at=utcnow(),
        )
        db.add(rec)
        db.add(
            ProviderFileMapping(
                virtual_file_id=vfile.id,
                google_account_id=secondary_acct.id,
                provider_file_id=rep_fid,
                is_primary=False,
            )
        )
        await release_reservation(db, res.id, "committed")
        await db.flush()
        return rec
    finally:
        tmp_path.unlink(missing_ok=True)


async def execute_cross_account_transfer(
    db: AsyncSession,
    *,
    vfile: VirtualFile,
    target_account_id: str,
    destination_folder: Optional[VirtualFolder] = None,
    delete_source_after_verify: bool = False,
    user_id: Optional[str] = None,
) -> TransferJob:
    """Stream file across two Google Drive accounts using bounded memory, verifying SHA-256 before updating primary mapping."""
    if not vfile.write_authorized and delete_source_after_verify:
        raise VFSError("Write authorization is required to remove source file after cross-account transfer.", status_code=403)

    primary_map = next((m for m in vfile.mappings if m.is_primary), None)
    if not primary_map:
        raise VFSError("File has no primary provider mapping.", status_code=404)
    if primary_map.google_account_id == target_account_id:
        raise VFSError("Source and target Google Drive accounts are identical; use virtual move instead.", status_code=400)

    src_acct = (
        await db.execute(select(GoogleAccount).where(GoogleAccount.id == primary_map.google_account_id))
    ).scalar_one()
    dst_acct, reservation = await allocate_storage_reservation(
        db,
        file_size_bytes=vfile.size_bytes,
        filename=vfile.name,
        mime_type=vfile.mime_type,
        explicit_account_id=target_account_id,
        user_id=user_id,
    )

    job = TransferJob(
        job_type="cross_account_move" if delete_source_after_verify else "cross_account_copy",
        status="active",
        virtual_file_id=vfile.id,
        destination_folder_id=destination_folder.id if destination_folder else vfile.folder_id,
        source_account_id=src_acct.id,
        target_account_id=dst_acct.id,
        reservation_id=reservation.id,
        requested_by_user_id=user_id,
        filename=vfile.name,
        total_bytes=vfile.size_bytes,
        expected_sha256=vfile.sha256_checksum,
        delete_source_after_verify=delete_source_after_verify,
        started_at=utcnow(),
    )
    db.add(job)
    await db.flush()

    tmp_path = Path(get_settings().drivebank_staging_dir) / f"xfer_{uuid.uuid4().hex}.part"
    src_provider = get_provider_for_account(src_acct)
    dst_provider = get_provider_for_account(dst_acct)
    hasher = hashlib.sha256()
    t0 = time.perf_counter()
    try:
        async with aiofiles.open(tmp_path, "wb") as fh:
            async for chunk in src_provider.stream_download(
                db, src_acct, provider_file_id=primary_map.provider_file_id, storage_key=primary_map.storage_key
            ):
                hasher.update(chunk)
                await fh.write(chunk)
                job.transferred_bytes += len(chunk)
        computed_sha = hasher.hexdigest()
        if vfile.sha256_checksum and computed_sha != vfile.sha256_checksum:
            raise VFSError("Integrity mismatch reading source account object.", status_code=502)

        job.status = "verifying"
        await db.flush()
        new_pfid, _ = await dst_provider.upload_stream_from_path(
            db,
            dst_acct,
            local_path=tmp_path,
            filename=vfile.name,
            mime_type=vfile.mime_type,
            total_bytes=vfile.size_bytes,
        )
        # Re-read destination stream to verify end-to-end destination integrity!
        verify_hasher = hashlib.sha256()
        async for vchunk in dst_provider.stream_download(db, dst_acct, provider_file_id=new_pfid):
            verify_hasher.update(vchunk)
        dest_sha = verify_hasher.hexdigest()
        if dest_sha != computed_sha:
            raise VFSError("Destination SHA-256 verification failed; original preserved.", status_code=502)

        if delete_source_after_verify:
            primary_map.is_primary = False
            db.add(
                ProviderFileMapping(
                    virtual_file_id=vfile.id,
                    google_account_id=dst_acct.id,
                    provider_file_id=new_pfid,
                    is_primary=True,
                )
            )
            if destination_folder:
                vfile.folder_id = destination_folder.id
            await src_provider.update_provider_metadata(db, src_acct, primary_map.provider_file_id, trashed=True)
        else:
            target_folder = destination_folder or (
                await db.execute(select(VirtualFolder).where(VirtualFolder.id == vfile.folder_id))
            ).scalar_one()
            copied_vf = VirtualFile(
                folder_id=target_folder.id,
                project_id=target_folder.project_id,
                workspace_slug=target_folder.workspace_slug,
                name=vfile.name,
                mime_type=vfile.mime_type,
                size_bytes=vfile.size_bytes,
                sha256_checksum=dest_sha,
                ownership="user_uploaded",
                write_authorized=True,
                sync_status="synced",
                provider_available=True,
            )
            db.add(copied_vf)
            await db.flush()
            db.add(
                ProviderFileMapping(
                    virtual_file_id=copied_vf.id,
                    google_account_id=dst_acct.id,
                    provider_file_id=new_pfid,
                    is_primary=True,
                )
            )

        elapsed = max(0.001, time.perf_counter() - t0)
        job.speed_bps = int(vfile.size_bytes / elapsed)
        job.verified_sha256 = dest_sha
        job.verification_status = "verified"
        job.status = "completed"
        job.completed_at = utcnow()
        await release_reservation(db, reservation.id, "committed")
        await db.flush()
        return job
    except Exception as exc:
        job.status = "failed"
        job.failure_reason = str(exc)
        await release_reservation(db, reservation.id, "released")
        await db.flush()
        raise
    finally:
        tmp_path.unlink(missing_ok=True)


def ensure_file_write_authorized(vfile: VirtualFile, *, action: str = "modify") -> None:
    """Enforce Google Drive effective capabilities and local write-authorization guard."""
    caps = vfile.effective_capabilities_json or {}
    if caps.get("canEdit") is False:
        raise VFSError(
            f"Google Drive marks '{vfile.name}' as view-only (canEdit=false); this file cannot be {action}ed.",
            status_code=403,
        )
    if action == "trash" and caps.get("canTrash") is False:
        raise VFSError(
            f"Google Drive does not permit moving '{vfile.name}' to trash (canTrash=false).",
            status_code=403,
        )
    if action == "permanent_delete" and caps.get("canDelete") is False:
        raise VFSError(
            f"Google Drive does not permit permanently deleting '{vfile.name}' (canDelete=false).",
            status_code=403,
        )
    if not vfile.write_authorized:
        raise VFSError(
            f"Pre-existing indexed Google Drive file '{vfile.name}' is read-only until write authorization is explicitly enabled.",
            status_code=403,
        )


def _account_available_bytes(account: GoogleAccount) -> Optional[int]:
    quota = getattr(account, "quota", None)
    if not quota or not quota.quota_known or quota.limit_bytes is None:
        return None
    return max(0, int(quota.limit_bytes) - int(quota.usage_bytes or 0) - int(account.reserve_bytes or 0))


def _adjust_account_quota(account: GoogleAccount, delta: int) -> None:
    quota = getattr(account, "quota", None)
    if quota is not None:
        quota.usage_bytes = max(0, int(quota.usage_bytes or 0) + delta)


async def _primary_mapping_and_account(
    db: AsyncSession, vfile: VirtualFile
) -> Tuple[Optional[ProviderFileMapping], Optional[GoogleAccount]]:
    await db.refresh(vfile, attribute_names=["mappings"])
    candidates = sorted(vfile.mappings or [], key=lambda m: (not m.is_primary))
    for mapping in candidates:
        acct = (
            await db.execute(select(GoogleAccount).where(GoogleAccount.id == mapping.google_account_id))
        ).scalar_one_or_none()
        if acct and acct.is_enabled and acct.status not in {"revoked", "disabled", "reauth_required"}:
            return mapping, acct
    return (candidates[0] if candidates else None), None


async def edit_virtual_text_file(
    db: AsyncSession,
    vfile: VirtualFile,
    *,
    content: Optional[str] = None,
    edits: Optional[List[Dict[str, Any]]] = None,
    mime_type: Optional[str] = None,
    actor_id: str = "system",
) -> Tuple[VirtualFile, int]:
    """Edit an existing writable file in-place (full content or snippet edits) and push to Google Drive."""
    ensure_file_write_authorized(vfile, action="edit")
    if vfile.is_trashed:
        raise VFSError("Cannot edit a trashed file; restore it first.", status_code=409)
    if content is None and not edits:
        raise VFSError("Provide either full 'content' or a non-empty 'edits' patch list.", status_code=400)

    applied_count = 0
    if edits:
        stream, _acct = await stream_virtual_file(db, vfile)
        chunks: List[bytes] = []
        async for part in stream:
            chunks.append(part)
        try:
            text = b"".join(chunks).decode("utf-8")
        except UnicodeDecodeError as exc:
            raise VFSError(f"File '{vfile.name}' is not UTF-8 text and cannot be patch-edited.", status_code=415) from exc
        for op in edits:
            old_text = str(op.get("old_text") or "")
            new_text = str(op.get("new_text") if op.get("new_text") is not None else "")
            replace_all = bool(op.get("replace_all", False))
            if not old_text:
                raise VFSError("Each diff edit requires a non-empty 'old_text'.", status_code=400)
            hits = text.count(old_text)
            if hits == 0:
                raise VFSError(f"Snippet not found in '{vfile.name}': {old_text[:60]!r}", status_code=409)
            if hits > 1 and not replace_all:
                raise VFSError(
                    f"Snippet matched {hits} occurrences in '{vfile.name}'; set replace_all=true or include more context.",
                    status_code=409,
                )
            text = text.replace(old_text, new_text) if replace_all else text.replace(old_text, new_text, 1)
            applied_count += hits if replace_all else 1
    else:
        text = content or ""
        applied_count = 1

    payload = text.encode("utf-8")
    total_bytes = len(payload)
    new_sha = hashlib.sha256(payload).hexdigest()
    eff_mime = mime_type or vfile.mime_type or "text/plain"

    mapping, account = await _primary_mapping_and_account(db, vfile)
    if mapping and not account:
        raise VFSError("Primary Google Drive account for this file is currently unavailable.", status_code=503)

    old_size = int(vfile.size_bytes or 0)
    size_delta = total_bytes - old_size
    if account:
        avail = _account_available_bytes(account)
        if size_delta > 0 and avail is not None and avail < size_delta:
            raise VFSError(
                f"Insufficient available Google Drive storage on account '{account.email}' for edit (+{size_delta} bytes).",
                status_code=507,
            )
        provider = get_provider_for_account(account)
        try:
            session_uri = await provider.initiate_resumable_upload(
                db,
                account,
                filename=vfile.name,
                mime_type=eff_mime,
                total_bytes=total_bytes,
                existing_provider_file_id=mapping.provider_file_id,
            )
            chunk_sz = 8 * 1024 * 1024
            if total_bytes == 0:
                _done, _conf, pfid, _psha = await provider.upload_resumable_chunk(
                    session_uri, offset=0, chunk=b"", total_bytes=0
                )
            else:
                offset = 0
                pfid = mapping.provider_file_id
                while offset < total_bytes:
                    piece = payload[offset : offset + chunk_sz]
                    _done, _conf, ret_pfid, _psha = await provider.upload_resumable_chunk(
                        session_uri, offset=offset, chunk=piece, total_bytes=total_bytes
                    )
                    if ret_pfid:
                        pfid = ret_pfid
                    offset += len(piece)
        except ProviderError as exc:
            raise VFSError(str(exc), status_code=exc.status_code) from exc

        _adjust_account_quota(account, size_delta)
        mapping.provider_file_id = pfid or mapping.provider_file_id
        provider_rev = mapping.provider_file_id
    else:
        provider_rev = None

    vfile.size_bytes = total_bytes
    vfile.mime_type = eff_mime
    vfile.sha256_checksum = new_sha
    vfile.version_number = int(vfile.version_number or 1) + 1
    vfile.sync_status = "synced"
    vfile.provider_available = True
    vfile.updated_at = utcnow()
    db.add(
        FileVersion(
            virtual_file_id=vfile.id,
            version_number=vfile.version_number,
            provider_revision_id=provider_rev,
            size_bytes=total_bytes,
            sha256_checksum=new_sha,
            created_by=actor_id,
        )
    )
    if vfile.project_id:
        proj = (await db.execute(select(Project).where(Project.id == vfile.project_id))).scalar_one_or_none()
        if proj:
            proj.total_bytes = max(0, int(proj.total_bytes or 0) + size_delta)

    await db.flush()
    await db.refresh(vfile, attribute_names=["mappings"])
    return vfile, applied_count


async def rename_or_move_virtual_file(
    db: AsyncSession,
    vfile: VirtualFile,
    *,
    new_name: Optional[str] = None,
    target_folder: Optional[VirtualFolder] = None,
) -> Tuple[VirtualFile, str]:
    """Rename and/or move a file in DriveBank VFS and synchronize the change to Google Drive."""
    ensure_file_write_authorized(vfile, action="rename" if new_name and not target_folder else "move")
    if vfile.is_trashed:
        raise VFSError("Cannot rename or move a trashed file; restore it first.", status_code=409)

    current_folder = (await db.execute(select(VirtualFolder).where(VirtualFolder.id == vfile.folder_id))).scalar_one()
    dest_folder = target_folder or current_folder
    clean_name = sanitize_virtual_name(new_name) if new_name else vfile.name

    conflict = (
        await db.execute(
            select(VirtualFile).where(
                VirtualFile.folder_id == dest_folder.id,
                VirtualFile.name == clean_name,
                VirtualFile.is_trashed.is_(False),
                VirtualFile.id != vfile.id,
            )
        )
    ).scalar_one_or_none()
    if conflict:
        raise VFSError(
            f"A file named '{clean_name}' already exists in '{dest_folder.virtual_path}'.",
            status_code=409,
        )

    mapping, account = await _primary_mapping_and_account(db, vfile)
    if mapping and account:
        add_parents: Optional[List[str]] = None
        remove_parents: Optional[List[str]] = None
        new_pf_parent: Optional[str] = None
        if target_folder and target_folder.id != current_folder.id:
            if dest_folder.is_physical_provider_folder:
                if dest_folder.google_account_id != account.id:
                    raise VFSError(
                        "Target physical folder belongs to a different Google Drive account; use cross-account transfer instead.",
                        status_code=400,
                    )
                await ensure_physical_folder_bound(db, dest_folder)
                new_pf_parent = dest_folder.shortcut_target_id or dest_folder.provider_folder_id
            old_pf_parent = mapping.provider_parent_id or (
                (current_folder.shortcut_target_id or current_folder.provider_folder_id)
                if current_folder.google_account_id == account.id
                else None
            )
            if new_pf_parent and new_pf_parent != old_pf_parent:
                add_parents = [new_pf_parent]
                if old_pf_parent:
                    remove_parents = [old_pf_parent]

        if new_name or add_parents:
            provider = get_provider_for_account(account)
            try:
                await provider.update_provider_metadata(
                    db,
                    account,
                    mapping.provider_file_id,
                    new_name=clean_name if new_name else None,
                    add_parents=add_parents,
                    remove_parents=remove_parents,
                )
            except ProviderError as exc:
                raise VFSError(str(exc), status_code=exc.status_code) from exc
            if new_pf_parent:
                mapping.provider_parent_id = new_pf_parent

    vfile.name = clean_name
    vfile.folder_id = dest_folder.id
    vfile.workspace_slug = dest_folder.workspace_slug
    vfile.project_id = dest_folder.project_id
    vfile.updated_at = utcnow()
    await db.flush()
    return vfile, dest_folder.virtual_path


async def copy_virtual_file_real(
    db: AsyncSession,
    vfile: VirtualFile,
    *,
    dest_folder: VirtualFolder,
    new_name: Optional[str] = None,
    user_id: Optional[str] = None,
    connector_id: Optional[str] = None,
) -> VirtualFile:
    """Copy a file to dest_folder using Google Drive copy (same account) or streaming cross-account transfer."""
    clean_name = sanitize_virtual_name(new_name or f"Copy of {vfile.name}")
    mapping, account = await _primary_mapping_and_account(db, vfile)

    if dest_folder.is_physical_provider_folder:
        await ensure_physical_folder_bound(db, dest_folder)

    if mapping and account and (not dest_folder.is_physical_provider_folder or dest_folder.google_account_id == account.id):
        parent_pfid = (
            (dest_folder.shortcut_target_id or dest_folder.provider_folder_id)
            if dest_folder.is_physical_provider_folder and dest_folder.google_account_id == account.id
            else None
        )
        avail = _account_available_bytes(account)
        if avail is not None and avail < int(vfile.size_bytes or 0):
            raise VFSError(
                f"Insufficient available Google Drive storage on '{account.email}' to copy '{vfile.name}'.",
                status_code=507,
            )
        provider = get_provider_for_account(account)
        try:
            copied_meta = await provider.copy_provider_file(
                db,
                account,
                mapping.provider_file_id,
                new_name=clean_name,
                parent_provider_id=parent_pfid,
            )
        except ProviderError as exc:
            raise VFSError(str(exc), status_code=exc.status_code) from exc

        _adjust_account_quota(account, int(vfile.size_bytes or 0))
        dup = VirtualFile(
            folder_id=dest_folder.id,
            project_id=dest_folder.project_id,
            workspace_slug=dest_folder.workspace_slug,
            name=clean_name,
            mime_type=vfile.mime_type,
            size_bytes=vfile.size_bytes,
            sha256_checksum=vfile.sha256_checksum,
            thumbnail_link=copied_meta.thumbnail_link or vfile.thumbnail_link,
            ownership="muse_generated" if connector_id else "user_uploaded",
            write_authorized=True,
            effective_capabilities_json={"canEdit": True, "canTrash": True, "canDelete": True, "canDownload": True},
            sync_status="synced",
            is_trashed=False,
            provider_available=True,
            version_number=1,
        )
        db.add(dup)
        await db.flush()
        db.add(
            ProviderFileMapping(
                virtual_file_id=dup.id,
                google_account_id=account.id,
                provider_file_id=copied_meta.provider_id,
                provider_parent_id=parent_pfid,
                web_view_link=copied_meta.web_view_link,
                is_primary=True,
            )
        )
        db.add(
            FileVersion(
                virtual_file_id=dup.id,
                version_number=1,
                provider_revision_id=copied_meta.provider_id,
                size_bytes=dup.size_bytes,
                sha256_checksum=dup.sha256_checksum,
                created_by=connector_id or user_id or "system",
            )
        )
        await db.flush()
        await db.refresh(dup, attribute_names=["mappings"])
        return dup

    # Cross-account / pooled destination copy via verified streaming pipeline
    target_account_id = dest_folder.google_account_id
    if not target_account_id:
        acct, res = await allocate_storage_reservation(
            db,
            file_size_bytes=int(vfile.size_bytes or 0),
            filename=clean_name,
            mime_type=vfile.mime_type,
            workspace_slug=dest_folder.workspace_slug,
            user_id=user_id,
            connector_id=connector_id,
        )
        target_account_id = acct.id
        await release_reservation(db, res.id, "released")
    new_vf, _job = await execute_cross_account_transfer(
        db,
        source_file=vfile,
        target_account_id=target_account_id,
        target_folder=dest_folder,
        delete_source_after_verify=False,
        user_id=user_id,
        connector_id=connector_id,
    )
    if new_vf.name != clean_name:
        await rename_or_move_virtual_file(db, new_vf, new_name=clean_name)
    return new_vf


async def delete_virtual_file_permanently(
    db: AsyncSession,
    vfile: VirtualFile,
    *,
    trash_record: Optional[TrashRecord] = None,
    permanently_deleted_by_user_id: Optional[str] = None,
    force: bool = False,
) -> Dict[str, Any]:
    """Permanently delete a file from Google Drive and remove its DB metadata cleanly."""
    if not force:
        ensure_file_write_authorized(vfile, action="permanent_delete")
    else:
        try:
            ensure_file_write_authorized(vfile, action="permanent_delete")
        except VFSError:
            pass

    mappings = list(
        (await db.execute(select(ProviderFileMapping).where(ProviderFileMapping.virtual_file_id == vfile.id))).scalars().all()
    )
    for mapping in mappings:
        acct = (
            await db.execute(select(GoogleAccount).where(GoogleAccount.id == mapping.google_account_id))
        ).scalar_one_or_none()
        if acct and acct.is_enabled and acct.status not in {"revoked", "disabled", "reauth_required"}:
            provider = get_provider_for_account(acct)
            try:
                await provider.delete_provider_file(db, acct, mapping.provider_file_id)
                if mapping.is_primary:
                    _adjust_account_quota(acct, -int(vfile.size_bytes or 0))
            except ProviderError as exc:
                if exc.status_code not in {404, 410} and not force:
                    raise VFSError(str(exc), status_code=exc.status_code) from exc

    if vfile.project_id:
        proj = (await db.execute(select(Project).where(Project.id == vfile.project_id))).scalar_one_or_none()
        if proj:
            proj.total_bytes = max(0, int(proj.total_bytes or 0) - int(vfile.size_bytes or 0))
            proj.file_count = max(0, int(proj.file_count or 0) - 1)

    file_id = vfile.id
    file_name = vfile.name
    now = utcnow()

    # Detach and stamp TrashRecord audit links BEFORE deleting virtual_file so PostgreSQL
    # FK cascades never remove or stale-invalidate ORM-tracked trash_records rows.
    trash_values: Dict[str, Any] = {
        "virtual_file_id": None,
        "permanently_deleted_at": now,
    }
    if permanently_deleted_by_user_id is not None:
        trash_values["permanently_deleted_by_user_id"] = permanently_deleted_by_user_id
    if trash_record is not None:
        trash_record.virtual_file_id = None
        trash_record.permanently_deleted_at = now
        if permanently_deleted_by_user_id is not None:
            trash_record.permanently_deleted_by_user_id = permanently_deleted_by_user_id
    await db.execute(
        update(TrashRecord)
        .where(TrashRecord.virtual_file_id == file_id)
        .values(**trash_values)
    )
    await db.execute(
        update(TransferJob)
        .where(TransferJob.virtual_file_id == file_id)
        .values(virtual_file_id=None)
    )
    await db.flush()

    await db.delete(vfile)
    await db.flush()
    return {"deleted": True, "permanent": True, "file_id": file_id, "name": file_name}


async def permanently_delete_trashed_folder(
    db: AsyncSession,
    folder: VirtualFolder,
    *,
    permanently_deleted_by_user_id: Optional[str] = None,
    force: bool = True,
) -> Dict[str, int]:
    """Permanently purge a trashed folder subtree, its trashed files, and detach trash audit rows safely."""
    norm_path = folder.virtual_path.rstrip("/")
    if norm_path in PROTECTED_SYSTEM_PATHS:
        return {"deleted_files": 0, "deleted_folders": 0}
    if folder.namespace == "all_drives" and norm_path.count("/") <= 3:
        return {"deleted_files": 0, "deleted_folders": 0}

    sub_q = select(VirtualFolder).where(
        or_(
            VirtualFolder.id == folder.id,
            VirtualFolder.virtual_path.like(f"{norm_path}/%"),
        )
    )
    all_folders = list((await db.execute(sub_q)).scalars().all())
    all_folders.sort(key=lambda x: len(x.virtual_path), reverse=True)
    folder_ids = [f.id for f in all_folders]
    if not folder_ids:
        return {"deleted_files": 0, "deleted_folders": 0}

    protected_project_roots = set(
        (await db.execute(select(Project.root_folder_id).where(Project.root_folder_id.in_(folder_ids)))).scalars().all()
    )

    all_files = list(
        (await db.execute(select(VirtualFile).where(VirtualFile.folder_id.in_(folder_ids)))).scalars().all()
    )
    deleted_files = 0
    for vf in all_files:
        if vf.folder_id in protected_project_roots and not vf.is_trashed:
            continue
        await delete_virtual_file_permanently(
            db,
            vf,
            permanently_deleted_by_user_id=permanently_deleted_by_user_id,
            force=force,
        )
        deleted_files += 1

    now = utcnow()
    trash_values: Dict[str, Any] = {
        "virtual_folder_id": None,
        "permanently_deleted_at": now,
    }
    if permanently_deleted_by_user_id is not None:
        trash_values["permanently_deleted_by_user_id"] = permanently_deleted_by_user_id
    await db.execute(
        update(TrashRecord)
        .where(TrashRecord.virtual_folder_id.in_(folder_ids))
        .values(**trash_values)
    )
    await db.flush()

    deleted_folders = 0
    for sub in all_folders:
        if sub.id in protected_project_roots or sub.is_system_root or not sub.is_trashed:
            continue
        if sub.is_physical_provider_folder and sub.provider_folder_id and sub.google_account_id and not sub.shared_drive_id:
            acct = (
                await db.execute(select(GoogleAccount).where(GoogleAccount.id == sub.google_account_id))
            ).scalar_one_or_none()
            if acct and acct.is_enabled and acct.status not in {"revoked", "disabled", "reauth_required"}:
                provider = get_provider_for_account(acct)
                try:
                    await provider.delete_provider_file(db, acct, sub.provider_folder_id)
                except ProviderError:
                    if not force:
                        raise
        await db.delete(sub)
        deleted_folders += 1

    await db.flush()
    return {"deleted_files": deleted_files, "deleted_folders": deleted_folders}


async def trash_virtual_file(
    db: AsyncSession,
    vfile: VirtualFile,
    *,
    user_id: Optional[str] = None,
    connector_id: Optional[str] = None,
    reason: Optional[str] = None,
) -> TrashRecord:
    ensure_file_write_authorized(vfile, action="trash")
    if vfile.is_trashed:
        raise VFSError("File is already in Recycle Bin.", status_code=409)

    mapping, account = await _primary_mapping_and_account(db, vfile)
    if mapping and account:
        provider = get_provider_for_account(account)
        try:
            await provider.update_provider_metadata(db, account, mapping.provider_file_id, trashed=True)
        except ProviderError as exc:
            if exc.status_code != 404:
                raise VFSError(str(exc), status_code=exc.status_code) from exc

    folder = (
        await db.execute(select(VirtualFolder).where(VirtualFolder.id == vfile.folder_id))
    ).scalar_one()
    ret_row = (
        await db.execute(select(SystemSetting).where(SystemSetting.key == "trash_retention_days"))
    ).scalar_one_or_none()
    days = int(ret_row.value_json.get("days", 30)) if ret_row else 30

    now = utcnow()
    vfile.is_trashed = True
    vfile.trashed_at = now
    rec = TrashRecord(
        item_type="file",
        virtual_file_id=vfile.id,
        project_id=vfile.project_id,
        workspace_slug=vfile.workspace_slug or folder.workspace_slug,
        item_name=vfile.name,
        size_bytes=vfile.size_bytes,
        original_parent_id=folder.id,
        original_path=f"{folder.virtual_path}/{vfile.name}",
        trashed_by_user_id=user_id,
        trashed_by_connector_id=connector_id,
        reason=reason,
        restore_deadline_at=now + timedelta(days=days),
    )
    db.add(rec)
    await db.flush()
    return rec


async def restore_trashed_file(db: AsyncSession, vfile: VirtualFile) -> VirtualFile:
    if not vfile.is_trashed:
        return vfile
    mapping, account = await _primary_mapping_and_account(db, vfile)
    if mapping and account:
        provider = get_provider_for_account(account)
        try:
            await provider.update_provider_metadata(db, account, mapping.provider_file_id, trashed=False)
        except ProviderError as exc:
            if exc.status_code != 404:
                raise VFSError(str(exc), status_code=exc.status_code) from exc
    vfile.is_trashed = False
    vfile.trashed_at = None
    rec = (
        await db.execute(
            select(TrashRecord)
            .where(
                TrashRecord.virtual_file_id == vfile.id,
                TrashRecord.permanently_deleted_at.is_(None),
            )
            .order_by(TrashRecord.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if rec:
        await db.delete(rec)
    await db.flush()
    return vfile


async def stream_virtual_file(
    db: AsyncSession,
    vfile: VirtualFile,
    *,
    byte_range: Optional[Tuple[int, Optional[int]]] = None,
    export_mime_type: Optional[str] = None,
) -> Tuple[AsyncIterator[bytes], GoogleAccount]:
    """Stream file from primary healthy account, or seamlessly fail over to verified secondary replica!"""
    candidates = sorted(vfile.mappings, key=lambda m: (not m.is_primary))
    last_err: Optional[Exception] = None
    for mapping in candidates:
        acct = (
            await db.execute(select(GoogleAccount).where(GoogleAccount.id == mapping.google_account_id))
        ).scalar_one_or_none()
        if not acct or not acct.is_enabled or acct.status in {"revoked", "disabled", "reauth_required"}:
            continue
        provider = get_provider_for_account(acct)
        return (
            provider.stream_download(
                db,
                acct,
                provider_file_id=mapping.provider_file_id,
                storage_key=mapping.storage_key,
                byte_range=byte_range,
                export_mime_type=export_mime_type,
            ),
            acct,
        )
    raise VFSError(
        last_err and str(last_err) or "Underlying Google Drive account is currently unavailable and no verified secondary replica exists.",
        status_code=503,
    )


async def save_project_manifest_record(
    db: AsyncSession,
    *,
    project: Project,
    owner_identity: str,
    entries: List[Dict],
    connector_id: Optional[str] = None,
) -> ProjectManifest:
    latest_ver = int(
        (
            await db.execute(
                select(func.coalesce(func.max(ProjectManifest.version), 0)).where(
                    ProjectManifest.project_id == project.id
                )
            )
        ).scalar_one()
        or 0
    )
    next_ver = latest_ver + 1
    manifest_payload = {
        "project_id": project.id,
        "project_slug": project.slug,
        "workspace_slug": project.workspace_slug,
        "owner": owner_identity,
        "version": next_ver,
        "generated_at": utcnow().isoformat(),
        "files": entries,
    }
    manifest_sha = sha256_hex(str(sorted(manifest_payload.items())))
    rec = ProjectManifest(
        project_id=project.id,
        version=next_ver,
        owner_identity=owner_identity,
        manifest_json=manifest_payload,
        manifest_sha256=manifest_sha,
        created_by_connector_id=connector_id,
    )
    db.add(rec)
    await db.flush()
    return rec


async def delete_virtual_folder(
    db: AsyncSession,
    folder: VirtualFolder,
    *,
    user_id: Optional[str] = None,
    connector_id: Optional[str] = None,
) -> Dict[str, int | bool]:
    """
    Deletes a virtual folder:
    - Core system roots (/DriveBank, /DriveBank/All Drives, /DriveBank/Projects) and Google Account mount roots are protected.
    - Empty folder hierarchies (0 files, 0 active upload sessions) are permanently deleted from the database so they never reappear!
    - Non-empty authorized folder hierarchies safely trash their files into Recycle Bin and mark the folder trashed.
    """
    norm_path = folder.virtual_path.rstrip("/")
    if norm_path in PROTECTED_SYSTEM_PATHS:
        raise VFSError(f"System root folder '{norm_path}' cannot be deleted.", status_code=403)
    if folder.namespace == "all_drives" and norm_path.count("/") <= 3:
        raise VFSError(
            "Connected Google Drive root mount cannot be deleted directly; disconnect the account in Google Accounts instead.",
            status_code=403,
        )

    sub_q = select(VirtualFolder).where(
        or_(
            VirtualFolder.id == folder.id,
            VirtualFolder.virtual_path.like(f"{norm_path}/%"),
        )
    )
    all_folders = list((await db.execute(sub_q)).scalars().all())
    # Delete deepest children first to satisfy self-referential parent_id foreign keys cleanly
    all_folders.sort(key=lambda x: len(x.virtual_path), reverse=True)
    folder_ids = [f.id for f in all_folders]

    all_files = list(
        (await db.execute(select(VirtualFile).where(VirtualFile.folder_id.in_(folder_ids)))).scalars().all()
    )
    active_files = [vf for vf in all_files if not vf.is_trashed]

    active_sessions = int(
        (
            await db.execute(
                select(func.count(UploadSession.id)).where(
                    UploadSession.folder_id.in_(folder_ids),
                    UploadSession.status.in_(["open", "uploading"]),
                )
            )
        ).scalar_one()
        or 0
    )
    if active_sessions > 0:
        raise VFSError("Cannot delete folder while an active upload session is streaming into it.", status_code=409)

    if len(all_files) == 0:
        for f in all_folders:
            await db.delete(f)
        await db.flush()
        return {"deleted": True, "permanent": True, "trashed_files": 0}

    for vf in active_files:
        ensure_file_write_authorized(vf, action="trash")

    trashed_count = 0
    for vf in active_files:
        await trash_virtual_file(db, vf, user_id=user_id, connector_id=connector_id)
        trashed_count += 1

    now = utcnow()
    for f in all_folders:
        f.is_trashed = True
        f.updated_at = now
    await db.flush()
    return {"deleted": True, "permanent": False, "trashed_files": trashed_count}
