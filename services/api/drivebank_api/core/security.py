from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import PurePosixPath
from typing import Any, Dict, Optional, Tuple
from urllib.parse import urlparse

import jwt
import pyotp
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

from drivebank_api.core.config import get_settings

SENSITIVE_KEYS_RE = re.compile(
    r"(password|secret|token|refresh_token|access_token|authorization|cookie|api_key|master_key|ddns)",
    re.IGNORECASE,
)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class EnvelopeCipher:
    """AES-256-GCM authenticated encryption with HKDF-SHA256 key derivation per purpose & version."""

    def __init__(self, master_key: str, key_version: int = 1) -> None:
        if not master_key or len(master_key) < 16:
            raise ValueError("Master key must be at least 16 characters.")
        self._master_bytes = master_key.encode("utf-8")
        self.key_version = key_version

    def _derive_key(self, context: str, version: int) -> bytes:
        hkdf = HKDF(
            algorithm=hashes.SHA256(),
            length=32,
            salt=f"drivebank-v{version}".encode("utf-8"),
            info=f"drivebank-envelope:{context}".encode("utf-8"),
        )
        return hkdf.derive(self._master_bytes)

    def encrypt(self, plaintext: str, context: str = "oauth_credential") -> str:
        if plaintext is None:
            return ""
        nonce = os.urandom(12)
        key = self._derive_key(context, self.key_version)
        ct = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), context.encode("utf-8"))
        blob = base64.urlsafe_b64encode(nonce + ct).decode("ascii")
        return f"v{self.key_version}:{blob}"

    def decrypt(self, token: str, context: str = "oauth_credential") -> str:
        if not token:
            return ""
        if ":" not in token or not token.startswith("v"):
            raise ValueError("Malformed encrypted envelope.")
        ver_part, b64_part = token.split(":", 1)
        version = int(ver_part[1:])
        raw = base64.urlsafe_b64decode(b64_part.encode("ascii"))
        nonce, ct = raw[:12], raw[12:]
        key = self._derive_key(context, version)
        pt = AESGCM(key).decrypt(nonce, ct, context.encode("utf-8"))
        return pt.decode("utf-8")


def get_cipher() -> EnvelopeCipher:
    s = get_settings()
    return EnvelopeCipher(s.drivebank_master_key, s.drivebank_key_version)


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    kdf = Scrypt(salt=salt, length=32, n=2**14, r=8, p=1)
    digest = kdf.derive(password.encode("utf-8"))
    return f"scrypt$16384$8$1${base64.b64encode(salt).decode()}${base64.b64encode(digest).decode()}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        alg, n_s, r_s, p_s, salt_b64, dig_b64 = encoded.split("$")
        if alg != "scrypt":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(dig_b64)
        kdf = Scrypt(salt=salt, length=len(expected), n=int(n_s), r=int(r_s), p=int(p_s))
        actual = kdf.derive(password.encode("utf-8"))
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def sha256_hex(value: str | bytes) -> str:
    data = value.encode("utf-8") if isinstance(value, str) else value
    return hashlib.sha256(data).hexdigest()


def generate_connector_credential(prefix_kind: str = "muse") -> Tuple[str, str, str]:
    """Returns (full_token, prefix, secret_sha256). Supports Muse and generic AI agent prefixes."""
    tag = "agent" if prefix_kind == "agent" else "muse"
    prefix = secrets.token_hex(4)
    secret_part = secrets.token_urlsafe(32)
    full_token = f"dbk_{tag}_{prefix}_{secret_part}"
    return full_token, prefix, sha256_hex(full_token)


def parse_connector_prefix(token: str) -> Optional[str]:
    if not (token.startswith("dbk_muse_") or token.startswith("dbk_agent_")):
        return None
    parts = token.split("_", 3)
    if len(parts) != 4:
        return None
    return parts[2]


def generate_hyperdisk_credential() -> Tuple[str, str, str]:
    """Returns (full_token, prefix, secret_sha256) for scoped HyperDisk X desktop mounts."""
    prefix = secrets.token_hex(4)
    secret_part = secrets.token_urlsafe(32)
    full_token = f"dbk_hd_{prefix}_{secret_part}"
    return full_token, prefix, sha256_hex(full_token)


def parse_hyperdisk_prefix(token: str) -> Optional[str]:
    if not token.startswith("dbk_hd_"):
        return None
    parts = token.split("_", 3)
    if len(parts) != 4:
        return None
    return parts[2]


def create_access_jwt(user_id: str, session_id: str, role_names: list[str]) -> Tuple[str, str, datetime]:
    settings = get_settings()
    csrf_token = secrets.token_urlsafe(24)
    expires_at = utcnow() + timedelta(hours=settings.drivebank_session_ttl_hours)
    payload = {
        "sub": user_id,
        "sid": session_id,
        "roles": role_names,
        "csrf": csrf_token,
        "iat": int(utcnow().timestamp()),
        "exp": int(expires_at.timestamp()),
        "iss": "drivebank-ultimate",
    }
    encoded = jwt.encode(payload, settings.drivebank_jwt_secret, algorithm="HS256")
    return encoded, csrf_token, expires_at


def decode_access_jwt(token: str) -> Dict[str, Any]:
    settings = get_settings()
    return jwt.decode(
        token,
        settings.drivebank_jwt_secret,
        algorithms=["HS256"],
        issuer="drivebank-ultimate",
    )


def generate_totp_secret() -> str:
    return pyotp.random_base32()


def verify_totp_code(secret: str, code: str) -> bool:
    totp = pyotp.TOTP(secret)
    return bool(totp.verify(code.strip(), valid_window=1))


def redact_sensitive(obj: Any) -> Any:
    """Recursively redact secrets/tokens before writing to logs or audit trails."""
    if isinstance(obj, dict):
        out: Dict[str, Any] = {}
        for k, v in obj.items():
            if SENSITIVE_KEYS_RE.search(str(k)):
                out[k] = "[REDACTED]"
            else:
                out[k] = redact_sensitive(v)
        return out
    if isinstance(obj, list):
        return [redact_sensitive(x) for x in obj]
    if isinstance(obj, str):
        if (
            obj.startswith("dbk_muse_")
            or obj.startswith("dbk_agent_")
            or obj.startswith("dbk_hd_")
            or obj.startswith("ya29.")
            or obj.startswith("1//")
        ):
            return "[REDACTED_TOKEN]"
    return obj


def sanitize_virtual_name(name: str) -> str:
    """Validate and sanitize a single virtual file/folder segment without path traversal."""
    cleaned = (name or "").strip()
    if not cleaned or cleaned in {".", ".."}:
        raise ValueError("Invalid file or folder name.")
    if "/" in cleaned or "\\" in cleaned or "\x00" in cleaned:
        raise ValueError("Path separators and null bytes are forbidden in item names.")
    if len(cleaned) > 255:
        raise ValueError("Item name exceeds 255 characters.")
    return cleaned


def normalize_virtual_path(vpath: str) -> str:
    """Normalize a DriveBank virtual path and strictly reject traversal."""
    if not vpath or "\x00" in vpath:
        raise ValueError("Invalid virtual path.")
    raw = vpath.replace("\\", "/").strip()
    if not raw.startswith("/"):
        raw = "/" + raw
    parts = []
    for seg in raw.split("/"):
        if not seg or seg == ".":
            continue
        if seg == "..":
            raise ValueError("Path traversal ('..') is strictly forbidden.")
        parts.append(seg)
    normalized = "/" + "/".join(parts)
    if normalized == "/":
        return "/DriveBank"
    if not (normalized == "/DriveBank" or normalized.startswith("/DriveBank/")):
        normalized = "/DriveBank" + normalized
    return str(PurePosixPath(normalized))


ALLOWED_GOOGLE_HOSTS = {
    "accounts.google.com",
    "oauth2.googleapis.com",
    "www.googleapis.com",
    "content.googleapis.com",
}


def validate_outbound_url_no_ssrf(url: str, allow_google_only: bool = False) -> str:
    """Prevent SSRF against loopback, link-local, RFC1918, cloud metadata (169.254.169.254), and non-HTTPS schemes."""
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise ValueError("Outbound requests must use HTTPS.")
    host = (parsed.hostname or "").lower()
    if not host:
        raise ValueError("Outbound URL missing hostname.")
    if host in {"localhost", "metadata.google.internal", "169.254.169.254"}:
        raise ValueError("Outbound SSRF target blocked.")
    try:
        ip = ipaddress.ip_address(host)
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            raise ValueError("Outbound private/internal IP blocked by SSRF guard.")
    except ValueError as exc:
        if "SSRF" in str(exc):
            raise
    if allow_google_only and not (
        host in ALLOWED_GOOGLE_HOSTS
        or host.endswith(".googleapis.com")
        or host.endswith(".googleusercontent.com")
    ):
        raise ValueError(f"Host '{host}' is not an authorized Google API endpoint.")
    return url


def compute_audit_hash(prev_hash: Optional[str], payload: Dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, default=str)
    return sha256_hex(f"{prev_hash or 'GENESIS'}|{canonical}")
