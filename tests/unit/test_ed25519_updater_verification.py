from __future__ import annotations

import hashlib
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from scripts.sign_release_manifest import (
    build_canonical_artifact_payload,
    build_canonical_manifest_payload,
    sign_payload,
    verify_manifest_dict,
)


def test_ed25519_manifest_accepts_valid_and_rejects_unsigned_or_tampered():
    sk = Ed25519PrivateKey.generate()
    pub_pem = (
        sk.public_key()
        .public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
        .decode("utf-8")
    )

    fake_sha = hashlib.sha256(b"drivebank-installer-bytes").hexdigest()
    art_canon = build_canonical_artifact_payload(
        "3.0.1", "DriveBank-Setup-v3.0.1-x64.exe", 1048576, fake_sha
    )
    art = {
        "filename": "DriveBank-Setup-v3.0.1-x64.exe",
        "kind": "nsis",
        "size_bytes": 1048576,
        "sha256": fake_sha,
        "ed25519_signature_b64": sign_payload(sk, art_canon),
        "download_url": "https://github.com/lucky-kuntal/DriveBank/releases/download/v3.0.1/DriveBank-Setup-v3.0.1-x64.exe",
    }
    man_canon = build_canonical_manifest_payload("3.0.1", "stable", [art])
    manifest = {
        "version": "3.0.1",
        "channel": "stable",
        "artifacts": [art],
        "manifest_ed25519_signature_b64": sign_payload(sk, man_canon),
    }

    assert verify_manifest_dict(manifest, pub_pem) is True

    # Tampering SHA-256 must fail verification
    tampered_sha = {
        **manifest,
        "artifacts": [{**art, "sha256": "0" * 64}],
    }
    assert verify_manifest_dict(tampered_sha, pub_pem) is False

    # Unsigned manifest must fail verification
    unsigned = {**manifest, "manifest_ed25519_signature_b64": ""}
    assert verify_manifest_dict(unsigned, pub_pem) is False

    # Wrong public key must fail verification
    other_pub_pem = (
        Ed25519PrivateKey.generate()
        .public_key()
        .public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
        .decode("utf-8")
    )
    assert verify_manifest_dict(manifest, other_pub_pem) is False
