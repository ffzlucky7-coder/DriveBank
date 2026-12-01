from __future__ import annotations

import base64
import email.utils
import re
from datetime import datetime, timezone
from typing import AsyncIterator, Optional, Tuple
from urllib.parse import quote, unquote, urlparse
from xml.sax.saxutils import escape

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.database import get_db
from drivebank_api.core.security import normalize_virtual_path, sanitize_virtual_name, utcnow, verify_password
from drivebank_api.middleware.auth import ActorContext, authenticate_raw_token
from drivebank_api.models.entities import GoogleAccount, ProviderFileMapping, User, VirtualFile, VirtualFolder
from drivebank_api.providers.google_drive import ProviderError, get_provider_for_account
from drivebank_api.services.allocator import compute_storage_summary
from drivebank_api.services.events import event_bus
from drivebank_api.services.turbo_transfer import register_turbo_upload_session, stream_lockstep_upload
from drivebank_api.services.vfs import (
    PROTECTED_SYSTEM_PATHS,
    VFSError,
    copy_virtual_file_real,
    create_child_virtual_or_physical_folder,
    delete_virtual_folder,
    ensure_physical_folder_bound,
    ensure_virtual_folder_chain,
    rename_or_move_virtual_file,
    resolve_folder_by_path_or_id,
    trash_virtual_file,
)

router = APIRouter(tags=["webdav"])

WEBDAV_METHODS = ["OPTIONS", "PROPFIND", "GET", "HEAD", "PUT", "MKCOL", "MOVE", "COPY", "DELETE"]


def _http_date(dt: Optional[datetime]) -> str:
    ref = dt or utcnow()
    if ref.tzinfo is None:
        ref = ref.replace(tzinfo=timezone.utc)
    return email.utils.formatdate(ref.timestamp(), usegmt=True)


def _file_etag(vf: VirtualFile) -> str:
    sha_prefix = (vf.sha256_checksum or "nosha")[:16]
    return f'"{vf.id}-v{int(vf.version_number or 1)}-{sha_prefix}-{int(vf.size_bytes or 0)}"'


def _folder_etag(folder: VirtualFolder) -> str:
    return f'"dir-{folder.id}-v{int(folder.version_lock or 1)}"'


def _etag_matches(header_value: Optional[str], current_etag: str) -> bool:
    if not header_value:
        return False
    val = header_value.strip()
    if val == "*":
        return True
    cur_norm = current_etag.removeprefix("W/").strip()
    for candidate in val.split(","):
        cand_norm = candidate.strip().removeprefix("W/").strip()
        if cand_norm == cur_norm:
            return True
    return False


def _encode_dav_href(subpath: str, *, is_dir: bool) -> str:
    segs = [quote(s, safe="") for s in subpath.strip("/").split("/") if s]
    base = "/webdav/" + "/".join(segs) if segs else "/webdav/"
    if is_dir and not base.endswith("/"):
        base += "/"
    return base


def _parse_destination_vpath(dest_header: Optional[str]) -> str:
    if not dest_header:
        raise HTTPException(status_code=400, detail="Missing Destination header.")
    parsed = urlparse(dest_header.strip())
    raw_path = unquote(parsed.path or "")
    if raw_path == "/webdav":
        sub = ""
    elif raw_path.startswith("/webdav/"):
        sub = raw_path[len("/webdav/") :]
    else:
        sub = raw_path.lstrip("/")
    clean_sub = sub.strip("/")
    return normalize_virtual_path(f"/DriveBank/{clean_sub}" if clean_sub else "/DriveBank")


def _parse_webdav_range(range_hdr: Optional[str], file_size: int) -> Optional[Tuple[int, int]]:
    if not range_hdr:
        return None
    raw = range_hdr.strip()
    if file_size <= 0:
        raise HTTPException(status_code=416, detail="Requested Range Not Satisfiable for empty file.")
    m = re.match(r"^bytes=(\d*)-(\d*)$", raw, re.IGNORECASE)
    if not m:
        return None
    s_str, e_str = m.group(1), m.group(2)
    if not s_str and not e_str:
        return None
    if not s_str:
        suffix_len = int(e_str)
        if suffix_len <= 0:
            raise HTTPException(status_code=416, detail="Invalid suffix range.")
        r_start = max(0, file_size - suffix_len)
        r_end = file_size - 1
    else:
        r_start = int(s_str)
        r_end = int(e_str) if e_str else file_size - 1
    if r_start >= file_size or r_start > r_end:
        raise HTTPException(status_code=416, detail="Requested Range Not Satisfiable.")
    return (r_start, min(r_end, file_size - 1))


async def _webdav_actor(request: Request, db: AsyncSession) -> ActorContext:
    auth = request.headers.get("authorization", "")
    device_id = request.headers.get("x-hyperdisk-device-id")
    if auth.lower().startswith("bearer "):
        return await authenticate_raw_token(
            db,
            auth[7:].strip(),
            ip_address=request.client.host if request.client else None,
            user_agent=request.headers.get("user-agent"),
            device_id_header=device_id,
        )
    if auth.lower().startswith("basic "):
        try:
            decoded = base64.b64decode(auth[6:].strip()).decode("utf-8")
            username, secret = decoded.split(":", 1)
        except Exception as exc:
            raise HTTPException(
                status_code=401,
                headers={"WWW-Authenticate": 'Basic realm="DriveBank WebDAV"'},
                detail="Malformed Basic credentials.",
            ) from exc
        if secret.startswith(("dbk_muse_", "dbk_agent_", "dbk_hd_")):
            return await authenticate_raw_token(
                db,
                secret,
                ip_address=request.client.host if request.client else None,
                user_agent=request.headers.get("user-agent"),
                device_id_header=device_id,
            )
        user = (await db.execute(select(User).where(User.email == username.lower().strip()))).scalar_one_or_none()
        if user and user.is_active and verify_password(secret, user.password_hash):
            perms = {p.scope for r in user.roles for p in r.permissions}
            return ActorContext(
                actor_type="admin" if user.is_superadmin else "user",
                actor_id=user.id,
                actor_label=user.email,
                is_admin=user.is_superadmin,
                permissions=perms,
                user=user,
            )
    raise HTTPException(
        status_code=401,
        headers={"WWW-Authenticate": 'Basic realm="DriveBank WebDAV"'},
        detail="WebDAV authentication required.",
    )


def _propfind_entry_xml(
    href: str,
    name: str,
    is_dir: bool,
    size: int = 0,
    mime: str = "application/octet-stream",
    etag: Optional[str] = None,
    last_modified: Optional[datetime] = None,
    quota_avail: int | None = None,
    quota_used: int | None = None,
) -> str:
    res_type = "<D:collection/>" if is_dir else ""
    len_xml = (
        ""
        if is_dir
        else f"<D:getcontentlength>{size}</D:getcontentlength><D:getcontenttype>{escape(mime)}</D:getcontenttype>"
    )
    etag_xml = f"<D:getetag>{escape(etag)}</D:getetag>" if etag else ""
    mod_xml = f"<D:getlastmodified>{escape(_http_date(last_modified))}</D:getlastmodified>" if last_modified else ""
    quota_xml = ""
    if is_dir and quota_avail is not None and quota_used is not None:
        quota_xml = (
            f"<D:quota-available-bytes>{quota_avail}</D:quota-available-bytes>"
            f"<D:quota-used-bytes>{quota_used}</D:quota-used-bytes>"
        )
    return (
        f"<D:response><D:href>{escape(href)}</D:href><D:propstat><D:prop>"
        f"<D:displayname>{escape(name)}</D:displayname><D:resourcetype>{res_type}</D:resourcetype>"
        f"{len_xml}{etag_xml}{mod_xml}{quota_xml}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>"
    )


async def _move_virtual_folder_tree(
    db: AsyncSession,
    actor: ActorContext,
    src_folder: VirtualFolder,
    dest_vpath: str,
) -> VirtualFolder:
    if src_folder.virtual_path in PROTECTED_SYSTEM_PATHS:
        raise HTTPException(status_code=403, detail="Cannot move system root folder.")
    if dest_vpath == src_folder.virtual_path or dest_vpath.startswith(src_folder.virtual_path.rstrip("/") + "/"):
        raise HTTPException(status_code=409, detail="Cannot move a folder into itself.")

    dest_parent_vpath, new_folder_name = dest_vpath.rsplit("/", 1)
    clean_new_name = sanitize_virtual_name(new_folder_name)
    dest_parent = await resolve_folder_by_path_or_id(db, virtual_path=dest_parent_vpath)
    actor.assert_folder_access(dest_parent, write=True, action="create_subfolder")

    existing_dest = (
        await db.execute(
            select(VirtualFolder).where(
                VirtualFolder.parent_id == dest_parent.id,
                VirtualFolder.name == clean_new_name,
                VirtualFolder.is_trashed.is_(False),
                VirtualFolder.id != src_folder.id,
            )
        )
    ).scalar_one_or_none()
    if existing_dest is not None:
        raise HTTPException(status_code=412, detail=f"Destination folder '{dest_vpath}' already exists.")

    old_prefix = src_folder.virtual_path.rstrip("/")
    new_prefix = f"{dest_parent.virtual_path.rstrip('/')}/{clean_new_name}"

    if src_folder.is_physical_provider_folder and src_folder.google_account_id:
        await ensure_physical_folder_bound(db, src_folder)
        if dest_parent.is_physical_provider_folder and dest_parent.google_account_id != src_folder.google_account_id:
            raise HTTPException(status_code=400, detail="Cannot move physical provider folder across different Google accounts.")
        acct = (
            await db.execute(select(GoogleAccount).where(GoogleAccount.id == src_folder.google_account_id))
        ).scalar_one_or_none()
        if acct and acct.is_enabled and acct.status == "healthy" and src_folder.provider_folder_id:
            prov = get_provider_for_account(acct)
            old_parent = (
                await db.execute(select(VirtualFolder).where(VirtualFolder.id == src_folder.parent_id))
            ).scalar_one_or_none()
            add_p = (
                [dest_parent.shortcut_target_id or dest_parent.provider_folder_id]
                if dest_parent.id != src_folder.parent_id and (dest_parent.shortcut_target_id or dest_parent.provider_folder_id)
                else None
            )
            rem_p = (
                [old_parent.shortcut_target_id or old_parent.provider_folder_id]
                if add_p and old_parent and (old_parent.shortcut_target_id or old_parent.provider_folder_id)
                else None
            )
            await prov.update_provider_metadata(
                db,
                acct,
                src_folder.provider_folder_id,
                new_name=clean_new_name if clean_new_name != src_folder.name else None,
                add_parents=add_p,
                remove_parents=rem_p,
            )

    descendants = (
        await db.execute(
            select(VirtualFolder).where(
                or_(
                    VirtualFolder.id == src_folder.id,
                    VirtualFolder.virtual_path.like(f"{old_prefix}/%"),
                )
            )
        )
    ).scalars().all()
    now = utcnow()
    src_folder.parent_id = dest_parent.id
    src_folder.name = clean_new_name
    for df in descendants:
        suffix = df.virtual_path[len(old_prefix) :]
        df.virtual_path = f"{new_prefix}{suffix}"
        df.version_lock = int(df.version_lock or 1) + 1
        df.updated_at = now
    await db.flush()
    return src_folder


@router.api_route("/webdav", methods=WEBDAV_METHODS)
@router.api_route("/webdav/{subpath:path}", methods=WEBDAV_METHODS)
async def handle_webdav(
    request: Request,
    subpath: str = "",
    db: AsyncSession = Depends(get_db),
):
    method = request.method.upper()
    dav_headers = {
        "DAV": "1, 2",
        "MS-Author-Via": "DAV",
        "Allow": ", ".join(WEBDAV_METHODS),
    }
    if method == "OPTIONS":
        return Response(status_code=200, headers=dav_headers)

    actor = await _webdav_actor(request, db)
    clean_sub = unquote(subpath).strip("/")
    vpath = normalize_virtual_path(f"/DriveBank/{clean_sub}" if clean_sub else "/DriveBank")
    depth = request.headers.get("Depth", "1")

    folder = (
        await db.execute(
            select(VirtualFolder).where(VirtualFolder.virtual_path == vpath, VirtualFolder.is_trashed.is_(False))
        )
    ).scalar_one_or_none()

    if method == "PROPFIND":
        actor.require_permission("files:list")
        if folder:
            actor.assert_folder_access(folder, write=False)
            body_bytes = await request.body()
            wants_quota = clean_sub == "" or b"quota" in body_bytes.lower()
            q_avail: Optional[int] = None
            q_used: Optional[int] = None
            if wants_quota:
                summary = await compute_storage_summary(db, workspace_slug=actor.workspace_slug)
                q_avail = int(summary.get("available_bytes", 0))
                q_used = int(summary.get("used_bytes", 0))
            base_href = _encode_dav_href(clean_sub, is_dir=True)
            items_xml = [
                _propfind_entry_xml(
                    base_href,
                    folder.name,
                    True,
                    etag=_folder_etag(folder),
                    last_modified=folder.updated_at,
                    quota_avail=q_avail,
                    quota_used=q_used,
                )
            ]
            if depth != "0":
                sfs = (
                    await db.execute(
                        select(VirtualFolder).where(
                            VirtualFolder.parent_id == folder.id, VirtualFolder.is_trashed.is_(False)
                        )
                    )
                ).scalars().all()
                for sf in sfs:
                    if not actor.can_view_folder(sf):
                        continue
                    child_sub = f"{clean_sub}/{sf.name}".strip("/")
                    items_xml.append(
                        _propfind_entry_xml(
                            _encode_dav_href(child_sub, is_dir=True),
                            sf.name,
                            True,
                            etag=_folder_etag(sf),
                            last_modified=sf.updated_at,
                        )
                    )
                vfs = (
                    await db.execute(
                        select(VirtualFile).where(
                            VirtualFile.folder_id == folder.id, VirtualFile.is_trashed.is_(False)
                        )
                    )
                ).scalars().all()
                for vf in vfs:
                    child_sub = f"{clean_sub}/{vf.name}".strip("/")
                    items_xml.append(
                        _propfind_entry_xml(
                            _encode_dav_href(child_sub, is_dir=False),
                            vf.name,
                            False,
                            int(vf.size_bytes),
                            vf.mime_type,
                            etag=_file_etag(vf),
                            last_modified=vf.modified_at,
                        )
                    )
            xml_body = (
                '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">'
                + "".join(items_xml)
                + "</D:multistatus>"
            )
            return Response(
                content=xml_body,
                status_code=207,
                media_type="application/xml; charset=utf-8",
                headers=dav_headers,
            )

        if "/" in vpath.lstrip("/"):
            parent_vpath, fname = vpath.rsplit("/", 1)
            pfolder = (
                await db.execute(
                    select(VirtualFolder).where(
                        VirtualFolder.virtual_path == parent_vpath, VirtualFolder.is_trashed.is_(False)
                    )
                )
            ).scalar_one_or_none()
            if pfolder:
                actor.assert_folder_access(pfolder, write=False)
                vf = (
                    await db.execute(
                        select(VirtualFile)
                        .where(
                            VirtualFile.folder_id == pfolder.id,
                            VirtualFile.name == fname,
                            VirtualFile.is_trashed.is_(False),
                        )
                        .limit(1)
                    )
                ).scalar_one_or_none()
                if vf:
                    xml_body = (
                        '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">'
                        + _propfind_entry_xml(
                            _encode_dav_href(clean_sub, is_dir=False),
                            vf.name,
                            False,
                            int(vf.size_bytes),
                            vf.mime_type,
                            etag=_file_etag(vf),
                            last_modified=vf.modified_at,
                        )
                        + "</D:multistatus>"
                    )
                    return Response(
                        content=xml_body,
                        status_code=207,
                        media_type="application/xml; charset=utf-8",
                        headers=dav_headers,
                    )
        raise HTTPException(status_code=404, detail="WebDAV resource not found.")

    if method == "DELETE" and folder is not None:
        actor.require_permission("files:trash")
        actor.assert_folder_access(folder, write=True)
        f_vpath = folder.virtual_path
        f_ws = folder.workspace_slug
        try:
            await delete_virtual_folder(
                db,
                folder,
                user_id=actor.actor_id if actor.is_admin else None,
                connector_id=actor.actor_id if actor.actor_type == "connector" else None,
            )
            await db.commit()
            await event_bus.publish("vfs.updated", {"virtual_path": f_vpath}, workspace_slug=f_ws)
        except VFSError as exc:
            await db.rollback()
            raise HTTPException(status_code=exc.status_code, detail=str(exc))
        return Response(status_code=204, headers=dav_headers)

    if method == "MKCOL":
        actor.require_permission("files:write")
        parent_vpath, fname = vpath.rsplit("/", 1)
        actor.assert_virtual_path_access(vpath, write=True, action="create_subfolder")
        if folder is not None:
            raise HTTPException(status_code=405, detail="Collection already exists.")
        try:
            pfolder = await ensure_virtual_folder_chain(
                db,
                parent_vpath,
                workspace_slug=actor.workspace_slug,
                user_id=actor.actor_id if actor.is_admin else None,
                connector_id=actor.actor_id if actor.actor_type == "connector" else None,
            )
            actor.assert_folder_access(pfolder, write=True, action="create_subfolder")
            nf = await create_child_virtual_or_physical_folder(
                db,
                pfolder,
                fname,
                workspace_slug=actor.workspace_slug or pfolder.workspace_slug,
                user_id=actor.actor_id if actor.is_admin else None,
                connector_id=actor.actor_id if actor.actor_type == "connector" else None,
            )
            await actor.touch_folder_grant_activity(db, pfolder)
        except VFSError as exc:
            await db.rollback()
            raise HTTPException(status_code=exc.status_code, detail=str(exc))
        await db.commit()
        await event_bus.publish("vfs.updated", {"virtual_path": nf.virtual_path}, workspace_slug=nf.workspace_slug)
        return Response(status_code=201, headers={**dav_headers, "ETag": _folder_etag(nf)})

    if method == "MOVE" and folder is not None:
        actor.require_permission("files:move")
        actor.assert_folder_access(folder, write=True, action="move")
        dest_vpath = _parse_destination_vpath(request.headers.get("Destination"))
        actor.assert_virtual_path_access(dest_vpath, write=True, action="create_subfolder")
        moved = await _move_virtual_folder_tree(db, actor, folder, dest_vpath)
        await db.commit()
        await event_bus.publish("vfs.updated", {"virtual_path": moved.virtual_path}, workspace_slug=moved.workspace_slug)
        return Response(status_code=201, headers={**dav_headers, "ETag": _folder_etag(moved)})

    if "/" not in vpath.lstrip("/"):
        raise HTTPException(status_code=405, detail="Operation not permitted on root collection.")

    parent_vpath, fname = vpath.rsplit("/", 1)
    try:
        pfolder = await resolve_folder_by_path_or_id(db, virtual_path=parent_vpath)
    except VFSError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))

    vf = (
        await db.execute(
            select(VirtualFile)
            .where(
                VirtualFile.folder_id == pfolder.id,
                VirtualFile.name == fname,
                VirtualFile.is_trashed.is_(False),
            )
            .limit(1)
        )
    ).scalar_one_or_none()

    if method in {"GET", "HEAD"}:
        actor.require_permission("files:download")
        if not vf:
            raise HTTPException(status_code=404, detail="File not found.")
        actor.assert_file_access(vf, pfolder, write=False)
        file_size = int(vf.size_bytes)
        file_mime = vf.mime_type
        etag = _file_etag(vf)
        last_mod = _http_date(vf.modified_at)

        if_match = request.headers.get("If-Match")
        if if_match and not _etag_matches(if_match, etag):
            raise HTTPException(status_code=412, detail="ETag precondition failed (file revision changed).")
        if_none_match = request.headers.get("If-None-Match")
        if if_none_match and _etag_matches(if_none_match, etag):
            return Response(status_code=304, headers={**dav_headers, "ETag": etag, "Last-Modified": last_mod})

        base_dl_headers = {
            **dav_headers,
            "Accept-Ranges": "bytes",
            "ETag": etag,
            "Last-Modified": last_mod,
            "X-DriveBank-File-Id": vf.id,
            "X-DriveBank-Version": str(int(vf.version_number or 1)),
            "Cache-Control": "private, max-age=60",
        }
        if method == "HEAD":
            return Response(
                status_code=200,
                headers={**base_dl_headers, "Content-Length": str(file_size), "Content-Type": file_mime},
            )

        range_hdr = request.headers.get("Range")
        if_range = request.headers.get("If-Range")
        if range_hdr and if_range:
            # RFC 9110 If-Range: ignore Range and serve 200 full body if ETag/date doesn't match
            if not _etag_matches(if_range, etag) and if_range.strip() != last_mod:
                range_hdr = None

        byte_range: Optional[Tuple[int, int]] = None
        if range_hdr:
            try:
                byte_range = _parse_webdav_range(range_hdr, file_size)
            except HTTPException as exc:
                if exc.status_code == 416:
                    return Response(
                        status_code=416,
                        headers={**base_dl_headers, "Content-Range": f"bytes */{file_size}"},
                    )
                raise

        if file_size == 0:
            async def _empty_gen() -> AsyncIterator[bytes]:
                if False:
                    yield b""

            return StreamingResponse(
                _empty_gen(),
                status_code=200,
                media_type=file_mime,
                headers={**base_dl_headers, "Content-Length": "0"},
            )

        candidates = sorted(vf.mappings, key=lambda mp: (not mp.is_primary))
        chosen_acct: Optional[GoogleAccount] = None
        chosen_map: Optional[ProviderFileMapping] = None
        access_token: Optional[str] = None
        for mp in candidates:
            acct = (
                await db.execute(select(GoogleAccount).where(GoogleAccount.id == mp.google_account_id))
            ).scalar_one_or_none()
            if not acct or not acct.is_enabled or acct.status in {"revoked", "disabled", "reauth_required"}:
                continue
            prov = get_provider_for_account(acct)
            try:
                access_token = await prov.prepare_download_token(db, acct)
                chosen_acct = acct
                chosen_map = mp
                break
            except ProviderError:
                continue
        if not chosen_acct or not chosen_map or not access_token:
            await db.commit()
            raise HTTPException(status_code=503, detail="Google Drive account unavailable.")

        prov = get_provider_for_account(chosen_acct)
        pfid = chosen_map.provider_file_id
        skey = chosen_map.storage_key
        await db.commit()
        await db.close()

        if chosen_acct.provider_kind == "sandbox":
            stream = prov.stream_download_with_token(
                access_token, provider_file_id=pfid, storage_key=skey, byte_range=byte_range
            )
        else:
            stream = prov.stream_download_with_token(
                access_token, provider_file_id=pfid, byte_range=byte_range
            )

        if byte_range is not None:
            s_b, e_b = byte_range
            return StreamingResponse(
                stream,
                status_code=206,
                media_type=file_mime,
                headers={
                    **base_dl_headers,
                    "Content-Range": f"bytes {s_b}-{e_b}/{file_size}",
                    "Content-Length": str(e_b - s_b + 1),
                },
            )
        return StreamingResponse(
            stream,
            media_type=file_mime,
            headers={**base_dl_headers, "Content-Length": str(file_size)},
        )

    if method == "PUT":
        actor.require_permission("files:upload")
        actor.assert_folder_access(pfolder, write=True, action="upload")
        existed = vf is not None
        if vf is not None:
            actor.assert_file_access(vf, pfolder, write=True, action="edit")
            if_none_match = request.headers.get("If-None-Match")
            if if_none_match and if_none_match.strip() == "*":
                raise HTTPException(status_code=412, detail="File already exists.")
            if_match = request.headers.get("If-Match")
            if if_match and not _etag_matches(if_match, _file_etag(vf)):
                raise HTTPException(status_code=412, detail="ETag precondition failed on PUT.")

        cl_hdr = request.headers.get("content-length")
        if cl_hdr is not None and cl_hdr.isdigit():
            total_b = int(cl_hdr)
            sess, _job, _tok, _reused = await register_turbo_upload_session(
                db,
                folder=pfolder,
                filename=fname,
                total_bytes=total_b,
                user_id=actor.actor_id if actor.is_admin else None,
                connector_id=actor.actor_id if actor.actor_type == "connector" else None,
            )
            committed_vf, _ = await stream_lockstep_upload(db, sess, request.stream(), content_length=total_b)
        else:
            body = await request.body()
            sess, _job, _tok, _reused = await register_turbo_upload_session(
                db,
                folder=pfolder,
                filename=fname,
                total_bytes=len(body),
                user_id=actor.actor_id if actor.is_admin else None,
                connector_id=actor.actor_id if actor.actor_type == "connector" else None,
            )

            async def _chunk_gen() -> AsyncIterator[bytes]:
                yield body

            committed_vf, _ = await stream_lockstep_upload(db, sess, _chunk_gen(), content_length=len(body))
        await db.commit()
        resp_headers = {**dav_headers}
        if committed_vf is not None:
            resp_headers["ETag"] = _file_etag(committed_vf)
            resp_headers["X-DriveBank-Version"] = str(int(committed_vf.version_number or 1))
        return Response(status_code=204 if existed else 201, headers=resp_headers)

    if method == "MOVE":
        actor.require_permission("files:move")
        if not vf:
            raise HTTPException(status_code=404, detail="Source file not found.")
        actor.assert_file_access(vf, pfolder, write=True, action="move")
        dest_vpath = _parse_destination_vpath(request.headers.get("Destination"))
        actor.assert_virtual_path_access(dest_vpath, write=True, action="upload")
        if "/" not in dest_vpath.lstrip("/"):
            raise HTTPException(status_code=403, detail="Invalid move destination.")
        dest_parent_vpath, dest_name = dest_vpath.rsplit("/", 1)
        clean_dest_name = sanitize_virtual_name(dest_name)
        dest_folder = await resolve_folder_by_path_or_id(db, virtual_path=dest_parent_vpath)
        actor.assert_folder_access(dest_folder, write=True, action="upload")

        overwrite = request.headers.get("Overwrite", "T").strip().upper() != "F"
        existing_dest = (
            await db.execute(
                select(VirtualFile).where(
                    VirtualFile.folder_id == dest_folder.id,
                    VirtualFile.name == clean_dest_name,
                    VirtualFile.is_trashed.is_(False),
                    VirtualFile.id != vf.id,
                )
            )
        ).scalar_one_or_none()
        overwrote = False
        if existing_dest is not None:
            if not overwrite:
                raise HTTPException(status_code=412, detail="Destination file exists and Overwrite is F.")
            actor.assert_file_access(existing_dest, dest_folder, write=True, action="trash")
            await trash_virtual_file(db, existing_dest, user_id=actor.actor_id if actor.is_admin else None)
            overwrote = True

        try:
            moved_vf, _ = await rename_or_move_virtual_file(
                db, vf, new_name=clean_dest_name, target_folder=dest_folder
            )
            moved_vf.modified_at = utcnow()
            await db.commit()
            await event_bus.publish(
                "vfs.updated",
                {"virtual_path": f"{dest_folder.virtual_path}/{moved_vf.name}"},
                workspace_slug=dest_folder.workspace_slug,
            )
        except VFSError as exc:
            await db.rollback()
            raise HTTPException(status_code=exc.status_code, detail=str(exc))
        return Response(
            status_code=204 if overwrote else 201,
            headers={**dav_headers, "ETag": _file_etag(moved_vf)},
        )

    if method == "COPY":
        actor.require_permission("files:copy")
        if not vf:
            raise HTTPException(status_code=404, detail="Source file not found.")
        actor.assert_file_access(vf, pfolder, write=False)
        dest_vpath = _parse_destination_vpath(request.headers.get("Destination"))
        actor.assert_virtual_path_access(dest_vpath, write=True, action="upload")
        if "/" not in dest_vpath.lstrip("/"):
            raise HTTPException(status_code=403, detail="Invalid copy destination.")
        dest_parent_vpath, dest_name = dest_vpath.rsplit("/", 1)
        clean_dest_name = sanitize_virtual_name(dest_name)
        dest_folder = await resolve_folder_by_path_or_id(db, virtual_path=dest_parent_vpath)
        actor.assert_folder_access(dest_folder, write=True, action="upload")

        overwrite = request.headers.get("Overwrite", "T").strip().upper() != "F"
        existing_dest = (
            await db.execute(
                select(VirtualFile).where(
                    VirtualFile.folder_id == dest_folder.id,
                    VirtualFile.name == clean_dest_name,
                    VirtualFile.is_trashed.is_(False),
                )
            )
        ).scalar_one_or_none()
        overwrote = False
        if existing_dest is not None:
            if not overwrite:
                raise HTTPException(status_code=412, detail="Destination file exists and Overwrite is F.")
            actor.assert_file_access(existing_dest, dest_folder, write=True, action="trash")
            await trash_virtual_file(db, existing_dest, user_id=actor.actor_id if actor.is_admin else None)
            overwrote = True

        try:
            copied_vf = await copy_virtual_file_real(
                db,
                vf,
                dest_folder=dest_folder,
                new_name=clean_dest_name,
                user_id=actor.actor_id if actor.is_admin else None,
                connector_id=actor.actor_id if actor.actor_type == "connector" else None,
            )
            await db.commit()
            await event_bus.publish(
                "vfs.updated",
                {"virtual_path": f"{dest_folder.virtual_path}/{copied_vf.name}"},
                workspace_slug=dest_folder.workspace_slug,
            )
        except VFSError as exc:
            await db.rollback()
            raise HTTPException(status_code=exc.status_code, detail=str(exc))
        return Response(
            status_code=204 if overwrote else 201,
            headers={**dav_headers, "ETag": _file_etag(copied_vf)},
        )

    if method == "DELETE":
        actor.require_permission("files:trash")
        if not vf:
            raise HTTPException(status_code=404, detail="File not found.")
        actor.assert_file_access(vf, pfolder, write=True)
        if_match = request.headers.get("If-Match")
        if if_match and not _etag_matches(if_match, _file_etag(vf)):
            raise HTTPException(status_code=412, detail="ETag precondition failed on DELETE.")
        try:
            await trash_virtual_file(db, vf, user_id=actor.actor_id if actor.is_admin else None)
            await db.commit()
        except VFSError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc))
        return Response(status_code=204, headers=dav_headers)

    raise HTTPException(status_code=405, detail="Method not supported.")
