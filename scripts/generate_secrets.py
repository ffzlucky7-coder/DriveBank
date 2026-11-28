#!/usr/bin/env python3
"""Generate fresh cryptographic secrets for a self-hosted DriveBank `.env` file."""

from __future__ import annotations

import base64
import secrets


def main() -> None:
    master_key = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    jwt_secret = secrets.token_hex(32)
    pg_password = secrets.token_urlsafe(24)
    redis_password = secrets.token_urlsafe(24)

    print("# Paste into your private .env file (never commit to Git):")
    print(f"DRIVEBANK_MASTER_KEY={master_key}")
    print(f"DRIVEBANK_JWT_SECRET={jwt_secret}")
    print(f"POSTGRES_PASSWORD={pg_password}")
    print(f"REDIS_PASSWORD={redis_password}")


if __name__ == "__main__":
    main()
