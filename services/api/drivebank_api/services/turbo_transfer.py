"""
DriveBank V2 Turbo Transfer Engine:
- Zero-staging lockstep streaming to Google Drive Resumable Upload sessions (bounded 16-32 MiB memory)
- 14-state explicit Transfer State Machine with separate received_bytes vs provider_confirmed_bytes
- Logical fingerprint idempotency & duplicate active job elimination
- Sub-second Redis Streams telemetry emission + periodic non-blocking PostgreSQL checkpoints
"""
from __future__ import annotations

import asyncio
import hashlib
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Dict, Optional, Tuple

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.config import get_settings
from drivebank_api.core.database import get_session_factory
from drivebank_api.core.security import (
    get_cipher,
    sanitize_virtual_name,
    sha256_hex,
    utcnow,
)
from drivebank_api.models.entities import (
    AuditEvent,
    Connector,
    DESTINATION_PHYSICAL_PROVIDER_FOLDER,
    DESTINATION_VIRTUAL_POOLED_FOLDER,
    FileVersion,
    GoogleAccount,
    Project,
    ProviderFileMapping,
    StorageReservation,
    SystemSetting,
    TransferJob,
    UploadSession,
    VirtualFile,
    VirtualFolder,
)
from drivebank_api.providers.google_drive import (
    GOOGLE_CHUNK_ALIGNMENT,
    ProviderError,
    get_provider_for_account,
    select_optimal_chunk_size,
)
from drivebank_api.services.allocator import (
    allocate_storage_reservation,
    release_reservation,
)
from drivebank_api.services.events import event_bus
from drivebank_api.services.vfs import VFSError, _maybe_replicate_file, ensure_physical_folder_bound

ACTIVE_TRANSFER_STATES = {
    "queued",
    "preparing",
    "waiting_for_client",
    "receiving",
    "uploading_to_google_drive",
    "downloading",
    "paused",
    "retrying",
    "verifying",
    "stalled",
    "active",
}

PHASE_EXPLANATIONS: Dict[str, str] = {
    "queued": "Queued in DriveBank transfer scheduler.",
    "preparing": "Allocating verified Google Drive quota and opening provider session.",
    "waiting_for_client": "Upload session registered. Waiting for client or Muse workspace to send file bytes.",
    "receiving": "Receiving live binary stream into DriveBank Turbo pipeline.",
    "uploading_to_google_drive": "Streaming aligned chunks directly to Google Drive resumable session.",
    "downloading": "Streaming binary ranges from Google Drive to authorized client.",
    "paused": "Transfer paused; confirmed provider offset is preserved for instant resume.",
    "retrying": "Transient network or provider rate limit encountered; retrying from last confirmed offset.",
    "verifying": "All bytes uploaded. Verifying end-to-end SHA-256 integrity and provider metadata.",
    "completed": "Transfer completed and SHA-256 verified.",
    "failed": "Transfer failed; storage reservation released cleanly.",
    "canceled": "Transfer canceled by user or connector; storage reservation released.",
    "stalled": "No byte progress observed within stall window. Ready to resume from confirmed offset.",
    "reauthorization_required": "Target Google Drive OAuth token requires reauthorization.",
}


def compute_logical_fingerprint(
    *,
    actor_key: str,
    workspace_slug: Optional[str],
    folder_id: str,
    filename: str,
    total_bytes: int,
    expected_sha256: Optional[str],
) -> str:
    canonical = f"{actor_key}|{workspace_slug or 'global'}|{folder_id}|{filename}|{total_bytes}|{(expected_sha256 or '').lower()}"
    return sha256_hex(canonical)


def serialize_transfer_v2(
    j: TransferJob,
    *,
    connector_map: Optional[Dict[str, Tuple[str, str]]] = None,
    account_map: Optional[Dict[str, str]] = None,
    folder_map: Optional[Dict[str, Tuple[str, str]]] = None,
) -> Dict[str, Any]:
    settings = get_settings()
    now = utcnow()
    started = j.started_at.replace(tzinfo=timezone.utc) if j.started_at else j.created_at.replace(tzinfo=timezone.utc)
    end_ref = j.completed_at.replace(tzinfo=timezone.utc) if j.completed_at else now
    elapsed_sec = max(0, int((end_ref - started).total_seconds()))

    eff_bytes = max(
        int(j.transferred_bytes or 0),
        int(j.received_bytes or 0),
        int(j.provider_confirmed_bytes or 0),
        int(j.downloaded_bytes or 0),
    )
    total_b = int(j.total_bytes or 0)
    pct = 100.0 if (total_b == 0 and j.status == "completed") else round((eff_bytes / max(1, total_b)) * 100.0, 2)
    provider_pct = (
        100.0
        if (total_b == 0 and j.status == "completed")
        else round((int(j.provider_confirmed_bytes or 0) / max(1, total_b)) * 100.0, 2)
    )

    conn_name = None
    conn_slug = None
    if j.requested_by_connector_id and connector_map and j.requested_by_connector_id in connector_map:
        conn_name, conn_slug = connector_map[j.requested_by_connector_id]

    raw_status = j.status
    raw_phase = j.phase or j.status
    last_prog = j.last_progress_at.replace(tzinfo=timezone.utc) if j.last_progress_at else None
    sec_since_progress = (now - last_prog).total_seconds() if last_prog else None

    # V3 Telemetry Consistency Guard (Section 19):
    # Never report a stale speed_bps as live throughput when no byte progress has occurred within the live window!
    recorded_speed = int(j.speed_bps or 0)
    instant_speed = int(j.instant_speed_bps or recorded_speed)
    avg_speed = int(j.average_speed_bps or recorded_speed)
    live_speed = recorded_speed
    eff_eta = j.eta_seconds
    stall_reason = j.stall_reason
    eff_status = raw_status
    eff_phase = raw_phase

    if raw_status in {"receiving", "uploading_to_google_drive", "downloading", "active"}:
        if sec_since_progress is not None and sec_since_progress > settings.drivebank_live_speed_window_seconds:
            live_speed = 0
            instant_speed = 0
            eff_eta = None
            if sec_since_progress >= settings.drivebank_stall_timeout_seconds:
                eff_status = "stalled"
                eff_phase = "stalled"
                stall_reason = stall_reason or (
                    f"No byte progress observed for {int(sec_since_progress)}s. "
                    f"Confirmed {int(j.provider_confirmed_bytes or 0)} bytes on Google Drive; ready to resume."
                )
    elif raw_status in {"stalled", "paused", "waiting_for_client", "queued", "preparing"}:
        live_speed = 0
        instant_speed = 0
        eff_eta = None
    elif raw_status in {"completed", "failed", "canceled"}:
        # Terminal states have 0 current live speed; historical throughput lives in average_speed_bps
        live_speed = 0
        instant_speed = 0
        eff_eta = 0 if raw_status == "completed" else None

    folder_info = (folder_map or {}).get(j.destination_folder_id or "")
    dest_path = folder_info[0] if folder_info else "/DriveBank"
    dest_type = folder_info[1] if folder_info else DESTINATION_VIRTUAL_POOLED_FOLDER

    err_obj = j.structured_error_json or (
        {"code": "TRANSFER_ERROR", "message": j.failure_reason, "retryable": False}
        if j.failure_reason
        else None
    )

    return {
        "id": j.id,
        "idempotency_key": j.idempotency_key,
        "client_request_id": j.client_request_id,
        "job_type": j.job_type,
        "status": eff_status,
        "phase": eff_phase,
        "phase_detail": stall_reason if eff_status == "stalled" and stall_reason else PHASE_EXPLANATIONS.get(eff_phase, eff_phase),
        "workspace_slug": j.workspace_slug,
        "connector_id": j.requested_by_connector_id,
        "connector_name": conn_name or ("Agent Connector" if j.requested_by_connector_id else "DriveBank Desktop"),
        "connector_slug": conn_slug,
        "virtual_file_id": j.virtual_file_id,
        "destination_folder_id": j.destination_folder_id,
        "destination_path": dest_path,
        "destination_type": dest_type,
        "source_account_id": j.source_account_id,
        "target_account_id": j.target_account_id,
        "provider_account_email": (account_map or {}).get(j.target_account_id or j.source_account_id or ""),
        "filename": j.filename,
        "total_bytes": total_b,
        "client_bytes_sent": int(j.client_bytes_sent or 0),
        "received_bytes": int(j.received_bytes or 0),
        "provider_confirmed_bytes": int(j.provider_confirmed_bytes or 0),
        "downloaded_bytes": int(j.downloaded_bytes or 0),
        "transferred_bytes": eff_bytes,
        "progress_percent": min(100.0, pct),
        "provider_progress_percent": min(100.0, provider_pct),
        "instant_speed_bps": instant_speed,
        "speed_bps": live_speed,
        "last_measured_speed_bps": recorded_speed,
        "average_speed_bps": avg_speed,
        "eta_seconds": eff_eta,
        "elapsed_seconds": elapsed_sec,
        "queue_duration_ms": j.queue_duration_ms,
        "retry_count": j.retry_count,
        "expected_sha256": j.expected_sha256,
        "verified_sha256": j.verified_sha256,
        "verification_status": j.verification_status,
        "stall_reason": stall_reason,
        "failure_reason": j.failure_reason,
        "structured_error": err_obj,
        "last_heartbeat_at": j.last_heartbeat_at.isoformat() if j.last_heartbeat_at else None,
        "last_progress_at": j.last_progress_at.isoformat() if j.last_progress_at else None,
        "started_at": j.started_at.isoformat() if j.started_at else None,
        "completed_at": j.completed_at.isoformat() if j.completed_at else None,
        "created_at": j.created_at.isoformat(),
        "updated_at": j.updated_at.isoformat(),
    }


async def _load_lookup_maps(
    db: AsyncSession, jobs: list[TransferJob]
) -> Tuple[Dict[str, Tuple[str, str]], Dict[str, str], Dict[str, Tuple[str, str]]]:
    if not jobs:
        return {}, {}, {}
    conn_ids = {j.requested_by_connector_id for j in jobs if j.requested_by_connector_id}
    acct_ids = {j.target_account_id for j in jobs if j.target_account_id} | {
        j.source_account_id for j in jobs if j.source_account_id
    }
    folder_ids = {j.destination_folder_id for j in jobs if j.destination_folder_id}

    conn_map: Dict[str, Tuple[str, str]] = {}
    if conn_ids:
        crows = (await db.execute(select(Connector).where(Connector.id.in_(conn_ids)))).scalars().all()
        conn_map = {c.id: (c.name, c.slug) for c in crows}

    acct_map: Dict[str, str] = {}
    if acct_ids:
        arows = (await db.execute(select(GoogleAccount).where(GoogleAccount.id.in_(acct_ids)))).scalars().all()
        acct_map = {a.id: a.email for a in arows}

    folder_map: Dict[str, Tuple[str, str]] = {}
    if folder_ids:
        frows = (await db.execute(select(VirtualFolder).where(VirtualFolder.id.in_(folder_ids)))).scalars().all()
        folder_map = {
            f.id: (
                f.virtual_path,
                DESTINATION_PHYSICAL_PROVIDER_FOLDER if f.is_physical_provider_folder else DESTINATION_VIRTUAL_POOLED_FOLDER,
            )
            for f in frows
        }

    return conn_map, acct_map, folder_map


async def enrich_and_serialize_jobs(db: AsyncSession, jobs: list[TransferJob]) -> list[Dict[str, Any]]:
    c_map, a_map, f_map = await _load_lookup_maps(db, jobs)
    return [
        serialize_transfer_v2(j, connector_map=c_map, account_map=a_map, folder_map=f_map)
        for j in jobs
    ]


async def _commit_progress_checkpoint(
    job_id: str,
    session_id: Optional[str],
    *,
    status: str,
    phase: str,
    received_bytes: int,
    provider_confirmed_bytes: int,
    speed_bps: int,
    average_speed_bps: int,
    eta_seconds: Optional[int],
    instant_speed_bps: Optional[int] = None,
    stall_reason: Optional[str] = None,
    retry_count: Optional[int] = None,
) -> None:
    """Commits mid-stream progress on an independent short-lived DB session so readers never block or see 0 B."""
    factory = get_session_factory()
    now = utcnow()
    eff_transferred = max(received_bytes, provider_confirmed_bytes)
    try:
        async with factory() as bg_db:
            vals: Dict[str, Any] = {
                "status": status,
                "phase": phase,
                "received_bytes": received_bytes,
                "provider_confirmed_bytes": provider_confirmed_bytes,
                "transferred_bytes": eff_transferred,
                "instant_speed_bps": instant_speed_bps if instant_speed_bps is not None else speed_bps,
                "speed_bps": speed_bps,
                "average_speed_bps": average_speed_bps,
                "eta_seconds": eta_seconds,
                "stall_reason": stall_reason,
                "last_heartbeat_at": now,
                "updated_at": now,
            }
            if status not in {"stalled", "paused", "waiting_for_client"}:
                vals["last_progress_at"] = now
                vals["failure_reason"] = None
            if retry_count is not None:
                vals["retry_count"] = retry_count
            await bg_db.execute(update(TransferJob).where(TransferJob.id == job_id).values(**vals))
            if session_id:
                await bg_db.execute(
                    update(UploadSession)
                    .where(UploadSession.id == session_id)
                    .values(
                        status="uploading",
                        received_bytes=received_bytes,
                        provider_confirmed_bytes=provider_confirmed_bytes,
                        last_chunk_at=now,
                        updated_at=now,
                    )
                )
            await bg_db.commit()
    except Exception:
        pass


async def register_turbo_upload_session(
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
    client_request_id: Optional[str] = None,
    user_id: Optional[str] = None,
    connector_id: Optional[str] = None,
) -> Tuple[UploadSession, TransferJob, str, bool]:
    """
    Creates or idempotently resumes an upload session.
    Returns (session, job, single_use_token, reused_existing).
    """
    clean_filename = sanitize_virtual_name(filename)
    now = utcnow()
    actor_key = f"conn:{connector_id}" if connector_id else f"user:{user_id or 'anon'}"
    logical_fp = compute_logical_fingerprint(
        actor_key=actor_key,
        workspace_slug=folder.workspace_slug,
        folder_id=folder.id,
        filename=clean_filename,
        total_bytes=total_bytes,
        expected_sha256=expected_sha256,
    )

    # 1. Explicit idempotency_key OR logical active-transfer deduplication (prevents 3x duplicate ZIP entries!)
    existing_job: Optional[TransferJob] = None
    if idempotency_key:
        existing_job = (
            await db.execute(select(TransferJob).where(TransferJob.idempotency_key == idempotency_key))
        ).scalar_one_or_none()

    if existing_job is None:
        existing_job = (
            await db.execute(
                select(TransferJob)
                .where(
                    TransferJob.logical_fingerprint == logical_fp,
                    TransferJob.status.in_(
                        [
                            "queued",
                            "preparing",
                            "waiting_for_client",
                            "receiving",
                            "uploading_to_google_drive",
                            "stalled",
                            "paused",
                            "retrying",
                        ]
                    ),
                )
                .order_by(TransferJob.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()

    # Fallback match if same actor + folder + filename + exact total_bytes exists with compatible SHA-256
    if existing_job is None:
        cand_jobs = (
            await db.execute(
                select(TransferJob)
                .where(
                    TransferJob.destination_folder_id == folder.id,
                    TransferJob.filename == clean_filename,
                    TransferJob.total_bytes == total_bytes,
                    TransferJob.requested_by_connector_id == connector_id,
                    TransferJob.requested_by_user_id == user_id,
                    TransferJob.status.in_(
                        [
                            "queued",
                            "preparing",
                            "waiting_for_client",
                            "receiving",
                            "uploading_to_google_drive",
                            "stalled",
                            "paused",
                            "retrying",
                        ]
                    ),
                )
                .order_by(TransferJob.created_at.desc())
                .limit(3)
            )
        ).scalars().all()
        for cj in cand_jobs:
            if not expected_sha256 or not cj.expected_sha256 or cj.expected_sha256.lower() == expected_sha256.lower():
                existing_job = cj
                break

    if existing_job is not None:
        existing_sess = (
            await db.execute(select(UploadSession).where(UploadSession.transfer_job_id == existing_job.id))
        ).scalar_one_or_none()
        if existing_sess and existing_sess.expires_at.replace(tzinfo=timezone.utc) > now:
            if expected_sha256 and not existing_sess.expected_sha256:
                existing_sess.expected_sha256 = expected_sha256
                existing_job.expected_sha256 = expected_sha256
            # Reconcile exact Google Drive confirmed offset immediately if a provider resumable session exists!
            if existing_sess.provider_resumable_uri_enc and existing_sess.status != "completed":
                acct = (
                    await db.execute(select(GoogleAccount).where(GoogleAccount.id == existing_sess.target_account_id))
                ).scalar_one_or_none()
                if acct:
                    provider = get_provider_for_account(acct)
                    uri = get_cipher().decrypt(existing_sess.provider_resumable_uri_enc, "resumable_uri")
                    try:
                        done_q, conf_q, pfid_q, psha_q = await provider.query_resumable_offset(
                            uri, int(existing_sess.total_bytes)
                        )
                        existing_sess.provider_confirmed_bytes = conf_q
                        existing_sess.received_bytes = max(int(existing_sess.received_bytes or 0), conf_q)
                        existing_job.provider_confirmed_bytes = conf_q
                        existing_job.received_bytes = max(int(existing_job.received_bytes or 0), conf_q)
                        existing_job.transferred_bytes = max(int(existing_job.transferred_bytes or 0), conf_q)
                        if done_q and pfid_q:
                            existing_sess.temp_staging_path = f"CONFIRMED|{pfid_q}|{psha_q or ''}"
                    except ProviderError as exc:
                        if exc.session_expired:
                            existing_sess.provider_resumable_uri_enc = None
                            existing_sess.provider_confirmed_bytes = 0
                            existing_sess.received_bytes = 0
                            existing_job.provider_confirmed_bytes = 0
                            existing_job.received_bytes = 0
                            existing_job.transferred_bytes = 0
            # Refresh single-use token so a retrying Muse client can immediately stream or tail-resume!
            fresh_token = secrets.token_urlsafe(32)
            existing_sess.single_use_token_hash = sha256_hex(fresh_token)
            existing_sess.expires_at = now + timedelta(seconds=get_settings().drivebank_reservation_ttl_seconds)
            if existing_job.status in {"stalled", "retrying", "paused"}:
                existing_job.status = "waiting_for_client"
                existing_job.phase = "waiting_for_client"
            existing_job.last_heartbeat_at = now
            await db.flush()
            return existing_sess, existing_job, fresh_token, True

    # Supersede any stale-size open/stalled sessions for the same actor + folder + filename so reservations never leak
    stale_same_file_jobs = (
        await db.execute(
            select(TransferJob).where(
                TransferJob.destination_folder_id == folder.id,
                TransferJob.filename == clean_filename,
                TransferJob.requested_by_connector_id == connector_id,
                TransferJob.requested_by_user_id == user_id,
                TransferJob.status.in_(["queued", "preparing", "waiting_for_client", "stalled", "paused", "retrying"]),
            )
        )
    ).scalars().all()
    for sj in stale_same_file_jobs:
        sj.status = "canceled"
        sj.phase = "canceled"
        sj.speed_bps = 0
        sj.failure_reason = f"Superseded by updated upload session ({total_bytes} bytes)."
        sj.completed_at = now
        await release_reservation(db, sj.reservation_id, "released")
        ss = (await db.execute(select(UploadSession).where(UploadSession.transfer_job_id == sj.id))).scalar_one_or_none()
        if ss:
            ss.status = "aborted"
            ss.single_use_token_hash = None

    project = None
    if folder.project_id:
        project = (await db.execute(select(Project).where(Project.id == folder.project_id))).scalar_one_or_none()

    # Ensure physical provider folder binding & capability verification before allocating storage!
    await ensure_physical_folder_bound(db, folder)
    is_physical = folder.is_physical_provider_folder
    if is_physical:
        caps = folder.capabilities_json or {}
        if caps.get("canAddChildren") is False:
            raise VFSError(
                f"Google Drive reports that files cannot be added to physical folder '{folder.name}' (canAddChildren=false).",
                status_code=403,
            )

    account, reservation = await allocate_storage_reservation(
        db,
        file_size_bytes=total_bytes,
        filename=clean_filename,
        mime_type=mime_type,
        policy=allocation_policy,
        workspace_slug=folder.workspace_slug,
        project=project,
        explicit_account_id=folder.google_account_id if is_physical else (explicit_account_id or folder.google_account_id),
        strict_physical_account=is_physical,
        user_id=user_id,
        connector_id=connector_id,
    )

    chunk_size = select_optimal_chunk_size(total_bytes)
    job = TransferJob(
        idempotency_key=idempotency_key,
        client_request_id=client_request_id,
        logical_fingerprint=logical_fp,
        job_type="upload",
        status="waiting_for_client",
        phase="waiting_for_client",
        workspace_slug=folder.workspace_slug,
        destination_folder_id=folder.id,
        target_account_id=account.id,
        reservation_id=reservation.id,
        requested_by_user_id=user_id,
        requested_by_connector_id=connector_id,
        filename=clean_filename,
        total_bytes=total_bytes,
        received_bytes=0,
        provider_confirmed_bytes=0,
        transferred_bytes=0,
        speed_bps=0,
        average_speed_bps=0,
        expected_sha256=expected_sha256,
        verification_status="pending",
        started_at=now,
        last_heartbeat_at=now,
    )
    db.add(job)
    await db.flush()

    settings = get_settings()
    single_use_token = secrets.token_urlsafe(32)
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
        provider_confirmed_bytes=0,
        chunk_size_bytes=chunk_size,
        expected_sha256=expected_sha256,
        temp_staging_path=None,
        single_use_token_hash=sha256_hex(single_use_token),
        status="open",
        expires_at=now + timedelta(seconds=settings.drivebank_reservation_ttl_seconds),
    )
    db.add(session)
    await db.flush()
    reservation.upload_session_id = session.id
    await db.flush()

    enriched = (await enrich_and_serialize_jobs(db, [job]))[0]
    await event_bus.publish(
        "transfer.created",
        enriched,
        workspace_slug=job.workspace_slug,
    )
    return session, job, single_use_token, False


async def _ensure_provider_resumable_uri(
    db: AsyncSession, session: UploadSession, account: GoogleAccount, folder: VirtualFolder
) -> str:
    cipher = get_cipher()
    if session.provider_resumable_uri_enc:
        return cipher.decrypt(session.provider_resumable_uri_enc, "resumable_uri")

    await ensure_physical_folder_bound(db, folder)
    effective_parent_pfid: Optional[str] = None
    if folder.is_physical_provider_folder and folder.google_account_id == account.id:
        effective_parent_pfid = folder.shortcut_target_id or folder.provider_folder_id

    # Update existing writable Google Drive file in-place when overwriting the same filename in the same folder
    existing_pfid: Optional[str] = None
    existing_vf = (
        await db.execute(
            select(VirtualFile)
            .where(
                VirtualFile.folder_id == folder.id,
                VirtualFile.name == session.filename,
                VirtualFile.is_trashed.is_(False),
                VirtualFile.write_authorized.is_(True),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if existing_vf and (existing_vf.effective_capabilities_json or {}).get("canEdit") is not False:
        await db.refresh(existing_vf, attribute_names=["mappings"])
        primary_map = next(
            (m for m in (existing_vf.mappings or []) if m.is_primary and m.google_account_id == account.id),
            None,
        )
        if primary_map:
            existing_pfid = primary_map.provider_file_id

    provider = get_provider_for_account(account)
    uri = await provider.initiate_resumable_upload(
        db,
        account,
        filename=session.filename,
        mime_type=session.mime_type,
        total_bytes=int(session.total_bytes),
        parent_provider_id=effective_parent_pfid,
        existing_provider_file_id=existing_pfid,
    )
    session.provider_resumable_uri_enc = cipher.encrypt(uri, "resumable_uri")
    await db.flush()
    return uri


async def _commit_completed_vfile(
    db: AsyncSession,
    *,
    session: UploadSession,
    job: TransferJob,
    account: GoogleAccount,
    folder: VirtualFolder,
    provider_fid: str,
    actual_sha256: str,
    provider_sha256: Optional[str],
    avg_speed_bps: int,
) -> Tuple[VirtualFile, TransferJob]:
    expected = session.expected_sha256 or job.expected_sha256
    if expected and expected.lower() != actual_sha256.lower():
        reason = (
            f"Full-file SHA-256 mismatch on assembled {session.total_bytes}-byte file: "
            f"expected {expected}, assembled {actual_sha256}"
        )
        try:
            prov_cleanup = get_provider_for_account(account)
            await prov_cleanup.update_provider_metadata(db, account, provider_fid, trashed=True)
        except Exception:
            pass
        job.status = "failed"
        job.phase = "failed"
        job.verification_status = "mismatch"
        job.failure_reason = reason
        job.structured_error_json = {"code": "CHECKSUM_MISMATCH", "message": reason, "retryable": True}
        session.status = "aborted"
        await release_reservation(db, session.reservation_id, "released")
        await db.flush()
        enriched_err = (await enrich_and_serialize_jobs(db, [job]))[0]
        await event_bus.publish("transfer.failed", enriched_err, workspace_slug=job.workspace_slug)
        raise VFSError(reason, status_code=422)

    if provider_sha256 and provider_sha256.lower() != actual_sha256.lower():
        reason = f"Google Drive SHA-256 mismatch: provider stored {provider_sha256}, stream computed {actual_sha256}"
        try:
            prov_cleanup = get_provider_for_account(account)
            await prov_cleanup.update_provider_metadata(db, account, provider_fid, trashed=True)
        except Exception:
            pass
        job.status = "failed"
        job.phase = "failed"
        job.verification_status = "mismatch"
        job.failure_reason = reason
        job.structured_error_json = {"code": "PROVIDER_CHECKSUM_MISMATCH", "message": reason, "retryable": True}
        session.status = "aborted"
        await release_reservation(db, session.reservation_id, "released")
        await db.flush()
        enriched_err = (await enrich_and_serialize_jobs(db, [job]))[0]
        await event_bus.publish("transfer.failed", enriched_err, workspace_slug=job.workspace_slug)
        raise VFSError(reason, status_code=502)

    # Confirm returned provider parent & thumbnail metadata when uploading into a physical provider folder
    confirmed_parent_id = folder.shortcut_target_id or folder.provider_folder_id
    prov_thumb: Optional[str] = None
    prov_web_link: Optional[str] = None
    try:
        prov_check = get_provider_for_account(account)
        if hasattr(prov_check, "get_provider_item_metadata"):
            pmeta = await prov_check.get_provider_item_metadata(db, account, provider_fid)
            if pmeta is not None:
                prov_thumb = pmeta.thumbnail_link
                prov_web_link = pmeta.web_view_link
                if pmeta.parents:
                    # For non-root physical folders, confirm Google Drive attached the exact parent folder ID
                    if (
                        folder.is_physical_provider_folder
                        and confirmed_parent_id
                        and confirmed_parent_id != "root"
                        and confirmed_parent_id not in pmeta.parents
                    ):
                        raise VFSError(
                            f"Provider parent verification mismatch: expected parent '{confirmed_parent_id}', got {pmeta.parents}.",
                            status_code=502,
                        )
                    confirmed_parent_id = pmeta.parents[0]
    except VFSError:
        raise
    except Exception:
        pass

    # Check if an existing non-trashed file with the same name exists in this folder (create new version cleanly)
    existing_vf = (
        await db.execute(
            select(VirtualFile)
            .where(
                VirtualFile.folder_id == folder.id,
                VirtualFile.name == session.filename,
                VirtualFile.is_trashed.is_(False),
            )
            .limit(1)
        )
    ).scalar_one_or_none()

    ownership = "muse_generated" if job.requested_by_connector_id else "user_uploaded"
    if existing_vf and existing_vf.write_authorized:
        vfile = existing_vf
        old_size = int(vfile.size_bytes)
        vfile.size_bytes = session.total_bytes
        vfile.mime_type = session.mime_type
        vfile.sha256_checksum = actual_sha256
        if prov_thumb:
            vfile.thumbnail_link = prov_thumb
        vfile.version_number += 1
        vfile.sync_status = "synced"
        vfile.provider_available = True
        existing_mapping = None
        for m in vfile.mappings:
            if m.google_account_id == account.id and m.provider_file_id == provider_fid:
                m.is_primary = True
                m.provider_parent_id = confirmed_parent_id
                if prov_web_link:
                    m.web_view_link = prov_web_link
                existing_mapping = m
            else:
                m.is_primary = False
        if existing_mapping is None:
            db.add(
                ProviderFileMapping(
                    virtual_file_id=vfile.id,
                    google_account_id=account.id,
                    provider_file_id=provider_fid,
                    provider_parent_id=confirmed_parent_id,
                    web_view_link=prov_web_link,
                    is_primary=True,
                )
            )
        db.add(
            FileVersion(
                virtual_file_id=vfile.id,
                version_number=vfile.version_number,
                provider_revision_id=provider_fid,
                size_bytes=session.total_bytes,
                sha256_checksum=actual_sha256,
                created_by=job.requested_by_connector_id or job.requested_by_user_id or "system",
            )
        )
        size_delta = int(session.total_bytes) - old_size
        file_count_delta = 0
    else:
        vfile = VirtualFile(
            folder_id=folder.id,
            project_id=session.project_id,
            workspace_slug=session.workspace_slug,
            name=session.filename,
            mime_type=session.mime_type,
            size_bytes=session.total_bytes,
            sha256_checksum=actual_sha256,
            thumbnail_link=prov_thumb,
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
                provider_parent_id=confirmed_parent_id,
                web_view_link=prov_web_link,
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
        size_delta = int(session.total_bytes)
        file_count_delta = 1

    await db.flush()
    await db.refresh(vfile, attribute_names=["mappings"])

    if session.project_id:
        proj = (await db.execute(select(Project).where(Project.id == session.project_id))).scalar_one_or_none()
        if proj:
            proj.total_bytes = max(0, int(proj.total_bytes) + size_delta)
            proj.file_count = max(0, int(proj.file_count) + file_count_delta)
            if proj.replication_enabled:
                await _maybe_replicate_file(db, vfile, account)
                await db.refresh(vfile, attribute_names=["mappings"])

    if job.requested_by_connector_id:
        conn = (await db.execute(select(Connector).where(Connector.id == job.requested_by_connector_id))).scalar_one_or_none()
        if conn:
            conn.bytes_transferred_total = int(conn.bytes_transferred_total) + int(session.total_bytes)
            conn.last_activity_at = utcnow()

    await release_reservation(db, session.reservation_id, "committed")
    now = utcnow()
    session.status = "completed"
    session.received_bytes = session.total_bytes
    session.provider_confirmed_bytes = session.total_bytes
    session.single_use_token_hash = None
    if session.temp_staging_path:
        Path(session.temp_staging_path).unlink(missing_ok=True)
        session.temp_staging_path = None

    job.virtual_file_id = vfile.id
    job.status = "completed"
    job.phase = "completed"
    job.received_bytes = session.total_bytes
    job.provider_confirmed_bytes = session.total_bytes
    job.transferred_bytes = session.total_bytes
    job.instant_speed_bps = 0
    job.speed_bps = 0
    job.average_speed_bps = avg_speed_bps
    job.verified_sha256 = actual_sha256
    job.verification_status = "verified"
    job.stall_reason = None
    job.failure_reason = None
    job.structured_error_json = None
    job.completed_at = now
    job.last_progress_at = now
    job.last_heartbeat_at = now
    job.eta_seconds = 0
    await db.flush()

    enriched = (await enrich_and_serialize_jobs(db, [job]))[0]
    await event_bus.publish("transfer.completed", enriched, workspace_slug=job.workspace_slug)
    await event_bus.publish(
        "vfs.updated",
        {"folder_id": folder.id, "virtual_path": folder.virtual_path, "file_id": vfile.id, "filename": vfile.name},
        workspace_slug=job.workspace_slug,
    )
    return vfile, job


def _resolve_stream_window(
    *,
    total_bytes: int,
    resume_offset: int,
    stream_offset: Optional[int],
    content_range: Optional[str],
    content_length: Optional[int],
) -> Tuple[int, int]:
    """
    Determines (client_start_offset, expected_end_exclusive) for `/direct` uploads.
    Supports:
    1. Explicit `?offset=<N>` or `X-Upload-Offset: <N>`
    2. Standard HTTP `Content-Range: bytes <start>-<end>/<total>` (e.g. `curl -C <offset> -T`)
    3. Automatic tail-stream detection when `resume_offset > 0` and `Content-Length == total_bytes - resume_offset`
    4. Full stream from byte 0 (`0 .. total_bytes`)
    """
    client_offset: Optional[int] = int(stream_offset) if stream_offset is not None else None
    expected_end_excl = total_bytes

    if content_range:
        m = re.match(r"^bytes\s+(\d+)-(\d+|\*)/(\d+|\*)$", content_range.strip(), re.IGNORECASE)
        if m:
            cr_start = int(m.group(1))
            cr_total_str = m.group(3)
            if cr_total_str != "*" and int(cr_total_str) != total_bytes:
                raise VFSError(
                    f"File size mismatch: Content-Range reports actual file size {cr_total_str} bytes, "
                    f"but this upload session was created with total_bytes={total_bytes}. "
                    f"Call drivebank_upload_file with exact total_bytes={cr_total_str} (from stat -c%s).",
                    status_code=409,
                )
            if client_offset is None:
                client_offset = cr_start
            if m.group(2) != "*":
                cr_end_excl = int(m.group(2)) + 1
                if cr_end_excl > total_bytes:
                    raise VFSError(
                        f"Content-Range end byte ({cr_end_excl}) exceeds declared session total_bytes ({total_bytes}). "
                        f"Verify actual file size with stat -c%s and start a session with the exact byte count.",
                        status_code=409,
                    )
                expected_end_excl = cr_end_excl

    if client_offset is None:
        if (
            resume_offset > 0
            and content_length is not None
            and int(content_length) > 0
            and int(content_length) == (total_bytes - resume_offset)
        ):
            client_offset = resume_offset
        else:
            client_offset = 0

    if content_length is not None and int(content_length) >= 0 and expected_end_excl == total_bytes:
        cand_end = client_offset + int(content_length)
        if 0 < cand_end < total_bytes and content_range:
            expected_end_excl = cand_end

    if client_offset < 0 or client_offset > total_bytes:
        raise VFSError(f"Invalid upload offset {client_offset} for {total_bytes}-byte file.", status_code=416)
    if client_offset > resume_offset:
        raise VFSError(
            f"Upload offset {client_offset} exceeds Google Drive confirmed offset {resume_offset}. "
            f"Resume from offset {resume_offset}.",
            status_code=409,
        )
    return client_offset, expected_end_excl


async def stream_lockstep_upload(
    db: AsyncSession,
    session: UploadSession,
    chunk_stream: AsyncIterator[bytes],
    *,
    stream_offset: Optional[int] = None,
    content_range: Optional[str] = None,
    content_length: Optional[int] = None,
) -> Tuple[Optional[VirtualFile], TransferJob]:
    """
    Zero-staging single-pass lockstep streaming pipeline:
    Client/Muse HTTP PUT -> Bounded RAM buffer (16-32 MiB) + inline SHA-256 -> Google Drive Resumable PUT.
    Supports seamless byte-offset tail resumption (`?offset=`, `X-Upload-Offset`, `Content-Range`, `curl -C`),
    aligned intermediate slices, and sub-second Redis Stream telemetry + PostgreSQL checkpoints.
    """
    session_id = session.id
    job_id = session.transfer_job_id
    reservation_id = session.reservation_id
    job = (await db.execute(select(TransferJob).where(TransferJob.id == job_id))).scalar_one()
    account = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == session.target_account_id))).scalar_one()
    folder = (await db.execute(select(VirtualFolder).where(VirtualFolder.id == session.folder_id))).scalar_one()

    total_bytes = int(session.total_bytes)
    provider = get_provider_for_account(account)
    provider_confirmed = int(session.provider_confirmed_bytes or 0)
    retries_used = int(job.retry_count or 0)

    try:
        if session.status == "completed" and job.virtual_file_id:
            vf_done = (await db.execute(select(VirtualFile).where(VirtualFile.id == job.virtual_file_id))).scalar_one()
            return vf_done, job

        job.status = "preparing"
        job.phase = "preparing"
        await db.commit()

        session_uri = await _ensure_provider_resumable_uri(db, session, account, folder)
        await db.commit()

        # Always reconcile authoritative provider offset if a resumable URI already had activity or client seeks > 0
        resume_offset = 0
        if int(session.provider_confirmed_bytes or 0) > 0 or (stream_offset or 0) > 0 or bool(content_range):
            done_q, conf_q, pfid_q, psha_q = await provider.query_resumable_offset(session_uri, total_bytes)
            if done_q and pfid_q:
                if not psha_q:
                    psha_q, _ = await provider.fetch_provider_file_hashes(db, account, pfid_q)
                vfile_done, job_done = await _commit_completed_vfile(
                    db,
                    session=session,
                    job=job,
                    account=account,
                    folder=folder,
                    provider_fid=pfid_q,
                    actual_sha256=psha_q or session.expected_sha256 or "",
                    provider_sha256=psha_q,
                    avg_speed_bps=int(job.average_speed_bps or 0),
                )
                await db.commit()
                return vfile_done, job_done
            resume_offset = conf_q
            session.provider_confirmed_bytes = conf_q
            job.provider_confirmed_bytes = conf_q

        client_offset, expected_end_excl = _resolve_stream_window(
            total_bytes=total_bytes,
            resume_offset=resume_offset,
            stream_offset=stream_offset,
            content_range=content_range,
            content_length=content_length,
        )

        align_chunk_sz = select_optimal_chunk_size(total_bytes)
        buf = bytearray()
        hasher = hashlib.sha256()

        t_start = time.perf_counter()
        t_last_checkpoint = t_start
        t_last_rate = t_start
        received_total = client_offset
        bytes_at_last_rate = client_offset
        ema_speed_bps = 0.0

        provider_confirmed = resume_offset
        provider_fid: Optional[str] = None
        provider_sha256: Optional[str] = None

        job.status = "receiving"
        job.phase = "receiving"
        job.received_bytes = max(int(job.received_bytes or 0), received_total)
        job.transferred_bytes = max(received_total, provider_confirmed)
        session.status = "uploading"
        await db.commit()
        enriched_start = (await enrich_and_serialize_jobs(db, [job]))[0]
        await event_bus.publish("transfer.started", enriched_start, workspace_slug=job.workspace_slug)

        def _on_provider_retry(att: int, note: str) -> None:
            nonlocal retries_used
            retries_used += 1

        if total_bytes == 0:
            done, provider_confirmed, provider_fid, provider_sha256 = await provider.upload_resumable_chunk(
                session_uri, offset=0, chunk=b"", total_bytes=0
            )
        else:
            async for net_chunk in chunk_stream:
                if not net_chunk:
                    continue
                if received_total + len(net_chunk) > total_bytes:
                    raise VFSError(
                        f"Uploaded stream ({received_total + len(net_chunk)} bytes) exceeds declared session "
                        f"total_bytes ({total_bytes}). Verify exact file byte size on disk (stat -c%s) and "
                        f"call drivebank_upload_file with the matching total_bytes.",
                        status_code=409,
                    )

                if client_offset == 0:
                    hasher.update(net_chunk)
                prev_received = received_total
                received_total += len(net_chunk)

                # Skip bytes already confirmed by Google Drive if client started before provider_confirmed
                if received_total <= provider_confirmed:
                    pass
                elif prev_received < provider_confirmed:
                    unconfirmed_tail = net_chunk[provider_confirmed - prev_received :]
                    buf.extend(unconfirmed_tail)
                else:
                    buf.extend(net_chunk)

                now_p = time.perf_counter()
                dt_rate = now_p - t_last_rate
                if dt_rate >= 0.45:
                    inst_bps = max(0, received_total - bytes_at_last_rate) / max(0.001, dt_rate)
                    ema_speed_bps = inst_bps if ema_speed_bps <= 0 else (0.65 * inst_bps + 0.35 * ema_speed_bps)
                    t_last_rate = now_p
                    bytes_at_last_rate = received_total

                elapsed = max(0.001, now_p - t_start)
                bytes_this_run = max(0, received_total - client_offset)
                avg_bps = int(bytes_this_run / elapsed)
                cur_bps = int(ema_speed_bps or avg_bps)
                eff_bytes = max(received_total, provider_confirmed)
                rem_bytes = max(0, total_bytes - eff_bytes)
                eta_s = int(rem_bytes / max(1, cur_bps)) if rem_bytes > 0 else 0

                # Emit live coalesced Redis Stream progress (~600ms cadence) DURING reception!
                cur_phase = "uploading_to_google_drive" if len(buf) >= GOOGLE_CHUNK_ALIGNMENT else "receiving"
                await event_bus.publish(
                    "transfer.progress",
                    {
                        "id": job.id,
                        "job_type": job.job_type,
                        "status": cur_phase,
                        "phase": cur_phase,
                        "phase_detail": PHASE_EXPLANATIONS[cur_phase],
                        "workspace_slug": job.workspace_slug,
                        "connector_id": job.requested_by_connector_id,
                        "filename": job.filename,
                        "total_bytes": total_bytes,
                        "received_bytes": received_total,
                        "provider_confirmed_bytes": provider_confirmed,
                        "transferred_bytes": eff_bytes,
                        "progress_percent": min(100.0, round((eff_bytes / max(1, total_bytes)) * 100.0, 2)),
                        "provider_progress_percent": min(
                            100.0, round((provider_confirmed / max(1, total_bytes)) * 100.0, 2)
                        ),
                        "speed_bps": cur_bps,
                        "average_speed_bps": avg_bps,
                        "eta_seconds": eta_s,
                        "retry_count": retries_used,
                    },
                    workspace_slug=job.workspace_slug,
                    coalesce_key=f"prog:{job.id}",
                    min_interval_sec=0.55,
                )

                # Flush full aligned 16/32 MiB chunks immediately upstream to Google Drive!
                while len(buf) >= align_chunk_sz:
                    out_slice = bytes(buf[:align_chunk_sz])
                    del buf[:align_chunk_sz]
                    done, provider_confirmed, pfid, psha = await provider.upload_resumable_chunk(
                        session_uri,
                        offset=provider_confirmed,
                        chunk=out_slice,
                        total_bytes=total_bytes,
                        on_retry=_on_provider_retry,
                    )
                    if done and pfid:
                        provider_fid = pfid
                        provider_sha256 = psha

                    now_after = time.perf_counter()
                    elapsed = max(0.001, now_after - t_start)
                    confirmed_this_run = max(0, provider_confirmed - resume_offset)
                    avg_bps = int(confirmed_this_run / elapsed)
                    cur_bps = int(ema_speed_bps or avg_bps)
                    eff_after = max(received_total, provider_confirmed)
                    eta_s = int(max(0, total_bytes - eff_after) / max(1, cur_bps))
                    await _commit_progress_checkpoint(
                        job.id,
                        session.id,
                        status="uploading_to_google_drive",
                        phase="uploading_to_google_drive",
                        received_bytes=received_total,
                        provider_confirmed_bytes=provider_confirmed,
                        speed_bps=cur_bps,
                        average_speed_bps=avg_bps,
                        eta_seconds=eta_s,
                        retry_count=retries_used,
                    )
                    t_last_checkpoint = now_after

                    await event_bus.publish(
                        "transfer.speed.updated",
                        {
                            "id": job.id,
                            "status": "uploading_to_google_drive",
                            "phase": "uploading_to_google_drive",
                            "filename": job.filename,
                            "total_bytes": total_bytes,
                            "received_bytes": received_total,
                            "provider_confirmed_bytes": provider_confirmed,
                            "transferred_bytes": eff_after,
                            "progress_percent": min(100.0, round((eff_after / max(1, total_bytes)) * 100.0, 2)),
                            "provider_progress_percent": min(
                                100.0, round((provider_confirmed / max(1, total_bytes)) * 100.0, 2)
                            ),
                            "speed_bps": cur_bps,
                            "average_speed_bps": avg_bps,
                            "eta_seconds": eta_s,
                            "retry_count": retries_used,
                        },
                        workspace_slug=job.workspace_slug,
                    )

                if now_p - t_last_checkpoint >= 1.8:
                    await _commit_progress_checkpoint(
                        job.id,
                        session.id,
                        status="receiving",
                        phase="receiving",
                        received_bytes=received_total,
                        provider_confirmed_bytes=provider_confirmed,
                        speed_bps=cur_bps,
                        average_speed_bps=avg_bps,
                        eta_seconds=eta_s,
                        retry_count=retries_used,
                    )
                    t_last_checkpoint = now_p

            if received_total != total_bytes:
                # Salvage any 256 KiB-aligned bytes in `buf` to Google Drive before concluding slice or interruption!
                aligned_salvage = (len(buf) // GOOGLE_CHUNK_ALIGNMENT) * GOOGLE_CHUNK_ALIGNMENT
                if aligned_salvage > 0:
                    salvage_slice = bytes(buf[:aligned_salvage])
                    del buf[:aligned_salvage]
                    _d, provider_confirmed, _pf, _ps = await provider.upload_resumable_chunk(
                        session_uri,
                        offset=provider_confirmed,
                        chunk=salvage_slice,
                        total_bytes=total_bytes,
                        on_retry=_on_provider_retry,
                    )

                # Intentional intermediate 256 KiB-aligned slice (`Content-Range: bytes start-end/total`)
                if expected_end_excl < total_bytes and received_total == expected_end_excl and len(buf) == 0:
                    elapsed_sl = max(0.001, time.perf_counter() - t_start)
                    sl_bps = int(max(0, provider_confirmed - resume_offset) / elapsed_sl)
                    await _commit_progress_checkpoint(
                        job.id,
                        session.id,
                        status="waiting_for_client",
                        phase="waiting_for_client",
                        received_bytes=provider_confirmed,
                        provider_confirmed_bytes=provider_confirmed,
                        speed_bps=sl_bps,
                        average_speed_bps=sl_bps,
                        eta_seconds=int(max(0, total_bytes - provider_confirmed) / max(1, sl_bps)),
                        retry_count=retries_used,
                    )
                    await db.refresh(job)
                    await db.refresh(session)
                    enriched_slice = (await enrich_and_serialize_jobs(db, [job]))[0]
                    await event_bus.publish("transfer.progress", enriched_slice, workspace_slug=job.workspace_slug)
                    return None, job

                # Client disconnected mid-stream! Preserve session & provider_confirmed_bytes as stalled so it can resume!
                elapsed_int = max(0.001, time.perf_counter() - t_start)
                int_avg_bps = int(max(0, provider_confirmed - resume_offset) / elapsed_int)
                await _commit_progress_checkpoint(
                    job.id,
                    session.id,
                    status="stalled",
                    phase="stalled",
                    received_bytes=provider_confirmed,
                    provider_confirmed_bytes=provider_confirmed,
                    speed_bps=0,
                    average_speed_bps=int_avg_bps,
                    eta_seconds=None,
                    retry_count=retries_used,
                )
                await db.refresh(job)
                await db.refresh(session)
                job.failure_reason = (
                    f"Network stream interrupted at {received_total}/{total_bytes} bytes "
                    f"({provider_confirmed} bytes confirmed on Google Drive). Ready to resume from offset {provider_confirmed}."
                )
                job.structured_error_json = {
                    "code": "STREAM_INTERRUPTED",
                    "message": job.failure_reason,
                    "confirmed_offset": provider_confirmed,
                    "retryable": True,
                }
                await db.commit()
                enriched_stalled = (await enrich_and_serialize_jobs(db, [job]))[0]
                await event_bus.publish("transfer.stalled", enriched_stalled, workspace_slug=job.workspace_slug)
                raise VFSError(job.failure_reason, status_code=409)

            # Flush final tail buffer (< align_chunk_sz) to complete the Google Drive resumable upload
            if len(buf) > 0 or not provider_fid:
                final_bytes = bytes(buf)
                buf.clear()
                done, provider_confirmed, pfid, psha = await provider.upload_resumable_chunk(
                    session_uri,
                    offset=provider_confirmed,
                    chunk=final_bytes,
                    total_bytes=total_bytes,
                    on_retry=_on_provider_retry,
                )
                if done and pfid:
                    provider_fid = pfid
                    provider_sha256 = psha

        if not provider_fid:
            raise ProviderError("Google Drive upload completed bytes without returning provider file ID.", status_code=502)

        # Refresh ORM objects after independent checkpoint commits
        await db.refresh(job)
        await db.refresh(session)
        job.status = "verifying"
        job.phase = "verifying"
        job.retry_count = retries_used
        await db.flush()
        enriched_ver = (await enrich_and_serialize_jobs(db, [job]))[0]
        await event_bus.publish("transfer.verifying", enriched_ver, workspace_slug=job.workspace_slug)

        if client_offset > 0 and not provider_sha256:
            provider_sha256, _ = await provider.fetch_provider_file_hashes(db, account, provider_fid)

        actual_sha256 = (
            hasher.hexdigest()
            if client_offset == 0
            else (provider_sha256 or session.expected_sha256 or job.expected_sha256 or "")
        )
        total_elapsed = max(0.001, time.perf_counter() - t_start)
        bytes_transferred_this_call = max(1, total_bytes - client_offset) if total_bytes > 0 else 0
        avg_speed = int(bytes_transferred_this_call / total_elapsed)

        vfile, completed_job = await _commit_completed_vfile(
            db,
            session=session,
            job=job,
            account=account,
            folder=folder,
            provider_fid=provider_fid,
            actual_sha256=actual_sha256,
            provider_sha256=provider_sha256,
            avg_speed_bps=avg_speed,
        )
        await db.commit()
        return vfile, completed_job

    except asyncio.CancelledError:
        # Uvicorn cancels the ASGI task when downstream `curl` is killed by Muse's command timeout;
        # shield a fast checkpoint so job flips to `stalled` immediately with exact confirmed offset!
        async def _shield_cancel_checkpoint() -> None:
            try:
                await _commit_progress_checkpoint(
                    job.id,
                    session.id,
                    status="stalled",
                    phase="stalled",
                    received_bytes=provider_confirmed,
                    provider_confirmed_bytes=provider_confirmed,
                    speed_bps=0,
                    average_speed_bps=0,
                    eta_seconds=None,
                    retry_count=retries_used,
                )
            except Exception:
                pass

        await asyncio.shield(_shield_cancel_checkpoint())
        raise

    except ProviderError as exc:
        await db.rollback()
        job = (await db.execute(select(TransferJob).where(TransferJob.id == job_id))).scalar_one()
        session = (await db.execute(select(UploadSession).where(UploadSession.id == session_id))).scalar_one()
        if exc.revoked:
            job.status = "reauthorization_required"
            job.phase = "reauthorization_required"
        elif exc.rate_limited:
            job.status = "retrying"
            job.phase = "retrying"
        else:
            job.status = "failed"
            job.phase = "failed"
            session.status = "aborted"
            await release_reservation(db, reservation_id, "released")
        job.failure_reason = str(exc)
        job.structured_error_json = {
            "code": "PROVIDER_ERROR",
            "message": str(exc),
            "retryable": bool(exc.rate_limited and not exc.revoked),
            "confirmed_offset": int(session.provider_confirmed_bytes or 0),
        }
        await db.commit()
        enriched_fail = (await enrich_and_serialize_jobs(db, [job]))[0]
        await event_bus.publish("transfer.failed", enriched_fail, workspace_slug=job.workspace_slug)
        raise VFSError(str(exc), status_code=exc.status_code) from exc

    except VFSError:
        raise

    except Exception as exc:
        await db.rollback()
        job = (await db.execute(select(TransferJob).where(TransferJob.id == session.transfer_job_id))).scalar_one()
        session = (await db.execute(select(UploadSession).where(UploadSession.id == session.id))).scalar_one()
        # Preserve partial progress as stalled if client disconnected abruptly
        if int(session.provider_confirmed_bytes or 0) > 0:
            job.status = "stalled"
            job.phase = "stalled"
            job.failure_reason = f"Connection interrupted ({exc}); resume from offset {session.provider_confirmed_bytes}."
            job.structured_error_json = {
                "code": "CONNECTION_INTERRUPTED",
                "message": job.failure_reason,
                "confirmed_offset": int(session.provider_confirmed_bytes),
                "retryable": True,
            }
            ev_name = "transfer.stalled"
        else:
            job.status = "failed"
            job.phase = "failed"
            job.failure_reason = f"Upload failed before provider confirmation: {exc}"
            job.structured_error_json = {"code": "UPLOAD_ERROR", "message": str(exc), "retryable": True}
            session.status = "aborted"
            await release_reservation(db, session.reservation_id, "released")
            ev_name = "transfer.failed"
        await db.commit()
        enriched_exc = (await enrich_and_serialize_jobs(db, [job]))[0]
        await event_bus.publish(ev_name, enriched_exc, workspace_slug=job.workspace_slug)
        raise VFSError(str(exc), status_code=502) from exc


async def append_resumable_chunk_v2(
    db: AsyncSession,
    session: UploadSession,
    *,
    offset: int,
    chunk_stream: AsyncIterator[bytes],
) -> Tuple[UploadSession, Optional[str], Optional[str]]:
    """
    V2 Resumable Chunk Handler (`PUT /upload-sessions/{id}/chunks?offset=...`):
    Streams aligned chunks directly to Google Drive's resumable session immediately instead of waiting for /finalize!
    For arbitrary non-256KiB client chunk sizes, buffers remainder cleanly in bounded staging file until aligned or EOF.
    """
    if session.status in {"completed", "aborted", "expired"}:
        raise VFSError(f"Upload session is {session.status}.", status_code=409)
    if offset != int(session.received_bytes):
        raise VFSError(
            f"Invalid chunk offset {offset}; expected {session.received_bytes}.",
            status_code=409,
        )

    session_id = session.id
    job_id = session.transfer_job_id
    reservation_id = session.reservation_id
    job = (await db.execute(select(TransferJob).where(TransferJob.id == job_id))).scalar_one()
    account = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == session.target_account_id))).scalar_one()
    folder = (await db.execute(select(VirtualFolder).where(VirtualFolder.id == session.folder_id))).scalar_one()
    provider = get_provider_for_account(account)

    session_uri = await _ensure_provider_resumable_uri(db, session, account, folder)
    t0 = time.perf_counter()

    incoming = bytearray()
    async for b in chunk_stream:
        if not b:
            continue
        if int(session.received_bytes) + len(incoming) + len(b) > int(session.total_bytes):
            raise VFSError("Uploaded bytes exceed declared session total_bytes.", status_code=413)
        incoming.extend(b)

    new_received = int(session.received_bytes) + len(incoming)
    is_final = new_received == int(session.total_bytes)

    # Combine any small unaligned tail with incoming bytes
    tail_path = Path(get_settings().drivebank_staging_dir) / f"tail_{session.id}.part"
    tail_path.parent.mkdir(parents=True, exist_ok=True)
    combined = bytearray()
    if tail_path.exists():
        combined.extend(tail_path.read_bytes())
    combined.extend(incoming)

    prov_confirmed = int(session.provider_confirmed_bytes or 0)
    pfid: Optional[str] = None
    psha: Optional[str] = None

    try:
        if is_final:
            done, prov_confirmed, pfid, psha = await provider.upload_resumable_chunk(
                session_uri,
                offset=prov_confirmed,
                chunk=bytes(combined),
                total_bytes=int(session.total_bytes),
            )
            tail_path.unlink(missing_ok=True)
            if pfid:
                # Store pfid/psha in temp_staging_path metadata marker for instant /finalize!
                session.temp_staging_path = f"CONFIRMED|{pfid}|{psha or ''}"
        else:
            send_len = (len(combined) // GOOGLE_CHUNK_ALIGNMENT) * GOOGLE_CHUNK_ALIGNMENT
            if send_len > 0:
                to_send = bytes(combined[:send_len])
                rem = bytes(combined[send_len:])
                _done, prov_confirmed, _pfid, _psha = await provider.upload_resumable_chunk(
                    session_uri,
                    offset=prov_confirmed,
                    chunk=to_send,
                    total_bytes=int(session.total_bytes),
                )
                if rem:
                    tail_path.write_bytes(rem)
                else:
                    tail_path.unlink(missing_ok=True)
            else:
                tail_path.write_bytes(bytes(combined))
    except ProviderError as exc:
        job.status = "reauthorization_required" if exc.revoked else ("retrying" if exc.rate_limited else "failed")
        job.phase = job.status
        job.failure_reason = str(exc)
        if job.status == "failed":
            session.status = "aborted"
            tail_path.unlink(missing_ok=True)
            await release_reservation(db, session.reservation_id, "released")
        await db.flush()
        raise VFSError(str(exc), status_code=exc.status_code) from exc

    dt = max(0.001, time.perf_counter() - t0)
    speed = int(len(incoming) / dt)
    now = utcnow()
    started = job.started_at.replace(tzinfo=timezone.utc) if job.started_at else now
    avg_speed = int(new_received / max(0.001, (now - started).total_seconds()))
    rem_total = max(0, int(session.total_bytes) - prov_confirmed)
    eta = int(rem_total / max(1, speed)) if rem_total > 0 else 0

    session.status = "uploading"
    session.received_bytes = new_received
    session.provider_confirmed_bytes = prov_confirmed
    session.last_chunk_at = now

    job.status = "uploading_to_google_drive"
    job.phase = "uploading_to_google_drive"
    job.received_bytes = new_received
    job.provider_confirmed_bytes = prov_confirmed
    job.transferred_bytes = max(new_received, prov_confirmed)
    job.speed_bps = speed
    job.average_speed_bps = avg_speed
    job.eta_seconds = eta
    job.last_progress_at = now
    job.last_heartbeat_at = now
    await db.flush()

    enriched = (await enrich_and_serialize_jobs(db, [job]))[0]
    await event_bus.publish("transfer.progress", enriched, workspace_slug=job.workspace_slug)
    return session, pfid, psha


async def finalize_resumable_session_v2(
    db: AsyncSession, session: UploadSession
) -> Tuple[VirtualFile, TransferJob]:
    job = (await db.execute(select(TransferJob).where(TransferJob.id == session.transfer_job_id))).scalar_one()
    if session.status == "completed" and job.virtual_file_id:
        vf = (await db.execute(select(VirtualFile).where(VirtualFile.id == job.virtual_file_id))).scalar_one()
        return vf, job

    if int(session.received_bytes) != int(session.total_bytes):
        raise VFSError(
            f"Cannot finalize incomplete upload ({session.received_bytes}/{session.total_bytes} bytes).",
            status_code=409,
        )

    account = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == session.target_account_id))).scalar_one()
    folder = (await db.execute(select(VirtualFolder).where(VirtualFolder.id == session.folder_id))).scalar_one()
    provider = get_provider_for_account(account)

    pfid: Optional[str] = None
    psha: Optional[str] = None
    marker = session.temp_staging_path or ""
    if marker.startswith("CONFIRMED|"):
        parts = marker.split("|", 2)
        pfid = parts[1]
        psha = parts[2] or None
    else:
        session_uri = await _ensure_provider_resumable_uri(db, session, account, folder)
        if int(session.total_bytes) == 0:
            done, _c, pfid, psha = await provider.upload_resumable_chunk(
                session_uri, offset=0, chunk=b"", total_bytes=0
            )
        else:
            done, _c, pfid, psha = await provider.query_resumable_offset(session_uri, int(session.total_bytes))
            if not done:
                raise VFSError("Provider has not confirmed final chunk yet.", status_code=409)

    if not pfid:
        raise VFSError("Missing Google Drive provider file ID on finalize.", status_code=502)

    job.status = "verifying"
    job.phase = "verifying"
    await db.flush()
    enriched_ver = (await enrich_and_serialize_jobs(db, [job]))[0]
    await event_bus.publish("transfer.verifying", enriched_ver, workspace_slug=job.workspace_slug)

    if not psha:
        psha, _ = await provider.fetch_provider_file_hashes(db, account, pfid)
    actual_sha = psha or session.expected_sha256 or job.expected_sha256 or ""
    session.temp_staging_path = None
    return await _commit_completed_vfile(
        db,
        session=session,
        job=job,
        account=account,
        folder=folder,
        provider_fid=pfid,
        actual_sha256=actual_sha,
        provider_sha256=psha,
        avg_speed_bps=int(job.average_speed_bps or job.speed_bps or 0),
    )


async def recover_upload_session_offset(
    db: AsyncSession, session: UploadSession
) -> Dict[str, Any]:
    """Explicitly queries Google Drive resumable session to reconcile confirmed byte offset after interruption."""
    job = (await db.execute(select(TransferJob).where(TransferJob.id == session.transfer_job_id))).scalar_one()
    account = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == session.target_account_id))).scalar_one()
    provider = get_provider_for_account(account)

    if session.status == "completed":
        return {
            "upload_session_id": session.id,
            "transfer_job_id": job.id,
            "status": "completed",
            "received_bytes": int(session.total_bytes),
            "provider_confirmed_bytes": int(session.total_bytes),
            "total_bytes": int(session.total_bytes),
            "chunk_size_bytes": session.chunk_size_bytes,
            "expires_at": session.expires_at.isoformat(),
        }

    if session.provider_resumable_uri_enc:
        uri = get_cipher().decrypt(session.provider_resumable_uri_enc, "resumable_uri")
        try:
            done, confirmed, pfid, psha = await provider.query_resumable_offset(uri, int(session.total_bytes))
            session.provider_confirmed_bytes = confirmed
            session.received_bytes = confirmed
            job.provider_confirmed_bytes = confirmed
            job.received_bytes = confirmed
            job.transferred_bytes = confirmed
            if done and pfid:
                session.temp_staging_path = f"CONFIRMED|{pfid}|{psha or ''}"
                await finalize_resumable_session_v2(db, session)
            await db.commit()
        except ProviderError as exc:
            if exc.session_expired:
                session.provider_resumable_uri_enc = None
                session.provider_confirmed_bytes = 0
                session.received_bytes = 0
                await db.commit()

    return {
        "upload_session_id": session.id,
        "transfer_job_id": job.id,
        "status": session.status,
        "phase": job.phase,
        "received_bytes": int(session.received_bytes),
        "provider_confirmed_bytes": int(session.provider_confirmed_bytes),
        "total_bytes": int(session.total_bytes),
        "chunk_size_bytes": session.chunk_size_bytes,
        "expires_at": session.expires_at.isoformat(),
    }


async def reconcile_stalled_and_orphaned_transfers(db: AsyncSession) -> Dict[str, int]:
    """
    Worker task:
    1. Marks active receiving/uploading transfers with no progress for > stall_timeout_seconds as `stalled`.
    2. Expires abandoned waiting_for_client/stalled sessions past `expires_at` and releases reservations.
    """
    settings = get_settings()
    now = utcnow()
    stall_cutoff = now - timedelta(seconds=settings.drivebank_stall_timeout_seconds)
    wait_cutoff = now - timedelta(minutes=20)

    stalled_marked = 0
    expired_cleaned = 0

    # 1. Detect stalled active transfers
    active_jobs = (
        await db.execute(
            select(TransferJob).where(
                TransferJob.status.in_(["active", "receiving", "uploading_to_google_drive"]),
            )
        )
    ).scalars().all()
    for j in active_jobs:
        last_t = j.last_progress_at or j.last_heartbeat_at or j.started_at or j.created_at
        if last_t and last_t.replace(tzinfo=timezone.utc) <= stall_cutoff:
            j.status = "stalled"
            j.phase = "stalled"
            j.instant_speed_bps = 0
            j.speed_bps = 0
            j.eta_seconds = None
            j.stall_reason = "No byte progress observed within stall window; ready for resumable recovery."
            j.failure_reason = j.stall_reason
            stalled_marked += 1

    # 2. Clean abandoned waiting_for_client (>20m with 0 bytes) or expired sessions
    open_sessions = (
        await db.execute(
            select(UploadSession).where(UploadSession.status.in_(["open", "uploading"]))
        )
    ).scalars().all()
    for sess in open_sessions:
        is_expired = sess.expires_at.replace(tzinfo=timezone.utc) <= now
        is_abandoned_zero = (
            int(sess.received_bytes or 0) == 0
            and int(sess.provider_confirmed_bytes or 0) == 0
            and sess.created_at.replace(tzinfo=timezone.utc) <= wait_cutoff
        )
        if is_expired or is_abandoned_zero:
            sess.status = "expired"
            sess.single_use_token_hash = None
            await release_reservation(db, sess.reservation_id, "expired")
            j = (await db.execute(select(TransferJob).where(TransferJob.id == sess.transfer_job_id))).scalar_one_or_none()
            if j and j.status not in {"completed", "canceled"}:
                j.status = "failed"
                j.phase = "failed"
                j.instant_speed_bps = 0
                j.speed_bps = 0
                j.failure_reason = "Upload session expired without completion; storage reservation released."
            expired_cleaned += 1

    # 3. Apply automatic configurable presentation-history retention without deleting operational/audit records!
    tr_ret_row = (
        await db.execute(select(SystemSetting).where(SystemSetting.key == "transfer_history_retention_days"))
    ).scalar_one_or_none()
    tr_days = int(
        tr_ret_row.value_json.get("days", settings.drivebank_transfer_history_retention_days)
        if tr_ret_row
        else settings.drivebank_transfer_history_retention_days
    )
    if tr_days > 0:
        tr_cutoff = now - timedelta(days=tr_days)
        await db.execute(
            update(TransferJob)
            .where(
                TransferJob.history_cleared_at.is_(None),
                TransferJob.status.in_(["completed", "failed", "canceled"]),
                TransferJob.updated_at <= tr_cutoff,
            )
            .values(history_cleared_at=now)
        )

    ma_ret_row = (
        await db.execute(select(SystemSetting).where(SystemSetting.key == "muse_activity_retention_days"))
    ).scalar_one_or_none()
    ma_days = int(
        ma_ret_row.value_json.get("days", settings.drivebank_muse_activity_retention_days)
        if ma_ret_row
        else settings.drivebank_muse_activity_retention_days
    )
    if ma_days > 0:
        ma_cutoff = now - timedelta(days=ma_days)
        await db.execute(
            update(AuditEvent)
            .where(
                AuditEvent.actor_type == "connector",
                AuditEvent.activity_cleared_at.is_(None),
                AuditEvent.created_at <= ma_cutoff,
            )
            .values(activity_cleared_at=now)
        )

    await db.flush()
    return {"stalled_marked": stalled_marked, "expired_cleaned": expired_cleaned}
