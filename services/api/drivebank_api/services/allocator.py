from __future__ import annotations

from datetime import timedelta
from typing import Dict, List, Optional, Tuple

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.config import get_settings
from drivebank_api.core.security import utcnow
from drivebank_api.models.entities import (
    Connector,
    GoogleAccount,
    Project,
    ReplicationRecord,
    StorageQuota,
    StorageReservation,
    SyncCursor,
    SystemSetting,
    TransferJob,
)


class AllocationError(Exception):
    def __init__(self, message: str, status_code: int = 409):
        super().__init__(message)
        self.status_code = status_code


async def expire_stale_reservations(db: AsyncSession) -> int:
    now = utcnow()
    res = await db.execute(
        update(StorageReservation)
        .where(
            StorageReservation.status == "active",
            StorageReservation.expires_at <= now,
        )
        .values(status="expired", released_at=now)
    )
    await db.flush()
    return int(res.rowcount or 0)


async def get_active_reservations_by_account(db: AsyncSession) -> Dict[str, int]:
    await expire_stale_reservations(db)
    rows = (
        await db.execute(
            select(
                StorageReservation.google_account_id,
                func.coalesce(func.sum(StorageReservation.reserved_bytes), 0),
            )
            .where(StorageReservation.status == "active")
            .group_by(StorageReservation.google_account_id)
        )
    ).all()
    return {acct_id: int(total) for acct_id, total in rows}


async def compute_storage_summary(
    db: AsyncSession, workspace_slug: Optional[str] = None
) -> Dict:
    active_res_map = await get_active_reservations_by_account(db)
    accounts = (
        await db.execute(select(GoogleAccount).order_by(GoogleAccount.created_at.asc()))
    ).scalars().all()

    seen_pools: set[str] = set()
    verified_aggregate = 0
    used_total = 0
    reserved_safety_total = 0
    pending_reservations_total = sum(active_res_map.values())
    healthy_count = 0
    degraded_count = 0
    unknown_quota_count = 0
    dedup_pools_count = 0

    for acct in accounts:
        if acct.status == "healthy" and acct.is_enabled:
            healthy_count += 1
        else:
            degraded_count += 1

        q: Optional[StorageQuota] = acct.quota
        if q is None or not q.quota_known or q.limit_bytes is None:
            unknown_quota_count += 1
            continue

        # Prevent double-counting shared Google One / Workspace org pools
        if acct.shared_pool_fingerprint:
            if acct.shared_pool_fingerprint in seen_pools:
                dedup_pools_count += 1
                continue
            seen_pools.add(acct.shared_pool_fingerprint)

        if acct.is_enabled and acct.status != "disabled":
            verified_aggregate += int(q.limit_bytes)
            used_total += int(q.usage_bytes)
            reserved_safety_total += int(acct.reserve_bytes)

    rep_overhead = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(ReplicationRecord.replica_size_bytes), 0)).where(
                    ReplicationRecord.status == "verified"
                )
            )
        ).scalar_one()
        or 0
    )

    available_bytes = max(
        0,
        verified_aggregate - used_total - reserved_safety_total - pending_reservations_total,
    )

    conn_q = select(func.count(Connector.id)).where(Connector.status == "active")
    if workspace_slug:
        conn_q = conn_q.where(Connector.workspace_slug == workspace_slug)
    active_connectors = int((await db.execute(conn_q)).scalar_one() or 0)

    active_transfers = int(
        (
            await db.execute(
                select(func.count(TransferJob.id)).where(
                    TransferJob.status.in_(
                        [
                            "queued",
                            "preparing",
                            "waiting_for_client",
                            "receiving",
                            "uploading_to_google_drive",
                            "downloading",
                            "retrying",
                            "verifying",
                            "active",
                        ]
                    )
                )
            )
        ).scalar_one()
        or 0
    )

    cursors = (await db.execute(select(SyncCursor))).scalars().all()
    indexed_files = sum(int(c.indexed_files_count or 0) for c in cursors)
    indexed_folders = sum(int(c.indexed_folders_count or 0) for c in cursors)

    pol_row = (
        await db.execute(
            select(SystemSetting).where(SystemSetting.key == "default_allocation_policy")
        )
    ).scalar_one_or_none()
    default_policy = (
        pol_row.value_json.get("policy", get_settings().drivebank_default_allocation_policy)
        if pol_row
        else get_settings().drivebank_default_allocation_policy
    )

    return {
        "verified_aggregate_bytes": verified_aggregate,
        "used_bytes": used_total,
        "available_bytes": available_bytes,
        "reserved_bytes": reserved_safety_total,
        "pending_upload_reservations_bytes": pending_reservations_total,
        "replication_overhead_bytes": rep_overhead,
        "connected_accounts_count": len(accounts),
        "healthy_accounts_count": healthy_count,
        "degraded_accounts_count": degraded_count,
        "unknown_quota_accounts_count": unknown_quota_count,
        "shared_pools_deduplicated_count": dedup_pools_count,
        "active_connectors_count": active_connectors,
        "active_transfers_count": active_transfers,
        "total_indexed_files": indexed_files,
        "total_indexed_folders": indexed_folders,
        "default_allocation_policy": default_policy,
        "generated_at": utcnow().isoformat(),
    }


def _net_available_for_account(account: GoogleAccount, active_reserved: int) -> Optional[int]:
    q = account.quota
    if q is None or not q.quota_known or q.limit_bytes is None:
        return None
    avail = int(q.limit_bytes) - int(q.usage_bytes) - int(account.reserve_bytes) - int(active_reserved)
    return max(0, avail)


def _matches_file_affinity(affinity_spec: Optional[str], mime_type: str, filename: str) -> bool:
    if not affinity_spec:
        return False
    tokens = [t.strip().lower() for t in affinity_spec.split(",") if t.strip()]
    mime_l = (mime_type or "").lower()
    fname_l = (filename or "").lower()
    for tok in tokens:
        if tok.endswith("/*") and mime_l.startswith(tok[:-1]):
            return True
        if tok.startswith(".") and fname_l.endswith(tok):
            return True
        if tok == mime_l:
            return True
    return False


async def allocate_storage_reservation(
    db: AsyncSession,
    *,
    file_size_bytes: int,
    filename: str,
    mime_type: str = "application/octet-stream",
    policy: Optional[str] = None,
    workspace_slug: Optional[str] = None,
    project: Optional[Project] = None,
    explicit_account_id: Optional[str] = None,
    strict_physical_account: bool = False,
    user_id: Optional[str] = None,
    connector_id: Optional[str] = None,
    exclude_account_ids: Optional[set[str]] = None,
) -> Tuple[GoogleAccount, StorageReservation]:
    """Select an eligible write-authorized Google Drive account and create an atomic reservation."""
    if file_size_bytes < 0:
        raise AllocationError("File size cannot be negative.", status_code=400)

    settings = get_settings()
    if file_size_bytes > settings.drivebank_max_single_file_bytes:
        raise AllocationError(
            f"Single file size ({file_size_bytes} bytes) exceeds Google Drive's maximum single-object limit "
            f"({settings.drivebank_max_single_file_bytes} bytes / 5 TB). Aggregate storage cannot span a single file across accounts.",
            status_code=413,
        )

    active_res_map = await get_active_reservations_by_account(db)
    now = utcnow()

    accounts = (
        await db.execute(select(GoogleAccount).order_by(GoogleAccount.created_at.asc()))
    ).scalars().all()
    if not accounts:
        raise AllocationError(
            "No Google Drive accounts are connected to DriveBank yet. Connect an authorized account with read-write access first.",
            status_code=409,
        )

    # Strict physical provider folder routing: NEVER silently pool to another account!
    if strict_physical_account and explicit_account_id:
        phys_acct = next((a for a in accounts if a.id == explicit_account_id), None)
        if phys_acct is None:
            raise AllocationError(
                "Target physical Google Drive account is no longer connected to DriveBank.",
                status_code=404,
            )
        if not phys_acct.is_enabled or phys_acct.status != "healthy":
            raise AllocationError(
                f"Target Google Drive account '{phys_acct.email}' is {phys_acct.status}. Reauthorize or enable the account in Google Accounts.",
                status_code=409,
            )
        if phys_acct.access_mode != "read_write":
            raise AllocationError(
                f"Target Google Drive account '{phys_acct.email}' is in read-only mode. Switch to Read-Write or reauthorize with Google Drive write scope.",
                status_code=403,
            )
        if phys_acct.rate_limited_until and phys_acct.rate_limited_until > now:
            raise AllocationError(
                f"Target Google Drive account '{phys_acct.email}' is temporarily rate-limited by Google. Retry shortly.",
                status_code=429,
            )
        phys_avail = _net_available_for_account(phys_acct, active_res_map.get(phys_acct.id, 0))
        if phys_avail is not None and phys_avail < file_size_bytes:
            raise AllocationError(
                f"Physical destination Google Drive account '{phys_acct.email}' has insufficient free capacity "
                f"({phys_avail} bytes available after safety reserve, {file_size_bytes} bytes required). "
                f"Physical folder uploads are never silently redirected to another account.",
                status_code=507,
            )
        reservation = StorageReservation(
            google_account_id=phys_acct.id,
            connector_id=connector_id,
            user_id=user_id,
            reserved_bytes=file_size_bytes,
            status="active",
            expires_at=now + timedelta(seconds=settings.drivebank_reservation_ttl_seconds),
        )
        db.add(reservation)
        await db.flush()
        return phys_acct, reservation

    effective_policy = (
        policy
        or (project.allocation_policy if project else None)
        or settings.drivebank_default_allocation_policy
    )

    eligible: List[Tuple[GoogleAccount, int]] = []
    excluded = exclude_account_ids or set()
    for acct in accounts:
        if acct.id in excluded:
            continue
        if not acct.is_enabled or acct.status != "healthy":
            continue
        if acct.access_mode != "read_write":
            continue
        if acct.rate_limited_until and acct.rate_limited_until > now:
            continue
        if acct.quota and file_size_bytes > int(acct.quota.max_upload_size_bytes):
            continue
        avail = _net_available_for_account(acct, active_res_map.get(acct.id, 0))
        if avail is None:
            # Unknown quota accounts only eligible if explicitly targeted and small
            if explicit_account_id == acct.id:
                eligible.append((acct, 0))
            continue
        if avail >= file_size_bytes:
            eligible.append((acct, avail))

    if explicit_account_id:
        matches = [pair for pair in eligible if pair[0].id == explicit_account_id]
        if not matches:
            raise AllocationError(
                "Requested dedicated Google Drive account is unavailable, read-only, or lacks sufficient free quota.",
                status_code=507,
            )
        chosen = matches[0][0]
    elif not eligible:
        raise AllocationError(
            "No healthy write-authorized Google Drive account has sufficient available capacity for this upload.",
            status_code=507,
        )
    else:
        chosen = await _select_by_policy(
            db,
            eligible=eligible,
            policy=effective_policy,
            workspace_slug=workspace_slug,
            project=project,
            mime_type=mime_type,
            filename=filename,
        )

    reservation = StorageReservation(
        google_account_id=chosen.id,
        connector_id=connector_id,
        user_id=user_id,
        reserved_bytes=file_size_bytes,
        status="active",
        expires_at=now + timedelta(seconds=settings.drivebank_reservation_ttl_seconds),
    )
    db.add(reservation)
    await db.flush()
    return chosen, reservation


async def _select_by_policy(
    db: AsyncSession,
    *,
    eligible: List[Tuple[GoogleAccount, int]],
    policy: str,
    workspace_slug: Optional[str],
    project: Optional[Project],
    mime_type: str,
    filename: str,
) -> GoogleAccount:
    if policy == "project_affinity" and project and project.preferred_account_id:
        for acct, _avail in eligible:
            if acct.id == project.preferred_account_id:
                return acct

    if policy == "dedicated_account" and workspace_slug:
        dedicated = [acct for acct, _ in eligible if acct.dedicated_workspace == workspace_slug]
        if dedicated:
            return dedicated[0]

    if policy == "file_type_affinity":
        aff = [acct for acct, _ in eligible if _matches_file_affinity(acct.file_type_affinity, mime_type, filename)]
        if aff:
            return aff[0]

    if policy == "priority":
        eligible_sorted = sorted(eligible, key=lambda p: (p[0].priority, -p[1]))
        return eligible_sorted[0][0]

    if policy == "balanced":
        def _util_ratio(pair: Tuple[GoogleAccount, int]) -> float:
            acct, avail = pair
            lim = int(acct.quota.limit_bytes) if acct.quota and acct.quota.limit_bytes else 1
            used_eff = max(0, lim - avail)
            return used_eff / max(1, lim)
        return sorted(eligible, key=_util_ratio)[0][0]

    if policy == "round_robin":
        rr_row = (
            await db.execute(select(SystemSetting).where(SystemSetting.key == "rr_cursor"))
        ).scalar_one_or_none()
        idx = int(rr_row.value_json.get("index", 0)) if rr_row else 0
        picked = eligible[idx % len(eligible)][0]
        next_idx = (idx + 1) % max(1, len(eligible))
        if rr_row is None:
            db.add(SystemSetting(key="rr_cursor", value_json={"index": next_idx}, is_secret=False))
        else:
            rr_row.value_json = {"index": next_idx}
        await db.flush()
        return picked

    # Default: max_available
    return sorted(eligible, key=lambda p: p[1], reverse=True)[0][0]


async def release_reservation(
    db: AsyncSession, reservation_id: Optional[str], final_status: str = "released"
) -> None:
    if not reservation_id:
        return
    res = (
        await db.execute(
            select(StorageReservation).where(StorageReservation.id == reservation_id)
        )
    ).scalar_one_or_none()
    if res and res.status == "active":
        res.status = final_status
        res.released_at = utcnow()
        await db.flush()
