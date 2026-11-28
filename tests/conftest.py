from __future__ import annotations

import os
from pathlib import Path
from typing import Iterator

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def test_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    data_root = tmp_path / "drivebank_test_data"
    data_root.mkdir(parents=True, exist_ok=True)
    db_file = data_root / "test.db"

    monkeypatch.setenv("DRIVEBANK_ENV", "test")
    monkeypatch.setenv("DRIVEBANK_DATA_ROOT", str(data_root))
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_file.as_posix()}")
    monkeypatch.setenv("DRIVEBANK_MASTER_KEY", "test-master-key-32-bytes-minimum-secret!!")
    monkeypatch.setenv("DRIVEBANK_JWT_SECRET", "test-jwt-secret-32-bytes-minimum-secret!!")
    monkeypatch.setenv("DRIVEBANK_STAGING_DIR", str(data_root / "staging"))
    monkeypatch.setenv("DRIVEBANK_CACHE_DIR", str(data_root / "cache"))
    monkeypatch.setenv("DRIVEBANK_PROVIDER_SANDBOX_DIR", str(data_root / "sandbox"))
    monkeypatch.setenv("DRIVEBANK_RELEASES_DIR", str(data_root / "releases"))
    monkeypatch.setenv("DRIVEBANK_ENABLE_TEST_SANDBOX_PROVIDER", "true")
    monkeypatch.setenv("DRIVEBANK_UPLOAD_CHUNK_BYTES", str(1024 * 1024))

    from drivebank_api.core.config import get_settings
    from drivebank_api.core.database import reset_db_state
    from drivebank_api.middleware.auth import rate_limiter
    from drivebank_api.services.events import event_bus

    get_settings.cache_clear()
    reset_db_state(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    rate_limiter._buckets.clear()
    event_bus.reset_for_tests()
    yield data_root
    event_bus.reset_for_tests()
    get_settings.cache_clear()


@pytest.fixture()
def client(test_env: Path) -> Iterator[TestClient]:
    from drivebank_api.main import create_app

    app = create_app()
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def admin_headers(client: TestClient) -> dict[str, str]:
    r = client.post(
        "/api/v1/auth/setup",
        json={
            "email": "admin@drivebank.local",
            "password": "StrongAdminPassword!2026",
            "full_name": "Test Principal Admin",
        },
    )
    assert r.status_code == 201, r.text
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@drivebank.local", "password": "StrongAdminPassword!2026"},
    )
    assert login.status_code == 200, login.text
    tok = login.json()["access_token"]
    csrf = login.json()["csrf_token"]
    return {"Authorization": f"Bearer {tok}", "X-CSRF-Token": csrf}
