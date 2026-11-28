from __future__ import annotations

import os
import secrets
from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_data_root() -> Path:
    base = Path(os.environ.get("DRIVEBANK_DATA_ROOT", Path.cwd() / ".drivebank_data"))
    base.mkdir(parents=True, exist_ok=True)
    return base


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    drivebank_env: str = Field(default="development")
    drivebank_app_name: str = Field(default="DriveBank")
    drivebank_version: str = Field(default="3.0.0")
    drivebank_api_protocol_version: str = Field(default="3.0")
    drivebank_min_desktop_version: str = Field(default="2.0.0")
    drivebank_min_server_version: str = Field(default="3.0.0")
    drivebank_public_url: str = Field(default="http://127.0.0.1:8000")
    drivebank_api_url: str = Field(default="http://127.0.0.1:8000/api/v1")
    drivebank_mcp_url: str = Field(default="http://127.0.0.1:8000/mcp")

    # Cryptography & Auth
    drivebank_master_key: str = Field(
        default_factory=lambda: secrets.token_urlsafe(32)
    )
    drivebank_key_version: int = Field(default=1)
    drivebank_jwt_secret: str = Field(
        default_factory=lambda: secrets.token_hex(32)
    )
    drivebank_session_ttl_hours: int = Field(default=24)
    drivebank_session_cookie_secure: bool = Field(default=False)
    drivebank_cors_origins: str = Field(
        default="http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,app://drivebank"
    )

    # Initial Admin Bootstrap
    drivebank_bootstrap_admin_email: str = Field(default="admin@drivebank.local")
    drivebank_bootstrap_admin_password: str = Field(default="")

    # Database & Redis
    database_url: str = Field(
        default_factory=lambda: f"sqlite+aiosqlite:///{(_default_data_root() / 'drivebank.db').as_posix()}"
    )
    redis_url: str = Field(default="")

    # Google OAuth 2.0
    google_oauth_client_id: str = Field(default="")
    google_oauth_client_secret: str = Field(default="")
    google_oauth_redirect_uri: str = Field(
        default="http://127.0.0.1:8000/api/v1/google-accounts/oauth/callback"
    )
    google_oauth_publishing_status: str = Field(default="testing")

    # Storage, Transfers, Telemetry & Bounded Cache
    drivebank_staging_dir: str = Field(
        default_factory=lambda: str(_default_data_root() / "staging")
    )
    drivebank_cache_dir: str = Field(
        default_factory=lambda: str(_default_data_root() / "cache")
    )
    drivebank_provider_sandbox_dir: str = Field(
        default_factory=lambda: str(_default_data_root() / "sandbox_providers")
    )
    drivebank_releases_dir: str = Field(
        default_factory=lambda: str(Path.cwd() / "releases")
    )
    drivebank_enable_test_sandbox_provider: bool = Field(default=False)
    drivebank_max_local_cache_bytes: int = Field(default=10 * 1024 * 1024 * 1024)
    drivebank_upload_chunk_bytes: int = Field(default=16 * 1024 * 1024)
    drivebank_large_upload_chunk_bytes: int = Field(default=32 * 1024 * 1024)
    drivebank_stream_chunk_bytes: int = Field(default=1024 * 1024)
    drivebank_stall_timeout_seconds: int = Field(default=45)
    drivebank_live_speed_window_seconds: int = Field(default=12)
    drivebank_reservation_ttl_seconds: int = Field(default=7200)
    drivebank_default_allocation_policy: str = Field(default="max_available")
    drivebank_max_single_file_bytes: int = Field(default=5 * 1024 * 1024 * 1024 * 1024)  # 5 TB Google Drive per-file max

    # Presentation History Retention & Signed Desktop Updates
    drivebank_transfer_history_retention_days: int = Field(default=90)
    drivebank_muse_activity_retention_days: int = Field(default=90)
    drivebank_update_public_key_pem: str = Field(default="")
    drivebank_github_releases_repo: str = Field(default="lucky-kuntal/DriveBank")

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.drivebank_cors_origins.split(",") if o.strip()]

    def ensure_directories(self) -> None:
        for p in (
            self.drivebank_staging_dir,
            self.drivebank_cache_dir,
            self.drivebank_releases_dir,
        ):
            Path(p).mkdir(parents=True, exist_ok=True)
        if self.drivebank_enable_test_sandbox_provider:
            Path(self.drivebank_provider_sandbox_dir).mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    s = Settings()
    s.ensure_directories()
    return s
