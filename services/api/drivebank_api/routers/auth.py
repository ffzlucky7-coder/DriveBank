from __future__ import annotations

from datetime import timedelta
from typing import Annotated, List, Optional

import pyotp
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field, StringConstraints

EmailInput = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=255, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")]
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.config import get_settings
from drivebank_api.core.database import get_db
from drivebank_api.core.security import (
     compute_audit_hash,
    create_access_jwt,
    generate_totp_secret,
    get_cipher,
    hash_password,
    sha256_hex,
    utcnow,
    verify_password,
    verify_totp_code,
)
from drivebank_api.middleware.auth import ActorContext, get_current_actor, require_admin
from drivebank_api.models.entities import AuditEvent, Role, SessionRecord, User
from drivebank_api.services.audit import record_audit

router = APIRouter(tags=["auth & security"])


class SetupAdminRequest(BaseModel):
    email: EmailInput
    password: str = Field(min_length=12, max_length=128)
    full_name: str = Field(default="DriveBank Administrator", max_length=255)


class LoginRequest(BaseModel):
    email: EmailInput
    password: str = Field(min_length=1, max_length=128)
    totp_code: Optional[str] = None
    device_name: Optional[str] = "Web / Desktop Client"


class VerifyTotpRequest(BaseModel):
    code: str = Field(min_length=6, max_length=8)


@router.get("/auth/setup-status")
async def get_setup_status(db: AsyncSession = Depends(get_db)):
    count = int((await db.execute(select(func.count(User.id)))).scalar_one() or 0)
    return {"setup_required": count == 0, "users_count": count}


@router.post("/auth/setup", status_code=status.HTTP_201_CREATED)
async def setup_initial_admin(
    payload: SetupAdminRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    count = int((await db.execute(select(func.count(User.id)))).scalar_one() or 0)
    if count > 0:
        raise HTTPException(status_code=409, detail="Initial administrator has already been configured.")

    owner_role = (await db.execute(select(Role).where(Role.name == "owner"))).scalar_one()
    user = User(
        email=payload.email.lower().strip(),
        password_hash=hash_password(payload.password),
        full_name=payload.full_name.strip(),
        is_active=True,
        is_superadmin=True,
        roles=[owner_role],
    )
    db.add(user)
    await db.flush()
    await record_audit(
        db,
        event_type="auth.setup",
        actor_type="admin",
        actor_id=user.id,
        actor_label=user.email,
        action="initial_admin_setup",
        outcome="success",
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    return {"id": user.id, "email": user.email, "full_name": user.full_name}


@router.post("/auth/login")
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    ip = request.client.host if request.client else None
    ua = request.headers.get("user-agent")
    email = payload.email.lower().strip()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    now = utcnow()

    if user and user.locked_until and user.locked_until > now:
        raise HTTPException(status_code=423, detail="Account temporarily locked due to repeated failed login attempts.")

    if user is None or not verify_password(payload.password, user.password_hash):
        if user:
            user.failed_login_attempts += 1
            if user.failed_login_attempts >= 5:
                user.locked_until = now + timedelta(minutes=15)
        await record_audit(
            db,
            event_type="auth.login_failed",
            severity="warning",
            actor_type="user",
            actor_label=email,
            action="login",
            outcome="failure",
            ip_address=ip,
            user_agent=ua,
        )
        await db.commit()
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account is disabled.")

    if user.mfa_enabled and user.totp_secret_enc:
        if not payload.totp_code:
            raise HTTPException(status_code=401, detail="MFA_REQUIRED")
        secret = get_cipher().decrypt(user.totp_secret_enc, "totp_secret")
        if not verify_totp_code(secret, payload.totp_code):
            user.failed_login_attempts += 1
            await db.commit()
            raise HTTPException(status_code=401, detail="Invalid MFA verification code.")

    user.failed_login_attempts = 0
    user.locked_until = None

    sess = SessionRecord(
        user_id=user.id,
        token_hash="pending",
        csrf_token="pending",
        ip_address=ip,
        user_agent=ua,
        device_name=payload.device_name,
        expires_at=now + timedelta(hours=get_settings().drivebank_session_ttl_hours),
    )
    db.add(sess)
    await db.flush()

    role_names = [r.name for r in user.roles]
    access_token, csrf_token, expires_at = create_access_jwt(user.id, sess.id, role_names)
    sess.token_hash = sha256_hex(access_token)
    sess.csrf_token = csrf_token
    sess.expires_at = expires_at

    await record_audit(
        db,
        event_type="auth.login",
        actor_type="admin" if user.is_superadmin else "user",
        actor_id=user.id,
        actor_label=user.email,
        action="login",
        outcome="success",
        ip_address=ip,
        user_agent=ua,
    )
    await db.commit()

    settings = get_settings()
    response.set_cookie(
        key="drivebank_session",
        value=access_token,
        httponly=True,
        secure=settings.drivebank_session_cookie_secure,
        samesite="lax",
        max_age=settings.drivebank_session_ttl_hours * 3600,
        path="/",
    )
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "csrf_token": csrf_token,
        "expires_at": expires_at.isoformat(),
        "user": {
            "id": user.id,
            "email": user.email,
            "full_name": user.full_name,
            "mfa_enabled": user.mfa_enabled,
            "roles": role_names,
        },
    }


@router.post("/auth/logout")
async def logout(
    response: Response,
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    if actor.session_id:
        sess = (await db.execute(select(SessionRecord).where(SessionRecord.id == actor.session_id))).scalar_one_or_none()
        if sess:
            sess.revoked_at = utcnow()
            await db.commit()
    response.delete_cookie("drivebank_session", path="/")
    return {"status": "logged_out"}


@router.get("/auth/me")
async def get_me(actor: ActorContext = Depends(get_current_actor)):
    return {
        "actor_type": actor.actor_type,
        "actor_id": actor.actor_id,
        "actor_label": actor.actor_label,
        "is_admin": actor.is_admin,
        "workspace_slug": actor.workspace_slug,
        "read_only_mode": actor.read_only_mode,
        "permissions": sorted(actor.permissions),
    }


@router.post("/security/mfa/enroll")
async def enroll_mfa(
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    user = actor.user
    assert user is not None
    secret = generate_totp_secret()
    user.totp_secret_enc = get_cipher().encrypt(secret, "totp_secret")
    await db.commit()
    provisioning_uri = pyotp.TOTP(secret).provisioning_uri(name=user.email, issuer_name="DriveBank Ultimate")
    return {"secret": secret, "provisioning_uri": provisioning_uri}


@router.post("/security/mfa/verify")
async def verify_mfa_enrollment(
    payload: VerifyTotpRequest,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    user = actor.user
    assert user is not None
    if not user.totp_secret_enc:
        raise HTTPException(status_code=400, detail="Start MFA enrollment first.")
    secret = get_cipher().decrypt(user.totp_secret_enc, "totp_secret")
    if not verify_totp_code(secret, payload.code):
        raise HTTPException(status_code=400, detail="Invalid verification code.")
    user.mfa_enabled = True
    await record_audit(
        db,
        event_type="security.mfa_enabled",
        actor_type="admin",
        actor_id=user.id,
        actor_label=user.email,
        action="enable_mfa",
        outcome="success",
    )
    await db.commit()
    return {"mfa_enabled": True}


@router.get("/security/sessions")
async def list_sessions(
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(SessionRecord)
            .where(SessionRecord.revoked_at.is_(None))
            .order_by(SessionRecord.last_seen_at.desc())
            .limit(100)
        )
    ).scalars().all()
    return [
        {
            "id": s.id,
            "user_id": s.user_id,
            "device_name": s.device_name,
            "ip_address": s.ip_address,
            "user_agent": s.user_agent,
            "is_current": s.id == actor.session_id,
            "last_seen_at": s.last_seen_at.isoformat(),
            "expires_at": s.expires_at.isoformat(),
            "created_at": s.created_at.isoformat(),
        }
        for s in rows
    ]


@router.delete("/security/sessions/{session_id}")
async def revoke_session(
    session_id: str,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    sess = (await db.execute(select(SessionRecord).where(SessionRecord.id == session_id))).scalar_one_or_none()
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found.")
    sess.revoked_at = utcnow()
    await record_audit(
        db,
        event_type="security.session_revoked",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        target_type="session",
        target_id=session_id,
        action="revoke_session",
        outcome="success",
    )
    await db.commit()
    return {"revoked": True, "session_id": session_id}


@router.get("/security/audit-events")
async def list_audit_events(
    limit: int = 100,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    capped = max(1, min(limit, 500))
    rows: List[AuditEvent] = list(
        (
            await db.execute(
                select(AuditEvent).order_by(AuditEvent.created_at.desc()).limit(capped)
            )
        ).scalars().all()
    )
    return {
        "count": len(rows),
        "events": [
            {
                "id": e.id,
                "event_type": e.event_type,
                "severity": e.severity,
                "actor_type": e.actor_type,
                "actor_label": e.actor_label,
                "workspace_slug": e.workspace_slug,
                "target_type": e.target_type,
                "target_id": e.target_id,
                "action": e.action,
                "outcome": e.outcome,
                "ip_address": e.ip_address,
                "details": e.details_redacted_json,
                "event_hash": e.event_hash,
                "prev_hash": e.prev_hash,
                "created_at": e.created_at.isoformat(),
            }
            for e in rows
        ],
    }
