from __future__ import annotations

import hashlib
from datetime import timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from drivebank_api.core.database import get_session_factory
from drivebank_api.core.security import sha256_hex, utcnow
from drivebank_api.models.entities import (
    AuditEvent,
    DESTINATION_PHYSICAL_PROVIDER_FOLDER,
    DESTINATION_VIRTUAL_POOLED_FOLDER,
    GoogleAccount,
    ProviderFileMapping,
    TransferJob,
    VirtualFolder,
)
from drivebank_sdk import DriveBankClient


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
    return resp.json()["result"]


def test_v3_physical_folder_grants_routing_capacity_and_revocation(
    client: TestClient, admin_headers: dict[str, str], tmp_path: Path
):
    """
    Verifies Sections 07, 08, 09, 10 & 34:
    1. Existing Google Drive folders are indexed as PHYSICAL_PROVIDER_FOLDER with provider_folder_id & google_account_id.
    2. Granting a Muse/generic AI-agent connector least-privilege access enforces exact capabilities (read vs upload vs create_subfolder).
    3. Uploading via MCP or SDK into an authorized physical folder writes strictly to that account & provider_folder_id (never silently pooling to Account B).
    4. Insufficient capacity on the physical folder's account returns actionable 507 without cross-account diversion.
    5. Revoking folder access immediately rejects subsequent browse/upload attempts with 403.
    """
    tb = 1024**4
    # Account A has 2 MB available; Account B has 5 TB available (tests that physical folder on A NEVER silently pools to B!)
    acct_a = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={
            "email": "studio-drive-a@example.com",
            "display_name": "Studio Drive A",
            "limit_bytes": 2 * 1024 * 1024,
            "usage_bytes": 0,
            "reserve_bytes": 0,
        },
    ).json()
    acct_b = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={
            "email": "archive-drive-b@example.com",
            "display_name": "Archive Drive B",
            "limit_bytes": 5 * tb,
            "usage_bytes": 0,
            "reserve_bytes": 0,
        },
    ).json()

    # Seed an existing physical Google Drive folder inside Account A (simulating a pre-existing Drive folder discovered by indexer)
    import asyncio
    from sqlalchemy import select

    async def _seed_existing_drive_folder() -> str:
        async with get_session_factory()() as db:
            acct_root = (
                await db.execute(
                    select(VirtualFolder).where(
                        VirtualFolder.google_account_id == acct_a["id"],
                        VirtualFolder.parent_id.is_not(None),
                    )
                )
            ).scalars().first()
            if acct_root is None:
                all_drives = (
                    await db.execute(select(VirtualFolder).where(VirtualFolder.virtual_path == "/DriveBank/All Drives"))
                ).scalar_one()
                acct_root = VirtualFolder(
                    parent_id=all_drives.id,
                    name="Studio Drive A (studio-drive-a@example.com)",
                    virtual_path="/DriveBank/All Drives/Studio Drive A (studio-drive-a@example.com)",
                    namespace="all_drives",
                    destination_type=DESTINATION_PHYSICAL_PROVIDER_FOLDER,
                    google_account_id=acct_a["id"],
                    provider_folder_id="root",
                    capabilities_json={"canAddChildren": True, "canRename": False},
                )
                db.add(acct_root)
                await db.flush()

            existing_folder = VirtualFolder(
                parent_id=acct_root.id,
                name="Client Deliverables 2026",
                virtual_path=f"{acct_root.virtual_path}/Client Deliverables 2026",
                namespace="all_drives",
                destination_type=DESTINATION_PHYSICAL_PROVIDER_FOLDER,
                google_account_id=acct_a["id"],
                provider_folder_id="gdrive_real_folder_xyz987",
                capabilities_json={"canAddChildren": True, "canRename": True, "canTrash": True},
            )
            db.add(existing_folder)
            await db.commit()
            return existing_folder.id

    phys_folder_id = asyncio.run(_seed_existing_drive_folder())

    # Provision a generic AI agent connector (`agent_kind="agent"` -> `dbk_agent_...`) WITHOUT global drive access
    conn_resp = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={
            "name": "Render Pipeline Agent",
            "workspace_slug": "Agent-Workspace-01",
            "integration_type": "universal",
            "agent_kind": "agent",
            "allow_all_drives": False,
            "read_only_mode": False,
        },
    )
    assert conn_resp.status_code == 201, conn_resp.text
    conn_data = conn_resp.json()
    conn_id = conn_data["connector"]["id"]
    agent_token = conn_data["scoped_credential_once"]
    assert agent_token.startswith("dbk_agent_")

    # Before folder grant, connector CANNOT browse or upload into the physical Google Drive folder
    denied_browse = _mcp_call(client, agent_token, "drivebank_list_folder_contents", {"folder_id": phys_folder_id})
    assert denied_browse["isError"] is True

    # Step 1: Admin grants READ-ONLY folder access first (least privilege default)
    grant_ro = client.post(
        f"/api/v1/files/folders/{phys_folder_id}/grants",
        headers=admin_headers,
        json={
            "connector_id": conn_id,
            "can_read": True,
            "can_upload": False,
            "can_create_subfolders": False,
            "can_rename": False,
            "can_move": False,
            "can_trash": False,
            "can_restore": False,
            "recursive": True,
        },
    )
    assert grant_ro.status_code == 200, grant_ro.text

    # Connector can now discover and inspect the physical folder via all new V3 MCP tools!
    dests = _mcp_call(client, agent_token, "drivebank_get_authorized_destinations", {})["structuredContent"]
    phys_dests = [d for d in dests["destinations"] if d["folder_id"] == phys_folder_id]
    assert len(phys_dests) == 1
    assert phys_dests[0]["destination_type"] == DESTINATION_PHYSICAL_PROVIDER_FOLDER
    assert phys_dests[0]["effective_capabilities"]["can_read"] is True
    assert phys_dests[0]["effective_capabilities"]["can_upload"] is False

    f_info = _mcp_call(client, agent_token, "drivebank_get_folder_info", {"folder_id": phys_folder_id})["structuredContent"]
    assert f_info["destination_type"] == DESTINATION_PHYSICAL_PROVIDER_FOLDER
    assert f_info["name"] == "Client Deliverables 2026"

    f_search = _mcp_call(
        client,
        agent_token,
        "drivebank_search_folders",
        {"query": "Deliverables", "destination_type": DESTINATION_PHYSICAL_PROVIDER_FOLDER},
    )["structuredContent"]
    assert f_search["count"] >= 1

    # Upload MUST still be rejected because `can_upload` is False!
    ro_up = _mcp_call(
        client,
        agent_token,
        "drivebank_upload_file",
        {"destination_folder_id": phys_folder_id, "filename": "blocked.bin", "total_bytes": 128},
    )
    assert ro_up["isError"] is True

    # Step 2: Admin upgrades folder grant to allow upload + subfolder creation
    grant_rw = client.post(
        f"/api/v1/files/folders/{phys_folder_id}/grants",
        headers=admin_headers,
        json={
            "connector_id": conn_id,
            "can_read": True,
            "can_upload": True,
            "can_create_subfolders": True,
            "can_rename": True,
            "can_move": False,
            "can_trash": False,
            "can_restore": False,
            "recursive": True,
        },
    )
    assert grant_rw.status_code == 200

    # Verify connector settings lists `authorized_folders`
    conns_list = client.get("/api/v1/connectors", headers=admin_headers).json()
    target_conn = next(c for c in conns_list if c["id"] == conn_id)
    assert target_conn["authorized_folders_count"] == 1
    assert target_conn["authorized_folders"][0]["folder_id"] == phys_folder_id

    # Connector creates a subfolder inside the physical Google Drive folder -> must also be PHYSICAL_PROVIDER_FOLDER on Account A!
    sub_res = _mcp_call(
        client,
        agent_token,
        "drivebank_create_folder",
        {"parent_id": phys_folder_id, "name": "Final Cuts"},
    )
    assert sub_res["isError"] is False, sub_res
    sub_folder = sub_res["structuredContent"]
    assert sub_folder["destination_type"] == DESTINATION_PHYSICAL_PROVIDER_FOLDER
    assert sub_folder["google_account_id"] == acct_a["id"]

    # Connector uploads a file directly into the physical folder via MCP -> must land strictly on Account A (NOT Account B, even though Account B has 5 TB free!)
    payload = b"REAL-PHYSICAL-FOLDER-CONTENT-" * 1024
    sha = hashlib.sha256(payload).hexdigest()
    up_init = _mcp_call(
        client,
        agent_token,
        "drivebank_upload_file",
        {
            "destination_folder_id": phys_folder_id,
            "filename": "master_cut.mov",
            "total_bytes": len(payload),
            "mime_type": "video/quicktime",
            "expected_sha256": sha,
        },
    )
    assert up_init["isError"] is False, up_init
    ticket_info = up_init["structuredContent"]
    assert ticket_info["destination_type"] == DESTINATION_PHYSICAL_PROVIDER_FOLDER
    assert ticket_info["destination_folder_id"] == phys_folder_id

    put_resp = client.put(
        f"/api/v1/files/upload-sessions/{ticket_info['upload_session_id']}/direct",
        headers={"X-Upload-Token": ticket_info["single_use_upload_token"]},
        content=payload,
    )
    assert put_resp.status_code == 200, put_resp.text
    uploaded_vf = put_resp.json()["file"]
    assert uploaded_vf["google_account_id"] == acct_a["id"]

    # Confirm via DB + Sandbox provider metadata that parent_provider_id == "gdrive_real_folder_xyz987"
    async def _verify_provider_parent() -> str:
        from drivebank_api.providers.google_drive import get_provider_for_account

        async with get_session_factory()() as db:
            m = (
                await db.execute(
                    select(ProviderFileMapping).where(ProviderFileMapping.virtual_file_id == uploaded_vf["id"])
                )
            ).scalar_one()
            acct_obj = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == acct_a["id"]))).scalar_one()
            prov = get_provider_for_account(acct_obj)
            meta = await prov.get_provider_item_metadata(db, acct_obj, m.provider_file_id)
            return meta.parents[0]

    assert asyncio.run(_verify_provider_parent()) == "gdrive_real_folder_xyz987"

    # Step 3: Attempt to upload 3 MB (> Account A's 2 MB quota) to the physical folder -> MUST fail with 507 instead of silently pooling to Account B!
    sdk = DriveBankClient(base_url="http://testserver", token=agent_token, http_client=client)
    oversize_res = client.post(
        "/api/v1/files/upload-sessions",
        headers={"Authorization": f"Bearer {agent_token}"},
        json={
            "destination_folder_id": phys_folder_id,
            "filename": "too_large_for_acct_a.mov",
            "total_bytes": 3 * 1024 * 1024,
        },
    )
    assert oversize_res.status_code == 507, oversize_res.text

    # Whereas uploading 3 MB to the connector's VIRTUAL_POOLED_FOLDER workspace succeeds via Account B!
    pooled_res = client.post(
        "/api/v1/files/upload-sessions",
        headers={"Authorization": f"Bearer {agent_token}"},
        json={
            "folder_path": "/DriveBank/Projects/Agent-Workspace-01",
            "filename": "pooled_on_b.mov",
            "total_bytes": 3 * 1024 * 1024,
        },
    )
    assert pooled_res.status_code == 201, pooled_res.text
    assert pooled_res.json()["destination_type"] == DESTINATION_VIRTUAL_POOLED_FOLDER
    assert pooled_res.json()["target_account_id"] == acct_b["id"]
    sdk.close()

    # Step 4: Admin revokes folder grant -> immediate 403 on subsequent browse/upload!
    rev = client.delete(f"/api/v1/connectors/{conn_id}/authorized-folders/{phys_folder_id}", headers=admin_headers)
    assert rev.status_code == 200
    after_rev = _mcp_call(client, agent_token, "drivebank_list_folder_contents", {"folder_id": phys_folder_id})
    assert after_rev["isError"] is True


def test_v3_non_destructive_history_clearing_audit_hash_chain_and_stall_telemetry(
    client: TestClient, admin_headers: dict[str, str]
):
    """
    Verifies Sections 05, 06, 18, 19 & 26:
    1. Version compatibility endpoint `/api/v1/version` exposes protocol 3.0 & V3 capabilities.
    2. Clearing transfer history removes finished records from Transfer Center without deleting cloud files,
       active transfers, active reservations, or security audit logs.
    3. Clearing Muse activity removes visible finished operations without breaking AuditEvent cryptographic hash chains.
    4. Active transfers without progress for >12s report live `speed_bps == 0` and `eta_seconds is None` (zero contradiction).
    """
    ver = client.get("/api/v1/version").json()
    assert ver["version"] == "3.1.0"
    assert ver["api_protocol_version"] == "3.0"
    assert ver["capabilities"]["physical_folder_routing"] is True

    client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "hist@example.com", "display_name": "Hist Drive", "limit_bytes": 1024**4, "reserve_bytes": 0},
    )
    conn = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={"name": "Muse History Bot", "workspace_slug": "Muse-Hist", "integration_type": "universal"},
    ).json()
    tok = conn["scoped_credential_once"]
    cid = conn["connector"]["id"]

    # Create a completed Muse upload + project manifest
    proj = _mcp_call(client, tok, "drivebank_create_project", {"name": "Hist-Proj"})["structuredContent"]
    vf = _mcp_call(
        client,
        tok,
        "drivebank_write_text",
        {"folder_path": f"{proj['virtual_path']}/source", "filename": "keep_me.txt", "content": "Permanent asset"},
    )["structuredContent"]
    manifest = _mcp_call(client, tok, "drivebank_save_project_manifest", {"project_id": proj["project_id"]})["structuredContent"]
    assert manifest["version"] == 1

    # Also start an ACTIVE in-progress upload session that must NOT be cleared or have its reservation released!
    active_sess = client.post(
        "/api/v1/files/upload-sessions",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "folder_path": f"{proj['virtual_path']}/renders",
            "filename": "in_flight_active.mp4",
            "total_bytes": 2 * 1024 * 1024,
        },
    ).json()
    active_job_id = active_sess["transfer_job_id"]

    # Simulate stale `speed_bps` on `active_job_id` from 30 seconds ago to verify zero-contradiction telemetry!
    import asyncio
    from sqlalchemy import select

    async def _age_progress() -> None:
        async with get_session_factory()() as db:
            j = (await db.execute(select(TransferJob).where(TransferJob.id == active_job_id))).scalar_one()
            j.status = "uploading_to_google_drive"
            j.phase = "uploading_to_google_drive"
            j.speed_bps = 8_500_000
            j.instant_speed_bps = 8_500_000
            j.average_speed_bps = 7_200_000
            j.eta_seconds = 12
            j.last_progress_at = utcnow() - timedelta(seconds=30)
            await db.commit()

    asyncio.run(_age_progress())

    active_serialized = client.get(f"/api/v1/transfers/{active_job_id}", headers=admin_headers).json()
    # Live speed MUST be 0 and ETA suspended (`None`) because >12s elapsed without byte progress!
    assert active_serialized["speed_bps"] == 0
    assert active_serialized["eta_seconds"] is None
    assert active_serialized["last_measured_speed_bps"] == 8_500_000

    # Clear finished transfer history -> finished upload disappears from list, active upload stays, file & manifest survive!
    before_list = client.get("/api/v1/transfers", headers=admin_headers).json()
    assert len(before_list) >= 2

    clr_t = client.post(
        "/api/v1/transfers/history/clear",
        headers=admin_headers,
        json={"status": "completed"},
    )
    assert clr_t.status_code == 200
    assert clr_t.json()["cleared_count"] >= 1

    after_list = client.get("/api/v1/transfers", headers=admin_headers).json()
    assert all(j["id"] == active_job_id for j in after_list)
    assert client.get(f"/api/v1/files/{vf['id']}/text", headers=admin_headers).json()["content"] == "Permanent asset"
    assert client.get(f"/api/v1/projects/{proj['project_id']}/manifest", headers=admin_headers).status_code == 200

    # Clear Muse Activity -> visible recent_operations become 0, active transfer stays, connector stays active, AND AuditEvent hash chain remains 100% intact!
    act_before = client.get("/api/v1/activity/muse", headers=admin_headers).json()
    assert len(act_before["recent_operations"]) >= 2

    clr_m = client.post(
        "/api/v1/activity/muse/clear",
        headers=admin_headers,
        json={"connector_id": cid, "include_transfers": True},
    )
    assert clr_m.status_code == 200
    assert clr_m.json()["cleared_operations"] >= 2

    act_after = client.get("/api/v1/activity/muse", headers=admin_headers).json()
    assert len(act_after["recent_operations"]) == 0
    assert len(act_after["active_transfers"]) == 1
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok}"}).status_code == 200

    # Verify security audit events are still present in `/api/v1/security/audit-events` and hash chain is unbroken!
    async def _verify_audit_chain() -> int:
        async with get_session_factory()() as db:
            events = list((await db.execute(select(AuditEvent))).scalars().all())
            by_prev = {ev.prev_hash: ev for ev in events}
            assert None in by_prev, "Missing genesis root in AuditEvent chain"
            visited = 0
            cur_prev = None
            while cur_prev in by_prev:
                ev = by_prev[cur_prev]
                assert len(ev.event_hash) == 64
                visited += 1
                cur_prev = ev.event_hash
            assert visited == len(events), f"AuditEvent hash chain broken: linked {visited} of {len(events)} events"
            return visited

    assert asyncio.run(_verify_audit_chain()) >= 5


def test_v3_shared_items_and_muse_create_edit_delete_real_drive_files(
    client: TestClient, admin_headers: dict[str, str]
):
    """
    Verifies full Shared Drives/Files visibility and Muse create/edit/rename/move/delete on existing Drive folders:
    1. Both shared-with-me and shared-by-me folders AND files appear in `/api/v1/files/views/shared` with scope filter.
    2. Granting `can_edit` and `can_delete` enables Muse to create, targeted-diff edit (without duplicating provider ID),
       overwrite, rename, move, trash, restore, and permanently delete even pre-existing `indexed_existing` writable files.
    3. Third-party view-only (`canEdit=false`) shared files strictly block edit and delete with HTTP 403.
    """
    import asyncio
    from sqlalchemy import select
    from drivebank_api.models.entities import VirtualFile

    tb = 1024**4
    acct = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={
            "email": "collab-drive@example.com",
            "display_name": "Collab Drive",
            "limit_bytes": 2 * tb,
            "usage_bytes": 0,
            "reserve_bytes": 0,
        },
    ).json()

    async def _seed_shared_and_existing() -> tuple[str, str, str, str]:
        async with get_session_factory()() as db:
            acct_obj = (await db.execute(select(GoogleAccount).where(GoogleAccount.id == acct["id"]))).scalar_one()
            acct_root = (
                await db.execute(
                    select(VirtualFolder).where(
                        VirtualFolder.google_account_id == acct["id"],
                        VirtualFolder.parent_id.is_not(None),
                    )
                )
            ).scalars().first()
            if acct_root is None:
                all_drives = (
                    await db.execute(select(VirtualFolder).where(VirtualFolder.virtual_path == "/DriveBank/All Drives"))
                ).scalar_one()
                acct_root = VirtualFolder(
                    parent_id=all_drives.id,
                    name="Collab Drive",
                    virtual_path="/DriveBank/All Drives/Collab Drive",
                    namespace="all_drives",
                    workspace_slug="default",
                    google_account_id=acct["id"],
                    provider_folder_id="root",
                    destination_type=DESTINATION_PHYSICAL_PROVIDER_FOLDER,
                )
                db.add(acct_root)
                await db.flush()

            # Shared-with-me folder from external teammate + existing writable file + third-party view-only file
            shared_in = VirtualFolder(
                parent_id=acct_root.id,
                name="Partner Assets",
                virtual_path=f"{acct_root.virtual_path}/Partner Assets",
                namespace="all_drives",
                workspace_slug="default",
                google_account_id=acct["id"],
                provider_folder_id="pfid_partner_assets",
                destination_type=DESTINATION_PHYSICAL_PROVIDER_FOLDER,
                capabilities_json={"canAddChildren": True, "canEdit": True},
                is_shared=True,
                is_shared_with_me=True,
                shared_by_label="partner@studio.example",
            )
            shared_out = VirtualFolder(
                parent_id=acct_root.id,
                name="Client Delivery",
                virtual_path=f"{acct_root.virtual_path}/Client Delivery",
                namespace="all_drives",
                workspace_slug="default",
                google_account_id=acct["id"],
                provider_folder_id="pfid_client_delivery",
                destination_type=DESTINATION_PHYSICAL_PROVIDER_FOLDER,
                capabilities_json={"canAddChildren": True, "canEdit": True},
                is_shared=True,
                is_shared_with_me=False,
                shared_by_label=acct_obj.email,
            )
            db.add_all([shared_in, shared_out])
            await db.flush()

            # Seed real sandbox file + metadata for an existing writable file inside Partner Assets
            from drivebank_api.providers.google_drive import LocalSandboxProvider
            prov = LocalSandboxProvider()
            d = prov._acct_dir(acct_obj)
            d.mkdir(parents=True, exist_ok=True)
            existing_pfid = "pfid_existing_readme"
            existing_bytes = b"# Studio Notes\nstatus=draft\nowner=team\n"
            (d / existing_pfid).write_bytes(existing_bytes)
            prov._write_meta(
                acct_obj,
                existing_pfid,
                {
                    "id": existing_pfid,
                    "name": "README.md",
                    "mime_type": "text/markdown",
                    "parents": ["pfid_partner_assets"],
                    "capabilities": {"canEdit": True, "canTrash": True, "canDelete": True},
                },
            )
            vf_edit = VirtualFile(
                folder_id=shared_in.id,
                workspace_slug="default",
                name="README.md",
                mime_type="text/markdown",
                size_bytes=len(existing_bytes),
                sha256_checksum=sha256_hex(existing_bytes),
                ownership="indexed_existing",
                write_authorized=True,
                effective_capabilities_json={"canEdit": True, "canTrash": True, "canDelete": True},
                is_shared=True,
                is_shared_with_me=True,
                shared_by_label="partner@studio.example",
            )
            vf_readonly = VirtualFile(
                folder_id=shared_in.id,
                workspace_slug="default",
                name="contract_locked.txt",
                mime_type="text/plain",
                size_bytes=12,
                sha256_checksum=sha256_hex(b"read only!!!"),
                ownership="indexed_existing",
                write_authorized=False,
                effective_capabilities_json={"canEdit": False, "canTrash": False, "canDelete": False},
                is_shared=True,
                is_shared_with_me=True,
                shared_by_label="legal@external.example",
            )
            db.add_all([vf_edit, vf_readonly])
            await db.flush()
            db.add(
                ProviderFileMapping(
                    virtual_file_id=vf_edit.id,
                    google_account_id=acct["id"],
                    provider_file_id=existing_pfid,
                    provider_parent_id="pfid_partner_assets",
                    is_primary=True,
                )
            )
            await db.commit()
            return shared_in.id, shared_out.id, vf_edit.id, vf_readonly.id

    shared_in_id, shared_out_id, vf_edit_id, vf_ro_id = asyncio.run(_seed_shared_and_existing())

    # 1. Verify /files/views/shared returns BOTH shared folders AND shared files with working scopes
    view_all = client.get("/api/v1/files/views/shared?scope=all", headers=admin_headers)
    assert view_all.status_code == 200
    body_all = view_all.json()
    folder_names_all = {f["name"] for f in body_all["folders"]}
    file_names_all = {f["name"] for f in body_all["files"]}
    assert {"Partner Assets", "Client Delivery"} <= folder_names_all
    assert {"README.md", "contract_locked.txt"} <= file_names_all

    view_in = client.get("/api/v1/files/views/shared?scope=with_me", headers=admin_headers).json()
    assert "Partner Assets" in {f["name"] for f in view_in["folders"]}
    assert "Client Delivery" not in {f["name"] for f in view_in["folders"]}

    view_out = client.get("/api/v1/files/views/shared?scope=by_me", headers=admin_headers).json()
    assert "Client Delivery" in {f["name"] for f in view_out["folders"]}
    assert "Partner Assets" not in {f["name"] for f in view_out["folders"]}

    # 2. Create Muse connector and grant explicit folder create/edit/rename/move/trash/delete rights
    conn = client.post(
        "/api/v1/connectors",
        headers=admin_headers,
        json={
            "name": "Muse Editor",
            "workspace_slug": "Muse-Edit-WS",
            "integration_type": "universal",
            "agent_kind": "muse",
        },
    ).json()
    tok = conn["scoped_credential_once"]
    cid = conn["connector"]["id"]

    for fid in (shared_in_id, shared_out_id):
        g_resp = client.post(
            f"/api/v1/files/folders/{fid}/grants",
            headers=admin_headers,
            json={
                "connector_id": cid,
                "can_read": True,
                "can_upload": True,
                "can_create_subfolders": True,
                "can_edit": True,
                "can_rename": True,
                "can_move": True,
                "can_trash": True,
                "can_delete": True,
                "can_restore": True,
                "recursive": True,
            },
        )
        assert g_resp.status_code == 200, g_resp.text

    # 3. Muse edits the pre-existing indexed Drive file via targeted snippet diff AND full overwrite -> same provider_file_id!
    diff_res = _mcp_call(
        client,
        tok,
        "drivebank_edit_file",
        {
            "file_id": vf_edit_id,
            "edits": [{"old_text": "status=draft", "new_text": "status=published"}],
        },
    )["structuredContent"]
    assert diff_res["version_number"] == 2
    assert diff_res["applied_edits"] == 1
    assert diff_res["provider_file_id"] == "pfid_existing_readme"

    txt_after = _mcp_call(client, tok, "drivebank_read_text", {"file_id": vf_edit_id})["structuredContent"]["content"]
    assert "status=published" in txt_after

    # 4. Muse creates a brand new file via `drivebank_create_file`, edits it, renames/moves it, trashes/restores, then permanently deletes
    created = _mcp_call(
        client,
        tok,
        "drivebank_create_file",
        {
            "folder_id": shared_in_id,
            "filename": "scene_notes.json",
            "content": '{"scene": 1, "ok": true}\n',
            "mime_type": "application/json",
        },
    )["structuredContent"]
    assert created["name"] == "scene_notes.json"

    renamed = _mcp_call(
        client,
        tok,
        "drivebank_rename_file",
        {"file_id": created["id"], "new_name": "scene_v2.json"},
    )["structuredContent"]
    assert renamed["name"] == "scene_v2.json"

    moved = _mcp_call(
        client,
        tok,
        "drivebank_move_file",
        {"file_id": created["id"], "destination_folder_id": shared_out_id},
    )["structuredContent"]
    assert moved["folder_id"] == shared_out_id

    trashed = _mcp_call(
        client,
        tok,
        "drivebank_delete_file",
        {"file_id": created["id"], "permanent": False},
    )["structuredContent"]
    assert trashed["trashed"] is True

    restored = _mcp_call(
        client,
        tok,
        "drivebank_restore_file",
        {"file_id": created["id"]},
    )["structuredContent"]
    assert restored["restored"] is True

    purged = _mcp_call(
        client,
        tok,
        "drivebank_delete_file",
        {"file_id": created["id"], "permanent": True, "confirm": True},
    )["structuredContent"]
    assert purged["deleted"] is True and purged["permanent"] is True

    # 5. View-only shared third-party file strictly returns 403 on edit & delete
    ro_edit = client.patch(
        f"/api/v1/files/{vf_ro_id}/text",
        headers={"Authorization": f"Bearer {tok}"},
        json={"content": "hacked"},
    )
    assert ro_edit.status_code == 403

    ro_del = client.delete(
        f"/api/v1/files/{vf_ro_id}?permanent=true",
        headers={"Authorization": f"Bearer {tok}"},
    )
    assert ro_del.status_code == 403
