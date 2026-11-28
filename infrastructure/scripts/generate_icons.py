"""Deterministic pure-Python generator for DriveBank brand SVG, PNG, and multi-size Windows ICO icons."""
from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path


def render_png_rgba(size: int) -> bytes:
    rows = []
    cx = (size - 1) / 2.0
    cy = (size - 1) / 2.0
    r_corner = size * 0.22
    pad = size * 0.06

    for y in range(size):
        row = bytearray([0])  # filter type 0
        for x in range(size):
            # Rounded square signed distance
            dx = max(abs(x - cx) - (size / 2.0 - pad - r_corner), 0.0)
            dy = max(abs(y - cy) - (size / 2.0 - pad - r_corner), 0.0)
            dist = math.hypot(dx, dy) - r_corner

            if dist > 0.7:
                row.extend((0, 0, 0, 0))
                continue

            alpha = 255 if dist < -0.7 else int(255 * (0.7 - dist) / 1.4)
            # Crisp Windows 11 Fluent Cobalt gradient (#0078D4 -> #004E8C)
            t = (x + y) / max(1.0, 2.0 * (size - 1))
            r = int(0 * (1 - t) + 0 * t)
            g = int(120 * (1 - t) + 78 * t)
            b = int(212 * (1 - t) + 140 * t)

            # Three stacked storage-bank vault layers in crisp white
            nx = x / size
            ny = y / size
            in_bar1 = (0.23 <= nx <= 0.77) and (0.26 <= ny <= 0.37)
            in_bar2 = (0.23 <= nx <= 0.77) and (0.44 <= ny <= 0.55)
            in_bar3 = (0.23 <= nx <= 0.77) and (0.62 <= ny <= 0.73)
            in_led = ((0.66 <= nx <= 0.72) and (0.295 <= ny <= 0.335)) or (
                (0.66 <= nx <= 0.72) and (0.475 <= ny <= 0.515)
            ) or ((0.66 <= nx <= 0.72) and (0.655 <= ny <= 0.695))

            if in_led:
                r, g, b = 0, 120, 212
            elif in_bar1 or in_bar2 or in_bar3:
                r, g, b = 250, 252, 255

            row.extend((r, g, b, alpha))
        rows.append(bytes(row))

    raw_data = b"".join(rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(raw_data, level=9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def build_ico(sizes: list[int]) -> bytes:
    pngs = [render_png_rgba(s) for s in sizes]
    header = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    entries = []
    for s, data in zip(sizes, pngs):
        w = 0 if s >= 256 else s
        h = 0 if s >= 256 else s
        entries.append(struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(data), offset))
        offset += len(data)
    return header + b"".join(entries) + b"".join(pngs)


SVG_LOGO = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <defs>
    <linearGradient id="dbGrad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0078D4"/>
      <stop offset="100%" stop-color="#004E8C"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="56" height="56" rx="14" fill="url(#dbGrad)"/>
  <rect x="14" y="16" width="36" height="8" rx="2.5" fill="#F8FAFC"/>
  <circle cx="44" cy="20" r="1.8" fill="#0078D4"/>
  <rect x="14" y="28" width="36" height="8" rx="2.5" fill="#F8FAFC"/>
  <circle cx="44" cy="32" r="1.8" fill="#0078D4"/>
  <rect x="14" y="40" width="36" height="8" rx="2.5" fill="#F8FAFC"/>
  <circle cx="44" cy="44" r="1.8" fill="#0078D4"/>
</svg>
"""


def main() -> None:
    root = Path(__file__).resolve().parents[2]
    ico_bytes = build_ico([16, 32, 48, 256])
    png_256 = render_png_rgba(256)
    png_32 = render_png_rgba(32)

    (root / "apps/desktop/assets/icon.ico").write_bytes(ico_bytes)
    (root / "apps/desktop/assets/icon.png").write_bytes(png_256)
    (root / "apps/desktop/assets/tray.png").write_bytes(png_32)
    (root / "apps/web/public/favicon.ico").write_bytes(ico_bytes)
    (root / "apps/web/public/logo.svg").write_text(SVG_LOGO, encoding="utf-8")
    print("Generated DriveBank ICO, PNG, and SVG assets.")


if __name__ == "__main__":
    main()
