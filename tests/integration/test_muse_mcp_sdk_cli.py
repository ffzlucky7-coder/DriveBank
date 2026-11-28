from __future__ import annotations

import hashlib
from pathlib import Path

from fastapi.testclient import TestClient
from typer.testing import CliRunner

from drivebank_cli.main import app as cli_app
from drivebank_sdk import DriveBankClient


def _mcp_call(client: TestClient, token: str, tool_name: str, arguments: dict):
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
    body = resp.json()["result"]
    assert not body.get("isError"), f"MCP {tool_name} error: {body}"
    return body


def test_muse_mcp_all_19_tools_and_ephemeral_vm_project_continuation(
    client: TestClient, admin_headers: dict[str, str], tmp_path: Path
):
    client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "pool01@example.com", "display_name": "Pool 01", "limit_bytes": 5 * 1024**4, "reserve_bytes": 0},
    )

    # Admin provisions two Muse connectors in the same authorized workspace (simulating ephemeral VM replacement)
    c1 = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={
            "name": "Muse Production Instance A",
            "workspace_slug": "Muse-01",
            "integration_type": "universal",
            "permissions": [
                "storage:read", "files:list", "files:read", "files:write",
                "files:upload", "files:download", "files:rename", "files:move",
                "files:copy", "files:trash", "files:restore", "projects:create", "projects:manage",
            ],
            "read_only_mode": False,
        },
    ).json()
    tok_a = c1["scoped_credential_once"]

    c2 = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={
            "name": "Muse Production Instance B (Continuation)",
            "workspace_slug": "Muse-01",
            "integration_type": "universal",
            "permissions": ["storage:read", "files:list", "files:read", "files:download"],
            "read_only_mode": True,
        },
    ).json()
    tok_b = c2["scoped_credential_once"]

    # Verify MCP initialize & tools/list exposes all 30 tools
    init_res = client.post(
        "/mcp",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {}},
    ).json()
    assert init_res["result"]["serverInfo"]["name"] == "drivebank-ultimate-mcp"

    tools_list = client.post(
        "/mcp",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
    ).json()["result"]["tools"]
    assert len(tools_list) == 30

    # Exercise all 19 MCP tools end-to-end
    assert _mcp_call(client, tok_a, "drivebank_health", {})["structuredContent"]["status"] == "healthy"
    assert _mcp_call(client, tok_a, "drivebank_get_storage_summary", {})["structuredContent"]["connected_accounts_count"] == 1

    proj = _mcp_call(client, tok_a, "drivebank_create_project", {"name": "Remotion-Episode-01"})["structuredContent"]
    proj_path = proj["virtual_path"]
    proj_id = proj["project_id"]

    sub = _mcp_call(client, tok_a, "drivebank_create_folder", {"parent_path": f"{proj_path}/source", "name": "scenes"})["structuredContent"]
    assert sub["name"] == "scenes"

    txt_vf = _mcp_call(
        client,
        tok_a,
        "drivebank_write_text",
        {"folder_path": f"{proj_path}/source/scenes", "filename": "Root.tsx", "content": "export const Scene = () => null;"},
    )["structuredContent"]
    read_back = _mcp_call(client, tok_a, "drivebank_read_text", {"file_id": txt_vf["id"]})["structuredContent"]
    assert "export const Scene" in read_back["content"]

    # Binary render upload via signed single-use ticket (Muse VM curl workflow — zero base64 MCP bloat!)
    mp4_bytes = b"\x00\x00\x00\x18ftypmp42" + b"X" * 200_000
    mp4_sha = hashlib.sha256(mp4_bytes).hexdigest()
    up_ticket = _mcp_call(
        client,
        tok_a,
        "drivebank_upload_file",
        {
            "folder_path": f"{proj_path}/renders",
            "filename": "episode01_render.mp4",
            "total_bytes": len(mp4_bytes),
            "mime_type": "video/mp4",
            "expected_sha256": mp4_sha,
        },
    )["structuredContent"]

    put_res = client.put(
        f"/api/v1/files/upload-sessions/{up_ticket['upload_session_id']}/direct",
        headers={"X-Upload-Token": up_ticket["single_use_upload_token"]},
        content=mp4_bytes,
    )
    assert put_res.status_code == 200
    render_vf = put_res.json()["file"]

    xfer_st = _mcp_call(
        client, tok_a, "drivebank_get_transfer_status", {"transfer_job_id": up_ticket["transfer_job_id"]}
    )["structuredContent"]
    assert xfer_st["verification_status"] == "verified"

    assert _mcp_call(client, tok_a, "drivebank_get_file_info", {"file_id": render_vf["id"]})["structuredContent"]["sha256_checksum"] == mp4_sha
    assert len(_mcp_call(client, tok_a, "drivebank_list_files", {"path": f"{proj_path}/renders"})["structuredContent"]["files"]) == 1
    assert _mcp_call(client, tok_a, "drivebank_search_files", {"query": "episode01"})["structuredContent"]["count"] == 1

    # Rename, copy, move, trash, restore on scratch text file
    copied = _mcp_call(client, tok_a, "drivebank_copy_file", {"file_id": txt_vf["id"], "new_name": "Backup.tsx"})["structuredContent"]
    renamed = _mcp_call(client, tok_a, "drivebank_rename_file", {"file_id": copied["id"], "new_name": "Renamed.tsx"})["structuredContent"]
    assert renamed["name"] == "Renamed.tsx"
    moved = _mcp_call(client, tok_a, "drivebank_move_file", {"file_id": copied["id"], "destination_path": f"{proj_path}/checkpoints"})["structuredContent"]
    assert "/checkpoints/" in moved["virtual_path"]
    assert _mcp_call(client, tok_a, "drivebank_trash_file", {"file_id": copied["id"]})["structuredContent"]["trashed"] is True
    assert _mcp_call(client, tok_a, "drivebank_restore_file", {"file_id": copied["id"]})["structuredContent"]["restored"] is True

    # Save verified project manifest before ephemeral Muse VM A terminates
    saved_m = _mcp_call(client, tok_a, "drivebank_save_project_manifest", {"project_id": proj_id})["structuredContent"]
    assert saved_m["version"] == 1

    # Second Muse instance B continues project from manifest and downloads verified MP4 via ticket!
    loaded_m = _mcp_call(client, tok_b, "drivebank_get_project_manifest", {"project_id": proj_id})["structuredContent"]
    assert len(loaded_m["files"]) >= 2
    dl_ticket = _mcp_call(client, tok_b, "drivebank_download_file", {"file_id": render_vf["id"]})["structuredContent"]
    dl_path_and_qs = dl_ticket["download_url"].split("http://127.0.0.1:8000")[1]
    dl_resp = client.get(dl_path_and_qs)
    assert dl_resp.status_code == 200
    assert hashlib.sha256(dl_resp.content).hexdigest() == mp4_sha

    # Test Python SDK + CLI commands against the in-process ASGI client!
    sdk = DriveBankClient(base_url="http://testserver", token=tok_a, http_client=client)
    local_sample = tmp_path / "checkpoint.json"
    local_sample.write_text('{"frame": 1200}', encoding="utf-8")
    up_sdk = sdk.upload_file(local_sample, folder_path=f"{proj_path}/checkpoints")
    dl_out = tmp_path / "downloaded_checkpoint.json"
    sdk.download_file(up_sdk["file"]["id"], dl_out)
    assert dl_out.read_text(encoding="utf-8") == '{"frame": 1200}'
    sdk.close()

    # Verify CLI --help lists all 13 required commands
    runner = CliRunner()
    help_res = runner.invoke(cli_app, ["--help"])
    assert help_res.exit_code == 0
    for cmd_name in [
        "login", "status", "ls", "search", "mkdir", "upload",
        "download", "sync", "trash", "restore", "transfers", "projects", "doctor",
    ]:
        assert cmd_name in help_res.stdout
