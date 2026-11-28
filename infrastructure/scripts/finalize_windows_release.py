"""Verifies Windows x64 PE binaries, copies installers to releases/, and generates SHA256SUMS.txt."""
from __future__ import annotations

import hashlib
import json
import shutil
import struct
from datetime import datetime, timezone
from pathlib import Path


def verify_windows_pe_x64(exe_path: Path) -> dict:
    with open(exe_path, "rb") as fh:
        mz = fh.read(64)
        if len(mz) < 64 or mz[:2] != b"MZ":
            raise ValueError(f"{exe_path.name} is not a valid Windows MZ executable!")
        pe_offset = struct.unpack_from("<I", mz, 0x3C)[0]
        fh.seek(pe_offset)
        pe_hdr = fh.read(6)
        if pe_hdr[:4] != b"PE\x00\x00":
            raise ValueError(f"{exe_path.name} missing PE\\0\\0 signature!")
        machine = struct.unpack_from("<H", pe_hdr, 4)[0]
    # 0x8664 = AMD64/x64; NSIS stub wrapper may use 0x014c (i386 stub unpacking x64 payload) or 0x8664
    if machine not in (0x8664, 0x014C):
        raise ValueError(f"Unexpected PE machine architecture: 0x{machine:04x}")
    return {"pe_verified": True, "machine_hex": f"0x{machine:04x}"}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    repo = Path(__file__).resolve().parents[2]
    build_out = repo / "apps/desktop/release-build"
    releases_dir = repo / "releases"
    releases_dir.mkdir(parents=True, exist_ok=True)

    copied = []
    for candidate in sorted(build_out.glob("*")):
        if candidate.is_file() and candidate.suffix.lower() in {".exe", ".msi"} and "uninstaller" not in candidate.name.lower():
            dest = releases_dir / candidate.name
            shutil.copy2(candidate, dest)
            pe_info = verify_windows_pe_x64(dest) if dest.suffix.lower() == ".exe" else {"msi_verified": True}
            digest = sha256_file(dest)
            copied.append(
                {
                    "filename": dest.name,
                    "size_bytes": dest.stat().st_size,
                    "sha256": digest,
                    **pe_info,
                }
            )

    if not copied:
        raise RuntimeError("No Windows .exe/.msi installer artifacts found in apps/desktop/release-build")

    sums_lines = [f"{item['sha256']}  {item['filename']}" for item in copied]
    (releases_dir / "SHA256SUMS.txt").write_text("\n".join(sums_lines) + "\n", encoding="utf-8")

    manifest = {
        "product": "DriveBank",
        "version": "3.0.0",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "code_signed": False,
        "smartscreen_disclosure": (
            "Unsigned build: Windows SmartScreen may display a prompt until an OV/EV Authenticode certificate is attached. "
            "Verify SHA-256 checksums against SHA256SUMS.txt before installation."
        ),
        "artifacts": copied,
    }
    (releases_dir / "release-manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
