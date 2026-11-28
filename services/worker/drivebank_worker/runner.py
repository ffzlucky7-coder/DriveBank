"""Durable background worker for interrupted upload cleanup, cache eviction, and account health."""
from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from sqlalchemy import select

from drivebank_api.core.config import get_settings
from drivebank_api.core.database import get_session_factory
from drivebank_api.core.security import utcnow
from drivebank_api.models.entities import SystemSetting
from drivebank_api.services.allocator import expire_stale_reservations
from drivebank_api.services.turbo_transfer import reconcile_stalled_and_orphaned_transfers

logging.basicConfig(level=logging.INFO, format="%(asctime)s [drivebank-worker] %(levelname)s %(message)s")
logger = logging.getLogger("drivebank-worker")


async def worker_iteration() -> dict:
    settings = get_settings()
    factory = get_session_factory()
    now = utcnow()
    cleaned_sessions = 0
    async with factory() as db:
        expired_res = await expire_stale_reservations(db)
        reconciled = await reconcile_stalled_and_orphaned_transfers(db)
        cleaned_sessions = reconciled["expired_cleaned"]

        # Enforce bounded local cache budget (evict LRU files if cache exceeds max_local_cache_bytes)
        cache_dir = Path(settings.drivebank_cache_dir)
        evicted_files = 0
        if cache_dir.exists():
            files = [p for p in cache_dir.rglob("*") if p.is_file()]
            total_sz = sum(p.stat().st_size for p in files)
            if total_sz > settings.drivebank_max_local_cache_bytes:
                for p in sorted(files, key=lambda x: x.stat().st_mtime):
                    sz = p.stat().st_size
                    p.unlink(missing_ok=True)
                    total_sz -= sz
                    evicted_files += 1
                    if total_sz <= settings.drivebank_max_local_cache_bytes:
                        break

        hb_payload = {
            "status": "running",
            "last_tick_at": now.isoformat(),
            "expired_reservations_released": expired_res,
            "expired_sessions_cleaned": cleaned_sessions,
            "cache_files_evicted": evicted_files,
        }
        hb = (await db.execute(select(SystemSetting).where(SystemSetting.key == "worker_heartbeat"))).scalar_one_or_none()
        if hb is None:
            db.add(SystemSetting(key="worker_heartbeat", value_json=hb_payload, is_secret=False))
        else:
            hb.value_json = hb_payload
        await db.commit()
        return hb_payload


async def main_loop() -> None:
    logger.info("Starting DriveBank durable background worker...")
    while True:
        try:
            await worker_iteration()
        except Exception as exc:
            logger.exception("Worker iteration error: %s", exc)
        await asyncio.sleep(30)


def run() -> None:
    asyncio.run(main_loop())


if __name__ == "__main__":
    run()
