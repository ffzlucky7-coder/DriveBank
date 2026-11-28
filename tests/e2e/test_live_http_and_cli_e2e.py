from __future__ import annotations

import hashlib
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _wait_ready(url: str, timeout_s: float = 20.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            r = httpx.get(f"{url}/health", timeout=1.5)
            if r.status_code == 200:
                return
        except Exception:
            pass
        time.sleep(0.25)
    raise RuntimeError(f"Server at {url} did not become ready within {timeout_s}s")


def test_real_subprocess_server_cli_sync_and_restart_persistence(tmp_path: Path):
    """Spawns a real uvicorn server process, executes the real `drivebank` CLI binary, and verifies DB recovery after restart."""
    port = _free_port()
    base_url = f"http://127.0.0.1:{port}"
    data_dir = tmp_path / "live_e2e_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    db_path = data_dir / "live.db"

    env = os.environ.copy()
    env.update(
        {
            "DRIVEBANK_ENV": "development",
            "DRIVEBANK_DATA_ROOT": str(data_dir),
            "DATABASE_URL": f"sqlite+aiosqlite:///{db_path.as_posix()}",
            "DRIVEBANK_MASTER_KEY": "live-e2e-master-key-32-bytes-minimum!!",
            "DRIVEBANK_JWT_SECRET": "live-e2e-jwt-secret-32-bytes-minimum!!",
            "DRIVEBANK_PUBLIC_URL": base_url,
            "DRIVEBANK_API_URL": f"{base_url}/api/v1",
            "DRIVEBANK_MCP_URL": f"{base_url}/mcp",
            "DRIVEBANK_STAGING_DIR": str(data_dir / "staging"),
            "DRIVEBANK_CACHE_DIR": str(data_dir / "cache"),
            "DRIVEBANK_PROVIDER_SANDBOX_DIR": str(data_dir / "sandbox"),
            "DRIVEBANK_RELEASES_DIR": str(data_dir / "releases"),
            "DRIVEBANK_ENABLE_TEST_SANDBOX_PROVIDER": "true",
            "DRIVEBANK_CONFIG_DIR": str(tmp_path / "cli_cfg"),
        }
    )

    server_cmd = [
        sys.executable,
        "-m",
        "uvicorn",
        "drivebank_api.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
    ]

    proc1 = subprocess.Popen(server_cmd, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        _wait_ready(base_url)

        # Bootstrap admin & sandbox Drive account + Muse connector over real HTTP
        with httpx.Client(base_url=f"{base_url}/api/v1", timeout=30.0) as http:
            assert http.post(
                "/auth/setup",
                json={"email": "admin@drivebank.local", "password": "LiveAdminPassword!2026"},
            ).status_code == 201
            tok_admin = http.post(
                "/auth/login",
                json={"email": "admin@drivebank.local", "password": "LiveAdminPassword!2026"},
            ).json()["access_token"]
            ah = {"Authorization": f"Bearer {tok_admin}"}

            http.post(
                "/google-accounts/sandbox",
                headers=ah,
                json={"email": "live01@drivebank.io", "display_name": "Live Sandbox 01", "limit_bytes": 5 * 1024**4, "reserve_bytes": 0},
            )
            conn_res = http.post(
                "/connectors",
                headers=ah,
                json={
                    "name": "Muse Live CLI",
                    "workspace_slug": "Muse-Live",
                    "integration_type": "universal",
                },
            ).json()
            muse_token = conn_res["scoped_credential_once"]

        # Run real `drivebank` CLI subprocess commands
        def run_cli(*args: str) -> subprocess.CompletedProcess[str]:
            return subprocess.run(
                [sys.executable, "-m", "drivebank_cli.main", *args],
                env=env,
                capture_output=True,
                text=True,
                check=True,
            )

        run_cli("login", "--url", base_url, "--token", muse_token)
        assert "healthy" in run_cli("doctor").stdout.lower()
        run_cli("projects", "--create", "LiveRenderProj", "--workspace", "Muse-Live")

        sample_video = tmp_path / "clip_4k.mp4"
        raw_bytes = os.urandom(4 * 1024 * 1024)
        sample_video.write_bytes(raw_bytes)
        expected_sha = hashlib.sha256(raw_bytes).hexdigest()

        run_cli("upload", str(sample_video), "/DriveBank/Projects/Muse-Live/LiveRenderProj/renders")
        search_out = run_cli("search", "clip_4k.mp4").stdout
        assert "clip_4k.mp4" in search_out

        # Folder sync test (upload-only + two-way)
        sync_dir = tmp_path / "sync_folder"
        sync_dir.mkdir()
        (sync_dir / "scene_manifest.json").write_text('{"fps": 60}', encoding="utf-8")
        run_cli("sync", str(sync_dir), "/DriveBank/Projects/Muse-Live/LiveRenderProj/source", "--mode", "two-way")
    finally:
        proc1.terminate()
        proc1.wait(timeout=10)

    # Restart server on the same database and verify full persistence & SHA-256 integrity after restart!
    port2 = _free_port()
    base_url2 = f"http://127.0.0.1:{port2}"
    env["DRIVEBANK_PUBLIC_URL"] = base_url2
    env["DRIVEBANK_API_URL"] = f"{base_url2}/api/v1"
    proc2 = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "drivebank_api.main:app", "--host", "127.0.0.1", "--port", str(port2)],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        _wait_ready(base_url2)
        with httpx.Client(base_url=f"{base_url2}/api/v1", headers={"Authorization": f"Bearer {muse_token}"}, timeout=30.0) as http2:
            s_res = http2.get("/files/search", params={"q": "clip_4k.mp4"}).json()
            assert s_res["count"] == 1
            fid = s_res["results"][0]["id"]
            dl = http2.get(f"/files/{fid}/download")
            assert dl.status_code == 200
            assert hashlib.sha256(dl.content).hexdigest() == expected_sha
    finally:
        proc2.terminate()
        proc2.wait(timeout=10)
