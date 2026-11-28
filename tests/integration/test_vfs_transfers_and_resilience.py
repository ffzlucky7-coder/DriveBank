from __future__ import annotations

import hashlib
import os
import time
import tracemalloc

from fastapi.testclient import TestClient


def test_complete_vfs_resumable_large_transfer_webdav_and_failover(
    client: TestClient, admin_headers: dict[str, str]
):
    tb = 1024**4
    acct_a = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "acct-a@example.com", "display_name": "Drive A", "limit_bytes": 5 * tb, "reserve_bytes": 0},
    ).json()
    acct_b = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "acct-b@example.com", "display_name": "Drive B", "limit_bytes": 5 * tb, "reserve_bytes": 0},
    ).json()

    # Create replicated Muse project so uploaded assets automatically replicate to secondary account
    proj = client.post(
        "/api/v1/projects",
        headers=admin_headers,
        json={
            "name": "GTA-VI-Trailer-4K",
            "workspace_slug": "Muse-Video",
            "preferred_account_id": acct_a["id"],
            "replication_enabled": True,
        },
    ).json()

    # Stream a 12 MB binary payload across 12 x 1 MB resumable chunks while tracking peak heap memory!
    payload = os.urandom(12 * 1024 * 1024)
    expected_sha = hashlib.sha256(payload).hexdigest()

    tracemalloc.start()
    t0 = time.perf_counter()
    sess = client.post(
        "/api/v1/files/upload-sessions",
        headers=admin_headers,
        json={
            "folder_path": f"{proj['virtual_path']}/renders",
            "filename": "final_4k_master.mp4",
            "total_bytes": len(payload),
            "mime_type": "video/mp4",
            "expected_sha256": expected_sha,
        },
    ).json()

    sid = sess["upload_session_id"]
    chunk_sz = sess["chunk_size_bytes"]
    offset = 0
    # Upload first half, simulate interrupted session query, then resume from exact server offset!
    half = len(payload) // 2
    while offset < half:
        part = payload[offset : offset + chunk_sz]
        r = client.put(
            f"/api/v1/files/upload-sessions/{sid}/chunks?offset={offset}",
            headers={**admin_headers, "Content-Type": "application/octet-stream"},
            content=part,
        )
        assert r.status_code == 200
        offset = r.json()["received_bytes"]

    recovered = client.get(f"/api/v1/files/upload-sessions/{sid}", headers=admin_headers).json()
    assert recovered["received_bytes"] == offset

    while offset < len(payload):
        part = payload[offset : offset + chunk_sz]
        r = client.put(
            f"/api/v1/files/upload-sessions/{sid}/chunks?offset={offset}",
            headers={**admin_headers, "Content-Type": "application/octet-stream"},
            content=part,
        )
        assert r.status_code == 200
        offset = r.json()["received_bytes"]

    fin = client.post(f"/api/v1/files/upload-sessions/{sid}/finalize", headers=admin_headers)
    elapsed = time.perf_counter() - t0
    _cur, peak_mem = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    assert fin.status_code == 200, fin.text
    vf = fin.json()["file"]
    assert fin.json()["verified_sha256"] == expected_sha
    assert vf["replica_count"] == 1
    assert elapsed > 0

    # Test HTTP Range Request (206 Partial Content) for 4K video scrubbing
    range_resp = client.get(
        f"/api/v1/files/{vf['id']}/download",
        headers={**admin_headers, "Range": "bytes=100-499"},
    )
    assert range_resp.status_code == 206
    assert len(range_resp.content) == 400
    assert range_resp.content == payload[100:500]

    # Simulate primary Account A failure -> secondary Account B replica serves download seamlessly!
    client.patch(
        f"/api/v1/google-accounts/{acct_a['id']}",
        headers=admin_headers,
        json={"is_enabled": False},
    )
    failover_dl = client.get(f"/api/v1/files/{vf['id']}/download", headers=admin_headers)
    assert failover_dl.status_code == 200
    assert hashlib.sha256(failover_dl.content).hexdigest() == expected_sha

    # Re-enable Account A and test cross-account transfer on a non-replicated file
    client.patch(
        f"/api/v1/google-accounts/{acct_a['id']}",
        headers=admin_headers,
        json={"is_enabled": True},
    )
    note = client.post(
        "/api/v1/files/text",
        headers=admin_headers,
        json={"folder_path": "/DriveBank/Exports", "filename": "script.txt", "content": "Scene 01"},
    ).json()
    src_acct = note["google_account_id"]
    dst_acct = acct_b["id"] if src_acct == acct_a["id"] else acct_a["id"]
    xfer = client.post(
        f"/api/v1/files/{note['id']}/cross-account-transfer",
        headers=admin_headers,
        json={"target_account_id": dst_acct, "delete_source_after_verify": True},
    )
    assert xfer.status_code == 200
    assert xfer.json()["verification_status"] == "verified"

    # Test trash-first Recycle Bin & Restore
    tr = client.post(f"/api/v1/files/{note['id']}/trash", headers=admin_headers)
    assert tr.status_code == 200
    trash_list = client.get("/api/v1/files/trash/list", headers=admin_headers).json()
    assert any(t["virtual_file_id"] == note["id"] for t in trash_list)

    rest = client.post(f"/api/v1/files/{note['id']}/restore", headers=admin_headers)
    assert rest.status_code == 200

    # Test RFC 4918 WebDAV OPTIONS, PROPFIND, PUT, GET, DELETE (trash-first)
    opt = client.request("OPTIONS", "/webdav", headers=admin_headers)
    assert opt.status_code == 200
    assert "PROPFIND" in opt.headers.get("Allow", "")

    prop = client.request("PROPFIND", "/webdav", headers={**admin_headers, "Depth": "1"})
    assert prop.status_code == 207
    assert "All Drives" in prop.text

    put_dav = client.put("/webdav/Exports/webdav_test.txt", headers=admin_headers, content=b"Hello WebDAV Z:")
    assert put_dav.status_code == 201
    get_dav = client.get("/webdav/Exports/webdav_test.txt", headers=admin_headers)
    assert get_dav.status_code == 200
    assert get_dav.content == b"Hello WebDAV Z:"
    del_dav = client.delete("/webdav/Exports/webdav_test.txt", headers=admin_headers)
    assert del_dav.status_code == 204
