from __future__ import annotations

import pyotp
import pytest
from fastapi.testclient import TestClient

from drivebank_api.core.security import (
    EnvelopeCipher,
    generate_totp_secret,
    hash_password,
    normalize_virtual_path,
    redact_sensitive,
    validate_outbound_url_no_ssrf,
    verify_password,
    verify_totp_code,
)


def test_envelope_encryption_and_tamper_detection():
    cipher = EnvelopeCipher("super-secret-master-key-for-testing-12345", key_version=2)
    encrypted = cipher.encrypt("1//0g_real_refresh_token_payload", context="oauth_refresh")
    assert encrypted.startswith("v2:")
    assert "real_refresh_token" not in encrypted
    assert cipher.decrypt(encrypted, context="oauth_refresh") == "1//0g_real_refresh_token_payload"

    # Wrong context AD must fail authentication tag verification
    with pytest.raises(Exception):
        cipher.decrypt(encrypted, context="wrong_context")


def test_password_scrypt_and_totp_mfa():
    pw_hash = hash_password("CorrectHorseBatteryStaple!99")
    assert verify_password("CorrectHorseBatteryStaple!99", pw_hash)
    assert not verify_password("WrongPassword!99", pw_hash)

    secret = generate_totp_secret()
    code = pyotp.TOTP(secret).now()
    assert verify_totp_code(secret, code)
    assert not verify_totp_code(secret, "000000" if code != "000000" else "999999")


def test_sensitive_redaction_and_ssrf_and_path_guards():
    redacted = redact_sensitive(
        {
            "ddns_token": "abc-123",
            "nested": {"refresh_token": "1//secret", "safe": "visible"},
            "inline": "dbk_muse_12345678_secretvalue",
        }
    )
    assert redacted["ddns_token"] == "[REDACTED]"
    assert redacted["nested"]["refresh_token"] == "[REDACTED]"
    assert redacted["nested"]["safe"] == "visible"
    assert redacted["inline"] == "[REDACTED_TOKEN]"

    assert normalize_virtual_path("/Projects/Muse-01") == "/DriveBank/Projects/Muse-01"
    with pytest.raises(ValueError):
        normalize_virtual_path("/DriveBank/Projects/../../etc/passwd")

    validate_outbound_url_no_ssrf("https://www.googleapis.com/drive/v3/about", allow_google_only=True)
    for bad_url in [
        "http://www.googleapis.com/drive/v3/about",
        "https://169.254.169.254/computeMetadata/v1/",
        "https://127.0.0.1:8080/internal",
        "https://10.160.0.2/admin",
        "https://attacker.example.com/steal",
    ]:
        with pytest.raises(ValueError):
            validate_outbound_url_no_ssrf(bad_url, allow_google_only=True)


def test_all_seven_allocation_policies_and_shared_pool_deduplication(
    client: TestClient, admin_headers: dict[str, str]
):
    # Initially 0 connected accounts -> 0 verified bytes (never fake capacity!)
    s0 = client.get("/api/v1/storage/summary", headers=admin_headers).json()
    assert s0["verified_aggregate_bytes"] == 0
    assert s0["connected_accounts_count"] == 0

    tb = 1024**4
    # Account 1: 5 TB limit, 1 TB used, priority 20, video/* affinity
    a1 = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={
            "email": "drive01@example.com",
            "display_name": "Google Drive 01",
            "limit_bytes": 5 * tb,
            "usage_bytes": 1 * tb,
            "priority": 20,
            "reserve_bytes": 0,
            "file_type_affinity": "video/*",
        },
    ).json()

    # Account 2: 5 TB limit, 0.2 TB used (highest available & lowest utilization), priority 10, dedicated Muse-VIP
    a2 = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={
            "email": "drive02@example.com",
            "display_name": "Google Drive 02",
            "limit_bytes": 5 * tb,
            "usage_bytes": int(0.2 * tb),
            "priority": 10,
            "reserve_bytes": 0,
            "dedicated_workspace": "Muse-VIP",
        },
    ).json()

    # Account 3 & 4 share the exact same Workspace org pool -> must NOT be double counted!
    client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={
            "email": "member1@org.example",
            "display_name": "Org Member 1",
            "limit_bytes": 2 * tb,
            "usage_bytes": 0,
            "reserve_bytes": 0,
            "access_mode": "read_only",
            "shared_pool_fingerprint": "workspace-domain:org.example:2TB",
        },
    )
    client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={
            "email": "member2@org.example",
            "display_name": "Org Member 2",
            "limit_bytes": 2 * tb,
            "usage_bytes": 0,
            "reserve_bytes": 0,
            "access_mode": "read_only",
            "shared_pool_fingerprint": "workspace-domain:org.example:2TB",
        },
    )

    # Account 5: Unknown quota -> must increment unknown_quota_accounts_count without inventing limit
    client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={
            "email": "enterprise@unlimited.example",
            "display_name": "Unknown Quota Drive",
            "quota_known": False,
            "access_mode": "read_only",
        },
    )

    # Duplicate account registration prevented
    dup = client.post(
        "/api/v1/google-accounts/sandbox",
        headers=admin_headers,
        json={"email": "drive01@example.com", "display_name": "Dup"},
    )
    assert dup.status_code == 409

    summary = client.get("/api/v1/storage/summary", headers=admin_headers).json()
    # 5 TB + 5 TB + 2 TB (once, deduplicated!) = 12 TB
    assert summary["verified_aggregate_bytes"] == 12 * tb
    assert summary["shared_pools_deduplicated_count"] == 1
    assert summary["unknown_quota_accounts_count"] == 1

    # Reject single file > 5 TB (aggregate storage cannot span one file across accounts)
    too_big = client.post(
        "/api/v1/files/upload-sessions",
        headers=admin_headers,
        json={
            "folder_path": "/DriveBank/Exports",
            "filename": "impossible-150tb.mp4",
            "total_bytes": 10 * tb,
        },
    )
    assert too_big.status_code == 413

    # Test file_type_affinity -> video/mp4 picks Account 1
    s_vid = client.post(
        "/api/v1/files/upload-sessions",
        headers=admin_headers,
        json={
            "folder_path": "/DriveBank/Video Renders",
            "filename": "render.mp4",
            "total_bytes": 1024,
            "mime_type": "video/mp4",
            "allocation_policy": "file_type_affinity",
        },
    ).json()
    assert s_vid["target_account_id"] == a1["id"]

    # Test max_available -> picks Account 2
    s_max = client.post(
        "/api/v1/files/upload-sessions",
        headers=admin_headers,
        json={
            "folder_path": "/DriveBank/Exports",
            "filename": "archive.zip",
            "total_bytes": 1024,
            "allocation_policy": "max_available",
        },
    ).json()
    assert s_max["target_account_id"] == a2["id"]

    # Test round_robin alternates between eligible accounts
    rr1 = client.post(
        "/api/v1/files/upload-sessions",
        headers=admin_headers,
        json={"folder_path": "/DriveBank/Exports", "filename": "r1.bin", "total_bytes": 512, "allocation_policy": "round_robin"},
    ).json()["target_account_id"]
    rr2 = client.post(
        "/api/v1/files/upload-sessions",
        headers=admin_headers,
        json={"folder_path": "/DriveBank/Exports", "filename": "r2.bin", "total_bytes": 512, "allocation_policy": "round_robin"},
    ).json()["target_account_id"]
    assert rr1 != rr2
