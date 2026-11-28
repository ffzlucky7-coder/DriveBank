"""Scheduled synchronization, OAuth refresh verification, and quota monitoring daemon."""
from __future__ import annotations

import asyncio
import logging

from sqlalchemy import select

from drivebank_api.core.database import get_session_factory
from drivebank_api.core.security import utcnow
from drivebank_api.models.entities import Connector, GoogleAccount, SystemSetting
from drivebank_api.providers.google_drive import GoogleDriveProvider, ProviderError
from drivebank_api.services.indexer import mark_account_files_availability, run_account_sync

logging.basicConfig(level=logging.INFO, format="%(asctime)s [drivebank-scheduler] %(levelname)s %(message)s")
logger = logging.getLogger("drivebank-scheduler")
_drive = GoogleDriveProvider()


async def scheduler_iteration() -> dict:
    factory = get_session_factory()
    now = utcnow()
    synced = 0
    errors = 0
    async with factory() as db:
        accounts = (
            await db.execute(select(GoogleAccount).where(GoogleAccount.is_enabled.is_(True)))
        ).scalars().all()
        for acct in accounts:
            try:
                if acct.provider_kind == "google":
                    tok = await _drive.get_valid_access_token(db, acct)
                    about = await _drive.fetch_about_and_quota(tok)
                    if acct.quota:
                        acct.quota.quota_known = about.quota_known
                        acct.quota.limit_bytes = about.limit_bytes
                        acct.quota.usage_bytes = about.usage_bytes
                        acct.quota.verified_at = now
                    acct.last_health_check_at = now
                await run_account_sync(db, acct)
                synced += 1
            except ProviderError as exc:
                errors += 1
                if exc.revoked:
                    await mark_account_files_availability(db, acct.id, False)
                await db.commit()
            except Exception as exc:
                errors += 1
                logger.warning("Account %s sync warning: %s", acct.email, exc)

        # Expire elapsed connectors automatically
        conns = (await db.execute(select(Connector).where(Connector.status == "active"))).scalars().all()
        for c in conns:
            if c.expires_at and c.expires_at <= now:
                c.status = "expired"

        hb_payload = {
            "status": "running",
            "last_tick_at": now.isoformat(),
            "accounts_synced": synced,
            "sync_errors": errors,
        }
        hb = (await db.execute(select(SystemSetting).where(SystemSetting.key == "scheduler_heartbeat"))).scalar_one_or_none()
        if hb is None:
            db.add(SystemSetting(key="scheduler_heartbeat", value_json=hb_payload, is_secret=False))
        else:
            hb.value_json = hb_payload
        await db.commit()
        return hb_payload


async def main_loop() -> None:
    logger.info("Starting DriveBank scheduled synchronization service...")
    while True:
        try:
            await scheduler_iteration()
        except Exception as exc:
            logger.exception("Scheduler iteration error: %s", exc)
        await asyncio.sleep(120)


def run() -> None:
    asyncio.run(main_loop())


if __name__ == "__main__":
    run()
