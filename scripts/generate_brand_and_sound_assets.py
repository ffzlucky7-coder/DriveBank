"""
Deterministic Brand Identity, Multi-Resolution Windows ICO/PNG & Polyphonic Sound Generator
for DriveBank V3.0.0 — Liquid Glass Open Source Edition.

License: Apache License 2.0 (100% original mathematical vector & audio synthesis; zero third-party copyrighted assets).
"""
from __future__ import annotations

import math
import struct
import wave
import zlib
from pathlib import Path
from typing import Callable, Iterable, List, Tuple

REPO_ROOT = Path(__file__).resolve().parents[1]

# ---------------------------------------------------------------------------
# 1. Pure-Python PNG + Multi-Layer Windows .ICO Encoder (Zero External Deps)
# ---------------------------------------------------------------------------


def encode_rgba_png(width: int, height: int, rgba_bytes: bytes) -> bytes:
    """Encode raw RGBA8888 buffer into a standards-compliant PNG with zero metadata leakage."""
    stride = width * 4
    scanlines = bytearray()
    for y in range(height):
        scanlines.append(0)  # Filter type 0 (None)
        scanlines.extend(rgba_bytes[y * stride : (y + 1) * stride])

    def _chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag)
        crc = zlib.crc32(payload, crc) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(scanlines), level=9)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", idat) + _chunk(b"IEND", b"")


def encode_ico_from_pngs(sized_pngs: List[Tuple[int, bytes]]) -> bytes:
    """Pack multiple PNG layers (16..256px) into a native Windows Vista/10/11 .ico container."""
    count = len(sized_pngs)
    header = struct.pack("<HHH", 0, 1, count)
    entries = bytearray()
    blobs = bytearray()
    offset = 6 + 16 * count
    for sz, png_data in sized_pngs:
        if sz > 256:
            continue
        w_byte = 0 if sz == 256 else sz
        h_byte = 0 if sz == 256 else sz
        entries.extend(struct.pack("<BBBBHHII", w_byte, h_byte, 0, 0, 1, 32, len(png_data), offset))
        blobs.extend(png_data)
        offset += len(png_data)
    return header + bytes(entries) + bytes(blobs)


# ---------------------------------------------------------------------------
# 2. Signed-Distance-Field (SDF) Anti-Aliased Sculptural Crystal Renderer
# ---------------------------------------------------------------------------


def _clamp01(v: float) -> float:
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def _lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def _lerp_rgb(c1: Tuple[float, float, float], c2: Tuple[float, float, float], t: float) -> Tuple[float, float, float]:
    t = _clamp01(t)
    return (_lerp(c1[0], c2[0], t), _lerp(c1[1], c2[1], t), _lerp(c1[2], c2[2], t))


def _sd_rounded_box(px: float, py: float, cx: float, cy: float, hx: float, hy: float, r: float) -> float:
    dx = abs(px - cx) - hx + r
    dy = abs(py - cy) - hy + r
    out_d = math.hypot(max(dx, 0.0), max(dy, 0.0))
    in_d = min(max(dx, dy), 0.0)
    return out_d + in_d - r


def _blend(
    dst: Tuple[float, float, float, float],
    src_rgb: Tuple[float, float, float],
    src_a: float,
) -> Tuple[float, float, float, float]:
    sa = _clamp01(src_a)
    if sa <= 0.0:
        return dst
    dr, dg, db, da = dst
    out_a = sa + da * (1.0 - sa)
    if out_a <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    inv = 1.0 - sa
    return (
        (src_rgb[0] * sa + dr * da * inv) / out_a,
        (src_rgb[1] * sa + dg * da * inv) / out_a,
        (src_rgb[2] * sa + db * da * inv) / out_a,
        out_a,
    )


def render_crystal_emblem_rgba(size: int, *, variant: str = "app") -> bytes:
    """
    Renders the original DriveBank V3 "Cloud Crystal Vault" icon in normalized [0, 1] coordinates
    with analytic SDF anti-aliasing:
      - Sculptural rounded squircle vessel in Electric Blue (#2864F0) -> Deep Sapphire (#163A96) -> Ice Glow (#78A9FF)
      - Three translucent stacked glass storage-bank prisms with specular top highlights and status jewel nodes
      - Optional 'drive' variant adds a subtle metallic drive sled base for Windows Explorer Z: Drive!
    """
    buf = bytearray(size * size * 4)
    aa = 1.35 / max(16.0, float(size))

    for y in range(size):
        ny = (y + 0.5) / size
        for x in range(size):
            nx = (x + 0.5) / size
            col: Tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)

            # Outer squircle container
            pad = 0.06 if size >= 32 else 0.03
            half = 0.5 - pad
            d_outer = _sd_rounded_box(nx, ny, 0.5, 0.5, half, half, 0.23)
            outer_cov = _clamp01(0.5 - d_outer / aa)
            if outer_cov > 0.0:
                diag_t = _clamp01((nx * 0.45 + ny * 0.85))
                if variant == "tray_mono":
                    bg_rgb = (243.0, 246.0, 251.0)
                else:
                    top_c = (74.0, 142.0, 255.0)     # Ice Electric highlight
                    mid_c = (40.0, 100.0, 240.0)     # Electric Blue #2864F0
                    bot_c = (20.0, 52.0, 138.0)      # Deep Sapphire
                    bg_rgb = _lerp_rgb(top_c, mid_c, diag_t * 1.35) if diag_t < 0.58 else _lerp_rgb(mid_c, bot_c, (diag_t - 0.58) / 0.42)
                    # Ambient top-left refraction glow
                    glow = max(0.0, 1.0 - math.hypot(nx - 0.24, ny - 0.18) * 1.75)
                    bg_rgb = _lerp_rgb(bg_rgb, (120.0, 169.0, 255.0), glow * 0.42)
                col = _blend(col, bg_rgb, outer_cov)

                # Inner specular glass rim
                rim_dist = abs(d_outer + 0.012)
                rim_cov = _clamp01(1.0 - rim_dist / max(aa * 1.2, 0.008)) * (0.45 * (1.0 - ny * 0.65))
                col = _blend(col, (255.0, 255.0, 255.0), rim_cov * outer_cov)

            # Three layered translucent crystal storage-bank plates (angled subtle perspective cascade)
            plates = [
                (0.315, 0.265, 0.068, 0.96, (40.0, 100.0, 240.0)),
                (0.500, 0.285, 0.068, 0.86, (40.0, 100.0, 240.0)),
                (0.685, 0.305, 0.068, 0.76, (16.0, 185.0, 129.0)),
            ]
            if variant == "drive":
                plates = [
                    (0.285, 0.265, 0.060, 0.94, (40.0, 100.0, 240.0)),
                    (0.445, 0.285, 0.060, 0.85, (40.0, 100.0, 240.0)),
                    (0.605, 0.305, 0.060, 0.77, (16.0, 185.0, 129.0)),
                ]

            for cy, hx_p, hy_p, alpha_p, jewel_rgb in plates:
                d_plate = _sd_rounded_box(nx, ny, 0.5, cy, hx_p, hy_p, hy_p * 0.78)
                p_cov = _clamp01(0.5 - d_plate / aa)
                if p_cov > 0.0:
                    shimmer = _clamp01(1.0 - (ny - (cy - hy_p)) / (2.0 * hy_p))
                    plate_rgb = _lerp_rgb((228.0, 238.0, 252.0), (255.0, 255.0, 255.0), shimmer)
                    if variant == "tray_mono":
                        plate_rgb = (19.0, 32.0, 51.0)
                    col = _blend(col, plate_rgb, p_cov * alpha_p)

                    # Status jewel on right side of each crystal plate
                    jx = 0.5 + hx_p - 0.075
                    d_jewel = math.hypot(nx - jx, ny - cy) - (hy_p * 0.36)
                    j_cov = _clamp01(0.5 - d_jewel / aa)
                    if j_cov > 0.0 and size >= 24:
                        col = _blend(col, jewel_rgb, j_cov * 0.95)

            if variant == "drive":
                # Subtle frosted metallic Z: drive dock bar at bottom
                d_dock = _sd_rounded_box(nx, ny, 0.5, 0.775, 0.315, 0.042, 0.03)
                dock_cov = _clamp01(0.5 - d_dock / aa)
                if dock_cov > 0.0:
                    col = _blend(col, (120.0, 169.0, 255.0), dock_cov * 0.55)

            idx = (y * size + x) * 4
            buf[idx] = int(round(_clamp01(col[0] / 255.0) * 255))
            buf[idx + 1] = int(round(_clamp01(col[1] / 255.0) * 255))
            buf[idx + 2] = int(round(_clamp01(col[2] / 255.0) * 255))
            buf[idx + 3] = int(round(_clamp01(col[3]) * 255))

    return bytes(buf)


def render_wide_card_png(width: int, height: int, *, dark: bool = True) -> bytes:
    """Renders a clean Liquid Glass Open Graph / Hero backdrop PNG with sculptural crystal emblem."""
    buf = bytearray(width * height * 4)
    icon_sz = int(height * 0.44)
    icon_rgba = render_crystal_emblem_rgba(icon_sz, variant="app")
    ix0 = (width - icon_sz) // 2
    iy0 = (height - icon_sz) // 2

    for y in range(height):
        ny = y / max(1, height - 1)
        for x in range(width):
            nx = x / max(1, width - 1)
            if dark:
                base = _lerp_rgb((16.0, 20.0, 29.0), (25.0, 34.0, 48.0), ny * 0.8 + nx * 0.2)
                g1 = max(0.0, 1.0 - math.hypot((nx - 0.28) * 1.4, ny - 0.25) * 1.6)
                g2 = max(0.0, 1.0 - math.hypot((nx - 0.74) * 1.4, ny - 0.78) * 1.7)
                rgb = _lerp_rgb(base, (40.0, 100.0, 240.0), g1 * 0.28)
                rgb = _lerp_rgb(rgb, (120.0, 169.0, 255.0), g2 * 0.18)
            else:
                base = _lerp_rgb((247.0, 249.0, 252.0), (223.0, 232.0, 245.0), ny * 0.7 + nx * 0.3)
                g1 = max(0.0, 1.0 - math.hypot((nx - 0.5) * 1.2, ny - 0.45) * 1.5)
                rgb = _lerp_rgb(base, (40.0, 100.0, 240.0), g1 * 0.12)

            col: Tuple[float, float, float, float] = (rgb[0], rgb[1], rgb[2], 1.0)
            if ix0 <= x < ix0 + icon_sz and iy0 <= y < iy0 + icon_sz:
                si = ((y - iy0) * icon_sz + (x - ix0)) * 4
                sa = icon_rgba[si + 3] / 255.0
                if sa > 0:
                    col = _blend(col, (float(icon_rgba[si]), float(icon_rgba[si + 1]), float(icon_rgba[si + 2])), sa)

            di = (y * width + x) * 4
            buf[di] = int(round(col[0]))
            buf[di + 1] = int(round(col[1]))
            buf[di + 2] = int(round(col[2]))
            buf[di + 3] = 255
    return encode_rgba_png(width, height, bytes(buf))


# ---------------------------------------------------------------------------
# 3. Original SVG Brand System (Primary, Light, Dark, Monochrome, Banner, Avatar)
# ---------------------------------------------------------------------------

PRIMARY_MARK_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <defs>
    <linearGradient id="dbCrystalVessel" x1="14" y1="8" x2="114" y2="120" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#5B9BFF"/>
      <stop offset="48%" stop-color="#2864F0"/>
      <stop offset="100%" stop-color="#15378C"/>
    </linearGradient>
    <radialGradient id="dbCrystalGlow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(34 24) rotate(42) scale(76)">
      <stop offset="0%" stop-color="#9CC2FF" stop-opacity="0.58"/>
      <stop offset="100%" stop-color="#2864F0" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="dbPlateTop" x1="28" y1="30" x2="100" y2="52" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.98"/>
      <stop offset="100%" stop-color="#DFE8F5" stop-opacity="0.84"/>
    </linearGradient>
    <linearGradient id="dbPlateMid" x1="26" y1="54" x2="102" y2="76" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.90"/>
      <stop offset="100%" stop-color="#D5E2F4" stop-opacity="0.74"/>
    </linearGradient>
    <linearGradient id="dbPlateBot" x1="24" y1="78" x2="104" y2="100" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#F7F9FC" stop-opacity="0.82"/>
      <stop offset="100%" stop-color="#C8D9F0" stop-opacity="0.66"/>
    </linearGradient>
  </defs>
  <rect x="8" y="8" width="112" height="112" rx="30" fill="url(#dbCrystalVessel)"/>
  <rect x="8" y="8" width="112" height="112" rx="30" fill="url(#dbCrystalGlow)"/>
  <rect x="9" y="9" width="110" height="110" rx="29" stroke="#FFFFFF" stroke-opacity="0.34" stroke-width="2"/>
  <!-- Three translucent Liquid Glass storage-bank prisms -->
  <rect x="30" y="31" width="68" height="17" rx="8.5" fill="url(#dbPlateTop)"/>
  <circle cx="87.5" cy="39.5" r="3.4" fill="#2864F0"/>
  <rect x="27" y="55.5" width="74" height="17" rx="8.5" fill="url(#dbPlateMid)"/>
  <circle cx="90.5" cy="64" r="3.4" fill="#2864F0"/>
  <rect x="24" y="80" width="80" height="17" rx="8.5" fill="url(#dbPlateBot)"/>
  <circle cx="93.5" cy="88.5" r="3.4" fill="#10B981"/>
</svg>
"""

MONOCHROME_MARK_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <rect x="8" y="8" width="112" height="112" rx="30" stroke="currentColor" stroke-width="6"/>
  <rect x="30" y="31" width="68" height="17" rx="8.5" fill="currentColor"/>
  <rect x="27" y="55.5" width="74" height="17" rx="8.5" fill="currentColor" fill-opacity="0.82"/>
  <rect x="24" y="80" width="80" height="17" rx="8.5" fill="currentColor" fill-opacity="0.64"/>
</svg>
"""


def build_lockup_svg(*, dark: bool) -> str:
    bg = "#10141D" if dark else "#F7F9FC"
    fg = "#F3F6FB" if dark else "#132033"
    sub = "#9DAEC4" if dark else "#66758B"
    badge_bg = "rgba(120,169,255,0.16)" if dark else "rgba(40,100,240,0.10)"
    badge_fg = "#78A9FF" if dark else "#2864F0"
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 140" fill="none">
  <rect width="560" height="140" rx="28" fill="{bg}"/>
  <g transform="translate(18, 12) scale(0.9)">
    <defs>
      <linearGradient id="lv" x1="14" y1="8" x2="114" y2="120" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#5B9BFF"/>
        <stop offset="50%" stop-color="#2864F0"/>
        <stop offset="100%" stop-color="#15378C"/>
      </linearGradient>
    </defs>
    <rect x="8" y="8" width="112" height="112" rx="30" fill="url(#lv)"/>
    <rect x="30" y="31" width="68" height="17" rx="8.5" fill="#FFFFFF" fill-opacity="0.95"/>
    <circle cx="87.5" cy="39.5" r="3.4" fill="#2864F0"/>
    <rect x="27" y="55.5" width="74" height="17" rx="8.5" fill="#FFFFFF" fill-opacity="0.84"/>
    <circle cx="90.5" cy="64" r="3.4" fill="#2864F0"/>
    <rect x="24" y="80" width="80" height="17" rx="8.5" fill="#FFFFFF" fill-opacity="0.72"/>
    <circle cx="93.5" cy="88.5" r="3.4" fill="#10B981"/>
  </g>
  <text x="154" y="68" fill="{fg}" font-family="Manrope, Segoe UI Variable Display, Inter, system-ui, sans-serif" font-size="38" font-weight="800" letter-spacing="-0.03em">DriveBank</text>
  <rect x="356" y="42" width="74" height="28" rx="14" fill="{badge_bg}"/>
  <text x="393" y="61" text-anchor="middle" fill="{badge_fg}" font-family="Inter, Segoe UI, sans-serif" font-size="13" font-weight="700">V3.0</text>
  <text x="154" y="98" fill="{sub}" font-family="Inter, Segoe UI Variable Text, system-ui, sans-serif" font-size="16" font-weight="500">All your drives. One intelligent workspace.</text>
</svg>
"""


README_BANNER_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 400" fill="none">
  <defs>
    <linearGradient id="heroBg" x1="0" y1="0" x2="1280" y2="400" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0E131C"/>
      <stop offset="52%" stop-color="#151E2D"/>
      <stop offset="100%" stop-color="#101725"/>
    </linearGradient>
    <radialGradient id="heroOrb1" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(240 80) scale(480 280)">
      <stop offset="0%" stop-color="#2864F0" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="#2864F0" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="heroOrb2" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(1040 320) scale(420 260)">
      <stop offset="0%" stop-color="#78A9FF" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#78A9FF" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="emblemGrad" x1="14" y1="8" x2="114" y2="120" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#5B9BFF"/>
      <stop offset="50%" stop-color="#2864F0"/>
      <stop offset="100%" stop-color="#15378C"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="400" rx="28" fill="url(#heroBg)"/>
  <rect width="1280" height="400" rx="28" fill="url(#heroOrb1)"/>
  <rect width="1280" height="400" rx="28" fill="url(#heroOrb2)"/>
  <rect x="1" y="1" width="1278" height="398" rx="27" stroke="#F3F6FB" stroke-opacity="0.10" stroke-width="2"/>

  <g transform="translate(88, 116) scale(1.3)">
    <rect x="8" y="8" width="112" height="112" rx="30" fill="url(#emblemGrad)"/>
    <rect x="9" y="9" width="110" height="110" rx="29" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="2"/>
    <rect x="30" y="31" width="68" height="17" rx="8.5" fill="#FFFFFF" fill-opacity="0.96"/>
    <circle cx="87.5" cy="39.5" r="3.4" fill="#2864F0"/>
    <rect x="27" y="55.5" width="74" height="17" rx="8.5" fill="#FFFFFF" fill-opacity="0.85"/>
    <circle cx="90.5" cy="64" r="3.4" fill="#2864F0"/>
    <rect x="24" y="80" width="80" height="17" rx="8.5" fill="#FFFFFF" fill-opacity="0.74"/>
    <circle cx="93.5" cy="88.5" r="3.4" fill="#10B981"/>
  </g>

  <rect x="292" y="106" width="234" height="30" rx="15" fill="#78A9FF" fill-opacity="0.14" stroke="#78A9FF" stroke-opacity="0.30"/>
  <text x="409" y="126" text-anchor="middle" fill="#78A9FF" font-family="Inter, Segoe UI, system-ui, sans-serif" font-size="12" font-weight="700" letter-spacing="0.06em">LIQUID GLASS OPEN SOURCE • V3.0</text>

  <text x="292" y="198" fill="#F3F6FB" font-family="Manrope, Segoe UI Variable Display, Inter, system-ui, sans-serif" font-size="64" font-weight="800" letter-spacing="-0.035em">DriveBank</text>
  <text x="292" y="244" fill="#C4D3E8" font-family="Inter, Segoe UI Variable Text, system-ui, sans-serif" font-size="24" font-weight="500" letter-spacing="-0.015em">All your drives. One intelligent workspace.</text>
  <text x="292" y="286" fill="#8FA3BE" font-family="Inter, Segoe UI Variable Text, system-ui, sans-serif" font-size="15" font-weight="500">Multi-Account Google Drive Pool  •  Native Windows 10/11 App  •  Physical &amp; Pooled Routing  •  27-Tool MCP &amp; SDK</text>
</svg>
"""


# ---------------------------------------------------------------------------
# 4. Original Polyphonic Glass Chime Audio Synthesizer (44.1 kHz Stereo/Mono WAV)
# ---------------------------------------------------------------------------


def synthesize_wav(
    duration_sec: float,
    notes: Iterable[Tuple[float, float, float, float]],
    *,
    sample_rate: int = 44100,
) -> bytes:
    """
    Synthesizes an original, refined crystalline glass chime into 16-bit 44.1 kHz PCM WAV.
    Each note tuple is `(start_sec, freq_hz, note_dur_sec, amplitude)`.
    Uses pure sine + subtle 2nd & 3rd glass overtones with click-free raised-cosine attack and exponential decay.
    """
    total_samples = int(duration_sec * sample_rate)
    acc = [0.0] * total_samples
    note_list = list(notes)

    for start_s, freq, dur_s, amp in note_list:
        s0 = max(0, int(start_s * sample_rate))
        s1 = min(total_samples, int((start_s + dur_s) * sample_rate))
        attack_samples = max(1, int(0.008 * sample_rate))
        for i in range(s0, s1):
            t = (i - s0) / sample_rate
            rel = (i - s0) / max(1, s1 - s0)
            # Smooth raised-cosine attack to eliminate clicks + natural glass bell exponential decay
            env_attack = 0.5 * (1.0 - math.cos(math.pi * min(1.0, (i - s0) / attack_samples)))
            env_decay = math.exp(-5.4 * rel) * (1.0 - rel * 0.15)
            env = env_attack * env_decay
            fundamental = math.sin(2.0 * math.pi * freq * t)
            harmonic2 = 0.22 * math.sin(2.0 * math.pi * (freq * 2.0) * t) * math.exp(-3.0 * rel)
            harmonic3 = 0.07 * math.sin(2.0 * math.pi * (freq * 3.005) * t) * math.exp(-6.0 * rel)
            acc[i] += amp * env * (fundamental + harmonic2 + harmonic3)

    pcm = bytearray()
    for val in acc:
        # Soft tanh-like limiter so peak never clips
        soft = math.tanh(val * 0.9) * 0.85
        sample_i16 = max(-32767, min(32767, int(round(soft * 32767))))
        pcm.extend(struct.pack("<h", sample_i16))

    import io

    mem = io.BytesIO()
    with wave.open(mem, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(pcm))
    return mem.getvalue()


def main() -> None:
    branding_dir = REPO_ROOT / "assets" / "branding"
    icons_dir = REPO_ROOT / "assets" / "icons"
    sounds_dir = REPO_ROOT / "assets" / "sounds"
    web_pub = REPO_ROOT / "apps" / "web" / "public"
    web_sounds = web_pub / "sounds"
    desk_assets = REPO_ROOT / "apps" / "desktop" / "assets"
    desk_sounds = desk_assets / "sounds"

    for d in (branding_dir, icons_dir, sounds_dir, web_pub, web_sounds, desk_assets, desk_sounds):
        d.mkdir(parents=True, exist_ok=True)

    # 1. Write SVG Brand Assets
    (branding_dir / "logo-primary.svg").write_text(PRIMARY_MARK_SVG, encoding="utf-8")
    (branding_dir / "logo-monochrome.svg").write_text(MONOCHROME_MARK_SVG, encoding="utf-8")
    (branding_dir / "logo-light.svg").write_text(build_lockup_svg(dark=False), encoding="utf-8")
    (branding_dir / "logo-dark.svg").write_text(build_lockup_svg(dark=True), encoding="utf-8")
    (branding_dir / "github-avatar.svg").write_text(PRIMARY_MARK_SVG, encoding="utf-8")
    (branding_dir / "readme-banner.svg").write_text(README_BANNER_SVG, encoding="utf-8")
    (web_pub / "logo.svg").write_text(PRIMARY_MARK_SVG, encoding="utf-8")

    # 2. Render Multi-Resolution PNGs & Windows ICOs (16, 24, 32, 48, 64, 128, 256, 512)
    sizes = [16, 24, 32, 48, 64, 128, 256, 512]
    app_pngs: List[Tuple[int, bytes]] = []
    drive_pngs: List[Tuple[int, bytes]] = []

    for sz in sizes:
        rgba = render_crystal_emblem_rgba(sz, variant="app")
        png = encode_rgba_png(sz, sz, rgba)
        (icons_dir / f"icon-{sz}.png").write_bytes(png)
        app_pngs.append((sz, png))

        if sz <= 256:
            d_rgba = render_crystal_emblem_rgba(sz, variant="drive")
            d_png = encode_rgba_png(sz, sz, d_rgba)
            drive_pngs.append((sz, d_png))

    icon_ico = encode_ico_from_pngs([p for p in app_pngs if p[0] <= 256])
    favicon_ico = encode_ico_from_pngs([p for p in app_pngs if p[0] in {16, 24, 32, 48, 64}])
    drive_ico = encode_ico_from_pngs(drive_pngs)
    tray_png = dict(app_pngs)[32]
    icon_256_png = dict(app_pngs)[256]
    icon_512_png = dict(app_pngs)[512]
    drive_256_png = dict(drive_pngs)[256]

    (icons_dir / "icon.ico").write_bytes(icon_ico)
    (icons_dir / "favicon.ico").write_bytes(favicon_ico)
    (icons_dir / "drive.ico").write_bytes(drive_ico)
    (icons_dir / "tray.png").write_bytes(tray_png)
    (branding_dir / "github-avatar.png").write_bytes(icon_512_png)

    # Open Graph & Hero Banner PNGs
    og_png = render_wide_card_png(1200, 630, dark=True)
    (branding_dir / "og-preview.png").write_bytes(og_png)
    (web_pub / "og-preview.png").write_bytes(og_png)

    # Mirror into apps/desktop/assets & apps/web/public
    (desk_assets / "icon.ico").write_bytes(icon_ico)
    (desk_assets / "icon.png").write_bytes(icon_256_png)
    (desk_assets / "drive.ico").write_bytes(drive_ico)
    (desk_assets / "drive.png").write_bytes(drive_256_png)
    (desk_assets / "tray.png").write_bytes(tray_png)
    (web_pub / "favicon.ico").write_bytes(favicon_ico)

    # 3. Synthesize Original Polyphonic Notification Chimes
    sound_specs = {
        # Warm ascending C5 -> G5 -> E6 crystal chord
        "upload-complete.wav": (
            0.48,
            [(0.00, 523.25, 0.34, 0.32), (0.07, 783.99, 0.36, 0.30), (0.14, 1318.51, 0.34, 0.24)],
        ),
        # Gentle crystal resolve G5 -> D5 -> B5
        "download-complete.wav": (
            0.46,
            [(0.00, 783.99, 0.30, 0.28), (0.08, 587.33, 0.34, 0.28), (0.15, 987.77, 0.31, 0.22)],
        ),
        # Subtle high-register SHA-256 verification sparkle (A5 -> E6)
        "verify-complete.wav": (
            0.38,
            [(0.00, 880.00, 0.28, 0.24), (0.06, 1318.51, 0.30, 0.22)],
        ),
        # Soft muted minor two-note alert (E4 -> C4, non-jarring)
        "transfer-failed.wav": (
            0.48,
            [(0.00, 329.63, 0.24, 0.30), (0.14, 261.63, 0.32, 0.32)],
        ),
        # Subtle connection pulse (F5 -> C5)
        "connection-alert.wav": (
            0.36,
            [(0.00, 698.46, 0.18, 0.22), (0.11, 523.25, 0.24, 0.24)],
        ),
    }

    for fname, (dur, notes) in sound_specs.items():
        wav_bytes = synthesize_wav(dur, notes)
        (sounds_dir / fname).write_bytes(wav_bytes)
        (web_sounds / fname).write_bytes(wav_bytes)
        (desk_sounds / fname).write_bytes(wav_bytes)

    print("Generated all V3 brand SVGs, multi-res PNG/ICO icons, OG preview, and 5 polyphonic WAV chimes.")


if __name__ == "__main__":
    main()
