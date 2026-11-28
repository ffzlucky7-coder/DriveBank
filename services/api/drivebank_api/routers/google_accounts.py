from __future__ import annotations

import secrets
import uuid
from datetime import timedelta, timezone
from typing import Annotated, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field, StringConstraints

EmailInput = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=255, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")]
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.config import get_settings
from drivebank_api.core.database import get_db, get_session_factory
from drivebank_api.core.security import get_cipher, utcnow
from drivebank_api.middleware.auth import ActorContext, require_admin
from drivebank_api.models.entities import (
    EncryptedCredential,
    GoogleAccount,
    OAuthFlowState,
    ProviderFileMapping,
    StorageQuota,
    SyncCursor,
    VirtualFile,
)
from drivebank_api.providers.google_drive import (
    GoogleDriveProvider,
    ProviderError,
    SCOPES_READ_ONLY,
    SCOPES_READ_WRITE,
    build_google_oauth_url,
    exchange_google_oauth_code,
    generate_pkce_pair,
    get_provider_for_account,
)
from drivebank_api.services.allocator import get_active_reservations_by_account
from drivebank_api.services.audit import record_audit
from drivebank_api.services.indexer import (
    ensure_account_mount_folder,
    mark_account_files_availability,
    run_account_sync,
)

router = APIRouter(prefix="/google-accounts", tags=["google-accounts"])
_drive_provider = GoogleDriveProvider()


class StartOAuthRequest(BaseModel):
    access_mode: str = Field(default="read_only", pattern="^(read_only|read_write)$")
    reauthorize_account_id: Optional[str] = None
    login_hint: Optional[str] = None
    redirect_uri: Optional[str] = None


class UpdateAccountRequest(BaseModel):
    access_mode: Optional[str] = Field(default=None, pattern="^(read_only|read_write)$")
    is_enabled: Optional[bool] = None
    priority: Optional[int] = Field(default=None, ge=1, le=10000)
    reserve_bytes: Optional[int] = Field(default=None, ge=0)
    dedicated_workspace: Optional[str] = None
    file_type_affinity: Optional[str] = None
    shared_pool_fingerprint: Optional[str] = None


class SandboxAccountRequest(BaseModel):
    email: EmailInput
    display_name: str
    limit_bytes: Optional[int] = 5 * 1024**4
    usage_bytes: int = 0
    quota_known: bool = True
    access_mode: str = Field(default="read_write", pattern="^(read_only|read_write)$")
    priority: int = 100
    reserve_bytes: int = 1073741824
    shared_pool_fingerprint: Optional[str] = None
    dedicated_workspace: Optional[str] = None
    file_type_affinity: Optional[str] = None


def _serialize_account(acct: GoogleAccount, active_reserved: int) -> dict:
    q = acct.quota
    avail: Optional[int] = None
    if q and q.quota_known and q.limit_bytes is not None:
        avail = max(0, int(q.limit_bytes) - int(q.usage_bytes) - int(acct.reserve_bytes) - int(active_reserved))
    cursor = acct.sync_cursor
    return {
        "id": acct.id,
        "email": acct.email,
        "display_name": acct.display_name,
        "avatar_url": acct.avatar_url,
        "provider_kind": acct.provider_kind,
        "status": acct.status,
        "oauth_status": acct.oauth_status,
        "access_mode": acct.access_mode,
        "is_enabled": acct.is_enabled,
        "priority": acct.priority,
        "reserve_bytes": int(acct.reserve_bytes),
        "dedicated_workspace": acct.dedicated_workspace,
        "file_type_affinity": acct.file_type_affinity,
        "shared_pool_fingerprint": acct.shared_pool_fingerprint,
        "quota_known": bool(q.quota_known) if q else False,
        "limit_bytes": int(q.limit_bytes) if (q and q.limit_bytes is not None) else None,
        "usage_bytes": int(q.usage_bytes) if q else 0,
        "available_bytes": avail,
        "active_reserved_bytes": int(active_reserved),
        "last_sync_at": acct.last_sync_at.isoformat() if acct.last_sync_at else None,
        "last_health_check_at": acct.last_health_check_at.isoformat() if acct.last_health_check_at else None,
        "indexed_files_count": int(cursor.indexed_files_count) if cursor else 0,
        "sync_state": cursor.sync_state if cursor else "idle",
        "error_message": acct.error_message,
        "publishing_status_notice": (
            "Testing mode OAuth refresh tokens expire after 7 days unless the Google Cloud OAuth consent screen is published."
            if get_settings().google_oauth_publishing_status == "testing"
            else None
        ),
        "created_at": acct.created_at.isoformat(),
    }


async def _bg_sync_account(account_id: str) -> None:
    factory = get_session_factory()
    async with factory() as db:
        acct = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == account_id))).scalar_one_or_none()
        if acct:
            try:
                await run_account_sync(db, acct)
            except Exception:
                pass


@router.get("")
async def list_google_accounts(
    _actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res_map = await get_active_reservations_by_account(db)
    rows = (
        await db.execute(select(GoogleAccount).order_by(GoogleAccount.priority.asc(), GoogleAccount.created_at.asc()))
    ).scalars().all()
    return [_serialize_account(a, res_map.get(a.id, 0)) for a in rows]


@router.post("/oauth/start")
async def start_google_oauth(
    payload: StartOAuthRequest,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    allowed_redirects = {
        settings.google_oauth_redirect_uri,
        f"{settings.drivebank_public_url.rstrip('/')}/api/v1/google-accounts/oauth/callback",
    }
    redirect_uri = payload.redirect_uri or settings.google_oauth_redirect_uri
    if redirect_uri not in allowed_redirects and not redirect_uri.startswith("http://127.0.0.1:"):
        raise HTTPException(status_code=400, detail="Redirect URI is not in the strict OAuth allowlist.")

    state = secrets.token_urlsafe(32)
    code_verifier, code_challenge = generate_pkce_pair()
    try:
        auth_url = build_google_oauth_url(
            state=state,
            code_challenge=code_challenge,
            redirect_uri=redirect_uri,
            access_mode=payload.access_mode,
            login_hint=payload.login_hint,
        )
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))

    db.add(
        OAuthFlowState(
            state=state,
            user_id=actor.actor_id,
            code_verifier_enc=get_cipher().encrypt(code_verifier, "pkce_verifier"),
            redirect_uri=redirect_uri,
            requested_access_mode=payload.access_mode,
            reauthorize_account_id=payload.reauthorize_account_id,
            expires_at=utcnow() + timedelta(minutes=15),
        )
    )
    await db.commit()
    return {
        "authorization_url": auth_url,
        "state": state,
        "publishing_status": settings.google_oauth_publishing_status,
        "scopes": SCOPES_READ_WRITE if payload.access_mode == "read_write" else SCOPES_READ_ONLY,
    }


@router.get("/oauth/callback", response_class=HTMLResponse)
async def google_oauth_callback(
    background_tasks: BackgroundTasks,
    state: str = Query(...),
    code: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    if error:
        raise HTTPException(status_code=400, detail=f"Google OAuth authorization declined: {error}")
    if not code:
        raise HTTPException(status_code=400, detail="Missing authorization code.")

    flow = (await db.execute(select(OAuthFlowState).where(OAuthFlowState.state == state))).scalar_one_or_none()
    now = utcnow()
    if flow is None or flow.consumed_at is not None or flow.expires_at.replace(tzinfo=timezone.utc) <= now:
        raise HTTPException(status_code=400, detail="Invalid, expired, or already-consumed OAuth state.")

    flow.consumed_at = now
    code_verifier = get_cipher().decrypt(flow.code_verifier_enc, "pkce_verifier")
    try:
        token_data = await exchange_google_oauth_code(
            code=code, code_verifier=code_verifier, redirect_uri=flow.redirect_uri
        )
        access_token = token_data["access_token"]
        refresh_token = token_data.get("refresh_token")
        about = await _drive_provider.fetch_about_and_quota(access_token)
    except ProviderError as exc:
        await db.commit()
        raise HTTPException(status_code=exc.status_code, detail=str(exc))

    dup = (
        await db.execute(select(GoogleAccount).where(GoogleAccount.google_sub == about.google_sub))
    ).scalar_one_or_none()

    if dup and flow.reauthorize_account_id != dup.id:
        await db.commit()
        raise HTTPException(
            status_code=409,
            detail=f"Google Drive account '{about.email}' is already connected. Use Reauthorize instead of duplicate registration.",
        )

    cipher = get_cipher()
    expires_in = int(token_data.get("expires_in", 3600))
    scopes = token_data.get("scope", "").split()

    if dup:
        acct = dup
        acct.status = "healthy"
        acct.oauth_status = "authorized"
        acct.access_mode = flow.requested_access_mode
        acct.error_message = None
        acct.last_health_check_at = now
        if acct.credential:
            if refresh_token:
                acct.credential.encrypted_refresh_token = cipher.encrypt(refresh_token, "oauth_refresh")
            acct.credential.encrypted_access_token = cipher.encrypt(access_token, "oauth_access")
            acct.credential.token_expiry = now + timedelta(seconds=expires_in)
            acct.credential.scopes_json = scopes
        if acct.quota:
            acct.quota.quota_known = about.quota_known
            acct.quota.limit_bytes = about.limit_bytes
            acct.quota.usage_bytes = about.usage_bytes
            acct.quota.usage_in_drive_bytes = about.usage_in_drive_bytes
            acct.quota.usage_in_trash_bytes = about.usage_in_trash_bytes
            acct.quota.verified_at = now
    else:
        if not refresh_token:
            raise HTTPException(
                status_code=400,
                detail="Google did not return an offline refresh_token. Revoke prior app consent or retry with prompt=consent.",
            )
        acct = GoogleAccount(
            google_sub=about.google_sub,
            email=about.email,
            display_name=about.display_name,
            avatar_url=about.avatar_url,
            provider_kind="google",
            status="healthy",
            oauth_status="authorized",
            access_mode=flow.requested_access_mode,
            is_enabled=True,
            shared_pool_fingerprint=about.shared_pool_fingerprint,
            last_health_check_at=now,
        )
        db.add(acct)
        await db.flush()
        db.add(
            EncryptedCredential(
                google_account_id=acct.id,
                key_version=cipher.key_version,
                encrypted_refresh_token=cipher.encrypt(refresh_token, "oauth_refresh"),
                encrypted_access_token=cipher.encrypt(access_token, "oauth_access"),
                token_expiry=now + timedelta(seconds=expires_in),
                scopes_json=scopes,
                publishing_mode=get_settings().google_oauth_publishing_status,
            )
        )
        db.add(
            StorageQuota(
                google_account_id=acct.id,
                quota_known=about.quota_known,
                limit_bytes=about.limit_bytes,
                usage_bytes=about.usage_bytes,
                usage_in_drive_bytes=about.usage_in_drive_bytes,
                usage_in_trash_bytes=about.usage_in_trash_bytes,
                max_upload_size_bytes=about.max_upload_size_bytes,
            )
        )
        db.add(SyncCursor(google_account_id=acct.id, sync_state="queued"))

    await ensure_account_mount_folder(db, acct)
    await mark_account_files_availability(db, acct.id, True)
    await record_audit(
        db,
        event_type="google_account.connected",
        actor_type="admin",
        actor_id=flow.user_id,
        actor_label=about.email,
        target_type="google_account",
        target_id=acct.id,
        action="oauth_authorize",
        outcome="success",
        details={"email": about.email, "access_mode": acct.access_mode},
    )
    await db.commit()
    background_tasks.add_task(_bg_sync_account, acct.id)

    return HTMLResponse(
        content=f"""<!doctype html><html><head><meta charset="utf-8"><title>DriveBank Connected</title>
        <style>body{{font-family:'Segoe UI',system-ui,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}}
        .card{{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;max-width:440px;box-shadow:0 8px 24px rgba(15,23,42,.06)}}
        h1{{font-size:20px;margin:0 0 8px;color:#0067c0}}p{{font-size:14px;line-height:1.5;color:#475569}}</style></head>
        <body><div class="card"><h1>Google Drive Connected</h1>
        <p>Account <strong>{about.email}</strong> has been securely authorized in DriveBank Ultimate. Background metadata indexing has started.</p>
        <p>You may close this window and return to DriveBank.</p></div></body></html>"""
    )


@router.post("/sandbox", status_code=status.HTTP_201_CREATED)
async def register_sandbox_account(
    payload: SandboxAccountRequest,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    if not get_settings().drivebank_enable_test_sandbox_provider:
        raise HTTPException(
            status_code=403,
            detail="Sandbox provider accounts are disabled in production mode.",
        )
    email = payload.email.lower().strip()
    dup = (await db.execute(select(GoogleAccount).where(GoogleAccount.email == email))).scalar_one_or_none()
    if dup:
        raise HTTPException(status_code=409, detail="Duplicate Google Drive account registration is prevented.")

    acct = GoogleAccount(
        google_sub=f"sbx_{uuid.uuid4().hex}",
        email=email,
        display_name=payload.display_name,
        provider_kind="sandbox",
        status="healthy",
        oauth_status="sandbox_authorized",
        access_mode=payload.access_mode,
        is_enabled=True,
        priority=payload.priority,
        reserve_bytes=payload.reserve_bytes,
        shared_pool_fingerprint=payload.shared_pool_fingerprint,
        dedicated_workspace=payload.dedicated_workspace,
        file_type_affinity=payload.file_type_affinity,
        last_health_check_at=utcnow(),
    )
    db.add(acct)
    await db.flush()
    db.add(
        StorageQuota(
            google_account_id=acct.id,
            quota_known=payload.quota_known,
            limit_bytes=payload.limit_bytes if payload.quota_known else None,
            usage_bytes=payload.usage_bytes,
            usage_in_drive_bytes=payload.usage_bytes,
            usage_in_trash_bytes=0,
        )
    )
    db.add(SyncCursor(google_account_id=acct.id, initial_index_completed=True, sync_state="idle"))
    await ensure_account_mount_folder(db, acct)
    await db.commit()
    await db.refresh(acct)
    return _serialize_account(acct, 0)


@router.patch("/{account_id}")
async def update_google_account(
    account_id: str,
    payload: UpdateAccountRequest,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    acct = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == account_id))).scalar_one_or_none()
    if not acct:
        raise HTTPException(status_code=404, detail="Google account not found.")

    if payload.access_mode is not None:
        acct.access_mode = payload.access_mode
    if payload.is_enabled is not None:
        acct.is_enabled = payload.is_enabled
        acct.status = "healthy" if payload.is_enabled else "disabled"
        await mark_account_files_availability(db, acct.id, payload.is_enabled)
    if payload.priority is not None:
        acct.priority = payload.priority
    if payload.reserve_bytes is not None:
        acct.reserve_bytes = payload.reserve_bytes
    if payload.dedicated_workspace is not None:
        acct.dedicated_workspace = payload.dedicated_workspace or None
    if payload.file_type_affinity is not None:
        acct.file_type_affinity = payload.file_type_affinity or None
    if payload.shared_pool_fingerprint is not None:
        acct.shared_pool_fingerprint = payload.shared_pool_fingerprint or None

    await record_audit(
        db,
        event_type="google_account.updated",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        target_type="google_account",
        target_id=acct.id,
        action="update_account_policy",
        outcome="success",
        details=payload.model_dump(exclude_none=True),
    )
    await db.commit()
    await db.refresh(acct)
    res_map = await get_active_reservations_by_account(db)
    return _serialize_account(acct, res_map.get(acct.id, 0))


@router.post("/{account_id}/authorize-existing-writes")
async def authorize_existing_indexed_writes(
    account_id: str,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    acct = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == account_id))).scalar_one_or_none()
    if not acct:
        raise HTTPException(status_code=404, detail="Google account not found.")
    if acct.access_mode != "read_write":
        raise HTTPException(status_code=409, detail="Enable read_write access mode on this account first.")

    subq = select(ProviderFileMapping.virtual_file_id).where(ProviderFileMapping.google_account_id == acct.id)
    res = await db.execute(
        update(VirtualFile).where(VirtualFile.id.in_(subq)).values(write_authorized=True)
    )
    await record_audit(
        db,
        event_type="google_account.existing_writes_authorized",
        severity="warning",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        target_type="google_account",
        target_id=acct.id,
        action="authorize_existing_writes",
        outcome="success",
    )
    await db.commit()
    return {"account_id": acct.id, "updated_files": int(res.rowcount or 0)}


@router.post("/{account_id}/sync")
async def trigger_account_sync(
    account_id: str,
    full: bool = Query(default=False),
    _actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    acct = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == account_id))).scalar_one_or_none()
    if not acct:
        raise HTTPException(status_code=404, detail="Google account not found.")
    try:
        result = await run_account_sync(db, acct, force_full=full)
        return result
    except ProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))


@router.delete("/{account_id}")
async def disconnect_google_account(
    account_id: str,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    acct = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == account_id))).scalar_one_or_none()
    if not acct:
        raise HTTPException(status_code=404, detail="Google account not found.")

    provider = get_provider_for_account(acct)
    await provider.revoke_account_token(acct)
    email = acct.email
    await db.delete(acct)
    await record_audit(
        db,
        event_type="google_account.disconnected",
        severity="warning",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        target_type="google_account",
        target_id=account_id,
        action="disconnect_account",
        outcome="success",
        details={"email": email},
    )
    await db.commit()
    return {"disconnected": True, "account_id": account_id}
