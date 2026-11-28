from __future__ import annotations

import base64
import re
from typing import AsyncIterator, Optional, Tuple
from xml.sax.saxutils import escape

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.database import get_db
from drivebank_api.core.security import normalize_virtual_path, sanitize_virtual_name, verify_password
from drivebank_api.middleware.auth import ActorContext, authenticate_raw_token
from drivebank_api.models.entities import GoogleAccount, ProviderFileMapping, User, VirtualFile, VirtualFolder
from drivebank_api.providers.google_drive import ProviderError, get_provider_for_account
from drivebank_api.services.allocator import compute_storage_summary
from drivebank_api.services.events import event_bus
from drivebank_api.services.turbo_transfer import register_turbo_upload_session, stream_lockstep_upload
from drivebank_api.services.vfs import (
    VFSError,
    create_child_virtual_or_physical_folder,
    delete_virtual_folder,
    ensure_virtual_folder_chain,
    resolve_folder_by_path_or_id,
    trash_virtual_file,
)

router = APIRouter(tags=["webdav"])


async def _webdav_actor(request: Request, db: AsyncSession) -> ActorContext:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return await authenticate_raw_token(db, auth[7:].strip())
    if auth.lower().startswith("basic "):
        try:
            decoded = base64.b64decode(auth[6:].strip()).decode("utf-8")
            username, secret = decoded.split(":", 1)
        except Exception as exc:
            raise HTTPException(status_code=401, headers={"WWW-Authenticate": 'Basic realm="DriveBank WebDAV"'}, detail="Malformed Basic credentials.") from exc
        if secret.startswith("dbk_muse_"):
            return await authenticate_raw_token(db, secret)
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
    quota_avail: int | None = None,
    quota_used: int | None = None,
) -> str:
    res_type = "<D:collection/>" if is_dir else ""
    len_xml = "" if is_dir else f"<D:getcontentlength>{size}</D:getcontentlength><D:getcontenttype>{escape(mime)}</D:getcontenttype>"
    quota_xml = ""
    if is_dir and quota_avail is not None and quota_used is not None:
        quota_xml = f"<D:quota-available-bytes>{quota_avail}</D:quota-available-bytes><D:quota-used-bytes>{quota_used}</D:quota-used-bytes>"
    return (
        f"<D:response><D:href>{escape(href)}</D:href><D:propstat><D:prop>"
        f"<D:displayname>{escape(name)}</D:displayname><D:resourcetype>{res_type}</D:resourcetype>"
        f"{len_xml}{quota_xml}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>"
    )


@router.api_route(
    "/webdav",
    methods=["OPTIONS", "PROPFIND", "GET", "HEAD", "PUT", "MKCOL", "DELETE"],
)
@router.api_route(
    "/webdav/{subpath:path}",
    methods=["OPTIONS", "PROPFIND", "GET", "HEAD", "PUT", "MKCOL", "DELETE"],
)
async def handle_webdav(
    request: Request,
    subpath: str = "",
    db: AsyncSession = Depends(get_db),
):
    method = request.method.upper()
    dav_headers = {
        "DAV": "1, 2",
        "MS-Author-Via": "DAV",
        "Allow": "OPTIONS, PROPFIND, GET, HEAD, PUT, MKCOL, DELETE",
    }
    if method == "OPTIONS":
        return Response(status_code=200, headers=dav_headers)

    actor = await _webdav_actor(request, db)
    clean_sub = subpath.strip("/")
    vpath = normalize_virtual_path(f"/DriveBank/{clean_sub}" if clean_sub else "/DriveBank")
    depth = request.headers.get("Depth", "1")

    # Try resolving as folder first
    folder = (
        await db.execute(
            select(VirtualFolder).where(VirtualFolder.virtual_path == vpath, VirtualFolder.is_trashed.is_(False))
        )
    ).scalar_one_or_none()

    if method == "PROPFIND":
        actor.require_permission("files:list")
        if folder:
            actor.assert_folder_access(folder, write=False)
            summary = await compute_storage_summary(db, workspace_slug=actor.workspace_slug)
            q_avail = int(summary.get("available_bytes", 0))
            q_used = int(summary.get("used_bytes", 0))
            base_href = f"/webdav/{clean_sub}".rstrip("/") + "/"
            items_xml = [_propfind_entry_xml(base_href, folder.name, True, quota_avail=q_avail, quota_used=q_used)]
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
                    items_xml.append(_propfind_entry_xml(f"{base_href}{sf.name}/", sf.name, True))
                vfs = (
                    await db.execute(
                        select(VirtualFile).where(
                            VirtualFile.folder_id == folder.id, VirtualFile.is_trashed.is_(False)
                        )
                    )
                ).scalars().all()
                for vf in vfs:
                    items_xml.append(_propfind_entry_xml(f"{base_href}{vf.name}", vf.name, False, int(vf.size_bytes), vf.mime_type))
            xml_body = f'<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">{"".join(items_xml)}</D:multistatus>'
            return Response(content=xml_body, status_code=207, media_type="application/xml; charset=utf-8", headers=dav_headers)

        # Otherwise check file inside parent folder
        if "/" in vpath.lstrip("/"):
            parent_vpath, fname = vpath.rsplit("/", 1)
            pfolder = (
                await db.execute(
                    select(VirtualFolder).where(VirtualFolder.virtual_path == parent_vpath, VirtualFolder.is_trashed.is_(False))
                )
            ).scalar_one_or_none()
            if pfolder:
                vf = (
                    await db.execute(
                        select(VirtualFile).where(
                            VirtualFile.folder_id == pfolder.id, VirtualFile.name == fname, VirtualFile.is_trashed.is_(False)
                        ).limit(1)
                    )
                ).scalar_one_or_none()
                if vf:
                    xml_body = (
                        '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">'
                        + _propfind_entry_xml(f"/webdav/{clean_sub}", vf.name, False, int(vf.size_bytes), vf.mime_type)
                        + "</D:multistatus>"
                    )
                    return Response(content=xml_body, status_code=207, media_type="application/xml; charset=utf-8", headers=dav_headers)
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
        return Response(status_code=201, headers=dav_headers)

    parent_vpath, fname = vpath.rsplit("/", 1)
    try:
        pfolder = await resolve_folder_by_path_or_id(db, virtual_path=parent_vpath)
    except VFSError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))
    vf = (
        await db.execute(
            select(VirtualFile).where(
                VirtualFile.folder_id == pfolder.id, VirtualFile.name == fname, VirtualFile.is_trashed.is_(False)
            ).limit(1)
        )
    ).scalar_one_or_none()

    if method in {"GET", "HEAD"}:
        actor.require_permission("files:download")
        if not vf:
            raise HTTPException(status_code=404, detail="File not found.")
        actor.assert_file_access(vf, pfolder, write=False)
        file_size = int(vf.size_bytes)
        file_mime = vf.mime_type
        base_dl_headers = {
            **dav_headers,
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=120",
        }
        if method == "HEAD":
            return Response(
                status_code=200,
                headers={**base_dl_headers, "Content-Length": str(file_size), "Content-Type": file_mime},
            )

        range_hdr = request.headers.get("Range")
        byte_range: Optional[Tuple[int, int]] = None
        if range_hdr and file_size > 0:
            m = re.match(r"^bytes=(\d+)-(\d*)$", range_hdr.strip())
            if m:
                r_start = int(m.group(1))
                r_end = int(m.group(2)) if m.group(2) else file_size - 1
                if r_start >= file_size or r_start > r_end:
                    return Response(
                        status_code=416,
                        headers={**base_dl_headers, "Content-Range": f"bytes */{file_size}"},
                    )
                byte_range = (r_start, min(r_end, file_size - 1))

        # Pre-resolve healthy provider + token and release DB connection before streaming to Windows Explorer!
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
        actor.assert_folder_access(pfolder, write=True)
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
            await stream_lockstep_upload(db, sess, request.stream(), content_length=total_b)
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

            await stream_lockstep_upload(db, sess, _chunk_gen(), content_length=len(body))
        await db.commit()
        return Response(status_code=201, headers=dav_headers)

    if method == "DELETE":
        # Trash-first DLP: WebDAV DELETE moves file to Recycle Bin instead of permanent destruction!
        actor.require_permission("files:trash")
        if not vf:
            raise HTTPException(status_code=404, detail="File not found.")
        actor.assert_file_access(vf, pfolder, write=True)
        try:
            await trash_virtual_file(db, vf, user_id=actor.actor_id if actor.is_admin else None)
            await db.commit()
        except VFSError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc))
        return Response(status_code=204, headers=dav_headers)

    raise HTTPException(status_code=405, detail="Method not supported.")
