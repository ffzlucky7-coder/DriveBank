from __future__ import annotations

import hashlib
import mimetypes
import os
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import httpx


class DriveBankSDKError(Exception):
    def __init__(self, message: str, status_code: int = 0):
        super().__init__(message)
        self.status_code = status_code


def compute_file_sha256(path: Path, chunk_size: int = 1024 * 1024) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while data := fh.read(chunk_size):
            h.update(data)
    return h.hexdigest()


class DriveBankClient:
    """Official synchronous Python SDK for DriveBank V3, Muse, and authenticated AI agents."""

    def __init__(
        self,
        base_url: Optional[str] = None,
        token: Optional[str] = None,
        timeout: float = 300.0,
        transport: Optional[httpx.BaseTransport] = None,
        http_client: Optional[Any] = None,
    ) -> None:
        raw_url = base_url or os.environ.get("DRIVEBANK_URL", "http://127.0.0.1:8000")
        self.base_url = raw_url.rstrip("/")
        self.api_base = f"{self.base_url}/api/v1"
        self.token = token or os.environ.get("DRIVEBANK_TOKEN", "")
        headers = {"User-Agent": "drivebank-python-sdk/3.0.0"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        self._owns_client = http_client is None
        self._extra_headers = headers if http_client is not None else {}
        self._client = http_client or httpx.Client(timeout=timeout, headers=headers, transport=transport)

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    def __enter__(self) -> "DriveBankClient":
        return self

    def __exit__(self, *_exc) -> None:
        self.close()

    def _req(self, method: str, path: str, **kwargs) -> Any:
        url = f"{self.api_base}{path}" if path.startswith("/") else path
        if self._extra_headers:
            merged = dict(self._extra_headers)
            merged.update(kwargs.get("headers") or {})
            kwargs["headers"] = merged
        resp = self._client.request(method, url, **kwargs)
        if resp.status_code >= 400:
            detail = resp.text
            try:
                detail = resp.json().get("detail", detail)
            except Exception:
                pass
            raise DriveBankSDKError(str(detail), status_code=resp.status_code)
        if resp.status_code == 204 or not resp.content:
            return {}
        return resp.json()

    def health(self) -> Dict[str, Any]:
        return self._req("GET", "/health")

    def version_info(self) -> Dict[str, Any]:
        return self._req("GET", "/version")

    def me(self) -> Dict[str, Any]:
        return self._req("GET", "/auth/me")

    def get_storage_summary(self) -> Dict[str, Any]:
        return self._req("GET", "/storage/summary")

    def get_authorized_destinations(self) -> Dict[str, Any]:
        return self._req("GET", "/files/authorized-destinations")

    def list_authorized_folders(self) -> List[Dict[str, Any]]:
        data = self.get_authorized_destinations()
        return list(data.get("destinations", []))

    def get_folder_info(self, folder_id: str) -> Dict[str, Any]:
        return self._req("GET", f"/files/folders/{folder_id}/info")

    def search_folders(
        self,
        query: str,
        destination_type: Optional[str] = None,
        account_id: Optional[str] = None,
        limit: int = 80,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {"q": query, "limit": limit}
        if destination_type:
            params["destination_type"] = destination_type
        if account_id:
            params["account_id"] = account_id
        return self._req("GET", "/files/folders/search", params=params)

    def resolve_folder(
        self,
        *,
        folder_id: Optional[str] = None,
        virtual_path: Optional[str] = None,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {}
        if folder_id:
            params["folder_id"] = folder_id
        if virtual_path:
            params["path"] = virtual_path
        return self._req("GET", "/files/folders/resolve", params=params)

    def list_files(
        self,
        path: Optional[str] = None,
        folder_id: Optional[str] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {"limit": limit, "offset": offset}
        if path:
            params["path"] = path
        if folder_id:
            params["folder_id"] = folder_id
        return self._req("GET", "/files/list", params=params)

    def list_folder_contents(
        self,
        folder_id: Optional[str] = None,
        path: Optional[str] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Dict[str, Any]:
        return self.list_files(path=path, folder_id=folder_id, limit=limit, offset=offset)

    def search_files(
        self,
        query: str,
        project_id: Optional[str] = None,
        mime_prefix: Optional[str] = None,
        limit: int = 50,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {"q": query, "limit": limit}
        if project_id:
            params["project_id"] = project_id
        if mime_prefix:
            params["mime_prefix"] = mime_prefix
        return self._req("GET", "/files/search", params=params)

    def get_file_info(self, file_id: str) -> Dict[str, Any]:
        return self._req("GET", f"/files/{file_id}")

    def create_folder(
        self, name: str, parent_path: Optional[str] = "/DriveBank", parent_id: Optional[str] = None
    ) -> Dict[str, Any]:
        return self._req(
            "POST",
            "/files/folders",
            json={"name": name, "parent_path": parent_path if not parent_id else None, "parent_id": parent_id},
        )

    def sync_google_account(self, account_id: str, *, full: bool = False) -> Dict[str, Any]:
        return self._req("POST", f"/google-accounts/{account_id}/sync", params={"full": "true"} if full else None)

    def grant_folder_access(
        self,
        folder_id: str,
        connector_id: str,
        *,
        can_read: bool = True,
        can_upload: bool = False,
        can_create_subfolders: bool = False,
        can_edit: bool = False,
        can_rename: bool = False,
        can_move: bool = False,
        can_trash: bool = False,
        can_delete: bool = False,
        can_restore: bool = False,
        recursive: bool = False,
    ) -> Dict[str, Any]:
        return self._req(
            "POST",
            f"/files/folders/{folder_id}/grants",
            json={
                "connector_id": connector_id,
                "can_read": can_read,
                "can_upload": can_upload,
                "can_create_subfolders": can_create_subfolders,
                "can_edit": can_edit,
                "can_rename": can_rename,
                "can_move": can_move,
                "can_trash": can_trash,
                "can_delete": can_delete,
                "can_restore": can_restore,
                "recursive": recursive,
            },
        )

    def revoke_folder_access(self, folder_id: str, connector_id: str) -> Dict[str, Any]:
        return self._req("DELETE", f"/files/folders/{folder_id}/grants/{connector_id}")

    def write_text(
        self,
        folder_path: Optional[str] = None,
        filename: str = "",
        content: str = "",
        *,
        folder_id: Optional[str] = None,
        mime_type: str = "text/plain; charset=utf-8",
        overwrite: bool = True,
    ) -> Dict[str, Any]:
        return self._req(
            "POST",
            "/files/text",
            json={
                "folder_path": folder_path,
                "folder_id": folder_id,
                "filename": filename,
                "content": content,
                "mime_type": mime_type,
                "overwrite": overwrite,
            },
        )

    def edit_file(
        self,
        file_id: str,
        *,
        content: Optional[str] = None,
        edits: Optional[List[Dict[str, Any]]] = None,
        mime_type: Optional[str] = None,
    ) -> Dict[str, Any]:
        return self._req(
            "PATCH",
            f"/files/{file_id}/text",
            json={"content": content, "edits": edits, "mime_type": mime_type},
        )

    def read_text(self, file_id: str) -> Dict[str, Any]:
        return self._req("GET", f"/files/{file_id}/text")

    def recover_upload_session(self, session_id: str) -> Dict[str, Any]:
        return self._req("POST", f"/files/upload-sessions/{session_id}/recover")

    def upload_file(
        self,
        local_path: str | Path,
        *,
        folder_path: Optional[str] = None,
        folder_id: Optional[str] = None,
        destination_folder_id: Optional[str] = None,
        remote_name: Optional[str] = None,
        allocation_policy: Optional[str] = None,
        resume_session_id: Optional[str] = None,
        idempotency_key: Optional[str] = None,
        on_progress: Optional[Callable[[int, int], None]] = None,
    ) -> Dict[str, Any]:
        """Resumable V3 chunked streaming upload supporting both PHYSICAL_PROVIDER_FOLDER and VIRTUAL_POOLED_FOLDER."""
        p = Path(local_path)
        if not p.is_file():
            raise DriveBankSDKError(f"Local file does not exist: {p}")
        total_bytes = p.stat().st_size
        expected_sha = compute_file_sha256(p)
        mime_type = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        resolved_folder_id = destination_folder_id or folder_id

        if resume_session_id:
            sess = self.recover_upload_session(resume_session_id)
            session_id = resume_session_id
            offset = int(sess["received_bytes"])
            chunk_size = int(sess["chunk_size_bytes"])
        else:
            sess = self._req(
                "POST",
                "/files/upload-sessions",
                json={
                    "folder_path": folder_path,
                    "folder_id": resolved_folder_id,
                    "destination_folder_id": resolved_folder_id,
                    "filename": remote_name or p.name,
                    "total_bytes": total_bytes,
                    "mime_type": mime_type,
                    "expected_sha256": expected_sha,
                    "allocation_policy": allocation_policy,
                    "idempotency_key": idempotency_key,
                },
            )
            session_id = sess["upload_session_id"]
            offset = int(sess.get("received_bytes", 0))
            chunk_size = int(sess.get("chunk_size_bytes", 16 * 1024 * 1024))

        with open(p, "rb") as fh:
            while offset < total_bytes:
                fh.seek(offset)
                chunk = fh.read(chunk_size)
                if not chunk:
                    break
                attempt = 0
                while True:
                    try:
                        res = self._req(
                            "PUT",
                            f"/files/upload-sessions/{session_id}/chunks",
                            params={"offset": offset},
                            content=chunk,
                            headers={"Content-Type": "application/octet-stream"},
                        )
                        offset = int(res["received_bytes"])
                        if on_progress:
                            on_progress(offset, total_bytes)
                        break
                    except Exception:
                        attempt += 1
                        if attempt >= 4:
                            raise
                        time.sleep(min(4.0, 0.35 * (2**attempt)))
                        rec = self.recover_upload_session(session_id)
                        offset = int(rec["received_bytes"])
                        break

        return self._req("POST", f"/files/upload-sessions/{session_id}/finalize")

    def upload_directory(
        self,
        local_dir: str | Path,
        remote_folder_path: str,
        ignore_patterns: Optional[List[str]] = None,
    ) -> List[Dict[str, Any]]:
        root = Path(local_dir)
        ignores = set(ignore_patterns or [".git", "node_modules", "__pycache__", ".DS_Store", "Thumbs.db"])
        uploaded = []
        for item in sorted(root.rglob("*")):
            if any(part in ignores or part.endswith(".tmp") or part.startswith("~$") for part in item.parts):
                continue
            if item.is_file():
                rel_parent = item.parent.relative_to(root).as_posix()
                target_folder = (
                    remote_folder_path.rstrip("/")
                    if rel_parent == "."
                    else f"{remote_folder_path.rstrip('/')}/{rel_parent}"
                )
                res = self.upload_file(item, folder_path=target_folder)
                uploaded.append(res)
        return uploaded

    def download_file(
        self,
        file_id: str,
        destination_path: str | Path,
        verify_checksum: bool = True,
    ) -> Path:
        dest = Path(destination_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        info = self.get_file_info(file_id)
        expected_sha = info.get("sha256_checksum")

        url = f"{self.api_base}/files/{file_id}/download"
        hasher = hashlib.sha256()
        with self._client.stream("GET", url, headers=self._extra_headers or None) as resp:
            if resp.status_code >= 400:
                raise DriveBankSDKError(f"Download failed with HTTP {resp.status_code}", resp.status_code)
            with open(dest, "wb") as out_f:
                for chunk in resp.iter_bytes(1024 * 1024):
                    hasher.update(chunk)
                    out_f.write(chunk)

        if verify_checksum and expected_sha and hasher.hexdigest().lower() != expected_sha.lower():
            dest.unlink(missing_ok=True)
            raise DriveBankSDKError("Downloaded file failed SHA-256 verification.")
        return dest

    def rename_file(self, file_id: str, new_name: str) -> Dict[str, Any]:
        return self._req("PATCH", f"/files/{file_id}", json={"new_name": new_name})

    def move_file(
        self,
        file_id: str,
        destination_path: Optional[str] = None,
        *,
        destination_folder_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        return self._req(
            "PATCH",
            f"/files/{file_id}",
            json={"destination_path": destination_path, "destination_folder_id": destination_folder_id},
        )

    def copy_file(
        self,
        file_id: str,
        destination_path: Optional[str] = None,
        new_name: Optional[str] = None,
        *,
        destination_folder_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        return self._req(
            "POST",
            f"/files/{file_id}/copy",
            json={
                "destination_path": destination_path,
                "destination_folder_id": destination_folder_id,
                "new_name": new_name,
            },
        )

    def trash_file(self, file_id: str) -> Dict[str, Any]:
        return self._req("POST", f"/files/{file_id}/trash")

    def restore_file(self, file_id: str) -> Dict[str, Any]:
        return self._req("POST", f"/files/{file_id}/restore")

    def delete_file(self, file_id: str, *, permanent: bool = False) -> Dict[str, Any]:
        return self._req("DELETE", f"/files/{file_id}", params={"permanent": "true"} if permanent else None)

    def list_transfers(self, status: Optional[str] = None) -> List[Dict[str, Any]]:
        params = {"status": status} if status else {}
        return self._req("GET", "/transfers", params=params)

    def get_transfer_status(self, job_id: str) -> Dict[str, Any]:
        return self._req("GET", f"/transfers/{job_id}")

    def cancel_transfer(self, job_id: str) -> Dict[str, Any]:
        return self._req("POST", f"/transfers/{job_id}/cancel")

    def clear_transfer_history(
        self,
        status: Optional[str] = None,
        *,
        job_ids: Optional[List[str]] = None,
        connector_id: Optional[str] = None,
        before: Optional[str] = None,
        after: Optional[str] = None,
        include_stalled: bool = False,
    ) -> Dict[str, Any]:
        return self._req(
            "POST",
            "/transfers/history/clear",
            json={
                "status": status,
                "job_ids": job_ids,
                "connector_id": connector_id,
                "before": before,
                "after": after,
                "include_stalled": include_stalled,
            },
        )

    def get_muse_activity(self, connector_id: Optional[str] = None) -> Dict[str, Any]:
        params = {"connector_id": connector_id} if connector_id else {}
        return self._req("GET", "/activity/muse", params=params)

    def clear_muse_activity(
        self,
        *,
        connector_id: Optional[str] = None,
        event_ids: Optional[List[str]] = None,
        transfer_ids: Optional[List[str]] = None,
        before: Optional[str] = None,
        after: Optional[str] = None,
        include_transfers: bool = True,
    ) -> Dict[str, Any]:
        return self._req(
            "POST",
            "/activity/muse/clear",
            json={
                "connector_id": connector_id,
                "event_ids": event_ids,
                "transfer_ids": transfer_ids,
                "before": before,
                "after": after,
                "include_transfers": include_transfers,
            },
        )

    def list_projects(self, workspace_slug: Optional[str] = None) -> List[Dict[str, Any]]:
        params = {"workspace_slug": workspace_slug} if workspace_slug else {}
        return self._req("GET", "/projects", params=params)

    def create_project(
        self,
        name: str,
        workspace_slug: Optional[str] = None,
        description: Optional[str] = None,
        replication_enabled: bool = False,
    ) -> Dict[str, Any]:
        return self._req(
            "POST",
            "/projects",
            json={
                "name": name,
                "workspace_slug": workspace_slug,
                "description": description,
                "replication_enabled": replication_enabled,
            },
        )

    def save_project_manifest(self, project_id: str) -> Dict[str, Any]:
        return self._req("POST", f"/projects/{project_id}/manifest", json={})

    def get_project_manifest(self, project_id: str, version: Optional[int] = None) -> Dict[str, Any]:
        params = {"version": version} if version is not None else {}
        return self._req("GET", f"/projects/{project_id}/manifest", params=params)
