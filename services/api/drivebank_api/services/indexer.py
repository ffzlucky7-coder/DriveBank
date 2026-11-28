from __future__ import annotations

from typing import Dict, List, Optional

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.security import sanitize_virtual_name, utcnow
from drivebank_api.models.entities import (
    DESTINATION_PHYSICAL_PROVIDER_FOLDER,
    GoogleAccount,
    ProviderFileMapping,
    SyncCursor,
    VirtualFile,
    VirtualFolder,
)
from drivebank_api.providers.google_drive import (
    GoogleDriveProvider,
    ProviderError,
    ProviderItemMeta,
)

_drive = GoogleDriveProvider()


async def ensure_account_mount_folder(db: AsyncSession, account: GoogleAccount) -> VirtualFolder:
    all_drives_q = await db.execute(
        select(VirtualFolder).where(VirtualFolder.virtual_path == "/DriveBank/All Drives")
    )
    all_drives = all_drives_q.scalar_one()

    existing_q = await db.execute(
        select(VirtualFolder).where(
            VirtualFolder.parent_id == all_drives.id,
            VirtualFolder.google_account_id == account.id,
        )
    )
    mount = existing_q.scalar_one_or_none()
    if mount:
        if mount.destination_type != DESTINATION_PHYSICAL_PROVIDER_FOLDER:
            mount.destination_type = DESTINATION_PHYSICAL_PROVIDER_FOLDER
        if not mount.provider_folder_id:
            mount.provider_folder_id = "root"
        mount.capabilities_json = {
            **(mount.capabilities_json or {}),
            "canAddChildren": account.access_mode == "read_write",
            "canEdit": account.access_mode == "read_write",
        }
        await db.flush()
        return mount

    safe_label = sanitize_virtual_name(f"{account.display_name} ({account.email})")
    mount = VirtualFolder(
        parent_id=all_drives.id,
        name=safe_label,
        virtual_path=f"/DriveBank/All Drives/{safe_label}",
        namespace="all_drives",
        destination_type=DESTINATION_PHYSICAL_PROVIDER_FOLDER,
        google_account_id=account.id,
        provider_folder_id="root",
        capabilities_json={
            "canAddChildren": account.access_mode == "read_write",
            "canEdit": account.access_mode == "read_write",
        },
        is_system_root=True,
    )
    db.add(mount)
    await db.flush()
    return mount


async def mark_account_files_availability(
    db: AsyncSession, account_id: str, available: bool
) -> None:
    subq = select(ProviderFileMapping.virtual_file_id).where(
        ProviderFileMapping.google_account_id == account_id,
        ProviderFileMapping.is_primary.is_(True),
    )
    await db.execute(
        update(VirtualFile)
        .where(VirtualFile.id.in_(subq))
        .values(
            provider_available=available,
            sync_status="synced" if available else "inaccessible",
        )
    )
    await db.flush()


async def run_account_sync(
    db: AsyncSession, account: GoogleAccount, *, force_full: bool = False
) -> Dict:
    """Execute initial/full metadata indexing or incremental Changes API sync + shared items reconciliation."""
    mount = await ensure_account_mount_folder(db, account)
    cursor = account.sync_cursor
    if cursor is None:
        cursor = SyncCursor(google_account_id=account.id, sync_state="idle")
        db.add(cursor)
        await db.flush()

    if account.provider_kind == "sandbox":
        cursor.initial_index_completed = True
        cursor.sync_state = "idle"
        cursor.last_polled_at = utcnow()
        account.last_sync_at = utcnow()
        await db.commit()
        return {
            "account_id": account.id,
            "mode": "sandbox_noop",
            "indexed_files": cursor.indexed_files_count,
            "indexed_folders": cursor.indexed_folders_count,
        }

    try:
        if force_full or not cursor.initial_index_completed or not cursor.current_page_token:
            cursor.sync_state = "initial_indexing"
            await db.flush()
            start_token = await _drive.get_changes_start_token(db, account)
            cursor.start_page_token = start_token

            seen_ids: set[str] = set()
            folders_seen: List[ProviderItemMeta] = []
            files_batch: List[ProviderItemMeta] = []

            # 1. Enumerate Google Workspace Shared Drives as top-level physical folders if any
            shared_drives = await _drive.list_shared_drives(db, account)
            for sd in shared_drives:
                sd_id = sd.get("id")
                if not sd_id or sd_id in seen_ids:
                    continue
                seen_ids.add(sd_id)
                folders_seen.append(
                    ProviderItemMeta(
                        provider_id=sd_id,
                        name=sd.get("name") or f"Shared Drive {sd_id[:6]}",
                        mime_type="application/vnd.google-apps.folder",
                        is_folder=True,
                        parents=["root"],
                        capabilities=dict(sd.get("capabilities") or {"canAddChildren": True, "canEdit": True}),
                        shared_drive_id=sd_id,
                        shared_with_me=True,
                        is_shared=True,
                        shared_by_label="Shared Drive",
                    )
                )

            # 2. Full My Drive + Shared Drive traversal
            page_token: Optional[str] = None
            files_indexed = 0
            folders_indexed = 0

            while True:
                items, page_token = await _drive.list_metadata_page(db, account, page_token)
                for item in items:
                    if item.provider_id in seen_ids:
                        continue
                    seen_ids.add(item.provider_id)
                    if item.is_folder:
                        folders_seen.append(item)
                    else:
                        files_batch.append(item)
                if len(files_batch) >= 800:
                    f_map = await _reconstruct_folders(db, account, mount, folders_seen)
                    folders_indexed = len(f_map)
                    files_indexed += await _upsert_indexed_files(db, account, mount, f_map, files_batch)
                    files_batch.clear()
                    await db.commit()
                if not page_token:
                    break

            # 3. Explicit Shared-With-Me sweep so folders/files shared with this account are NEVER missed
            swm_token: Optional[str] = None
            while True:
                swm_items, swm_token = await _drive.list_shared_with_me_page(db, account, swm_token)
                for item in swm_items:
                    item.shared_with_me = True
                    item.is_shared = True
                    if item.provider_id in seen_ids:
                        continue
                    seen_ids.add(item.provider_id)
                    if item.is_folder:
                        folders_seen.append(item)
                    else:
                        files_batch.append(item)
                if not swm_token:
                    break

            # Also pull immediate children of top-level shared-with-me folders that may sit outside My Drive
            for sf_meta in list(folders_seen):
                if not sf_meta.shared_with_me:
                    continue
                child_token: Optional[str] = None
                escaped_pfid = sf_meta.provider_id.replace("\\", "\\\\").replace("'", "\\'")
                while True:
                    c_items, child_token = await _drive.list_metadata_page(
                        db,
                        account,
                        child_token,
                        q=f"'{escaped_pfid}' in parents and trashed = false",
                    )
                    for ci in c_items:
                        ci.shared_with_me = True
                        ci.is_shared = True
                        if not ci.parents:
                            ci.parents = [sf_meta.provider_id]
                        if ci.provider_id in seen_ids:
                            continue
                        seen_ids.add(ci.provider_id)
                        if ci.is_folder:
                            folders_seen.append(ci)
                        else:
                            files_batch.append(ci)
                    if not child_token:
                        break

            f_map = await _reconstruct_folders(db, account, mount, folders_seen)
            folders_indexed = len(f_map)
            if files_batch:
                files_indexed += await _upsert_indexed_files(db, account, mount, f_map, files_batch)
                files_batch.clear()

            cursor.initial_index_completed = True
            cursor.current_page_token = start_token
            cursor.indexed_files_count = files_indexed
            cursor.indexed_folders_count = folders_indexed
            cursor.sync_state = "idle"
            cursor.last_polled_at = utcnow()
            cursor.last_reconciled_at = utcnow()
            cursor.last_error = None
            account.last_sync_at = utcnow()
            await mark_account_files_availability(db, account.id, True)
            await db.commit()
            return {
                "account_id": account.id,
                "mode": "initial_index",
                "indexed_files": files_indexed,
                "indexed_folders": folders_indexed,
            }
        else:
            cursor.sync_state = "incremental_sync"
            await db.flush()
            token = cursor.current_page_token
            changes_applied = 0
            while token:
                changes, next_page, new_start = await _drive.list_changes_page(db, account, token)
                for provider_fid, removed, item_meta in changes:
                    await _apply_single_change(db, account, mount, provider_fid, removed, item_meta)
                    changes_applied += 1
                if new_start:
                    cursor.current_page_token = new_start
                    break
                token = next_page

            # Always reconcile shared-with-me items & Shared Drives during incremental sync
            await reconcile_shared_items(db, account, mount)

            cursor.sync_state = "idle"
            cursor.last_polled_at = utcnow()
            cursor.last_error = None
            account.last_sync_at = utcnow()
            await db.commit()
            return {
                "account_id": account.id,
                "mode": "incremental_changes",
                "changes_applied": changes_applied,
            }
    except ProviderError as exc:
        cursor.sync_state = "error"
        cursor.last_error = str(exc)
        if exc.revoked:
            await mark_account_files_availability(db, account.id, False)
        await db.commit()
        raise


async def reconcile_shared_items(
    db: AsyncSession, account: GoogleAccount, mount: VirtualFolder
) -> None:
    """Ensures Shared Drives & newly/previously shared-with-me folders and files stay indexed."""
    swm_folders: List[ProviderItemMeta] = []
    swm_files: List[ProviderItemMeta] = []
    seen_swm: set[str] = set()

    for sd in await _drive.list_shared_drives(db, account):
        sd_id = sd.get("id")
        if sd_id and sd_id not in seen_swm:
            seen_swm.add(sd_id)
            swm_folders.append(
                ProviderItemMeta(
                    provider_id=sd_id,
                    name=sd.get("name") or f"Shared Drive {sd_id[:6]}",
                    mime_type="application/vnd.google-apps.folder",
                    is_folder=True,
                    parents=["root"],
                    capabilities=dict(sd.get("capabilities") or {"canAddChildren": True, "canEdit": True}),
                    shared_drive_id=sd_id,
                    shared_with_me=True,
                    is_shared=True,
                    shared_by_label="Shared Drive",
                )
            )

    swm_token: Optional[str] = None
    while True:
        items, swm_token = await _drive.list_shared_with_me_page(db, account, swm_token)
        for item in items:
            item.shared_with_me = True
            item.is_shared = True
            if item.provider_id in seen_swm:
                continue
            seen_swm.add(item.provider_id)
            if item.is_folder:
                swm_folders.append(item)
            else:
                swm_files.append(item)
        if not swm_token:
            break

    # Traverse 1 level inside shared-with-me folders too so their children immediately show up
    for sf in list(swm_folders):
        escaped = sf.provider_id.replace("\\", "\\\\").replace("'", "\\'")
        c_items, _ = await _drive.list_metadata_page(
            db, account, q=f"'{escaped}' in parents and trashed = false"
        )
        for ci in c_items:
            ci.shared_with_me = True
            ci.is_shared = True
            if not ci.parents:
                ci.parents = [sf.provider_id]
            if ci.provider_id in seen_swm:
                continue
            seen_swm.add(ci.provider_id)
            if ci.is_folder:
                swm_folders.append(ci)
            else:
                swm_files.append(ci)

    f_map = await _reconstruct_folders(db, account, mount, swm_folders)
    if swm_files:
        await _upsert_indexed_files(db, account, mount, f_map, swm_files)


async def _reconstruct_folders(
    db: AsyncSession,
    account: GoogleAccount,
    mount: VirtualFolder,
    folders: List[ProviderItemMeta],
) -> Dict[str, VirtualFolder]:
    existing_rows = (
        await db.execute(
            select(VirtualFolder).where(
                (VirtualFolder.google_account_id == account.id)
                | (VirtualFolder.virtual_path.like(f"{mount.virtual_path}/%"))
            )
        )
    ).scalars().all()
    by_pfid: Dict[str, VirtualFolder] = {}
    by_parent_and_name: Dict[tuple[str, str], VirtualFolder] = {}
    for r in existing_rows:
        if r.provider_folder_id:
            by_pfid[r.provider_folder_id] = r
        if r.parent_id:
            by_parent_and_name[(r.parent_id, r.name)] = r
    by_pfid["root"] = mount

    pending = [f for f in folders if not f.trashed]
    for _pass in range(8):
        progressed = False
        still_pending = []
        for fmeta in pending:
            if fmeta.provider_id in by_pfid:
                existing_vf = by_pfid[fmeta.provider_id]
                existing_vf.destination_type = DESTINATION_PHYSICAL_PROVIDER_FOLDER
                existing_vf.capabilities_json = fmeta.capabilities or existing_vf.capabilities_json or {}
                existing_vf.shortcut_target_id = fmeta.shortcut_target_id
                existing_vf.shared_drive_id = fmeta.shared_drive_id
                existing_vf.is_shared_with_me = bool(fmeta.shared_with_me or existing_vf.is_shared_with_me)
                existing_vf.is_shared = bool(fmeta.is_shared or fmeta.shared_with_me or fmeta.shared_drive_id or existing_vf.is_shared)
                if fmeta.shared_by_label:
                    existing_vf.shared_by_label = fmeta.shared_by_label
                continue
            parent_pfid = fmeta.parents[0] if fmeta.parents else "root"
            parent_vf = by_pfid.get(parent_pfid)
            if parent_vf is None and _pass < 7:
                still_pending.append(fmeta)
                continue
            target_parent = parent_vf or mount
            try:
                clean_name = sanitize_virtual_name(fmeta.name)
            except ValueError:
                clean_name = f"Folder-{fmeta.provider_id[:8]}"

            # Bind pre-existing unlinked virtual folder if one was created at the exact path before sync
            unbound = by_parent_and_name.get((target_parent.id, clean_name))
            if unbound is not None and not unbound.provider_folder_id:
                unbound.google_account_id = account.id
                unbound.provider_folder_id = fmeta.provider_id
                unbound.destination_type = DESTINATION_PHYSICAL_PROVIDER_FOLDER
                unbound.shortcut_target_id = fmeta.shortcut_target_id
                unbound.shared_drive_id = fmeta.shared_drive_id
                unbound.capabilities_json = fmeta.capabilities or {}
                unbound.is_shared_with_me = bool(fmeta.shared_with_me)
                unbound.is_shared = bool(fmeta.is_shared or fmeta.shared_with_me or fmeta.shared_drive_id)
                unbound.shared_by_label = fmeta.shared_by_label
                by_pfid[fmeta.provider_id] = unbound
                progressed = True
                continue

            vf = VirtualFolder(
                parent_id=target_parent.id,
                name=clean_name,
                virtual_path=f"{target_parent.virtual_path}/{clean_name}",
                namespace="all_drives",
                destination_type=DESTINATION_PHYSICAL_PROVIDER_FOLDER,
                google_account_id=account.id,
                provider_folder_id=fmeta.provider_id,
                shortcut_target_id=fmeta.shortcut_target_id,
                shared_drive_id=fmeta.shared_drive_id,
                capabilities_json=fmeta.capabilities or {},
                is_shared=bool(fmeta.is_shared or fmeta.shared_with_me or fmeta.shared_drive_id),
                is_shared_with_me=bool(fmeta.shared_with_me),
                shared_by_label=fmeta.shared_by_label,
            )
            db.add(vf)
            await db.flush()
            by_pfid[fmeta.provider_id] = vf
            by_parent_and_name[(target_parent.id, clean_name)] = vf
            progressed = True
        pending = still_pending
        if not pending or not progressed:
            break
    return by_pfid


async def _upsert_indexed_files(
    db: AsyncSession,
    account: GoogleAccount,
    mount: VirtualFolder,
    folder_map: Dict[str, VirtualFolder],
    files: List[ProviderItemMeta],
) -> int:
    count = 0
    for item in files:
        parent_pfid = item.parents[0] if item.parents else "root"
        target_folder = folder_map.get(parent_pfid, mount)

        existing_map_q = await db.execute(
            select(ProviderFileMapping).where(
                ProviderFileMapping.google_account_id == account.id,
                ProviderFileMapping.provider_file_id == item.provider_id,
            )
        )
        mapping = existing_map_q.scalar_one_or_none()
        try:
            clean_name = sanitize_virtual_name(item.name)
        except ValueError:
            clean_name = f"File-{item.provider_id[:8]}"

        caps = dict(item.capabilities or {})
        in_shared_folder = bool(target_folder.is_shared_with_me or target_folder.shared_drive_id)
        item_is_swm = bool(item.shared_with_me or in_shared_folder)
        item_is_shared = bool(item.is_shared or item_is_swm or target_folder.is_shared or item.shared_drive_id)
        can_write_item = bool(
            account.access_mode == "read_write"
            and (caps.get("canEdit", not item_is_swm) or caps.get("canTrash", False) or caps.get("canDelete", False))
        )

        if mapping is None:
            vfile = VirtualFile(
                folder_id=target_folder.id,
                name=clean_name,
                mime_type=item.mime_type,
                size_bytes=item.size_bytes,
                sha256_checksum=item.sha256_checksum,
                md5_checksum=item.md5_checksum,
                thumbnail_link=item.thumbnail_link,
                ownership="indexed_existing",
                write_authorized=can_write_item,
                effective_capabilities_json=caps,
                sync_status="synced",
                is_shared=item_is_shared,
                is_shared_with_me=item_is_swm,
                shared_by_label=item.shared_by_label or target_folder.shared_by_label,
                is_trashed=item.trashed,
                provider_available=True,
                is_google_native=item.is_google_native,
                export_mime_types_json=item.export_mime_types,
                version_number=item.version,
            )
            db.add(vfile)
            await db.flush()
            db.add(
                ProviderFileMapping(
                    virtual_file_id=vfile.id,
                    google_account_id=account.id,
                    provider_file_id=item.provider_id,
                    provider_parent_id=parent_pfid,
                    is_primary=True,
                    web_view_link=item.web_view_link,
                    shortcut_target_id=item.shortcut_target_id,
                    shared_drive_id=item.shared_drive_id,
                )
            )
        else:
            vfile = (
                await db.execute(select(VirtualFile).where(VirtualFile.id == mapping.virtual_file_id))
            ).scalar_one()
            if vfile.ownership == "indexed_existing":
                vfile.name = clean_name
                vfile.folder_id = target_folder.id
                vfile.write_authorized = can_write_item
            vfile.size_bytes = item.size_bytes
            vfile.sha256_checksum = item.sha256_checksum or vfile.sha256_checksum
            vfile.thumbnail_link = item.thumbnail_link or vfile.thumbnail_link
            vfile.effective_capabilities_json = caps or vfile.effective_capabilities_json
            vfile.is_shared = bool(item_is_shared or vfile.is_shared)
            vfile.is_shared_with_me = bool(item_is_swm or vfile.is_shared_with_me)
            if item.shared_by_label:
                vfile.shared_by_label = item.shared_by_label
            vfile.is_trashed = item.trashed
            vfile.version_number = item.version
            vfile.provider_available = True
            mapping.provider_parent_id = parent_pfid
            if item.web_view_link:
                mapping.web_view_link = item.web_view_link
        count += 1
    await db.flush()
    return count


async def _apply_single_change(
    db: AsyncSession,
    account: GoogleAccount,
    mount: VirtualFolder,
    provider_fid: str,
    removed: bool,
    item_meta: Optional[ProviderItemMeta],
) -> None:
    mapping = (
        await db.execute(
            select(ProviderFileMapping).where(
                ProviderFileMapping.google_account_id == account.id,
                ProviderFileMapping.provider_file_id == provider_fid,
            )
        )
    ).scalar_one_or_none()

    if removed or (item_meta and item_meta.trashed):
        if mapping:
            vf = (
                await db.execute(select(VirtualFile).where(VirtualFile.id == mapping.virtual_file_id))
            ).scalar_one_or_none()
            if vf:
                vf.is_trashed = True
                vf.trashed_at = utcnow()
        return

    if item_meta is None:
        return

    if item_meta.is_folder:
        await _reconstruct_folders(db, account, mount, [item_meta])
    else:
        f_map = await _reconstruct_folders(db, account, mount, [])
        await _upsert_indexed_files(db, account, mount, f_map, [item_meta])
