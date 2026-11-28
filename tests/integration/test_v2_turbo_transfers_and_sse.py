"""
Comprehensive Integration & Resilience Suite for DriveBank V2:
- Zero-staging lockstep direct streaming upload + SHA-256 mismatch rejection
- Logical fingerprint deduplication (eliminating duplicate active ZIP entries & double reservations)
- Interrupted upload session recovery + Pause / Resume / Cancel state transitions
- Real-time SSE / WebSocket event replay & strict multi-workspace event isolation
- Live Muse Activity Center, Performance Monitor & Controlled Provider Benchmark
"""
from __future__ import annotations

import hashlib
import os

from fastapi.testclient import TestClient


def _mcp_call(client: TestClient, token: str, tool_name: str, arguments: dict) -> dict:
    resp = client.post(
        "/mcp",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": tool_name, "arguments": arguments},
        },
    )
    assert resp.status_code == 200, resp.text
    res = resp.json()["result"]
    assert not res.get("isError"), res
    return res["structuredContent"]


def test_v2_duplicate_job_deduplication_pause_resume_cancel_and_reservation_cleanup(
    client: TestClient, admin_headers: dict[str, str]
):
    tb = 1024**4
    client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "v2-drive@example.com", "display_name": "V2 Drive", "limit_bytes": 5 * tb, "reserve_bytes": 0},
    )

    conn = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={
            "name": "Muse Production 01",
            "workspace_slug": "Muse-01",
            "integration_type": "universal",
            "permissions": [
                "storage:read",
                "files:list",
                "files:read",
                "files:write",
                "files:upload",
                "files:download",
                "projects:create",
                "projects:manage",
            ],
            "read_only_mode": False,
        },
    ).json()
    muse_tok = conn["scoped_credential_once"]

    proj = _mcp_call(client, muse_tok, "drivebank_create_project", {"name": "Studio Animation Lab"})
    exports_path = f"{proj['virtual_path']}/exports"

    zip_size = 582_861_331  # Exact 555.86 MiB size of Pack1_Remaining_Clips.zip!
    # 1. Submit the exact same logical file 3 times via MCP (reproducing the V1 3x duplicate bug!)
    u1 = _mcp_call(
        client,
        muse_tok,
        "drivebank_upload_file",
        {
            "folder_path": exports_path,
            "filename": "Pack1_Remaining_Clips.zip",
            "total_bytes": zip_size,
            "mime_type": "application/zip",
        },
    )
    u2 = _mcp_call(
        client,
        muse_tok,
        "drivebank_upload_file",
        {
            "folder_path": exports_path,
            "filename": "Pack1_Remaining_Clips.zip",
            "total_bytes": zip_size,
            "mime_type": "application/zip",
        },
    )
    u3 = _mcp_call(
        client,
        muse_tok,
        "drivebank_upload_file",
        {
            "folder_path": exports_path,
            "filename": "Pack1_Remaining_Clips.zip",
            "total_bytes": zip_size,
            "mime_type": "application/zip",
        },
    )

    # All 3 calls MUST resolve to the single active upload session & single storage reservation!
    assert u1["reused_existing"] is False
    assert u2["reused_existing"] is True
    assert u3["reused_existing"] is True
    assert u1["transfer_job_id"] == u2["transfer_job_id"] == u3["transfer_job_id"]

    summary = client.get("/api/v1/storage/summary", headers=admin_headers).json()
    assert summary["pending_upload_reservations_bytes"] == zip_size  # 1x 555.86 MB, NEVER 3x (1.63 GB)!

    # 2. Test Pause -> Resume -> Recover -> Cancel via MCP & REST
    job_id = u1["transfer_job_id"]
    sess_id = u1["upload_session_id"]

    paused = client.post(f"/api/v1/transfers/{job_id}/pause", headers=admin_headers).json()
    assert paused["status"] == "paused"
    assert paused["phase"] == "paused"

    resumed = client.post(f"/api/v1/transfers/{job_id}/resume", headers=admin_headers).json()
    assert resumed["status"] == "waiting_for_client"

    rec = _mcp_call(client, muse_tok, "drivebank_recover_upload_session", {"upload_session_id": sess_id})
    assert rec["upload_session_id"] == sess_id
    assert rec["provider_confirmed_bytes"] == 0

    canceled = _mcp_call(client, muse_tok, "drivebank_cancel_transfer", {"transfer_job_id": job_id})
    assert canceled["status"] == "canceled"

    # Reservation MUST be released immediately to 0!
    summary_after = client.get("/api/v1/storage/summary", headers=admin_headers).json()
    assert summary_after["pending_upload_reservations_bytes"] == 0


def test_v2_lockstep_streaming_sha256_mismatch_sse_isolation_and_diagnostics(
    client: TestClient, admin_headers: dict[str, str]
):
    tb = 1024**4
    client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "turbo@example.com", "display_name": "Turbo Pool", "limit_bytes": 5 * tb, "reserve_bytes": 0},
    )

    c_ws_a = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={
            "name": "Muse Workspace A",
            "workspace_slug": "WS-A",
            "integration_type": "universal",
            "permissions": ["storage:read", "files:list", "files:read", "files:upload", "files:download", "projects:create"],
            "read_only_mode": False,
        },
    ).json()["scoped_credential_once"]

    c_ws_b = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={
            "name": "Muse Workspace B",
            "workspace_slug": "WS-B",
            "integration_type": "universal",
            "permissions": ["storage:read", "files:list", "files:read"],
            "read_only_mode": True,
        },
    ).json()["scoped_credential_once"]

    proj_a = _mcp_call(client, c_ws_a, "drivebank_create_project", {"name": "Alpha Clip"})

    # 1. Lockstep streaming upload of 3.5 MB binary payload (multi-chunk across 1 MiB test chunks)
    data = os.urandom(int(3.5 * 1024 * 1024))
    sha = hashlib.sha256(data).hexdigest()

    up = _mcp_call(
        client,
        c_ws_a,
        "drivebank_upload_file",
        {
            "folder_path": f"{proj_a['virtual_path']}/exports",
            "filename": "alpha_master.zip",
            "total_bytes": len(data),
            "expected_sha256": sha,
        },
    )
    put_ok = client.put(
        f"/api/v1/files/upload-sessions/{up['upload_session_id']}/direct",
        headers={"X-Upload-Token": up["single_use_upload_token"]},
        content=data,
    )
    assert put_ok.status_code == 200, put_ok.text
    job_info = put_ok.json()["transfer"]
    assert job_info["status"] == "completed"
    assert job_info["provider_confirmed_bytes"] == len(data)
    assert job_info["verified_sha256"] == sha
    assert job_info["connector_name"] == "Muse Workspace A"

    # 2. Corrupted SHA-256 upload MUST fail with 422 and release reservation!
    bad_up = _mcp_call(
        client,
        c_ws_a,
        "drivebank_upload_file",
        {
            "folder_path": f"{proj_a['virtual_path']}/exports",
            "filename": "corrupted.bin",
            "total_bytes": 4096,
            "expected_sha256": "0" * 64,
        },
    )
    put_bad = client.put(
        f"/api/v1/files/upload-sessions/{bad_up['upload_session_id']}/direct",
        headers={"X-Upload-Token": bad_up["single_use_upload_token"]},
        content=b"X" * 4096,
    )
    assert put_bad.status_code == 422
    assert client.get("/api/v1/storage/summary", headers=admin_headers).json()["pending_upload_reservations_bytes"] == 0

    # 3. Verify Event Replay & Strict Multi-Workspace Isolation!
    ev_admin = client.get("/api/v1/events/recent", headers=admin_headers).json()["events"]
    ev_ws_a = client.get("/api/v1/events/recent", headers={"Authorization": f"Bearer {c_ws_a}"}).json()["events"]
    ev_ws_b = client.get("/api/v1/events/recent", headers={"Authorization": f"Bearer {c_ws_b}"}).json()["events"]

    assert any(e["event_type"] == "transfer.completed" for e in ev_admin)
    assert any(e["event_type"] == "transfer.completed" for e in ev_ws_a)
    # Workspace B MUST NEVER see Workspace A's transfers or Muse activity!
    assert len(ev_ws_b) == 0

    # Verify WebSocket stream ticket auth & initial stream.ready handshake
    ticket_res = client.post("/api/v1/events/ticket", headers=admin_headers).json()
    with client.websocket_connect(f"/api/v1/events/ws?ticket={ticket_res['stream_ticket']}") as ws:
        hello = ws.receive_json()
        assert hello["event_type"] == "stream.ready"

    # 4. Verify Live Muse Activity Center, Performance Monitor & Controlled Benchmark
    muse_act = client.get("/api/v1/activity/muse", headers=admin_headers).json()
    assert len(muse_act["connectors"]) == 2
    assert any(c["name"] == "Muse Workspace A" and c["connection_state"] == "live" for c in muse_act["connectors"])
    assert len(muse_act["recent_operations"]) >= 2

    perf = client.get("/api/v1/diagnostics/performance", headers=admin_headers).json()
    assert "bottleneck" in perf
    assert "throughput" in perf

    bench = client.post("/api/v1/diagnostics/benchmark", headers=admin_headers, json={"size_mb": 2}).json()
    assert bench["sha256_verified"] is True
    assert bench["probe_cleaned_up"] is True
    assert bench["upload_speed_bps"] > 0
    assert bench["download_speed_bps"] > 0


def test_v2_tail_offset_resume_pack2_scenario_and_webdav_range(
    client: TestClient, admin_headers: dict[str, str]
):
    """
    Reproduces the exact Pack2_All_Clips.zip 960 MB stall & tail-resume scenario:
    1. Muse streams 3.0 MiB (12 x 256 KiB aligned) of a 3,290,116-byte ZIP, then hits command timeout.
    2. DriveBank salvages & confirms all 3,145,728 bytes on the provider session and marks job `stalled`.
    3. Muse calls `drivebank_upload_file` again -> gets `reused_existing=True`, `provider_confirmed_bytes=3145728`,
       and `-C 3145728` / `?offset=3145728` tail command.
    4. Sending ONLY the remaining 144,388 tail bytes (both via explicit `?offset=` AND auto-detected `Content-Length`
       tail without query/header) completes & verifies the exact full-file SHA-256 without re-uploading from byte 0!
    """
    import base64

    tb = 1024**4
    client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "resume-pool@example.com", "display_name": "Resume Pool", "limit_bytes": 5 * tb, "reserve_bytes": 0},
    )
    muse_tok = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={
            "name": "Muse Production 01",
            "workspace_slug": "Muse-01",
            "integration_type": "universal",
            "permissions": ["storage:read", "files:list", "files:read", "files:upload", "files:download", "projects:create"],
            "read_only_mode": False,
        },
    ).json()["scoped_credential_once"]

    proj = _mcp_call(client, muse_tok, "drivebank_create_project", {"name": "Studio Animation Lab"})
    exports_path = f"{proj['virtual_path']}/exports"

    # Case A: Explicit `-C` / `Content-Range` / `?offset=` tail resume
    head_len = 3 * 1024 * 1024  # 3.0 MiB (multiple of 256 KiB alignment)
    tail_len = 144_388          # Non-aligned 141 KiB tail (mirrors 2,842,316 B tail of Pack2_All_Clips.zip)
    full_zip = os.urandom(head_len + tail_len)
    full_sha = hashlib.sha256(full_zip).hexdigest()

    u_init = _mcp_call(
        client,
        muse_tok,
        "drivebank_upload_file",
        {
            "folder_path": exports_path,
            "filename": "Pack2_All_Clips.zip",
            "total_bytes": len(full_zip),
            "mime_type": "application/zip",
            "expected_sha256": full_sha,
        },
    )
    # Simulate Muse timeout after sending first 3.0 MiB
    interrupted = client.put(
        f"/api/v1/files/upload-sessions/{u_init['upload_session_id']}/direct",
        headers={"X-Upload-Token": u_init["single_use_upload_token"]},
        content=full_zip[:head_len],
    )
    assert interrupted.status_code == 409, interrupted.text

    # Calling drivebank_upload_file again MUST reuse the session, report 3,145,728 confirmed bytes, and emit `-C 3145728`
    u_resume = _mcp_call(
        client,
        muse_tok,
        "drivebank_upload_file",
        {
            "folder_path": exports_path,
            "filename": "Pack2_All_Clips.zip",
            "total_bytes": len(full_zip),
            "mime_type": "application/zip",
            "expected_sha256": full_sha,
        },
    )
    assert u_resume["reused_existing"] is True
    assert u_resume["transfer_job_id"] == u_init["transfer_job_id"]
    assert u_resume["provider_confirmed_bytes"] == head_len
    assert u_resume["remaining_bytes"] == tail_len
    assert "--upload-buffer" not in u_resume["muse_vm_upload_command"]
    assert f"-C {head_len}" in u_resume["muse_vm_upload_command"]
    assert f"offset={head_len}" in u_resume["muse_vm_upload_command"]

    # Stale/mismatched Content-Range total size MUST return 409 Conflict (never misleading 413!)
    bad_cr = client.put(
        f"/api/v1/files/upload-sessions/{u_resume['upload_session_id']}/direct?offset={head_len}",
        headers={
            "X-Upload-Token": u_resume["single_use_upload_token"],
            "Content-Range": f"bytes {head_len}-{len(full_zip) + 15923}/{len(full_zip) + 15924}",
        },
        content=b"extra",
    )
    assert bad_cr.status_code == 409
    assert "stat -c%s" in bad_cr.json()["detail"]

    # Send ONLY the remaining 144,388 tail bytes!
    tail_done = client.put(
        f"/api/v1/files/upload-sessions/{u_resume['upload_session_id']}/direct?offset={head_len}",
        headers={
            "X-Upload-Token": u_resume["single_use_upload_token"],
            "Content-Range": f"bytes {head_len}-{len(full_zip) - 1}/{len(full_zip)}",
        },
        content=full_zip[head_len:],
    )
    assert tail_done.status_code == 200, tail_done.text
    done_body = tail_done.json()
    assert done_body["status"] == "completed"
    assert done_body["verified_sha256"] == full_sha
    assert done_body["transfer"]["progress_percent"] == 100.0
    file_id = done_body["file"]["id"]

    # Verify assembled file content byte-for-byte on download!
    dl_resp = client.get(f"/api/v1/files/{file_id}/download", headers=admin_headers)
    assert dl_resp.status_code == 200
    assert hashlib.sha256(dl_resp.content).hexdigest() == full_sha

    # Case B: Auto-detected Content-Length tail stream WITHOUT `?offset=` or `Content-Range`!
    raw2 = os.urandom(head_len + 77_777)
    sha2 = hashlib.sha256(raw2).hexdigest()
    u2 = _mcp_call(
        client,
        muse_tok,
        "drivebank_upload_file",
        {
            "folder_path": exports_path,
            "filename": "Pack3_AutoTail.zip",
            "total_bytes": len(raw2),
            "expected_sha256": sha2,
        },
    )
    r_int2 = client.put(
        f"/api/v1/files/upload-sessions/{u2['upload_session_id']}/direct",
        headers={"X-Upload-Token": u2["single_use_upload_token"]},
        content=raw2[:head_len],
    )
    assert r_int2.status_code == 409
    u2_res = _mcp_call(
        client,
        muse_tok,
        "drivebank_upload_file",
        {
            "folder_path": exports_path,
            "filename": "Pack3_AutoTail.zip",
            "total_bytes": len(raw2),
            "expected_sha256": sha2,
        },
    )
    # Client sends ONLY the 77,777 tail bytes to `/direct` without offset param!
    r_done2 = client.put(
        f"/api/v1/files/upload-sessions/{u2_res['upload_session_id']}/direct",
        headers={"X-Upload-Token": u2_res["single_use_upload_token"]},
        content=raw2[head_len:],
    )
    assert r_done2.status_code == 200, r_done2.text
    assert r_done2.json()["verified_sha256"] == sha2

    # Case C: Verify WebDAV HTTP Range (`206 Partial Content`) for Windows Explorer Z:\ thumbnail reads
    from urllib.parse import quote

    basic = base64.b64encode(f"muse:{muse_tok}".encode()).decode()
    rel_sub = exports_path.removeprefix("/DriveBank/")
    dav_url = f"/webdav/{quote(rel_sub, safe='/')}/Pack2_All_Clips.zip"
    dav_range = client.get(
        dav_url,
        headers={"Authorization": f"Basic {basic}", "Range": "bytes=100-499"},
    )
    assert dav_range.status_code == 206, dav_range.text
    assert dav_range.content == full_zip[100:500]
    assert dav_range.headers["Content-Range"] == f"bytes 100-499/{len(full_zip)}"
    # Missing parent path on WebDAV should cleanly return 404 (never 500)
    dav_404 = client.get(
        "/webdav/NonExistentDir/desktop.ini",
        headers={"Authorization": f"Basic {basic}"},
    )
    assert dav_404.status_code == 404


def test_v2_clean_folders_permanent_delete_cross_drive_access_and_clear_history(
    client: TestClient, admin_headers: dict[str, str]
):
    import base64

    tb = 1024**4
    acct = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "shared-drive@example.com", "display_name": "Shared Drive", "limit_bytes": 5 * tb, "reserve_bytes": 0},
    ).json()

    # 1. Verify root /DriveBank ONLY has All Drives & Projects — ZERO junk empty folders!
    root_list = client.get("/api/v1/files/list?path=/DriveBank", headers=admin_headers).json()
    root_names = {f["name"] for f in root_list["folders"]}
    assert root_names == {"All Drives", "Projects"}, root_names

    # 2. Verify new Muse project creates ONLY the project root — ZERO auto-created empty subfolders!
    c1 = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={
            "name": "Muse One",
            "workspace_slug": "Muse-One",
            "integration_type": "universal",
            "permissions": ["storage:read", "files:list", "files:read", "files:write", "files:upload", "files:download", "files:trash", "projects:create"],
            "read_only_mode": False,
        },
    ).json()
    tok1 = c1["scoped_credential_once"]
    proj1 = _mcp_call(client, tok1, "drivebank_create_project", {"name": "CleanProject"})
    proj1_list = _mcp_call(client, tok1, "drivebank_list_files", {"path": proj1["virtual_path"]})
    assert proj1_list["folders"] == []  # No unsolicited empty folders!

    # Write a file into Muse-One's project (creates folder on demand)
    f_one = _mcp_call(
        client,
        tok1,
        "drivebank_write_text",
        {"folder_path": f"{proj1['virtual_path']}/renders", "filename": "final_cut.txt", "content": "MUSE-ONE-ASSET"},
    )

    # Also create an indexed-like folder & file inside /DriveBank/All Drives/Shared Drive
    all_drv_folder = client.post(
        "/api/v1/files/folders",
        headers=admin_headers,
        json={"parent_path": "/DriveBank/All Drives", "name": "Shared Drive"},
    ).json()
    drv_file = client.post(
        "/api/v1/files/text",
        headers=admin_headers,
        json={"folder_path": all_drv_folder["virtual_path"], "filename": "stock_broll.txt", "content": "DRIVE-ASSET"},
    ).json()

    # 3. Permanent deletion of empty folders via REST AND WebDAV (never comes back!)
    junk_rest = client.post(
        "/api/v1/files/folders",
        headers=admin_headers,
        json={"parent_path": "/DriveBank", "name": "TempEmptyRest"},
    ).json()
    del_rest = client.delete(f"/api/v1/files/folders/{junk_rest['id']}", headers=admin_headers)
    assert del_rest.status_code == 200 and del_rest.json()["permanent"] is True

    basic1 = base64.b64encode(f"muse:{tok1}".encode()).decode()
    mk_dav = client.request(
        "MKCOL",
        f"/webdav/Projects/Muse-One/CleanProject/EmptyDavDir",
        headers={"Authorization": f"Basic {basic1}"},
    )
    assert mk_dav.status_code == 201
    del_dav = client.request(
        "DELETE",
        f"/webdav/Projects/Muse-One/CleanProject/EmptyDavDir",
        headers={"Authorization": f"Basic {basic1}"},
    )
    assert del_dav.status_code == 204
    after_dav = _mcp_call(client, tok1, "drivebank_list_files", {"path": proj1["virtual_path"]})
    assert "EmptyDavDir" not in {f["name"] for f in after_dav["folders"]}

    # 4. Cross-Drive & Cross-Workspace Access live toggle for a second Muse connector (`Muse-Two`)
    c2_res = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={
            "name": "Muse Two",
            "workspace_slug": "Muse-Two",
            "integration_type": "universal",
            "permissions": ["storage:read", "files:list", "files:read", "files:download"],
            "read_only_mode": False,
        },
    ).json()
    c2_id = c2_res["connector"]["id"]
    tok2 = c2_res["scoped_credential_once"]
    hdr2 = {"Authorization": f"Bearer {tok2}"}

    # By default (isolated): Muse-Two CANNOT access All Drives or Muse-One!
    assert client.get("/api/v1/files/list?path=/DriveBank/All%20Drives", headers=hdr2).status_code == 403
    assert client.get(f"/api/v1/files/{f_one['id']}/text", headers=hdr2).status_code == 403

    # Admin enables `allow_all_drives` & `allow_cross_workspace` via live PATCH (same token!)
    patched = client.patch(
        f"/api/v1/connectors/{c2_id}",
        headers=admin_headers,
        json={"allow_all_drives": True, "allow_cross_workspace": True},
    )
    assert patched.status_code == 200
    assert patched.json()["allow_all_drives"] is True
    assert patched.json()["allow_cross_workspace"] is True

    # Now Muse-Two CAN list All Drives, read Drive files, AND read Muse-One's files!
    assert client.get("/api/v1/files/list?path=/DriveBank/All%20Drives", headers=hdr2).status_code == 200
    assert _mcp_call(client, tok2, "drivebank_read_text", {"file_id": drv_file["id"]})["content"] == "DRIVE-ASSET"
    assert _mcp_call(client, tok2, "drivebank_read_text", {"file_id": f_one["id"]})["content"] == "MUSE-ONE-ASSET"
    srch = _mcp_call(client, tok2, "drivebank_search_files", {"query": "final_cut"})
    assert srch["count"] == 1

    # 5. Clear Transfer History & Clear Muse Activity History
    assert len(client.get("/api/v1/transfers", headers=admin_headers).json()) >= 2
    clr_tx = client.delete("/api/v1/transfers/history?include_stalled=true", headers=admin_headers)
    assert clr_tx.status_code == 200
    assert clr_tx.json()["cleared_count"] >= 2
    assert len(client.get("/api/v1/transfers", headers=admin_headers).json()) == 0

    clr_act = client.delete("/api/v1/activity/muse", headers=admin_headers)
    assert clr_act.status_code == 200
    assert clr_act.json()["cleared_operations"] >= 1
    assert client.get("/api/v1/activity/muse", headers=admin_headers).json()["recent_operations"] == []
