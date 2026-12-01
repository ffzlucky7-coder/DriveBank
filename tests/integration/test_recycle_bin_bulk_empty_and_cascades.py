from __future__ import annotations

import asyncio

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import event, select

from drivebank_api.core.database import get_engine, get_session_factory
from drivebank_api.models.entities import TrashRecord


def _enable_sqlite_foreign_keys() -> None:
    eng = get_engine()

    @event.listens_for(eng.sync_engine, "connect")
    def _set_fk_pragma(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


def test_empty_recycle_bin_56_nested_items_with_fk_enforcement_and_provider_faults(
    client: TestClient, admin_headers: dict[str, str], monkeypatch
):
    """
    Regression test for PostgreSQL StaleDataError / FK cascade crashes and Drive errors
    when emptying a Recycle Bin with 55+ trashed files and nested trashed folders.
    """
    _enable_sqlite_foreign_keys()

    tb = 1024**4
    acct = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "trash-test@example.com", "display_name": "Trash Test Drive", "limit_bytes": tb, "reserve_bytes": 0},
    )
    assert acct.status_code in {200, 201}, acct.text

    # Create nested folders and upload 56 files, then trash files + nested folders.
    f_parent = client.post(
        "/api/v1/files/folders",
        headers=admin_headers,
        json={"parent_path": "/DriveBank", "name": "BulkTrashParent"},
    )
    assert f_parent.status_code in {200, 201}, f_parent.text

    f_child = client.post(
        "/api/v1/files/folders",
        headers=admin_headers,
        json={"parent_path": "/DriveBank/BulkTrashParent", "name": "NestedSubfolder"},
    )
    assert f_child.status_code in {200, 201}, f_child.text

    uploaded_ids: list[str] = []
    for idx in range(56):
        folder_path = "/DriveBank/BulkTrashParent/NestedSubfolder" if idx < 30 else "/DriveBank"
        sess = client.post(
            "/api/v1/files/upload-sessions",
            headers=admin_headers,
            json={
                "folder_path": folder_path,
                "filename": f"trash_item_{idx:02d}.bin",
                "total_bytes": 64,
                "mime_type": "application/octet-stream",
            },
        )
        assert sess.status_code == 201, sess.text
        sid = sess.json()["upload_session_id"]
        put = client.put(
            f"/api/v1/files/upload-sessions/{sid}/chunks?offset=0",
            headers={**admin_headers, "Content-Type": "application/octet-stream"},
            content=(f"item-{idx:02d}-" + ("x" * 56)).encode("utf-8"),
        )
        assert put.status_code == 200, put.text
        fin = client.post(f"/api/v1/files/upload-sessions/{sid}/finalize", headers=admin_headers)
        assert fin.status_code == 200, fin.text
        uploaded_ids.append(fin.json()["file"]["id"])

    # Trash standalone files first, then trash parent folder (non-empty nested hierarchy).
    for fid in uploaded_ids[30:]:
        tr = client.post(f"/api/v1/files/{fid}/trash", headers=admin_headers)
        assert tr.status_code == 200, tr.text

    parent_id = f_parent.json()["id"]
    del_dir = client.delete(f"/api/v1/files/folders/{parent_id}", headers=admin_headers)
    assert del_dir.status_code == 200, del_dir.text

    trash_before = client.get("/api/v1/files/trash/list", headers=admin_headers)
    assert trash_before.status_code == 200, trash_before.text
    assert len(trash_before.json()) == 56

    # Simulate an upstream transient failure on one provider deletion with force=true default.
    from drivebank_api.providers.google_drive import LocalSandboxProvider, ProviderError

    orig_delete = LocalSandboxProvider.delete_provider_file
    calls = {"n": 0}

    async def flaky_delete(self, db, account, provider_file_id):
        calls["n"] += 1
        if calls["n"] == 1:
            raise ProviderError("Simulated upstream Drive 502", status_code=502)
        return await orig_delete(self, db, account, provider_file_id)

    monkeypatch.setattr(LocalSandboxProvider, "delete_provider_file", flaky_delete)

    emptied = client.delete("/api/v1/files/trash/empty?confirm=true", headers=admin_headers)
    assert emptied.status_code == 200, emptied.text
    payload = emptied.json()
    assert payload["emptied"] is True
    assert payload["deleted_count"] == 56

    trash_after = client.get("/api/v1/files/trash/list", headers=admin_headers)
    assert trash_after.status_code == 200, trash_after.text
    assert trash_after.json() == []

    # Verify audit timestamps and detached FK references persisted cleanly under FK enforcement.
    async def _check_records():
        factory = get_session_factory()
        async with factory() as s:
            recs = (await s.execute(select(TrashRecord))).scalars().all()
            assert len(recs) == 56
            assert all(r.permanently_deleted_at is not None for r in recs)
            assert all(r.permanently_deleted_by_user_id is not None for r in recs)
            assert all(r.virtual_file_id is None for r in recs)

    asyncio.run(_check_records())


def test_single_permanent_delete_item_and_httpx_error_translation(
    client: TestClient, admin_headers: dict[str, str], monkeypatch
):
    _enable_sqlite_foreign_keys()

    tb = 1024**4
    client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "single-trash@example.com", "display_name": "Single Trash", "limit_bytes": tb, "reserve_bytes": 0},
    )
    sess = client.post(
        "/api/v1/files/upload-sessions",
        headers=admin_headers,
        json={"folder_path": "/DriveBank", "filename": "single_purge.txt", "total_bytes": 10},
    ).json()
    client.put(
        f"/api/v1/files/upload-sessions/{sess['upload_session_id']}/chunks?offset=0",
        headers={**admin_headers, "Content-Type": "application/octet-stream"},
        content=b"0123456789",
    )
    fin = client.post(f"/api/v1/files/upload-sessions/{sess['upload_session_id']}/finalize", headers=admin_headers).json()

    tr = client.post(f"/api/v1/files/{fin['file']['id']}/trash", headers=admin_headers)
    assert tr.status_code == 200
    trash_id = tr.json()["trash_record_id"]

    # Ensure single permanent deletion returns clean 200 under FK constraints and preserves TrashRecord audit metadata.
    res = client.delete(f"/api/v1/files/trash/{trash_id}?confirm=true", headers=admin_headers)
    assert res.status_code == 200, res.text
    assert res.json()["permanently_deleted"] is True

    # Verify GoogleDriveProvider.delete_provider_file translates httpx errors into ProviderError (never raw 500).
    from drivebank_api.providers.google_drive import GoogleDriveProvider, ProviderError

    prov = GoogleDriveProvider()
    monkeypatch.setattr("drivebank_api.providers.google_drive.validate_outbound_url_no_ssrf", lambda *a, **kw: None)

    async def _fake_tok(*args, **kwargs):
        return "tok"

    class _FakeHttp:
        async def delete(self, *args, **kwargs):
            raise httpx.ConnectTimeout("timeout")

    monkeypatch.setattr(prov, "get_valid_access_token", _fake_tok)
    monkeypatch.setattr("drivebank_api.providers.google_drive.get_google_http_client", lambda: _FakeHttp())

    async def _verify_provider_error():
        try:
            await prov.delete_provider_file(None, None, "file-123")  # type: ignore[arg-type]
            raise AssertionError("Expected ProviderError")
        except ProviderError as exc:
            assert exc.status_code == 502

    asyncio.run(_verify_provider_error())
