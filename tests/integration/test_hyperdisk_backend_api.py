from __future__ import annotations

import base64
from datetime import timedelta
from pathlib import Path
from xml.etree import ElementTree as ET

from fastapi.testclient import TestClient

from drivebank_api.core.database import get_session_factory
from drivebank_api.core.security import utcnow
from drivebank_api.models.entities import HyperDiskCredential


def _basic_hd_headers(token: str, device_id: str) -> dict[str, str]:
    raw = base64.b64encode(f"hyperdisk:{token}".encode("utf-8")).decode("ascii")
    return {
        "Authorization": f"Basic {raw}",
        "X-HyperDisk-Device-Id": device_id,
    }


def _bearer_hd_headers(token: str, device_id: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "X-HyperDisk-Device-Id": device_id,
    }


def test_hyperdisk_credentials_webdav_range_and_manifest_lifecycle(
    client: TestClient,
    admin_headers: dict[str, str],
    tmp_path: Path,
):
    # 0. Verify /health advertises HyperDisk X capabilities
    health = client.get("/health")
    assert health.status_code == 200
    caps = health.json()["capabilities"]
    assert caps["hyperdisk_x"] is True
    assert caps["revision_aware_range_api"] is True

    # 1. Seed a sandbox Google account (100 MiB pool)
    acct = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={
            "email": "hyperdisk-pool@example.com",
            "display_name": "HyperDisk Pool A",
            "limit_bytes": 100 * 1024 * 1024,
            "usage_bytes": 0,
            "reserve_bytes": 0,
        },
    )
    assert acct.status_code in (200, 201), acct.text

    # Create an unrelated private folder that HyperDisk token must NOT access
    priv = client.post(
        "/api/v1/files/folders",
        headers=admin_headers,
        json={"name": "PrivateDocs", "parent_path": "/DriveBank"},
    )
    assert priv.status_code in (200, 201), priv.text

    # 2. Provision local HyperDisk credential (zero repeated Google login)
    device_id = "win-workstation-01"
    prov_resp = client.post(
        "/api/v1/hyperdisk/credentials/provision-local",
        headers=admin_headers,
        json={
            "device_id": device_id,
            "device_name": "Desktop Rig 01",
            "authorized_virtual_path": "/DriveBank/HyperDisk",
            "mount_drive_letter": "H:",
            "allow_write": True,
            "expires_in_days": 30,
            "rotate_existing": True,
        },
    )
    assert prov_resp.status_code == 200, prov_resp.text
    prov_data = prov_resp.json()
    hd_token = prov_data["token"]
    hd_cred = prov_data["credential"]
    assert hd_token.startswith("dbk_hd_")
    assert hd_cred["authorized_virtual_path"] == "/DriveBank/HyperDisk"
    assert hd_cred["mount_drive_letter"] == "H:"

    # Device ID mismatch and missing Device ID must fail
    wrong_dev = client.get(
        "/api/v1/hyperdisk/pool-status",
        headers=_bearer_hd_headers(hd_token, "wrong-device-99"),
    )
    assert wrong_dev.status_code == 401

    missing_dev = client.get(
        "/api/v1/hyperdisk/pool-status",
        headers={"Authorization": f"Bearer {hd_token}"},
    )
    assert missing_dev.status_code == 401

    # Valid device ID succeeds and returns pooled capacity
    pool = client.get("/api/v1/hyperdisk/pool-status", headers=_bearer_hd_headers(hd_token, device_id))
    assert pool.status_code == 200, pool.text
    pool_json = pool.json()
    assert pool_json["verified_aggregate_bytes"] >= 100 * 1024 * 1024
    assert pool_json["authorized_virtual_path"] == "/DriveBank/HyperDisk"
    assert pool_json["supports_range_reads"] is True

    # Folder scope enforcement: cannot list or MKCOL inside /DriveBank/PrivateDocs
    deny_propfind = client.request(
        "PROPFIND",
        "/webdav/PrivateDocs",
        headers={**_basic_hd_headers(hd_token, device_id), "Depth": "1"},
    )
    assert deny_propfind.status_code == 403

    deny_mkcol = client.request(
        "MKCOL",
        "/webdav/PrivateDocs/EscapeAttempt",
        headers=_basic_hd_headers(hd_token, device_id),
    )
    assert deny_mkcol.status_code == 403

    # 3. Full WebDAV application operations inside /webdav/HyperDisk
    opts = client.options("/webdav/HyperDisk", headers=_basic_hd_headers(hd_token, device_id))
    assert opts.status_code == 200
    assert "PROPFIND" in opts.headers.get("allow", "")
    assert "MOVE" in opts.headers.get("allow", "")
    assert "1" in opts.headers.get("dav", "")

    # MKCOL with spaces & percent encoding
    mk = client.request(
        "MKCOL",
        "/webdav/HyperDisk/Applications/My%20App%20v1",
        headers=_basic_hd_headers(hd_token, device_id),
    )
    assert mk.status_code == 201, mk.text

    # PUT 512 KiB file and 0-byte file
    payload_v1 = bytes(((i * 31 + 7) % 251) for i in range(512 * 1024))
    put_v1 = client.put(
        "/webdav/HyperDisk/Applications/My%20App%20v1/assets.pak",
        content=payload_v1,
        headers={**_basic_hd_headers(hd_token, device_id), "Content-Type": "application/octet-stream"},
    )
    assert put_v1.status_code in (200, 201, 204), put_v1.text
    etag_v1 = put_v1.headers.get("etag")
    assert etag_v1

    put_empty = client.put(
        "/webdav/HyperDisk/Applications/My%20App%20v1/empty.flag",
        content=b"",
        headers=_basic_hd_headers(hd_token, device_id),
    )
    assert put_empty.status_code in (200, 201, 204), put_empty.text

    # PROPFIND Depth 1 returns percent-encoded hrefs, ETags, Last-Modified, and quota
    prop = client.request(
        "PROPFIND",
        "/webdav/HyperDisk/Applications/My%20App%20v1",
        headers={**_basic_hd_headers(hd_token, device_id), "Depth": "1"},
    )
    assert prop.status_code == 207, prop.text
    root_xml = ET.fromstring(prop.text)
    ns = {"D": "DAV:"}
    hrefs = [el.text for el in root_xml.findall(".//D:href", ns) if el.text]
    assert "/webdav/HyperDisk/Applications/My%20App%20v1/assets.pak" in hrefs
    assert "/webdav/HyperDisk/Applications/My%20App%20v1/empty.flag" in hrefs
    etags = [el.text for el in root_xml.findall(".//D:getetag", ns) if el.text]
    assert etag_v1 in etags

    # HEAD & Range reads via WebDAV
    head_r = client.head(
        "/webdav/HyperDisk/Applications/My%20App%20v1/assets.pak",
        headers=_basic_hd_headers(hd_token, device_id),
    )
    assert head_r.status_code == 200
    assert head_r.headers["content-length"] == str(len(payload_v1))
    assert head_r.headers["accept-ranges"] == "bytes"
    assert head_r.headers["etag"] == etag_v1

    range_r = client.get(
        "/webdav/HyperDisk/Applications/My%20App%20v1/assets.pak",
        headers={**_basic_hd_headers(hd_token, device_id), "Range": "bytes=1024-2047"},
    )
    assert range_r.status_code == 206
    assert range_r.content == payload_v1[1024:2048]
    assert range_r.headers["content-range"] == f"bytes 1024-2047/{len(payload_v1)}"

    suffix_r = client.get(
        "/webdav/HyperDisk/Applications/My%20App%20v1/assets.pak",
        headers={**_basic_hd_headers(hd_token, device_id), "Range": "bytes=-128"},
    )
    assert suffix_r.status_code == 206
    assert suffix_r.content == payload_v1[-128:]

    # 0-byte GET returns 200 empty
    empty_get = client.get(
        "/webdav/HyperDisk/Applications/My%20App%20v1/empty.flag",
        headers=_basic_hd_headers(hd_token, device_id),
    )
    assert empty_get.status_code == 200
    assert empty_get.content == b""

    # Conditional headers: If-None-Match 304, If-Match 412, If-Range mismatch -> 200 full body
    inm = client.get(
        "/webdav/HyperDisk/Applications/My%20App%20v1/assets.pak",
        headers={**_basic_hd_headers(hd_token, device_id), "If-None-Match": etag_v1},
    )
    assert inm.status_code == 304

    im_fail = client.get(
        "/webdav/HyperDisk/Applications/My%20App%20v1/assets.pak",
        headers={**_basic_hd_headers(hd_token, device_id), "If-Match": '"stale-etag"', "Range": "bytes=0-63"},
    )
    assert im_fail.status_code == 412

    ir_miss = client.get(
        "/webdav/HyperDisk/Applications/My%20App%20v1/assets.pak",
        headers={**_basic_hd_headers(hd_token, device_id), "If-Range": '"stale-etag"', "Range": "bytes=0-63"},
    )
    assert ir_miss.status_code == 200
    assert len(ir_miss.content) == len(payload_v1)

    # 4. Overwrite PUT increments version & changes ETag
    payload_v2 = bytes(((i * 17 + 3) % 241) for i in range(600 * 1024))
    put_v2 = client.put(
        "/webdav/HyperDisk/Applications/My%20App%20v1/assets.pak",
        content=payload_v2,
        headers=_basic_hd_headers(hd_token, device_id),
    )
    assert put_v2.status_code in (200, 201, 204), put_v2.text
    etag_v2 = put_v2.headers.get("etag")
    assert etag_v2 and etag_v2 != etag_v1

    # 5. Revision-aware HyperDisk Range API
    meta_r = client.get(
        "/api/v1/hyperdisk/files/resolve",
        params={"path": "/DriveBank/HyperDisk/Applications/My App v1/assets.pak"},
        headers=_bearer_hd_headers(hd_token, device_id),
    )
    assert meta_r.status_code == 200, meta_r.text
    meta = meta_r.json()
    assert meta["version_number"] == 2
    assert meta["etag"] == etag_v2
    assert meta["size_bytes"] == len(payload_v2)

    api_range_ok = client.get(
        f"/api/v1/hyperdisk/files/{meta['file_id']}/range",
        params={"expected_version": 2},
        headers={**_bearer_hd_headers(hd_token, device_id), "Range": "bytes=4096-8191"},
    )
    assert api_range_ok.status_code == 206
    assert api_range_ok.content == payload_v2[4096:8192]
    assert api_range_ok.headers["x-drivebank-revision"] == "2"

    api_range_stale = client.get(
        f"/api/v1/hyperdisk/files/{meta['file_id']}/range",
        params={"expected_version": 1},
        headers={**_bearer_hd_headers(hd_token, device_id), "Range": "bytes=0-1023"},
    )
    assert api_range_stale.status_code == 412

    # 6. COPY, file MOVE, folder tree MOVE, and DELETE
    cp = client.request(
        "COPY",
        "/webdav/HyperDisk/Applications/My%20App%20v1/assets.pak",
        headers={
            **_basic_hd_headers(hd_token, device_id),
            "Destination": "http://testserver/webdav/HyperDisk/Applications/My%20App%20v1/assets.copy.pak",
            "Overwrite": "T",
        },
    )
    assert cp.status_code == 201, cp.text

    mv_file = client.request(
        "MOVE",
        "/webdav/HyperDisk/Applications/My%20App%20v1/assets.copy.pak",
        headers={
            **_basic_hd_headers(hd_token, device_id),
            "Destination": "http://testserver/webdav/HyperDisk/Applications/My%20App%20v1/assets.renamed.pak",
            "Overwrite": "T",
        },
    )
    assert mv_file.status_code in (201, 204), mv_file.text

    mv_folder = client.request(
        "MOVE",
        "/webdav/HyperDisk/Applications/My%20App%20v1",
        headers={
            **_basic_hd_headers(hd_token, device_id),
            "Destination": "http://testserver/webdav/HyperDisk/Applications/My%20App%20v2",
            "Overwrite": "T",
        },
    )
    assert mv_folder.status_code in (201, 204), mv_folder.text

    moved_get = client.get(
        "/webdav/HyperDisk/Applications/My%20App%20v2/assets.renamed.pak",
        headers={**_basic_hd_headers(hd_token, device_id), "Range": "bytes=0-255"},
    )
    assert moved_get.status_code == 206
    assert moved_get.content == payload_v2[:256]

    del_file = client.delete(
        "/webdav/HyperDisk/Applications/My%20App%20v2/assets.renamed.pak",
        headers=_basic_hd_headers(hd_token, device_id),
    )
    assert del_file.status_code == 204

    # 7. App Manifest sync & list
    sync_r = client.post(
        "/api/v1/hyperdisk/applications/sync-manifest",
        headers=_bearer_hd_headers(hd_token, device_id),
        json={
            "app_key": "my-app-v2",
            "name": "My App v2",
            "virtual_path": "/DriveBank/HyperDisk/Applications/My App v2",
            "executable_rel_path": "MyApp.exe",
            "execution_mode": "hybrid_optimized",
            "compatibility_level": "verified_compatible",
            "logical_bytes": len(payload_v2),
            "install_status": "installed",
            "manifest_json": {"files": [{"relPath": "assets.pak", "size": len(payload_v2)}]},
        },
    )
    assert sync_r.status_code == 200, sync_r.text

    apps_r = client.get("/api/v1/hyperdisk/applications", headers=_bearer_hd_headers(hd_token, device_id))
    assert apps_r.status_code == 200
    assert any(a["app_key"] == "my-app-v2" for a in apps_r.json())

    # 8. Read-only credential rejects write operations
    ro_prov = client.post(
        "/api/v1/hyperdisk/credentials",
        headers=admin_headers,
        json={
            "name": "ReadOnly Node",
            "device_id": "ro-device-02",
            "device_name": "RO Rig",
            "authorized_virtual_path": "/DriveBank/HyperDisk",
            "allow_write": False,
            "mount_drive_letter": "I:",
            "expires_in_days": 7,
        },
    )
    assert ro_prov.status_code == 201, ro_prov.text
    ro_token = ro_prov.json()["token"]
    ro_put = client.put(
        "/webdav/HyperDisk/Applications/My%20App%20v2/ro-blocked.txt",
        content=b"blocked",
        headers=_basic_hd_headers(ro_token, "ro-device-02"),
    )
    assert ro_put.status_code == 403

    # 9. Instant revocation & expiry enforcement
    rev = client.delete(f"/api/v1/hyperdisk/credentials/{hd_cred['id']}", headers=admin_headers)
    assert rev.status_code == 200
    assert rev.json()["revoked"] is True

    after_rev = client.get("/api/v1/hyperdisk/pool-status", headers=_bearer_hd_headers(hd_token, device_id))
    assert after_rev.status_code == 401

    # Force expiry on ro_token and verify rejection
    import asyncio
    from sqlalchemy import update

    async def _expire_ro() -> None:
        async with get_session_factory()() as db:
            await db.execute(
                update(HyperDiskCredential)
                .where(HyperDiskCredential.id == ro_prov.json()["credential"]["id"])
                .values(expires_at=utcnow() - timedelta(minutes=5))
            )
            await db.commit()

    asyncio.run(_expire_ro())
    after_exp = client.get("/api/v1/hyperdisk/pool-status", headers=_bearer_hd_headers(ro_token, "ro-device-02"))
    assert after_exp.status_code == 401
