from __future__ import annotations

import hmac
import time
from collections import defaultdict, deque
from dataclasses import dataclass, field
from datetime import timezone
from typing import Deque, Dict, List, Optional, Set

from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.database import get_db
from drivebank_api.core.security import (
    decode_access_jwt,
    normalize_virtual_path,
    parse_connector_prefix,
    parse_hyperdisk_prefix,
    sha256_hex,
    utcnow,
)
from drivebank_api.models.entities import (
    Connector,
    ConnectorFolderGrant,
    HyperDiskCredential,
    SessionRecord,
    User,
    VirtualFile,
    VirtualFolder,
)


@dataclass
class ResolvedFolderGrant:
    grant_id: str
    folder_id: str
    virtual_path: str
    can_read: bool
    can_upload: bool
    can_edit: bool
    can_create_subfolders: bool
    can_rename: bool
    can_move: bool
    can_trash: bool
    can_delete: bool
    can_restore: bool
    recursive: bool

    def covers_path(self, target_vpath: str) -> bool:
        norm = target_vpath.rstrip("/")
        base = self.virtual_path.rstrip("/")
        if norm == base:
            return True
        if self.recursive and norm.startswith(base + "/"):
            return True
        return False

    def is_ancestor_navigation(self, candidate_vpath: str) -> bool:
        norm = candidate_vpath.rstrip("/")
        base = self.virtual_path.rstrip("/")
        return base.startswith(norm + "/")

    def allows_action(self, action: str) -> bool:
        if action == "read":
            return self.can_read
        if action == "upload":
            return self.can_upload
        if action == "edit":
            return bool(self.can_edit or self.can_upload)
        if action == "create_subfolder":
            return self.can_create_subfolders
        if action == "rename":
            return self.can_rename
        if action == "move":
            return self.can_move
        if action == "trash":
            return bool(self.can_trash or self.can_delete)
        if action == "delete":
            return bool(self.can_delete or self.can_trash)
        if action == "permanent_delete":
            return bool(self.can_delete)
        if action == "restore":
            return self.can_restore
        return False


@dataclass
class ActorContext:
    actor_type: str  # "admin" | "user" | "connector"
    actor_id: str
    actor_label: str
    is_admin: bool = False
    workspace_slug: Optional[str] = None
    allowed_project_ids: Set[str] = field(default_factory=set)
    allowed_account_ids: Set[str] = field(default_factory=set)
    allow_all_drives: bool = False
    allow_cross_workspace: bool = False
    permissions: Set[str] = field(default_factory=set)
    folder_grants: List[ResolvedFolderGrant] = field(default_factory=list)
    read_only_mode: bool = False
    max_file_size_bytes: Optional[int] = None
    transfer_budget_bytes: Optional[int] = None
    connector: Optional[Connector] = None
    hyperdisk_credential: Optional[HyperDiskCredential] = None
    user: Optional[User] = None
    session_id: Optional[str] = None
    ip_address: Optional[str] = None
    user_agent: Optional[str] = None

    def require_permission(self, scope: str) -> None:
        if self.is_admin or "admin:*" in self.permissions:
            return
        if self.read_only_mode and scope not in {"storage:read", "files:list", "files:read", "files:download"}:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Connector is in read-only mode; action '{scope}' is denied.",
            )
        if scope not in self.permissions:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Missing required permission scope '{scope}'.",
            )

    def matching_folder_grant(
        self, *, folder_id: Optional[str] = None, virtual_path: Optional[str] = None
    ) -> Optional[ResolvedFolderGrant]:
        for g in self.folder_grants:
            if folder_id and g.folder_id == folder_id:
                return g
            if virtual_path and g.covers_path(virtual_path):
                return g
        return None

    def can_access_drive_account(self, account_id: Optional[str]) -> bool:
        if self.is_admin or self.allow_all_drives:
            return True
        if account_id and account_id in self.allowed_account_ids:
            return True
        return False

    def can_view_folder(self, folder: VirtualFolder) -> bool:
        if self.is_admin:
            return True
        vpath = folder.virtual_path
        if self.actor_type == "hyperdisk":
            if vpath == "/DriveBank":
                return True
            grant = self.matching_folder_grant(folder_id=folder.id, virtual_path=vpath)
            if grant and grant.can_read:
                return True
            if any(g.can_read and g.is_ancestor_navigation(vpath) for g in self.folder_grants):
                return True
            return False
        if vpath in {"/DriveBank", "/DriveBank/Projects"}:
            return True

        # Check explicit granular folder grant (direct, recursive descendant, or breadcrumb ancestor)
        grant = self.matching_folder_grant(folder_id=folder.id, virtual_path=vpath)
        if grant and grant.can_read:
            return True
        if any(g.can_read and g.is_ancestor_navigation(vpath) for g in self.folder_grants):
            return True

        if vpath == "/DriveBank/All Drives":
            return self.allow_all_drives or bool(self.allowed_account_ids) or bool(self.folder_grants)
        if folder.namespace == "all_drives" or vpath.startswith("/DriveBank/All Drives/"):
            return self.can_access_drive_account(folder.google_account_id)
        if self.allow_cross_workspace:
            return True
        if vpath == "/DriveBank/Shared Assets" or vpath.startswith("/DriveBank/Shared Assets/"):
            return True
        if self.workspace_slug and folder.workspace_slug != self.workspace_slug:
            return False
        if self.allowed_project_ids and folder.project_id and folder.project_id not in self.allowed_project_ids:
            return False
        return True

    def assert_virtual_path_access(
        self, raw_path: str, write: bool = False, action: Optional[str] = None
    ) -> None:
        """Validates path-level access BEFORE `ensure_virtual_folder_chain` creates intermediate directories."""
        if self.is_admin:
            return
        norm = normalize_virtual_path(raw_path)
        req_action = action or ("upload" if write else "read")

        # Check granular folder grants first
        grant = self.matching_folder_grant(virtual_path=norm)
        if grant:
            if write and self.read_only_mode:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Connector is in read-only mode.")
            if not grant.allows_action(req_action):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Folder grant for '{grant.virtual_path}' does not include '{req_action}' capability.",
                )
            return

        if not write and any(g.can_read and g.is_ancestor_navigation(norm) for g in self.folder_grants):
            return
        if self.actor_type == "hyperdisk":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"HyperDisk mount credential is strictly scoped and cannot access '{norm}'.",
            )

        if norm in {"/DriveBank", "/DriveBank/Projects"}:
            if write and not self.allow_cross_workspace:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Enable 'Cross-Workspace & Root Access' on this connector to create top-level folders.",
                )
            return
        if norm == "/DriveBank/All Drives" or norm.startswith("/DriveBank/All Drives/"):
            if norm == "/DriveBank/All Drives" and write:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Cannot write directly inside /DriveBank/All Drives root; choose an authorized Google Drive folder.",
                )
            if not (self.allow_all_drives or bool(self.allowed_account_ids)):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Drive folder access denied: grant this connector access to the target folder in File Explorer or Connectors.",
                )
            return
        if norm == "/DriveBank/Shared Assets" or norm.startswith("/DriveBank/Shared Assets/"):
            if write and not self.allow_cross_workspace:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Shared Assets is read-only unless Cross-Workspace Access is enabled.",
                )
            return
        if norm.startswith("/DriveBank/Projects/"):
            rest = norm[len("/DriveBank/Projects/") :]
            target_ws = rest.split("/", 1)[0] if rest else ""
            if not self.allow_cross_workspace and self.workspace_slug and target_ws and target_ws != self.workspace_slug:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Workspace isolation violation: connector is restricted to workspace '{self.workspace_slug}'.",
                )
            return
        if not self.allow_cross_workspace:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Workspace isolation violation: grant folder access or enable Cross-Workspace Access for '{norm}'.",
            )

    def assert_folder_access(
        self, folder: VirtualFolder, write: bool = False, action: Optional[str] = None
    ) -> None:
        if self.is_admin:
            return
        vpath = folder.virtual_path
        req_action = action or ("upload" if write else "read")

        # Check explicit granular folder grant first
        grant = self.matching_folder_grant(folder_id=folder.id, virtual_path=vpath)
        if grant:
            if write and self.read_only_mode:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Connector is in read-only mode.")
            if not grant.allows_action(req_action):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Connector lacks '{req_action}' permission on authorized folder '{grant.virtual_path}'.",
                )
            return

        if not write and any(g.can_read and g.is_ancestor_navigation(vpath) for g in self.folder_grants):
            return
        if self.actor_type == "hyperdisk":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"HyperDisk mount credential is strictly scoped and cannot access '{vpath}'.",
            )

        if vpath == "/DriveBank/Shared Assets" or vpath.startswith("/DriveBank/Shared Assets/"):
            if write and not self.allow_cross_workspace:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Shared Assets is read-only for isolated connectors.",
                )
            return
        if vpath in {"/DriveBank", "/DriveBank/Projects"}:
            if write and not self.allow_cross_workspace:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Enable Cross-Workspace Access to create items directly in DriveBank root.",
                )
            return
        if vpath == "/DriveBank/All Drives":
            if write:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Select a specific Google Drive folder inside /DriveBank/All Drives to write files.",
                )
            if not (self.allow_all_drives or bool(self.allowed_account_ids) or bool(self.folder_grants)):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Drive access denied: grant folder access or enable 'All Connected Drives Access' on this connector.",
                )
            return
        if folder.namespace == "all_drives" or vpath.startswith("/DriveBank/All Drives/"):
            if not self.can_access_drive_account(folder.google_account_id):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Folder access denied: this connector has not been granted access to this Google Drive folder.",
                )
            return
        if self.allow_cross_workspace:
            return
        if self.workspace_slug and folder.workspace_slug != self.workspace_slug:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Workspace isolation violation: connector is restricted to workspace '{self.workspace_slug}'.",
            )
        if self.allowed_project_ids and folder.project_id and folder.project_id not in self.allowed_project_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Project isolation violation: connector is not authorized for this project.",
            )

    def assert_file_access(
        self, vfile: VirtualFile, folder: VirtualFolder, write: bool = False, action: Optional[str] = None
    ) -> None:
        self.assert_folder_access(folder, write=write, action=action)
        if self.is_admin:
            return
        if self.matching_folder_grant(folder_id=folder.id, virtual_path=folder.virtual_path):
            return
        if self.allowed_project_ids and vfile.project_id and vfile.project_id not in self.allowed_project_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Connector is not authorized for this project's files.",
            )

    async def touch_folder_grant_activity(self, db: AsyncSession, folder: VirtualFolder) -> None:
        if self.actor_type != "connector":
            return
        grant = self.matching_folder_grant(folder_id=folder.id, virtual_path=folder.virtual_path)
        if grant:
            await db.execute(
                update(ConnectorFolderGrant)
                .where(ConnectorFolderGrant.id == grant.grant_id)
                .values(last_activity_at=utcnow())
            )


class SlidingWindowRateLimiter:
    def __init__(self) -> None:
        self._buckets: Dict[str, Deque[float]] = defaultdict(deque)

    def check(self, key: str, max_requests_per_minute: int) -> None:
        now = time.monotonic()
        window_start = now - 60.0
        q = self._buckets[key]
        while q and q[0] < window_start:
            q.popleft()
        if len(q) >= max_requests_per_minute:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded. Retry with backoff.",
            )
        q.append(now)


rate_limiter = SlidingWindowRateLimiter()


async def authenticate_raw_token(
    db: AsyncSession,
    raw_token: str,
    *,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
    device_id_header: Optional[str] = None,
) -> ActorContext:
    # Case 0: Scoped HyperDisk X Workstation Credential (`dbk_hd_<prefix>_<secret>`)
    hd_prefix = parse_hyperdisk_prefix(raw_token)
    if hd_prefix is not None:
        hd_cred = (
            await db.execute(select(HyperDiskCredential).where(HyperDiskCredential.credential_prefix == hd_prefix))
        ).scalar_one_or_none()
        if hd_cred is None or hd_cred.status != "active" or hd_cred.revoked_at is not None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or revoked HyperDisk credential.")
        now = utcnow()
        if hd_cred.expires_at.replace(tzinfo=timezone.utc) <= now:
            hd_cred.status = "expired"
            await db.commit()
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="HyperDisk credential has expired.")
        if not hmac.compare_digest(sha256_hex(raw_token), hd_cred.secret_hash):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid HyperDisk secret.")
        if hd_cred.device_id and (
            not device_id_header or not hmac.compare_digest(device_id_header.strip(), hd_cred.device_id)
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="HyperDisk credential device identity missing or mismatch.",
            )

        rate_limiter.check(f"hd:{hd_cred.id}", 3000)
        hd_cred.last_used_at = now
        hd_cred.last_ip = ip_address
        await db.flush()

        folder_id = hd_cred.authorized_folder_id or ""
        if folder_id:
            vf = (
                await db.execute(
                    select(VirtualFolder).where(VirtualFolder.id == folder_id, VirtualFolder.is_trashed.is_(False))
                )
            ).scalar_one_or_none()
            vpath = vf.virtual_path if vf else hd_cred.authorized_virtual_path
        else:
            vpath = hd_cred.authorized_virtual_path

        allow_w = bool(hd_cred.allow_write)
        grant = ResolvedFolderGrant(
            grant_id=f"hd:{hd_cred.id}",
            folder_id=folder_id,
            virtual_path=vpath,
            can_read=True,
            can_upload=allow_w,
            can_edit=allow_w,
            can_create_subfolders=allow_w,
            can_rename=allow_w,
            can_move=allow_w,
            can_trash=allow_w,
            can_delete=allow_w,
            can_restore=allow_w,
            recursive=True,
        )
        perms = {"storage:read", "files:list", "files:read", "files:download"}
        if allow_w:
            perms.update(
                {
                    "files:write",
                    "files:edit",
                    "files:upload",
                    "files:rename",
                    "files:move",
                    "files:copy",
                    "files:trash",
                    "files:delete",
                    "files:restore",
                }
            )
        return ActorContext(
            actor_type="hyperdisk",
            actor_id=hd_cred.id,
            actor_label=f"hyperdisk:{hd_cred.device_name}",
            is_admin=False,
            allow_all_drives=False,
            allow_cross_workspace=False,
            permissions=perms,
            folder_grants=[grant],
            read_only_mode=not allow_w,
            hyperdisk_credential=hd_cred,
            ip_address=ip_address,
            user_agent=user_agent,
        )

    # Case 1: Connector Scoped Credential (`dbk_muse_<prefix>_<secret>` or `dbk_agent_<prefix>_<secret>`)
    prefix = parse_connector_prefix(raw_token)
    if prefix is not None:
        conn = (
            await db.execute(select(Connector).where(Connector.credential_prefix == prefix))
        ).scalar_one_or_none()
        if conn is None or conn.status != "active":
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or revoked connector credential.")
        now = utcnow()
        if conn.expires_at and conn.expires_at.replace(tzinfo=timezone.utc) <= now:
            conn.status = "expired"
            await db.commit()
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Connector credential has expired.")
        if not hmac.compare_digest(sha256_hex(raw_token), conn.secret_hash):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid connector secret.")

        rate_limiter.check(f"conn:{conn.id}", conn.rate_limit_rpm)
        conn.last_activity_at = now
        conn.last_ip = ip_address
        await db.flush()

        # Load active non-revoked granular folder grants
        active_grant_rows = [g for g in (conn.folder_grants or []) if g.revoked_at is None]
        resolved_grants: List[ResolvedFolderGrant] = []
        if active_grant_rows:
            fids = [g.folder_id for g in active_grant_rows]
            frows = (
                await db.execute(
                    select(VirtualFolder).where(VirtualFolder.id.in_(fids), VirtualFolder.is_trashed.is_(False))
                )
            ).scalars().all()
            f_by_id = {f.id: f for f in frows}
            for g in active_grant_rows:
                vf = f_by_id.get(g.folder_id)
                if vf is None:
                    continue
                resolved_grants.append(
                    ResolvedFolderGrant(
                        grant_id=g.id,
                        folder_id=g.folder_id,
                        virtual_path=vf.virtual_path,
                        can_read=bool(g.can_read),
                        can_upload=bool(g.can_upload),
                        can_edit=bool(getattr(g, "can_edit", False)),
                        can_create_subfolders=bool(g.can_create_subfolders),
                        can_rename=bool(g.can_rename),
                        can_move=bool(g.can_move),
                        can_trash=bool(g.can_trash),
                        can_delete=bool(getattr(g, "can_delete", False)),
                        can_restore=bool(g.can_restore),
                        recursive=bool(g.recursive),
                    )
                )

        perms = {p.permission_scope for p in conn.permissions}
        return ActorContext(
            actor_type="connector",
            actor_id=conn.id,
            actor_label=f"connector:{conn.slug}",
            is_admin=False,
            workspace_slug=conn.workspace_slug,
            allowed_project_ids=set(conn.allowed_project_ids_json or []),
            allowed_account_ids=set(conn.allowed_account_ids_json or []),
            allow_all_drives=bool(conn.allow_all_drives),
            allow_cross_workspace=bool(conn.allow_cross_workspace),
            permissions=perms,
            folder_grants=resolved_grants,
            read_only_mode=conn.read_only_mode,
            max_file_size_bytes=conn.max_file_size_bytes,
            transfer_budget_bytes=conn.transfer_budget_bytes,
            connector=conn,
            ip_address=ip_address,
            user_agent=user_agent,
        )

    # Case 2: User / Administrator Session JWT
    try:
        claims = decode_access_jwt(raw_token)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session token.") from exc

    sid = claims.get("sid")
    uid = claims.get("sub")
    sess = (
        await db.execute(select(SessionRecord).where(SessionRecord.id == sid))
    ).scalar_one_or_none()
    now = utcnow()
    if (
        sess is None
        or sess.revoked_at is not None
        or sess.expires_at.replace(tzinfo=timezone.utc) <= now
        or not hmac.compare_digest(sess.token_hash, sha256_hex(raw_token))
    ):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session revoked or expired.")

    user = (await db.execute(select(User).where(User.id == uid))).scalar_one_or_none()
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User account inactive.")

    rate_limiter.check(f"user:{user.id}", 600)
    sess.last_seen_at = now
    await db.flush()

    perms: Set[str] = set()
    role_names: Set[str] = set()
    for r in user.roles:
        role_names.add(r.name)
        for p in r.permissions:
            perms.add(p.scope)
    is_admin = user.is_superadmin or "owner" in role_names or "admin" in role_names
    return ActorContext(
        actor_type="admin" if is_admin else "user",
        actor_id=user.id,
        actor_label=user.email,
        is_admin=is_admin,
        permissions=perms,
        user=user,
        session_id=sess.id,
        ip_address=ip_address,
        user_agent=user_agent,
    )


async def get_current_actor(
    request: Request,
    authorization: Optional[str] = Header(default=None),
    x_csrf_token: Optional[str] = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> ActorContext:
    ip = request.client.host if request.client else None
    ua = request.headers.get("user-agent")

    token: Optional[str] = None
    used_cookie = False
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    elif "drivebank_session" in request.cookies:
        token = request.cookies.get("drivebank_session")
        used_cookie = True

    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")

    actor = await authenticate_raw_token(
        db,
        token,
        ip_address=ip,
        user_agent=ua,
        device_id_header=request.headers.get("x-hyperdisk-device-id"),
    )

    if used_cookie and request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        claims = decode_access_jwt(token)
        expected_csrf = claims.get("csrf", "")
        if not x_csrf_token or not hmac.compare_digest(x_csrf_token, expected_csrf):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="CSRF token validation failed.")

    return actor


def require_admin(actor: ActorContext = Depends(get_current_actor)) -> ActorContext:
    if not actor.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required. Connectors cannot access global admin controls.",
        )
    return actor
