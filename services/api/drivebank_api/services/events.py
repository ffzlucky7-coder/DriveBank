"""Durable Redis-Streams + In-Memory Real-Time Event Bus for DriveBank V2 Live Telemetry."""
from __future__ import annotations

import asyncio
import collections
import json
import time
from typing import Any, AsyncIterator, Deque, Dict, List, Optional, Tuple

import redis.asyncio as aioredis

from drivebank_api.core.config import get_settings
from drivebank_api.core.security import redact_sensitive, utcnow

STREAM_KEY = "drivebank:v2:events"
MAX_STREAM_LEN = 5000

VALID_TRANSFER_EVENTS = {
    "transfer.created",
    "transfer.queued",
    "transfer.started",
    "transfer.progress",
    "transfer.speed.updated",
    "transfer.paused",
    "transfer.resumed",
    "transfer.retrying",
    "transfer.stalled",
    "transfer.verifying",
    "transfer.completed",
    "transfer.failed",
    "transfer.canceled",
    "transfer.history_cleared",
    "activity.muse",
    "activity.muse_cleared",
    "vfs.updated",
}


class DurableEventBus:
    """
    Hybrid Redis Streams + Bounded In-Memory Event Bus.
    - In production (PostgreSQL + Redis): uses Redis Streams (XADD / XREAD) so events published by
      drivebank-api, drivebank-mcp, or drivebank-worker immediately fan out across ALL containers
      with durable sequence IDs and missed-event replay (`since_id` / `Last-Event-ID`).
    - In SQLite test mode (no Redis): seamlessly uses an in-process ring buffer + asyncio.Condition.
    """

    def __init__(self) -> None:
        self._pub_redis: Optional[aioredis.Redis] = None
        self._sub_redis: Optional[aioredis.Redis] = None
        self._mem_ring: Deque[Dict[str, Any]] = collections.deque(maxlen=1500)
        self._mem_seq = int(time.time() * 1000)
        self._mem_cond: Optional[asyncio.Condition] = None
        self._cond_loop: Optional[asyncio.AbstractEventLoop] = None
        self._last_progress_emit: Dict[str, float] = {}
        self._active_subscribers = 0

    def _get_cond(self) -> asyncio.Condition:
        loop = asyncio.get_running_loop()
        if self._mem_cond is None or self._cond_loop is not loop:
            self._mem_cond = asyncio.Condition()
            self._cond_loop = loop
        return self._mem_cond

    def reset_for_tests(self) -> None:
        self._pub_redis = None
        self._sub_redis = None
        self._mem_ring.clear()
        self._last_progress_emit.clear()
        self._mem_cond = None
        self._cond_loop = None
        self._active_subscribers = 0

    async def _get_pub_redis(self) -> Optional[aioredis.Redis]:
        url = get_settings().redis_url
        if not url:
            return None
        if self._pub_redis is None:
            self._pub_redis = aioredis.from_url(
                url,
                decode_responses=True,
                socket_connect_timeout=1.0,
                socket_timeout=0.5,
                max_connections=32,
            )
        return self._pub_redis

    async def _get_sub_redis(self, heartbeat_sec: float = 12.0) -> Optional[aioredis.Redis]:
        url = get_settings().redis_url
        if not url:
            return None
        if self._sub_redis is None:
            self._sub_redis = aioredis.from_url(
                url,
                decode_responses=True,
                socket_connect_timeout=3.0,
                socket_timeout=max(30.0, heartbeat_sec + 15.0),
                health_check_interval=30,
                max_connections=64,
            )
        return self._sub_redis

    @property
    def active_subscribers(self) -> int:
        return self._active_subscribers

    async def publish(
        self,
        event_type: str,
        payload: Dict[str, Any],
        *,
        workspace_slug: Optional[str] = None,
        coalesce_key: Optional[str] = None,
        min_interval_sec: float = 0.0,
    ) -> Optional[str]:
        if min_interval_sec > 0 and coalesce_key:
            now_m = time.monotonic()
            prev = self._last_progress_emit.get(coalesce_key, 0.0)
            if now_m - prev < min_interval_sec:
                return None
            self._last_progress_emit[coalesce_key] = now_m
            if len(self._last_progress_emit) > 2000:
                cutoff = now_m - 120.0
                self._last_progress_emit = {
                    k: v for k, v in self._last_progress_emit.items() if v >= cutoff
                }

        envelope = {
            "event_type": event_type,
            "workspace_slug": workspace_slug or "",
            "timestamp": utcnow().isoformat(),
            "data": redact_sensitive(payload),
        }

        r = await self._get_pub_redis()
        if r is not None:
            try:
                seq_id = await r.xadd(
                    STREAM_KEY,
                    {
                        "event_type": event_type,
                        "workspace_slug": workspace_slug or "",
                        "json": json.dumps(envelope, default=str),
                    },
                    maxlen=MAX_STREAM_LEN,
                    approximate=True,
                )
                return str(seq_id)
            except Exception:
                # Fall through to in-memory ring if Redis transiently unavailable
                pass

        cond = self._get_cond()
        async with cond:
            self._mem_seq += 1
            seq_id = f"{self._mem_seq}-0"
            envelope["seq_id"] = seq_id
            self._mem_ring.append(envelope)
            cond.notify_all()
            return seq_id

    @staticmethod
    def _authorized_for_actor(
        event_workspace: str, is_admin: bool, actor_workspace: Optional[str]
    ) -> bool:
        if is_admin:
            return True
        if not actor_workspace:
            return False
        return event_workspace == actor_workspace

    async def replay_recent(
        self,
        *,
        is_admin: bool,
        actor_workspace: Optional[str],
        since_id: Optional[str] = None,
        limit: int = 100,
    ) -> List[Dict[str, Any]]:
        r = await self._get_pub_redis()
        if r is not None:
            try:
                if since_id and "-" in since_id:
                    rows = await r.xrange(STREAM_KEY, min=f"({since_id}", max="+", count=limit)
                else:
                    rev = await r.xrevrange(STREAM_KEY, max="+", min="-", count=min(limit, 50))
                    rows = list(reversed(rev))
                out = []
                for sid, fields in rows:
                    ws = fields.get("workspace_slug", "")
                    if not self._authorized_for_actor(ws, is_admin, actor_workspace):
                        continue
                    parsed = json.loads(fields["json"])
                    parsed["seq_id"] = sid
                    out.append(parsed)
                return out
            except Exception:
                pass

        out = []
        for item in list(self._mem_ring)[-limit:]:
            if not self._authorized_for_actor(item.get("workspace_slug", ""), is_admin, actor_workspace):
                continue
            if since_id and item.get("seq_id", "") <= since_id:
                continue
            out.append(item)
        return out

    async def subscribe(
        self,
        *,
        is_admin: bool,
        actor_workspace: Optional[str],
        since_id: Optional[str] = None,
        heartbeat_sec: float = 12.0,
    ) -> AsyncIterator[Tuple[str, Dict[str, Any]]]:
        """Yields (seq_id, event_envelope) tuples with automatic missed-event replay and heartbeats."""
        self._active_subscribers += 1
        try:
            # 1. Replay missed events if since_id provided
            if since_id:
                missed = await self.replay_recent(
                    is_admin=is_admin,
                    actor_workspace=actor_workspace,
                    since_id=since_id,
                    limit=200,
                )
                for ev in missed:
                    yield ev["seq_id"], ev

            r = await self._get_sub_redis(heartbeat_sec=heartbeat_sec)
            if r is not None:
                cursor = since_id if (since_id and "-" in since_id) else "$"
                if cursor == "$":
                    try:
                        tail = await r.xrevrange(STREAM_KEY, max="+", min="-", count=1)
                        cursor = tail[0][0] if tail else "0-0"
                    except Exception:
                        cursor = "0-0"
                block_ms = int(heartbeat_sec * 1000)
                while True:
                    try:
                        res = await r.xread({STREAM_KEY: cursor}, count=50, block=block_ms)
                    except (aioredis.TimeoutError, aioredis.ConnectionError, OSError):
                        res = None
                    if not res:
                        hb_id = f"hb-{int(time.time() * 1000)}"
                        yield hb_id, {
                            "seq_id": hb_id,
                            "event_type": "system.heartbeat",
                            "timestamp": utcnow().isoformat(),
                            "data": {"status": "connected"},
                        }
                        continue
                    for _stream_name, entries in res:
                        for sid, fields in entries:
                            cursor = sid
                            ws = fields.get("workspace_slug", "")
                            if not self._authorized_for_actor(ws, is_admin, actor_workspace):
                                continue
                            parsed = json.loads(fields["json"])
                            parsed["seq_id"] = sid
                            yield sid, parsed
            else:
                last_seen = since_id or (self._mem_ring[-1]["seq_id"] if self._mem_ring else "")
                cond = self._get_cond()
                while True:
                    try:
                        async with cond:
                            await asyncio.wait_for(cond.wait(), timeout=heartbeat_sec)
                    except asyncio.TimeoutError:
                        hb_id = f"hb-{int(time.time() * 1000)}"
                        yield hb_id, {
                            "seq_id": hb_id,
                            "event_type": "system.heartbeat",
                            "timestamp": utcnow().isoformat(),
                            "data": {"status": "connected"},
                        }
                        continue

                    pending = [
                        item
                        for item in list(self._mem_ring)
                        if item["seq_id"] > last_seen
                    ]
                    for item in pending:
                        last_seen = item["seq_id"]
                        if self._authorized_for_actor(
                            item.get("workspace_slug", ""), is_admin, actor_workspace
                        ):
                            yield item["seq_id"], item
        finally:
            self._active_subscribers = max(0, self._active_subscribers - 1)


event_bus = DurableEventBus()

_CANCELED_TRANSFER_IDS: set[str] = set()


def mark_transfer_canceled(job_id: str) -> None:
    if len(_CANCELED_TRANSFER_IDS) > 4096:
        _CANCELED_TRANSFER_IDS.clear()
    _CANCELED_TRANSFER_IDS.add(job_id)


def is_transfer_canceled(job_id: Optional[str]) -> bool:
    return bool(job_id and job_id in _CANCELED_TRANSFER_IDS)


def clear_transfer_canceled(job_id: Optional[str]) -> None:
    if job_id:
        _CANCELED_TRANSFER_IDS.discard(job_id)
