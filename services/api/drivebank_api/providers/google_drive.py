from __future__ import annotations

import asyncio
import base64
import hashlib
import os
import random
import re
import secrets
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import AsyncIterator, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlencode

import aiofiles
import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from drivebank_api.core.config import get_settings
from drivebank_api.core.security import (
    get_cipher,
    utcnow,
    validate_outbound_url_no_ssrf,
)
from drivebank_api.models.entities import EncryptedCredential, GoogleAccount

GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
GOOGLE_REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke"
GOOGLE_DRIVE_API_BASE = "https://www.googleapis.com/drive/v3"
GOOGLE_DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3"
GOOGLE_CHUNK_ALIGNMENT = 256 * 1024  # Official Google Drive 256 KiB chunk granularity

SCOPES_READ_ONLY = [
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/drive.readonly",
]

SCOPES_READ_WRITE = [
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/drive",
]

_SHARED_HTTP_CLIENT: Optional[httpx.AsyncClient] = None


def get_google_http_client() -> httpx.AsyncClient:
    """Persistent keep-alive connection pool eliminating repeated 450ms TLS handshakes per chunk."""
    global _SHARED_HTTP_CLIENT
    if _SHARED_HTTP_CLIENT is None or _SHARED_HTTP_CLIENT.is_closed:
        _SHARED_HTTP_CLIENT = httpx.AsyncClient(
            timeout=httpx.Timeout(connect=20.0, read=300.0, write=300.0, pool=30.0),
            limits=httpx.Limits(max_keepalive_connections=32, max_connections=64, keepalive_expiry=60.0),
            follow_redirects=False,
        )
    return _SHARED_HTTP_CLIENT


def select_optimal_chunk_size(total_bytes: int) -> int:
    """
    Empirically benchmarked on GCE asia-south1-a -> Google Drive:
      - 8 MiB chunks :  9.56 MiB/s
      - 16 MiB chunks: 13.25 MiB/s
      - 32 MiB chunks: 16.06 MiB/s (+68% throughput over 8 MiB)
    Always returns an exact multiple of 256 KiB (262,144 bytes).
    """
    settings = get_settings()
    raw = (
        settings.drivebank_large_upload_chunk_bytes
        if total_bytes >= 128 * 1024 * 1024
        else settings.drivebank_upload_chunk_bytes
    )
    aligned = max(GOOGLE_CHUNK_ALIGNMENT, (raw // GOOGLE_CHUNK_ALIGNMENT) * GOOGLE_CHUNK_ALIGNMENT)
    return aligned


@dataclass
class ProviderQuotaInfo:
    google_sub: str
    email: str
    display_name: str
    avatar_url: Optional[str]
    quota_known: bool
    limit_bytes: Optional[int]
    usage_bytes: int
    usage_in_drive_bytes: int
    usage_in_trash_bytes: int
    max_upload_size_bytes: int
    shared_pool_fingerprint: Optional[str] = None


@dataclass
class ProviderItemMeta:
    provider_id: str
    name: str
    mime_type: str
    is_folder: bool
    size_bytes: int = 0
    sha256_checksum: Optional[str] = None
    md5_checksum: Optional[str] = None
    parents: List[str] = field(default_factory=list)
    trashed: bool = False
    is_google_native: bool = False
    export_mime_types: List[str] = field(default_factory=list)
    capabilities: Dict[str, bool] = field(default_factory=dict)
    web_view_link: Optional[str] = None
    thumbnail_link: Optional[str] = None
    shortcut_target_id: Optional[str] = None
    shared_drive_id: Optional[str] = None
    shared_with_me: bool = False
    is_shared: bool = False
    shared_by_label: Optional[str] = None
    version: int = 1
    created_at: Optional[datetime] = None
    modified_at: Optional[datetime] = None


class ProviderError(Exception):
    def __init__(
        self,
        message: str,
        status_code: int = 502,
        revoked: bool = False,
        rate_limited: bool = False,
        session_expired: bool = False,
        retry_after_sec: Optional[float] = None,
    ):
        super().__init__(message)
        self.status_code = status_code
        self.revoked = revoked
        self.rate_limited = rate_limited
        self.session_expired = session_expired
        self.retry_after_sec = retry_after_sec


def _parse_range_confirmed_bytes(range_header: Optional[str]) -> int:
    if not range_header:
        return 0
    m = re.search(r"bytes=0-(\d+)", range_header)
    if not m:
        return 0
    return int(m.group(1)) + 1


def _parse_retry_after(resp: httpx.Response) -> Optional[float]:
    ra = resp.headers.get("Retry-After")
    if not ra:
        return None
    try:
        return max(0.5, min(60.0, float(ra)))
    except ValueError:
        return None


def generate_pkce_pair() -> Tuple[str, str]:
    code_verifier = base64.urlsafe_b64encode(os.urandom(48)).rstrip(b"=").decode("ascii")
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    code_challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return code_verifier, code_challenge


def build_google_oauth_url(
    *,
    state: str,
    code_challenge: str,
    redirect_uri: str,
    access_mode: str = "read_only",
    login_hint: Optional[str] = None,
) -> str:
    settings = get_settings()
    if not settings.google_oauth_client_id or settings.google_oauth_client_id.startswith("YOUR_"):
        raise ProviderError(
            "Google OAuth Client ID is not configured yet. Configure GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in .env.",
            status_code=503,
        )
    scopes = SCOPES_READ_WRITE if access_mode == "read_write" else SCOPES_READ_ONLY
    params = {
        "client_id": settings.google_oauth_client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(scopes),
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    }
    if login_hint:
        params["login_hint"] = login_hint
    return f"{GOOGLE_AUTH_ENDPOINT}?{urlencode(params)}"


async def exchange_google_oauth_code(
    *,
    code: str,
    code_verifier: str,
    redirect_uri: str,
) -> Dict:
    settings = get_settings()
    validate_outbound_url_no_ssrf(GOOGLE_TOKEN_ENDPOINT, allow_google_only=True)
    client = get_google_http_client()
    resp = await client.post(
        GOOGLE_TOKEN_ENDPOINT,
        data={
            "client_id": settings.google_oauth_client_id,
            "client_secret": settings.google_oauth_client_secret,
            "code": code,
            "code_verifier": code_verifier,
            "grant_type": "authorization_code",
            "redirect_uri": redirect_uri,
        },
    )
    if resp.status_code != 200:
        raise ProviderError(f"Google token exchange failed ({resp.status_code}).", status_code=400)
    return resp.json()


class GoogleDriveProvider:
    """Official Google Drive v3 async provider with pooled connections, resumable recovery & jittered backoff."""

    async def get_valid_access_token(self, db: AsyncSession, account: GoogleAccount) -> str:
        cred: Optional[EncryptedCredential] = account.credential
        if cred is None:
            raise ProviderError("Missing encrypted credentials for Google account.", status_code=401, revoked=True)

        cipher = get_cipher()
        now = utcnow()
        if (
            cred.encrypted_access_token
            and cred.token_expiry
            and cred.token_expiry.replace(tzinfo=timezone.utc) > now + timedelta(minutes=3)
        ):
            return cipher.decrypt(cred.encrypted_access_token, "oauth_access")

        lock_owner = secrets.token_hex(8)
        if cred.refresh_lock_until and cred.refresh_lock_until.replace(tzinfo=timezone.utc) > now:
            if cred.encrypted_access_token and cred.token_expiry and cred.token_expiry.replace(tzinfo=timezone.utc) > now:
                return cipher.decrypt(cred.encrypted_access_token, "oauth_access")

        cred.refresh_lock_owner = lock_owner
        cred.refresh_lock_until = now + timedelta(seconds=20)
        await db.flush()

        refresh_token = cipher.decrypt(cred.encrypted_refresh_token, "oauth_refresh")
        settings = get_settings()
        validate_outbound_url_no_ssrf(GOOGLE_TOKEN_ENDPOINT, allow_google_only=True)
        client = get_google_http_client()

        try:
            resp = await client.post(
                GOOGLE_TOKEN_ENDPOINT,
                data={
                    "client_id": settings.google_oauth_client_id,
                    "client_secret": settings.google_oauth_client_secret,
                    "refresh_token": refresh_token,
                    "grant_type": "refresh_token",
                },
            )
            if resp.status_code in (400, 401):
                body = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
                is_revoked = body.get("error") == "invalid_grant"
                account.status = "reauth_required" if is_revoked else "degraded"
                account.oauth_status = "revoked" if is_revoked else "refresh_failed"
                account.error_message = "Google OAuth refresh token expired or revoked. Reauthorization required."
                await db.flush()
                raise ProviderError(account.error_message, status_code=401, revoked=is_revoked)
            if resp.status_code == 429:
                account.status = "rate_limited"
                account.rate_limited_until = now + timedelta(minutes=2)
                await db.flush()
                raise ProviderError(
                    "Google OAuth rate limit encountered.",
                    status_code=429,
                    rate_limited=True,
                    retry_after_sec=_parse_retry_after(resp),
                )
            resp.raise_for_status()
            token_data = resp.json()
            access_token = token_data["access_token"]
            expires_in = int(token_data.get("expires_in", 3600))
            cred.encrypted_access_token = cipher.encrypt(access_token, "oauth_access")
            cred.token_expiry = now + timedelta(seconds=expires_in)
            if "refresh_token" in token_data and token_data["refresh_token"]:
                cred.encrypted_refresh_token = cipher.encrypt(token_data["refresh_token"], "oauth_refresh")
                cred.rotated_at = now
            account.status = "healthy"
            account.oauth_status = "authorized"
            account.error_message = None
            return access_token
        finally:
            cred.refresh_lock_owner = None
            cred.refresh_lock_until = None
            await db.flush()

    async def fetch_about_and_quota(self, access_token: str) -> ProviderQuotaInfo:
        url = f"{GOOGLE_DRIVE_API_BASE}/about"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        client = get_google_http_client()
        resp = await client.get(
            url,
            headers={"Authorization": f"Bearer {access_token}"},
            params={"fields": "user(permissionId,displayName,emailAddress,photoLink),storageQuota,maxUploadSize"},
        )
        if resp.status_code == 401:
            raise ProviderError("Unauthorized Google Drive token.", status_code=401, revoked=True)
        if resp.status_code == 429:
            raise ProviderError("Google Drive API rate limit exceeded.", status_code=429, rate_limited=True)
        resp.raise_for_status()
        data = resp.json()
        user = data.get("user", {})
        sq = data.get("storageQuota", {})
        limit_raw = sq.get("limit")
        quota_known = limit_raw is not None
        limit_bytes = int(limit_raw) if limit_raw is not None else None
        usage_bytes = int(sq.get("usage", 0))
        usage_drive = int(sq.get("usageInDrive", 0))
        usage_trash = int(sq.get("usageInDriveTrash", 0))
        max_upload = int(data.get("maxUploadSize", 5 * 1024**4))
        email = user.get("emailAddress", "")
        domain = email.split("@")[1].lower() if "@" in email else ""
        shared_fp = None
        if domain and domain not in {"gmail.com", "googlemail.com"} and limit_bytes is not None:
            shared_fp = f"workspace-domain:{domain}:{limit_bytes}"
        return ProviderQuotaInfo(
            google_sub=str(user.get("permissionId") or email),
            email=email,
            display_name=user.get("displayName") or email,
            avatar_url=user.get("photoLink"),
            quota_known=quota_known,
            limit_bytes=limit_bytes,
            usage_bytes=usage_bytes,
            usage_in_drive_bytes=usage_drive,
            usage_in_trash_bytes=usage_trash,
            max_upload_size_bytes=max_upload,
            shared_pool_fingerprint=shared_fp,
        )

    async def get_changes_start_token(self, db: AsyncSession, account: GoogleAccount) -> str:
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/changes/startPageToken"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        resp = await get_google_http_client().get(
            url,
            headers={"Authorization": f"Bearer {token}"},
            params={"supportsAllDrives": "true"},
        )
        resp.raise_for_status()
        return resp.json()["startPageToken"]

    async def list_metadata_page(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        page_token: Optional[str] = None,
        *,
        q: Optional[str] = "trashed = false",
    ) -> Tuple[List[ProviderItemMeta], Optional[str]]:
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/files"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        params = {
            "pageSize": "500",
            "supportsAllDrives": "true",
            "includeItemsFromAllDrives": "true",
            "fields": (
                "nextPageToken,files(id,name,mimeType,size,md5Checksum,sha256Checksum,"
                "parents,trashed,capabilities,webViewLink,thumbnailLink,shared,ownedByMe,"
                "sharedWithMeTime,sharingUser(displayName,emailAddress),owners(displayName,emailAddress),"
                "shortcutDetails,driveId,version,createdTime,modifiedTime)"
            ),
        }
        if q:
            params["q"] = q
        if page_token:
            params["pageToken"] = page_token
        resp = await get_google_http_client().get(url, headers={"Authorization": f"Bearer {token}"}, params=params)
        if resp.status_code == 429:
            raise ProviderError("Google Drive rate limit exceeded during indexing.", status_code=429, rate_limited=True)
        resp.raise_for_status()
        payload = resp.json()
        items = [self._parse_drive_item(raw) for raw in payload.get("files", [])]
        return items, payload.get("nextPageToken")

    async def list_shared_with_me_page(
        self, db: AsyncSession, account: GoogleAccount, page_token: Optional[str] = None
    ) -> Tuple[List[ProviderItemMeta], Optional[str]]:
        """Explicitly enumerate items shared WITH this Google account (`sharedWithMe = true`)."""
        return await self.list_metadata_page(
            db,
            account,
            page_token=page_token,
            q="sharedWithMe = true and trashed = false",
        )

    async def list_shared_drives(self, db: AsyncSession, account: GoogleAccount) -> List[Dict]:
        """List Google Workspace Shared Drives accessible to this account."""
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/drives"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        drives: List[Dict] = []
        page_token: Optional[str] = None
        for _ in range(10):
            params: Dict[str, str] = {"pageSize": "100", "fields": "nextPageToken,drives(id,name,capabilities)"}
            if page_token:
                params["pageToken"] = page_token
            resp = await get_google_http_client().get(url, headers={"Authorization": f"Bearer {token}"}, params=params)
            if resp.status_code >= 400:
                break
            data = resp.json() if resp.content else {}
            drives.extend(data.get("drives", []))
            page_token = data.get("nextPageToken")
            if not page_token:
                break
        return drives

    async def list_changes_page(
        self, db: AsyncSession, account: GoogleAccount, page_token: str
    ) -> Tuple[List[Tuple[str, bool, Optional[ProviderItemMeta]]], Optional[str], Optional[str]]:
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/changes"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        params = {
            "pageToken": page_token,
            "pageSize": "500",
            "supportsAllDrives": "true",
            "includeItemsFromAllDrives": "true",
            "fields": (
                "nextPageToken,newStartPageToken,changes(fileId,removed,"
                "file(id,name,mimeType,size,md5Checksum,sha256Checksum,parents,trashed,"
                "capabilities,webViewLink,thumbnailLink,shared,ownedByMe,"
                "shortcutDetails,driveId,version,createdTime,modifiedTime))"
            ),
        }
        resp = await get_google_http_client().get(url, headers={"Authorization": f"Bearer {token}"}, params=params)
        resp.raise_for_status()
        data = resp.json()
        out = []
        for ch in data.get("changes", []):
            fid = ch["fileId"]
            removed = bool(ch.get("removed", False))
            fmeta = self._parse_drive_item(ch["file"]) if ch.get("file") else None
            out.append((fid, removed, fmeta))
        return out, data.get("nextPageToken"), data.get("newStartPageToken")

    async def find_child_folder(
        self, db: AsyncSession, account: GoogleAccount, parent_provider_id: str, folder_name: str
    ) -> Optional[str]:
        """Look up an existing non-trashed folder by exact name inside a Google Drive parent to prevent duplicate creation."""
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/files"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        escaped_name = folder_name.replace("\\", "\\\\").replace("'", "\\'")
        escaped_parent = parent_provider_id.replace("\\", "\\\\").replace("'", "\\'")
        q = (
            f"'{escaped_parent}' in parents and "
            f"mimeType = 'application/vnd.google-apps.folder' and "
            f"name = '{escaped_name}' and trashed = false"
        )
        resp = await get_google_http_client().get(
            url,
            headers={"Authorization": f"Bearer {token}"},
            params={
                "q": q,
                "pageSize": "5",
                "supportsAllDrives": "true",
                "includeItemsFromAllDrives": "true",
                "fields": "files(id,name)",
            },
        )
        if resp.status_code >= 400:
            return None
        files = (resp.json() or {}).get("files") or []
        return files[0]["id"] if files else None

    async def get_provider_item_metadata(
        self, db: AsyncSession, account: GoogleAccount, provider_file_id: str
    ) -> Optional[ProviderItemMeta]:
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/files/{provider_file_id}"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        resp = await get_google_http_client().get(
            url,
            headers={"Authorization": f"Bearer {token}"},
            params={
                "supportsAllDrives": "true",
                "fields": (
                    "id,name,mimeType,size,md5Checksum,sha256Checksum,parents,trashed,"
                    "capabilities,webViewLink,thumbnailLink,shared,ownedByMe,sharedWithMeTime,"
                    "sharingUser(displayName,emailAddress),owners(displayName,emailAddress),"
                    "shortcutDetails,driveId,version"
                ),
            },
        )
        if resp.status_code >= 400:
            return None
        return self._parse_drive_item(resp.json())

    async def create_provider_folder(
        self, db: AsyncSession, account: GoogleAccount, name: str, parent_provider_id: Optional[str] = None
    ) -> str:
        if parent_provider_id:
            existing_id = await self.find_child_folder(db, account, parent_provider_id, name)
            if existing_id:
                return existing_id
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/files"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        body: Dict = {"name": name, "mimeType": "application/vnd.google-apps.folder"}
        if parent_provider_id:
            body["parents"] = [parent_provider_id]
        resp = await get_google_http_client().post(
            url,
            headers={"Authorization": f"Bearer {token}"},
            params={"supportsAllDrives": "true", "fields": "id"},
            json=body,
        )
        if resp.status_code == 403:
            raise ProviderError(
                f"Google Drive denied folder creation in '{parent_provider_id or 'root'}' (HTTP 403): {resp.text[:240]}",
                status_code=403,
            )
        resp.raise_for_status()
        return resp.json()["id"]

    async def initiate_resumable_upload(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        *,
        filename: str,
        mime_type: str,
        total_bytes: int,
        parent_provider_id: Optional[str] = None,
        existing_provider_file_id: Optional[str] = None,
    ) -> str:
        token = await self.get_valid_access_token(db, account)
        is_update = bool(existing_provider_file_id)
        url = (
            f"{GOOGLE_DRIVE_UPLOAD_BASE}/files/{existing_provider_file_id}"
            if is_update
            else f"{GOOGLE_DRIVE_UPLOAD_BASE}/files"
        )
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        meta: Dict = {"name": filename, "mimeType": mime_type} if is_update else {"name": filename}
        if not is_update and parent_provider_id:
            meta["parents"] = [parent_provider_id]
        client = get_google_http_client()
        try:
            method = "PATCH" if is_update else "POST"
            resp = await client.request(
                method,
                url,
                headers={
                    "Authorization": f"Bearer {token}",
                    "X-Upload-Content-Type": mime_type,
                    "X-Upload-Content-Length": str(total_bytes),
                },
                params={
                    "uploadType": "resumable",
                    "supportsAllDrives": "true",
                    "fields": "id,name,size,sha256Checksum,md5Checksum,version",
                },
                json=meta,
            )
            if resp.status_code == 401:
                raise ProviderError("Google Drive OAuth authorization rejected during upload init.", status_code=401, revoked=True)
            if resp.status_code == 403 and "storageQuotaExceeded" in resp.text:
                raise ProviderError("Google Drive account storage quota is full.", status_code=507)
            if resp.status_code == 429:
                raise ProviderError(
                    "Google Drive rate limit during upload session creation.",
                    status_code=429,
                    rate_limited=True,
                    retry_after_sec=_parse_retry_after(resp),
                )
            if resp.status_code >= 400:
                raise ProviderError(
                    f"Google Drive upload init error ({resp.status_code}): {resp.text[:300]}",
                    status_code=502 if resp.status_code >= 500 else resp.status_code,
                )
        except httpx.HTTPError as exc:
            raise ProviderError(f"Google Drive network error during upload init: {exc}", status_code=502) from exc

        session_uri = resp.headers.get("Location")
        if not session_uri:
            raise ProviderError("Google Drive did not return a resumable upload Location URI.")
        validate_outbound_url_no_ssrf(session_uri, allow_google_only=True)
        return session_uri

    async def query_resumable_offset(
        self,
        session_uri: str,
        total_bytes: int,
    ) -> Tuple[bool, int, Optional[str], Optional[str]]:
        """
        Official Google Drive resumable upload status recovery query:
        PUT empty body with Content-Range: bytes */{total_bytes}.
        Returns (completed, confirmed_bytes, provider_file_id, provider_sha256).
        """
        validate_outbound_url_no_ssrf(session_uri, allow_google_only=True)
        client = get_google_http_client()
        try:
            resp = await client.put(
                session_uri,
                headers={"Content-Length": "0", "Content-Range": f"bytes */{total_bytes}"},
                content=b"",
            )
        except httpx.HTTPError as exc:
            raise ProviderError(f"Network error querying Google resumable offset: {exc}", status_code=502) from exc

        if resp.status_code in (200, 201):
            data = resp.json() if resp.content else {}
            return True, total_bytes, data.get("id"), data.get("sha256Checksum")
        if resp.status_code == 308:
            confirmed = _parse_range_confirmed_bytes(resp.headers.get("Range"))
            return False, confirmed, None, None
        if resp.status_code == 404 or resp.status_code == 410:
            raise ProviderError(
                "Google Drive resumable upload session expired (HTTP 404/410).",
                status_code=410,
                session_expired=True,
            )
        raise ProviderError(
            f"Unexpected status {resp.status_code} querying Google resumable session.",
            status_code=502,
        )

    async def upload_resumable_chunk(
        self,
        session_uri: str,
        *,
        offset: int,
        chunk: bytes,
        total_bytes: int,
        max_retries: int = 4,
        on_retry: Optional[Callable[[int, str], None]] = None,
    ) -> Tuple[bool, int, Optional[str], Optional[str]]:
        """
        Upload a single aligned chunk (or final partial/empty chunk) to Google Drive's resumable session URI
        with exponential backoff + full jitter + Retry-After honoring and automatic offset reconciliation.
        Returns (completed, provider_confirmed_bytes, provider_file_id, provider_sha256).
        """
        validate_outbound_url_no_ssrf(session_uri, allow_google_only=True)
        is_final = (offset + len(chunk)) == total_bytes
        if not is_final and (len(chunk) % GOOGLE_CHUNK_ALIGNMENT != 0):
            raise ProviderError(
                f"Non-final Google Drive chunk size ({len(chunk)}) must be a multiple of 256 KiB.",
                status_code=400,
            )

        client = get_google_http_client()
        attempt = 0
        while True:
            try:
                if total_bytes == 0:
                    headers = {"Content-Length": "0", "Content-Range": "bytes */0"}
                else:
                    end_byte = offset + len(chunk) - 1
                    headers = {
                        "Content-Length": str(len(chunk)),
                        "Content-Range": f"bytes {offset}-{end_byte}/{total_bytes}",
                    }
                resp = await client.put(session_uri, headers=headers, content=chunk)

                if resp.status_code in (200, 201):
                    data = resp.json() if resp.content else {}
                    return True, total_bytes, data.get("id"), data.get("sha256Checksum")

                if resp.status_code == 308:
                    confirmed = _parse_range_confirmed_bytes(resp.headers.get("Range"))
                    if confirmed == 0 and len(chunk) > 0:
                        confirmed = offset + len(chunk)
                    return False, confirmed, None, None

                if resp.status_code in (404, 410):
                    raise ProviderError(
                        "Google Drive resumable upload session expired.",
                        status_code=410,
                        session_expired=True,
                    )

                if resp.status_code == 401:
                    raise ProviderError("Google Drive authorization revoked mid-transfer.", status_code=401, revoked=True)

                if resp.status_code == 403 and "storageQuotaExceeded" in resp.text:
                    raise ProviderError("Google Drive storage quota exceeded during upload.", status_code=507)

                retryable = resp.status_code in {429, 500, 502, 503, 504}
                if not retryable or attempt >= max_retries:
                    raise ProviderError(
                        f"Google Drive chunk upload failed (HTTP {resp.status_code}): {resp.text[:300]}",
                        status_code=429 if resp.status_code == 429 else 502,
                        rate_limited=(resp.status_code == 429),
                        retry_after_sec=_parse_retry_after(resp),
                    )

                attempt += 1
                wait_s = _parse_retry_after(resp) or min(30.0, (0.8 * (2 ** attempt)) + random.uniform(0.05, 0.45))
                if on_retry:
                    on_retry(attempt, f"HTTP {resp.status_code} from Google Drive; backing off {wait_s:.1f}s")
                await asyncio.sleep(wait_s)

                # Query Google's confirmed offset before re-sending in case part of the chunk actually landed!
                done_q, conf_q, pfid_q, psha_q = await self.query_resumable_offset(session_uri, total_bytes)
                if done_q:
                    return True, total_bytes, pfid_q, psha_q
                if conf_q >= offset + len(chunk):
                    return False, conf_q, None, None
                if conf_q > offset:
                    delta = conf_q - offset
                    chunk = chunk[delta:]
                    offset = conf_q

            except httpx.HTTPError as exc:
                if attempt >= max_retries:
                    raise ProviderError(
                        f"Google Drive transport error after {attempt} retries: {exc}",
                        status_code=502,
                    ) from exc
                attempt += 1
                wait_s = min(20.0, (0.8 * (2 ** attempt)) + random.uniform(0.05, 0.45))
                if on_retry:
                    on_retry(attempt, f"Network transport error ({exc}); recovering offset in {wait_s:.1f}s")
                await asyncio.sleep(wait_s)
                try:
                    done_q, conf_q, pfid_q, psha_q = await self.query_resumable_offset(session_uri, total_bytes)
                    if done_q:
                        return True, total_bytes, pfid_q, psha_q
                    if conf_q >= offset + len(chunk):
                        return False, conf_q, None, None
                    if conf_q > offset:
                        chunk = chunk[conf_q - offset :]
                        offset = conf_q
                except ProviderError:
                    pass

    async def upload_stream_from_path(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        *,
        local_path: Path,
        filename: str,
        mime_type: str,
        total_bytes: int,
        parent_provider_id: Optional[str] = None,
    ) -> Tuple[str, Optional[str]]:
        session_uri = await self.initiate_resumable_upload(
            db,
            account,
            filename=filename,
            mime_type=mime_type,
            total_bytes=total_bytes,
            parent_provider_id=parent_provider_id,
        )
        chunk_size = select_optimal_chunk_size(total_bytes)
        offset = 0
        async with aiofiles.open(local_path, "rb") as fh:
            if total_bytes == 0:
                done, _conf, fid, psha = await self.upload_resumable_chunk(
                    session_uri, offset=0, chunk=b"", total_bytes=0
                )
                if done and fid:
                    return fid, psha
                raise ProviderError("Empty file upload failed to return Google Drive ID.")
            while offset < total_bytes:
                chunk = await fh.read(chunk_size)
                if not chunk:
                    break
                done, conf, fid, psha = await self.upload_resumable_chunk(
                    session_uri, offset=offset, chunk=chunk, total_bytes=total_bytes
                )
                if done and fid:
                    return fid, psha
                offset = conf
        raise ProviderError("Resumable upload stream ended before provider confirmation.")

    async def fetch_provider_file_hashes(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        provider_file_id: str,
    ) -> Tuple[Optional[str], Optional[int]]:
        """Fetch authoritative SHA-256 and byte size from Google Drive v3 for tail-resumed uploads."""
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/files/{provider_file_id}"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        resp = await get_google_http_client().get(
            url,
            headers={"Authorization": f"Bearer {token}"},
            params={"supportsAllDrives": "true", "fields": "id,size,sha256Checksum,md5Checksum"},
        )
        if resp.status_code >= 400:
            return None, None
        data = resp.json() if resp.content else {}
        sz_raw = data.get("size")
        return data.get("sha256Checksum"), (int(sz_raw) if sz_raw is not None else None)

    async def prepare_download_token(self, db: AsyncSession, account: GoogleAccount) -> str:
        return await self.get_valid_access_token(db, account)

    def stream_download_with_token(
        self,
        access_token: str,
        *,
        provider_file_id: str,
        byte_range: Optional[Tuple[int, Optional[int]]] = None,
        export_mime_type: Optional[str] = None,
    ) -> AsyncIterator[bytes]:
        if export_mime_type:
            url = f"{GOOGLE_DRIVE_API_BASE}/files/{provider_file_id}/export"
            params = {"mimeType": export_mime_type}
        else:
            url = f"{GOOGLE_DRIVE_API_BASE}/files/{provider_file_id}"
            params = {"alt": "media", "supportsAllDrives": "true"}
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        headers = {"Authorization": f"Bearer {access_token}"}
        if byte_range and not export_mime_type:
            start, end = byte_range
            headers["Range"] = f"bytes={start}-{end if end is not None else ''}"
        chunk_sz = get_settings().drivebank_stream_chunk_bytes

        async def _gen() -> AsyncIterator[bytes]:
            client = get_google_http_client()
            async with client.stream("GET", url, headers=headers, params=params) as resp:
                if resp.status_code == 401:
                    raise ProviderError("Google Drive token expired during download.", status_code=401, revoked=True)
                if resp.status_code == 404:
                    raise ProviderError("File no longer exists on Google Drive.", status_code=404)
                resp.raise_for_status()
                async for chunk in resp.aiter_bytes(chunk_sz):
                    if chunk:
                        yield chunk

        return _gen()

    async def stream_download(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        *,
        provider_file_id: str,
        storage_key: Optional[str] = None,
        byte_range: Optional[Tuple[int, Optional[int]]] = None,
        export_mime_type: Optional[str] = None,
    ) -> AsyncIterator[bytes]:
        token = await self.get_valid_access_token(db, account)
        async for chunk in self.stream_download_with_token(
            token,
            provider_file_id=provider_file_id,
            byte_range=byte_range,
            export_mime_type=export_mime_type,
        ):
            yield chunk

    async def update_provider_metadata(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        provider_file_id: str,
        *,
        new_name: Optional[str] = None,
        trashed: Optional[bool] = None,
        add_parents: Optional[List[str]] = None,
        remove_parents: Optional[List[str]] = None,
    ) -> Optional[ProviderItemMeta]:
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/files/{provider_file_id}"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        patch: Dict = {}
        if new_name is not None:
            patch["name"] = new_name
        if trashed is not None:
            patch["trashed"] = trashed
        params: Dict[str, str] = {
            "supportsAllDrives": "true",
            "fields": "id,name,mimeType,size,parents,trashed,capabilities,version",
        }
        if add_parents:
            params["addParents"] = ",".join(add_parents)
        if remove_parents:
            params["removeParents"] = ",".join(remove_parents)
        if not patch and not add_parents and not remove_parents:
            return None
        resp = await get_google_http_client().patch(
            url,
            headers={"Authorization": f"Bearer {token}"},
            params=params,
            json=patch,
        )
        if resp.status_code == 403:
            raise ProviderError(
                f"Google Drive denied modifying item '{provider_file_id}' (HTTP 403): {resp.text[:200]}",
                status_code=403,
            )
        resp.raise_for_status()
        return self._parse_drive_item(resp.json()) if resp.content else None

    async def copy_provider_file(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        provider_file_id: str,
        *,
        new_name: Optional[str] = None,
        parent_provider_id: Optional[str] = None,
    ) -> ProviderItemMeta:
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/files/{provider_file_id}/copy"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        body: Dict = {}
        if new_name:
            body["name"] = new_name
        if parent_provider_id and parent_provider_id != "root":
            body["parents"] = [parent_provider_id]
        resp = await get_google_http_client().post(
            url,
            headers={"Authorization": f"Bearer {token}"},
            params={
                "supportsAllDrives": "true",
                "fields": "id,name,mimeType,size,md5Checksum,sha256Checksum,parents,trashed,capabilities,webViewLink,thumbnailLink,version",
            },
            json=body,
        )
        if resp.status_code == 403:
            raise ProviderError(f"Google Drive denied copying item: {resp.text[:200]}", status_code=403)
        resp.raise_for_status()
        return self._parse_drive_item(resp.json())

    async def delete_provider_file(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        provider_file_id: str,
    ) -> None:
        token = await self.get_valid_access_token(db, account)
        url = f"{GOOGLE_DRIVE_API_BASE}/files/{provider_file_id}"
        validate_outbound_url_no_ssrf(url, allow_google_only=True)
        try:
            resp = await get_google_http_client().delete(
                url,
                headers={"Authorization": f"Bearer {token}"},
                params={"supportsAllDrives": "true"},
            )
        except httpx.HTTPError as exc:
            raise ProviderError(f"Google Drive permanent deletion request failed: {exc}", status_code=502) from exc
        if resp.status_code in {404, 410}:
            return None
        if resp.status_code >= 400:
            raise ProviderError(
                f"Google Drive denied or failed permanent deletion (HTTP {resp.status_code}): {resp.text[:200]}",
                status_code=resp.status_code,
            )
        return None

    async def revoke_account_token(self, account: GoogleAccount) -> None:
        if not account.credential:
            return
        cipher = get_cipher()
        try:
            rt = cipher.decrypt(account.credential.encrypted_refresh_token, "oauth_refresh")
            validate_outbound_url_no_ssrf(GOOGLE_REVOKE_ENDPOINT, allow_google_only=True)
            await get_google_http_client().post(GOOGLE_REVOKE_ENDPOINT, params={"token": rt})
        except Exception:
            pass

    @staticmethod
    def _parse_drive_item(raw: Dict) -> ProviderItemMeta:
        mime = raw.get("mimeType", "application/octet-stream")
        shortcut_details = raw.get("shortcutDetails") or {}
        shortcut_id = shortcut_details.get("targetId")
        shortcut_mime = shortcut_details.get("targetMimeType", "")
        is_folder = (
            mime == "application/vnd.google-apps.folder"
            or (mime == "application/vnd.google-apps.shortcut" and shortcut_mime == "application/vnd.google-apps.folder")
        )
        is_native = mime.startswith("application/vnd.google-apps.") and not is_folder and mime != "application/vnd.google-apps.shortcut"
        exports = []
        if mime == "application/vnd.google-apps.document":
            exports = ["application/pdf", "text/plain", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]
        elif mime == "application/vnd.google-apps.spreadsheet":
            exports = ["application/pdf", "text/csv", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]
        elif mime == "application/vnd.google-apps.presentation":
            exports = ["application/pdf", "application/vnd.openxmlformats-officedocument.presentationml.presentation"]
        shared_flag = bool(raw.get("sharedWithMeTime")) or (
            bool(raw.get("shared")) and not bool(raw.get("ownedByMe", True))
        )
        is_shared_any = bool(raw.get("shared")) or shared_flag or bool(raw.get("driveId"))
        sharing_user = raw.get("sharingUser") or {}
        owners = raw.get("owners") or []
        first_owner = owners[0] if owners and isinstance(owners[0], dict) else {}
        shared_by = (
            sharing_user.get("emailAddress")
            or sharing_user.get("displayName")
            or first_owner.get("emailAddress")
            or first_owner.get("displayName")
        )
        return ProviderItemMeta(
            provider_id=raw["id"],
            name=raw.get("name", "Untitled"),
            mime_type=mime,
            is_folder=is_folder,
            size_bytes=int(raw.get("size", 0) or 0),
            sha256_checksum=raw.get("sha256Checksum"),
            md5_checksum=raw.get("md5Checksum"),
            parents=list(raw.get("parents", [])),
            trashed=bool(raw.get("trashed", False)),
            is_google_native=is_native,
            export_mime_types=exports,
            capabilities=dict(raw.get("capabilities") or {}),
            web_view_link=raw.get("webViewLink"),
            thumbnail_link=raw.get("thumbnailLink"),
            shortcut_target_id=shortcut_id,
            shared_drive_id=raw.get("driveId"),
            shared_with_me=shared_flag,
            is_shared=is_shared_any,
            shared_by_label=str(shared_by)[:255] if shared_by else None,
            version=int(raw.get("version", 1) or 1),
        )


class LocalSandboxProvider:
    """Isolated disk-backed provider strictly for automated integration/E2E verification when enabled."""

    def _acct_dir(self, account: GoogleAccount) -> Path:
        root = Path(get_settings().drivebank_provider_sandbox_dir) / account.id
        root.mkdir(parents=True, exist_ok=True)
        return root

    def _write_meta(self, account: GoogleAccount, fid: str, meta: Dict) -> None:
        import json as _json
        (self._acct_dir(account) / f"{fid}.meta.json").write_text(_json.dumps(meta), encoding="utf-8")

    def _read_meta(self, account: GoogleAccount, fid: str) -> Dict:
        import json as _json
        mp = self._acct_dir(account) / f"{fid}.meta.json"
        if mp.exists():
            try:
                return _json.loads(mp.read_text(encoding="utf-8"))
            except Exception:
                return {}
        return {}

    async def find_child_folder(
        self, db: AsyncSession, account: GoogleAccount, parent_provider_id: str, folder_name: str
    ) -> Optional[str]:
        for mp in self._acct_dir(account).glob("sbx_dir_*.meta.json"):
            try:
                import json as _json
                d = _json.loads(mp.read_text(encoding="utf-8"))
                if d.get("name") == folder_name and parent_provider_id in (d.get("parents") or []):
                    return d.get("id")
            except Exception:
                continue
        return None

    async def get_provider_item_metadata(
        self, db: AsyncSession, account: GoogleAccount, provider_file_id: str
    ) -> Optional[ProviderItemMeta]:
        if provider_file_id == "root":
            return ProviderItemMeta(
                provider_id="root",
                name="My Drive",
                mime_type="application/vnd.google-apps.folder",
                is_folder=True,
                capabilities={"canAddChildren": account.access_mode == "read_write", "canEdit": account.access_mode == "read_write"},
            )
        target = self._acct_dir(account) / provider_file_id
        if not target.exists():
            return None
        meta = self._read_meta(account, provider_file_id)
        is_dir = target.is_dir()
        return ProviderItemMeta(
            provider_id=provider_file_id,
            name=meta.get("name", provider_file_id),
            mime_type="application/vnd.google-apps.folder" if is_dir else meta.get("mime_type", "application/octet-stream"),
            is_folder=is_dir,
            size_bytes=0 if is_dir else target.stat().st_size,
            parents=list(meta.get("parents") or []),
            capabilities=dict(meta.get("capabilities") or {"canAddChildren": account.access_mode == "read_write", "canEdit": account.access_mode == "read_write"}),
        )

    async def create_provider_folder(
        self, db: AsyncSession, account: GoogleAccount, name: str, parent_provider_id: Optional[str] = None
    ) -> str:
        if parent_provider_id:
            existing = await self.find_child_folder(db, account, parent_provider_id, name)
            if existing:
                return existing
        fid = f"sbx_dir_{uuid.uuid4().hex[:16]}"
        (self._acct_dir(account) / fid).mkdir(parents=True, exist_ok=True)
        self._write_meta(
            account,
            fid,
            {
                "id": fid,
                "name": name,
                "parents": [parent_provider_id] if parent_provider_id else ["root"],
                "capabilities": {"canAddChildren": True, "canEdit": True, "canTrash": True},
            },
        )
        return fid

    async def initiate_resumable_upload(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        *,
        filename: str,
        mime_type: str,
        total_bytes: int,
        parent_provider_id: Optional[str] = None,
        existing_provider_file_id: Optional[str] = None,
    ) -> str:
        if account.status in {"revoked", "disabled", "reauth_required"}:
            raise ProviderError("Sandbox account unavailable.", status_code=503, revoked=True)
        fid = existing_provider_file_id or f"sbx_file_{uuid.uuid4().hex[:16]}"
        dest = self._acct_dir(account) / fid
        dest.write_bytes(b"")
        prior = self._read_meta(account, fid) if existing_provider_file_id else {}
        self._write_meta(
            account,
            fid,
            {
                "id": fid,
                "name": filename,
                "mime_type": mime_type,
                "parents": prior.get("parents") or ([parent_provider_id] if parent_provider_id else ["root"]),
                "capabilities": prior.get("capabilities") or {"canEdit": True, "canTrash": True, "canDelete": True},
            },
        )
        return f"sandbox://{account.id}/{fid}"

    def _resolve_sandbox_uri(self, session_uri: str) -> Tuple[str, str, Path]:
        rest = session_uri.replace("sandbox://", "", 1)
        acct_id, fid = rest.split("/", 1)
        p = Path(get_settings().drivebank_provider_sandbox_dir) / acct_id / fid
        p.parent.mkdir(parents=True, exist_ok=True)
        return acct_id, fid, p

    async def query_resumable_offset(
        self,
        session_uri: str,
        total_bytes: int,
    ) -> Tuple[bool, int, Optional[str], Optional[str]]:
        _acct_id, fid, p = self._resolve_sandbox_uri(session_uri)
        if not p.exists():
            raise ProviderError("Sandbox upload session expired.", status_code=410, session_expired=True)
        sz = p.stat().st_size
        if sz >= total_bytes:
            h = hashlib.sha256(p.read_bytes()).hexdigest()
            return True, total_bytes, fid, h
        return False, sz, None, None

    async def upload_resumable_chunk(
        self,
        session_uri: str,
        *,
        offset: int,
        chunk: bytes,
        total_bytes: int,
        max_retries: int = 4,
        on_retry: Optional[Callable[[int, str], None]] = None,
    ) -> Tuple[bool, int, Optional[str], Optional[str]]:
        _acct_id, fid, p = self._resolve_sandbox_uri(session_uri)
        if not p.exists():
            p.touch()
        async with aiofiles.open(p, "r+b") as fh:
            await fh.seek(offset)
            if chunk:
                await fh.write(chunk)
        confirmed = offset + len(chunk)
        if confirmed >= total_bytes:
            hasher = hashlib.sha256()
            async with aiofiles.open(p, "rb") as rf:
                while True:
                    b = await rf.read(256 * 1024)
                    if not b:
                        break
                    hasher.update(b)
            return True, total_bytes, fid, hasher.hexdigest()
        return False, confirmed, None, None

    async def upload_stream_from_path(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        *,
        local_path: Path,
        filename: str,
        mime_type: str,
        total_bytes: int,
        parent_provider_id: Optional[str] = None,
    ) -> Tuple[str, Optional[str]]:
        if account.status in {"revoked", "disabled", "reauth_required"}:
            raise ProviderError("Sandbox account unavailable.", status_code=503, revoked=True)
        fid = f"sbx_file_{uuid.uuid4().hex[:16]}"
        dest = self._acct_dir(account) / fid
        hasher = hashlib.sha256()
        chunk_sz = get_settings().drivebank_stream_chunk_bytes
        async with aiofiles.open(local_path, "rb") as src_f, aiofiles.open(dest, "wb") as dst_f:
            while True:
                chunk = await src_f.read(chunk_sz)
                if not chunk:
                    break
                hasher.update(chunk)
                await dst_f.write(chunk)
        if account.quota:
            account.quota.usage_bytes += total_bytes
            account.quota.usage_in_drive_bytes += total_bytes
            await db.flush()
        return fid, hasher.hexdigest()

    async def fetch_provider_file_hashes(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        provider_file_id: str,
    ) -> Tuple[Optional[str], Optional[int]]:
        target = self._acct_dir(account) / provider_file_id
        if not target.exists():
            return None, None
        hasher = hashlib.sha256()
        sz = 0
        async with aiofiles.open(target, "rb") as rf:
            while True:
                b = await rf.read(256 * 1024)
                if not b:
                    break
                sz += len(b)
                hasher.update(b)
        return hasher.hexdigest(), sz

    async def prepare_download_token(self, db: AsyncSession, account: GoogleAccount) -> str:
        if account.status in {"revoked", "disabled", "reauth_required"}:
            raise ProviderError("Sandbox account unavailable.", status_code=503, revoked=True)
        return f"sandbox-token:{account.id}"

    def stream_download_with_token(
        self,
        access_token: str,
        *,
        provider_file_id: str,
        storage_key: Optional[str] = None,
        byte_range: Optional[Tuple[int, Optional[int]]] = None,
        export_mime_type: Optional[str] = None,
    ) -> AsyncIterator[bytes]:
        acct_id = access_token.split(":", 1)[1] if ":" in access_token else ""
        root = Path(get_settings().drivebank_provider_sandbox_dir) / acct_id
        target = Path(storage_key) if storage_key and Path(storage_key).exists() else (root / provider_file_id)
        if not target.exists():
            raise ProviderError("Provider object not found on disk.", status_code=404)
        file_size = target.stat().st_size
        start = 0
        end = file_size - 1
        if byte_range:
            start = max(0, byte_range[0])
            if byte_range[1] is not None:
                end = min(file_size - 1, byte_range[1])
        remaining = max(0, end - start + 1) if file_size > 0 else 0
        chunk_sz = get_settings().drivebank_stream_chunk_bytes

        async def _gen() -> AsyncIterator[bytes]:
            nonlocal remaining
            async with aiofiles.open(target, "rb") as fh:
                await fh.seek(start)
                while remaining > 0:
                    to_read = min(chunk_sz, remaining)
                    chunk = await fh.read(to_read)
                    if not chunk:
                        break
                    remaining -= len(chunk)
                    yield chunk

        return _gen()

    async def stream_download(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        *,
        provider_file_id: str,
        storage_key: Optional[str] = None,
        byte_range: Optional[Tuple[int, Optional[int]]] = None,
        export_mime_type: Optional[str] = None,
    ) -> AsyncIterator[bytes]:
        tok = await self.prepare_download_token(db, account)
        async for chunk in self.stream_download_with_token(
            tok,
            provider_file_id=provider_file_id,
            storage_key=storage_key,
            byte_range=byte_range,
            export_mime_type=export_mime_type,
        ):
            yield chunk

    async def update_provider_metadata(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        provider_file_id: str,
        *,
        new_name: Optional[str] = None,
        trashed: Optional[bool] = None,
        add_parents: Optional[List[str]] = None,
        remove_parents: Optional[List[str]] = None,
    ) -> Optional[ProviderItemMeta]:
        meta = self._read_meta(account, provider_file_id)
        if not meta:
            meta = {"id": provider_file_id, "name": new_name or provider_file_id, "parents": ["root"]}
        if new_name is not None:
            meta["name"] = new_name
        if trashed is not None:
            meta["trashed"] = trashed
        parents = list(meta.get("parents") or [])
        if remove_parents:
            parents = [p for p in parents if p not in set(remove_parents)]
        if add_parents:
            for ap in add_parents:
                if ap not in parents:
                    parents.append(ap)
        if parents:
            meta["parents"] = parents
        self._write_meta(account, provider_file_id, meta)
        return await self.get_provider_item_metadata(db, account, provider_file_id)

    async def copy_provider_file(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        provider_file_id: str,
        *,
        new_name: Optional[str] = None,
        parent_provider_id: Optional[str] = None,
    ) -> ProviderItemMeta:
        src = self._acct_dir(account) / provider_file_id
        src_meta = self._read_meta(account, provider_file_id)
        new_fid = f"sbx_file_{uuid.uuid4().hex[:16]}"
        dst = self._acct_dir(account) / new_fid
        if src.exists() and src.is_file():
            dst.write_bytes(src.read_bytes())
        else:
            dst.touch()
        self._write_meta(
            account,
            new_fid,
            {
                "id": new_fid,
                "name": new_name or f"Copy of {src_meta.get('name', provider_file_id)}",
                "mime_type": src_meta.get("mime_type", "application/octet-stream"),
                "parents": [parent_provider_id] if parent_provider_id else list(src_meta.get("parents") or ["root"]),
                "capabilities": {"canEdit": True, "canTrash": True, "canDelete": True},
            },
        )
        res = await self.get_provider_item_metadata(db, account, new_fid)
        assert res is not None
        return res

    async def delete_provider_file(
        self,
        db: AsyncSession,
        account: GoogleAccount,
        provider_file_id: str,
    ) -> None:
        target = self._acct_dir(account) / provider_file_id
        meta = self._acct_dir(account) / f"{provider_file_id}.meta.json"
        if target.is_file():
            target.unlink(missing_ok=True)
        meta.unlink(missing_ok=True)
        return None


def get_provider_for_account(account: GoogleAccount) -> GoogleDriveProvider | LocalSandboxProvider:
    if account.provider_kind == "sandbox":
        if not get_settings().drivebank_enable_test_sandbox_provider:
            raise ProviderError("Sandbox storage provider is strictly disabled in production.", status_code=403)
        return LocalSandboxProvider()
    return GoogleDriveProvider()
