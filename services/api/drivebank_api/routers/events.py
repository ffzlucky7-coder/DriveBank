"""
Real-Time SSE + WebSocket Event Stream & Live Muse Activity Center Endpoints.
"""
from __future__ import annotations

import asyncio
import json
from datetime import timedelta
from typing import Any, AsyncIterator, Dict, Optional

import jwt
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import desc, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.config import get_settings
from drivebank_api.core.database import get_db, get_session_factory
from drivebank_api.core.security import redact_sensitive, utcnow
from drivebank_api.middleware.auth import ActorContext, authenticate_raw_token, get_current_actor, require_admin
from drivebank_api.models.entities import AuditEvent, Connector, Project, TransferJob
from drivebank_api.services.audit import record_audit
from drivebank_api.services.events import event_bus
from drivebank_api.services.turbo_transfer import ACTIVE_TRANSFER_STATES, enrich_and_serialize_jobs

router = APIRouter(tags=["realtime-events & muse-activity"])


async def _resolve_stream_actor(
    db: AsyncSession,
    *,
    authorization: Optional[str] = None,
    stream_ticket: Optional[str] = None,
    cookie_token: Optional[str] = None,
) -> ActorContext:
    if stream_ticket:
        try:
            claims = jwt.decode(
                stream_ticket,
                get_settings().drivebank_jwt_secret,
                algorithms=["HS256"],
                issuer="drivebank-ultimate",
            )
            if claims.get("purpose") != "event_stream":
                raise ValueError("Invalid ticket purpose")
            return ActorContext(
                actor_type=claims["actor_type"],
                actor_id=claims["actor_id"],
                actor_label=claims["actor_label"],
                is_admin=bool(claims.get("is_admin", False)),
                workspace_slug=claims.get("workspace_slug"),
                permissions={"storage:read", "files:list"},
            )
        except Exception as exc:
            raise HTTPException(status_code=401, detail="Invalid or expired event stream ticket.") from exc

    raw_tok: Optional[str] = None
    if authorization and authorization.lower().startswith("bearer "):
        raw_tok = authorization[7:].strip()
    elif cookie_token:
        raw_tok = cookie_token

    if not raw_tok:
        raise HTTPException(status_code=401, detail="Authentication required for live event stream.")
    return await authenticate_raw_token(db, raw_tok)


@router.post("/events/ticket")
async def create_event_stream_ticket(
    actor: ActorContext = Depends(get_current_actor),
):
    """Issues a short-lived (15 min) scoped JWT ticket for browser EventSource / WebSocket connections."""
    actor.require_permission("storage:read")
    exp = utcnow() + timedelta(minutes=15)
    ticket = jwt.encode(
        {
            "purpose": "event_stream",
            "actor_type": actor.actor_type,
            "actor_id": actor.actor_id,
            "actor_label": actor.actor_label,
            "is_admin": actor.is_admin,
            "workspace_slug": actor.workspace_slug,
            "exp": int(exp.timestamp()),
            "iss": "drivebank-ultimate",
        },
        get_settings().drivebank_jwt_secret,
        algorithm="HS256",
    )
    return {"stream_ticket": ticket, "expires_at": exp.isoformat()}


@router.get("/events/recent")
async def get_recent_events(
    since_id: Optional[str] = Query(default=None),
    limit: int = Query(default=80, ge=1, le=200),
    actor: ActorContext = Depends(get_current_actor),
):
    actor.require_permission("storage:read")
    events = await event_bus.replay_recent(
        is_admin=actor.is_admin,
        actor_workspace=actor.workspace_slug,
        since_id=since_id,
        limit=limit,
    )
    return {"count": len(events), "events": events}


@router.get("/events/stream")
async def sse_event_stream(
    request: Request,
    ticket: Optional[str] = Query(default=None),
    since_id: Optional[str] = Query(default=None),
    last_event_id: Optional[str] = Header(default=None, alias="Last-Event-ID"),
    authorization: Optional[str] = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Authenticated Server-Sent Events (SSE) endpoint with Last-Event-ID replay and 12s heartbeats."""
    actor = await _resolve_stream_actor(
        db,
        authorization=authorization,
        stream_ticket=ticket,
        cookie_token=request.cookies.get("drivebank_session"),
    )
    is_admin = actor.is_admin
    actor_ws = actor.workspace_slug
    resume_cursor = last_event_id or since_id

    # Release DB connection BEFORE entering long-lived SSE generator!
    await db.close()

    async def _sse_gen() -> AsyncIterator[bytes]:
        hello = json.dumps(
            {
                "event_type": "stream.ready",
                "timestamp": utcnow().isoformat(),
                "actor": actor.actor_label,
            }
        )
        yield f"event: stream.ready\ndata: {hello}\n\n".encode("utf-8")
        try:
            async for seq_id, env in event_bus.subscribe(
                is_admin=is_admin,
                actor_workspace=actor_ws,
                since_id=resume_cursor,
                heartbeat_sec=12.0,
            ):
                if await request.is_disconnected():
                    break
                ev_type = env.get("event_type", "message")
                payload_str = json.dumps(env, default=str)
                yield f"id: {seq_id}\nevent: {ev_type}\ndata: {payload_str}\n\n".encode("utf-8")
        except asyncio.CancelledError:
            return

    return StreamingResponse(
        _sse_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.websocket("/events/ws")
async def websocket_event_stream(
    websocket: WebSocket,
    ticket: Optional[str] = Query(default=None),
    token: Optional[str] = Query(default=None),
    since_id: Optional[str] = Query(default=None),
):
    """Authenticated WebSocket live telemetry endpoint."""
    factory = get_session_factory()
    try:
        async with factory() as db:
            auth_hdr = f"Bearer {token}" if token else websocket.headers.get("authorization")
            actor = await _resolve_stream_actor(
                db,
                authorization=auth_hdr,
                stream_ticket=ticket,
                cookie_token=websocket.cookies.get("drivebank_session"),
            )
            is_admin = actor.is_admin
            actor_ws = actor.workspace_slug
    except HTTPException:
        await websocket.close(code=4401)
        return

    await websocket.accept()
    await websocket.send_json({"event_type": "stream.ready", "timestamp": utcnow().isoformat()})
    try:
        async for seq_id, env in event_bus.subscribe(
            is_admin=is_admin,
            actor_workspace=actor_ws,
            since_id=since_id,
            heartbeat_sec=12.0,
        ):
            await websocket.send_json(env)
    except (WebSocketDisconnect, asyncio.CancelledError):
        return


@router.get("/activity/muse")
async def get_live_muse_activity(
    connector_id: Optional[str] = Query(default=None),
    limit: int = Query(default=60, ge=1, le=200),
    actor: ActorContext = Depends(get_current_actor),
    db: AsyncSession = Depends(get_db),
):
    """
    Live Muse Activity Center endpoint (Section 13):
    Returns connector telemetry, live active transfers, aggregate upload/download throughput,
    current project bindings, and recent Muse file/folder operations.
    """
    actor.require_permission("storage:read")

    conn_q = select(Connector).order_by(desc(Connector.last_activity_at), desc(Connector.created_at))
    if not actor.is_admin and actor.workspace_slug:
        conn_q = conn_q.where(Connector.workspace_slug == actor.workspace_slug)
    if connector_id:
        conn_q = conn_q.where(Connector.id == connector_id)
    connectors = (await db.execute(conn_q)).scalars().all()

    tj_q = (
        select(TransferJob)
        .where(
            or_(
                TransferJob.muse_activity_cleared_at.is_(None),
                TransferJob.status.in_(sorted(ACTIVE_TRANSFER_STATES)),
            )
        )
        .order_by(desc(TransferJob.updated_at))
        .limit(limit)
    )
    if not actor.is_admin and not actor.allow_cross_workspace and actor.workspace_slug:
        tj_q = tj_q.where(TransferJob.workspace_slug == actor.workspace_slug)
    if connector_id:
        tj_q = tj_q.where(TransferJob.requested_by_connector_id == connector_id)
    jobs = (await db.execute(tj_q)).scalars().all()
    serialized_jobs = await enrich_and_serialize_jobs(db, list(jobs))

    active_transfers = [
        j for j in serialized_jobs
        if j["status"] in {"queued", "preparing", "waiting_for_client", "receiving", "uploading_to_google_drive", "downloading", "retrying", "verifying", "active"}
    ]
    upload_bps = sum(int(j["speed_bps"]) for j in active_transfers if j["job_type"] == "upload")
    download_bps = sum(int(j["speed_bps"]) for j in active_transfers if j["job_type"] == "download")

    projs_q = select(Project).where(Project.status == "active")
    if not actor.is_admin and not actor.allow_cross_workspace and actor.workspace_slug:
        projs_q = projs_q.where(Project.workspace_slug == actor.workspace_slug)
    projects = (await db.execute(projs_q)).scalars().all()
    proj_by_ws: Dict[str, list[Dict[str, Any]]] = {}
    for p in projects:
        proj_by_ws.setdefault(p.workspace_slug, []).append(
            {"id": p.id, "name": p.name, "slug": p.slug, "file_count": p.file_count, "total_bytes": int(p.total_bytes)}
        )

    audit_q = (
        select(AuditEvent)
        .where(
            AuditEvent.actor_type == "connector",
            AuditEvent.activity_cleared_at.is_(None),
        )
        .order_by(desc(AuditEvent.created_at))
        .limit(80)
    )
    if not actor.is_admin and actor.workspace_slug:
        audit_q = audit_q.where(AuditEvent.workspace_slug == actor.workspace_slug)
    if connector_id:
        audit_q = audit_q.where(AuditEvent.actor_id == connector_id)
    audits = (await db.execute(audit_q)).scalars().all()

    now = utcnow()
    connector_cards = []
    for c in connectors:
        c_active = [j for j in active_transfers if j["connector_id"] == c.id]
        is_live = bool(
            c_active
            or (c.last_activity_at and (now - c.last_activity_at.replace(tzinfo=now.tzinfo)).total_seconds() < 300)
        )
        ws_projs = proj_by_ws.get(c.workspace_slug, [])
        connector_cards.append(
            {
                "id": c.id,
                "name": c.name,
                "slug": c.slug,
                "workspace_slug": c.workspace_slug,
                "status": c.status,
                "connection_state": "live" if is_live else ("standby" if c.status == "active" else c.status),
                "last_activity_at": c.last_activity_at.isoformat() if c.last_activity_at else None,
                "bytes_transferred_total": int(c.bytes_transferred_total),
                "transfer_budget_bytes": int(c.transfer_budget_bytes),
                "active_transfers_count": len(c_active),
                "active_speed_bps": sum(int(x["speed_bps"]) for x in c_active),
                "projects": ws_projs,
                "current_project": ws_projs[0]["name"] if ws_projs else None,
            }
        )

    return {
        "generated_at": now.isoformat(),
        "aggregate_upload_speed_bps": upload_bps,
        "aggregate_download_speed_bps": download_bps,
        "active_transfers_count": len(active_transfers),
        "sse_subscribers_count": event_bus.active_subscribers,
        "connectors": connector_cards,
        "active_transfers": active_transfers,
        "recent_transfers": serialized_jobs[:40],
        "recent_operations": [
            {
                "id": a.id,
                "event_type": a.event_type,
                "actor_label": a.actor_label,
                "workspace_slug": a.workspace_slug,
                "action": a.action,
                "outcome": a.outcome,
                "details": redact_sensitive(a.details_redacted_json),
                "created_at": a.created_at.isoformat(),
            }
            for a in audits
        ],
    }


class ClearMuseActivityRequest(BaseModel):
    connector_id: Optional[str] = None
    event_ids: Optional[list[str]] = None
    transfer_ids: Optional[list[str]] = None
    before: Optional[str] = None
    after: Optional[str] = None
    include_transfers: bool = True


async def _execute_clear_muse_activity(
    db: AsyncSession,
    actor: ActorContext,
    *,
    connector_id: Optional[str] = None,
    event_ids: Optional[list[str]] = None,
    transfer_ids: Optional[list[str]] = None,
    before_iso: Optional[str] = None,
    after_iso: Optional[str] = None,
    include_transfers: bool = True,
) -> Dict[str, Any]:
    """
    Non-destructive Muse Activity clearing (Section 06):
    - Hides visible finished Muse activity events (`activity_cleared_at = now`) and finished connector transfers
      (`muse_activity_cleared_at = now`) WITHOUT deleting tamper-evident `AuditEvent` hash chains, active
      connections, connector credentials, workspace/folder permissions, files, folders, or active transfers!
    """
    from datetime import datetime as _dt

    now = utcnow()
    aq = select(AuditEvent).where(
        AuditEvent.actor_type == "connector",
        AuditEvent.activity_cleared_at.is_(None),
    )
    if connector_id:
        aq = aq.where(AuditEvent.actor_id == connector_id)
    if event_ids:
        aq = aq.where(AuditEvent.id.in_(event_ids))
    if before_iso:
        try:
            b_dt = _dt.fromisoformat(before_iso.replace("Z", "+00:00"))
            aq = aq.where(AuditEvent.created_at <= b_dt)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid 'before' ISO timestamp.") from exc
    if after_iso:
        try:
            a_dt = _dt.fromisoformat(after_iso.replace("Z", "+00:00"))
            aq = aq.where(AuditEvent.created_at >= a_dt)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid 'after' ISO timestamp.") from exc

    audit_rows = list((await db.execute(aq)).scalars().all())
    cleared_event_ids = [a.id for a in audit_rows]
    for a in audit_rows:
        a.activity_cleared_at = now

    cleared_job_ids: list[str] = []
    if include_transfers:
        tq = select(TransferJob).where(
            TransferJob.requested_by_connector_id.is_not(None),
            TransferJob.muse_activity_cleared_at.is_(None),
            TransferJob.status.in_(["completed", "failed", "canceled"]),
        )
        if connector_id:
            tq = tq.where(TransferJob.requested_by_connector_id == connector_id)
        if transfer_ids:
            tq = tq.where(TransferJob.id.in_(transfer_ids))
        if before_iso:
            b_dt = _dt.fromisoformat(before_iso.replace("Z", "+00:00"))
            tq = tq.where(TransferJob.created_at <= b_dt)
        if after_iso:
            a_dt = _dt.fromisoformat(after_iso.replace("Z", "+00:00"))
            tq = tq.where(TransferJob.created_at >= a_dt)

        t_rows = list((await db.execute(tq)).scalars().all())
        for j in t_rows:
            cleared_job_ids.append(j.id)
            j.muse_activity_cleared_at = now

    await record_audit(
        db,
        event_type="history.muse_activity_cleared",
        actor_type="admin",
        actor_id=actor.actor_id,
        actor_label=actor.actor_label,
        target_type="muse_activity",
        target_id=connector_id,
        action="clear_muse_activity",
        outcome="success",
        details={
            "cleared_operations": len(cleared_event_ids),
            "cleared_transfers": len(cleared_job_ids),
            "connector_id": connector_id,
        },
    )
    await db.commit()
    await event_bus.publish(
        "activity.muse_cleared",
        {
            "cleared_operations": len(cleared_event_ids),
            "cleared_transfers": len(cleared_job_ids),
            "cleared_event_ids": cleared_event_ids,
            "cleared_transfer_ids": cleared_job_ids,
        },
    )
    return {
        "cleared_operations": len(cleared_event_ids),
        "cleared_transfers": len(cleared_job_ids),
        "cleared_event_ids": cleared_event_ids,
        "cleared_transfer_ids": cleared_job_ids,
    }


@router.delete("/activity/muse")
async def clear_muse_activity_history(
    connector_id: Optional[str] = Query(default=None),
    before: Optional[str] = Query(default=None),
    after: Optional[str] = Query(default=None),
    include_transfers: bool = Query(default=True),
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    return await _execute_clear_muse_activity(
        db,
        actor,
        connector_id=connector_id,
        before_iso=before,
        after_iso=after,
        include_transfers=include_transfers,
    )


@router.post("/activity/muse/clear")
async def clear_muse_activity_advanced(
    payload: ClearMuseActivityRequest,
    actor: ActorContext = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    return await _execute_clear_muse_activity(
        db,
        actor,
        connector_id=payload.connector_id,
        event_ids=payload.event_ids,
        transfer_ids=payload.transfer_ids,
        before_iso=payload.before,
        after_iso=payload.after,
        include_transfers=payload.include_transfers,
    )
