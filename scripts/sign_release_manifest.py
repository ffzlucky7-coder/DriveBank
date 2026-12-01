#!/usr/bin/env python3
"""
DriveBank V3 — Ed25519 Release Manifest & Artifact Signer / Verifier.

Generates `SHA256SUMS.txt` and `release-manifest.json` for compiled Windows x64
installers, detached-signed with an Ed25519 private key stored OUTSIDE the repository.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

OFFICIAL_PUBLIC_KEY_PEM = """-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA65Md4JZ5RfJMylAHEMGGKvY9QJm/Nps2K6tzPxSAi0s=
-----END PUBLIC KEY-----"""


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest().lower()


def build_canonical_manifest_payload(
    version: str,
    channel: str,
    artifacts: list[dict[str, Any]],
) -> str:
    sorted_items = sorted(artifacts, key=lambda x: x["filename"])
    lines = [
        f"{a['filename']}:{a['size_bytes']}:{a['sha256'].lower()}"
        for a in sorted_items
    ]
    return f"drivebank-release-manifest-v1\n{version}\n{channel}\n" + "\n".join(lines)


def build_canonical_artifact_payload(
    version: str,
    filename: str,
    size_bytes: int,
    sha256_hex: str,
) -> str:
    return f"drivebank-artifact-v1\n{version}\n{filename}\n{size_bytes}\n{sha256_hex.lower()}"


def sign_payload(private_key: Ed25519PrivateKey, payload: str) -> str:
    sig = private_key.sign(payload.encode("utf-8"))
    return base64.b64encode(sig).decode("ascii")


def verify_payload(public_key: Ed25519PublicKey, payload: str, signature_b64: str) -> bool:
    try:
        sig = base64.b64decode(signature_b64)
        public_key.verify(sig, payload.encode("utf-8"))
        return True
    except (InvalidSignature, ValueError):
        return False


def verify_manifest_dict(
    manifest: dict[str, Any],
    public_key_pem: str = OFFICIAL_PUBLIC_KEY_PEM,
) -> bool:
    pub = serialization.load_pem_public_key(public_key_pem.encode("utf-8"))
    assert isinstance(pub, Ed25519PublicKey)
    version = manifest["version"]
    channel = manifest.get("channel", "stable")
    artifacts = manifest.get("artifacts", [])
    if not artifacts:
        return False

    manifest_sig = manifest.get("manifest_ed25519_signature_b64", "")
    canon_manifest = build_canonical_manifest_payload(version, channel, artifacts)
    if not verify_payload(pub, canon_manifest, manifest_sig):
        return False

    for art in artifacts:
        art_sig = art.get("ed25519_signature_b64", "")
        canon_art = build_canonical_artifact_payload(
            version,
            art["filename"],
            int(art["size_bytes"]),
            art["sha256"],
        )
        if not verify_payload(pub, canon_art, art_sig):
            return False
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description="Sign or verify DriveBank V3 release manifest.")
    parser.add_argument("--releases-dir", default="releases", help="Directory containing release binaries")
    parser.add_argument("--version", default="3.1.0", help="Semantic version")
    parser.add_argument("--channel", default="stable", choices=["stable", "beta"])
    parser.add_argument(
        "--repo-slug",
        default="lucky-kuntal/DriveBank",
        help="GitHub repository owner/name for asset download URLs",
    )
    parser.add_argument(
        "--private-key",
        default=os.environ.get("DRIVEBANK_UPDATE_SIGNING_PRIVATE_KEY_FILE", ""),
        help="Path to Ed25519 private key PEM (outside repository)",
    )
    parser.add_argument("--verify-only", action="store_true", help="Verify existing release-manifest.json")
    args = parser.parse_args()

    rel_dir = Path(args.releases_dir).resolve()
    manifest_path = rel_dir / "release-manifest.json"

    if args.verify_only:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
        ok = verify_manifest_dict(data)
        if not ok:
            raise SystemExit("VERIFICATION FAILED: Ed25519 signature invalid or tampered.")
        print(f"VERIFIED OK: {manifest_path} (v{data['version']}, {len(data['artifacts'])} artifacts)")
        return

    if not args.private_key:
        raise SystemExit(
            "Error: --private-key or DRIVEBANK_UPDATE_SIGNING_PRIVATE_KEY_FILE is required to sign releases."
        )

    priv_bytes = Path(args.private_key).expanduser().resolve().read_bytes()
    sk = serialization.load_pem_private_key(priv_bytes, password=None)
    if not isinstance(sk, Ed25519PrivateKey):
        raise SystemExit("Error: Provided private key is not an Ed25519 key.")

    target_files = [
        (f"DriveBank-Setup-v{args.version}-x64.exe", "nsis"),
        (f"DriveBank-v{args.version}-x64.msi", "msi"),
        (f"DriveBank-Portable-v{args.version}-x64.exe", "portable"),
        (f"sbom-v{args.version}.spdx.json", "sbom"),
    ]

    artifacts: list[dict[str, Any]] = []
    checksum_lines: list[str] = []

    for fname, kind in target_files:
        fpath = rel_dir / fname
        if not fpath.is_file():
            continue
        digest = sha256_file(fpath)
        size_b = fpath.stat().st_size
        canon_art = build_canonical_artifact_payload(args.version, fname, size_b, digest)
        sig_b64 = sign_payload(sk, canon_art)
        artifacts.append(
            {
                "filename": fname,
                "kind": kind,
                "size_bytes": size_b,
                "sha256": digest,
                "ed25519_signature_b64": sig_b64,
                "download_url": f"https://github.com/{args.repo_slug}/releases/download/v{args.version}/{fname}",
            }
        )
        checksum_lines.append(f"{digest}  {fname}")

    if not artifacts:
        raise SystemExit(f"No release artifacts found in {rel_dir}")

    sha_path = rel_dir / "SHA256SUMS.txt"
    sha_path.write_text("\n".join(checksum_lines) + "\n", encoding="utf-8")

    canon_manifest = build_canonical_manifest_payload(args.version, args.channel, artifacts)
    manifest_sig_b64 = sign_payload(sk, canon_manifest)

    manifest = {
        "version": args.version,
        "channel": args.channel,
        "published_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "min_server_version": "3.0.0",
        "api_protocol_version": "2026.03",
        "code_signed": False,
        "update_signature_verified": True,
        "release_page_url": f"https://github.com/{args.repo_slug}/releases/tag/v{args.version}",
        "release_notes": [
            "DriveBank V3.1.0 — HyperDisk X & Apple Liquid Glass Open Source Edition",
            "DriveBank HyperDisk X (H:): WinFsp virtual application volume with NTFS sparse caching and disk safety guard",
            "Zero-repeated-login scoped workstation credentials (dbk_hd_* + X-HyperDisk-Device-Id) & revision-aware range API",
            "HyperInstall real software installer pipeline targeting H:\\Applications with write-back drain and safe space reclamation",
            "Predictive startup/Markov/sequential streaming, header-only PE32+ compatibility scanner, and unprivileged Hybrid Junction mode",
            "Ed25519 + SHA-256 cryptographically verified Windows desktop auto-update engine alongside preserved Z: Drive",
        ],
        "smartscreen_disclosure": (
            "Open-source Authenticode disclosure: Windows SmartScreen may display 'Windows protected your PC' on initial install "
            "when no commercial OV/EV Authenticode certificate is attached. DriveBank auto-updates independently verify detached "
            "Ed25519 signatures and SHA-256 digests before executing any installer."
        ),
        "artifacts": artifacts,
        "manifest_ed25519_signature_b64": manifest_sig_b64,
    }

    if not verify_manifest_dict(manifest):
        raise SystemExit("Self-verification failed against embedded public key!")

    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Signed and verified {manifest_path} + {sha_path} ({len(artifacts)} artifacts).")


if __name__ == "__main__":
    main()
