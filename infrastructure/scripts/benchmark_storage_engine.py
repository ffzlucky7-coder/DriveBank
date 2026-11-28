"""Real performance benchmark for DriveBank metadata indexing, search latency, and streaming throughput."""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
import time
import tracemalloc
from pathlib import Path

from fastapi.testclient import TestClient


def run_benchmarks() -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        os.environ["DRIVEBANK_ENV"] = "benchmark"
        os.environ["DRIVEBANK_DATA_ROOT"] = str(root)
        os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{(root / 'bench.db').as_posix()}"
        os.environ["DRIVEBANK_MASTER_KEY"] = "benchmark-master-key-32-bytes-minimum!!"
        os.environ["DRIVEBANK_JWT_SECRET"] = "benchmark-jwt-secret-32-bytes-minimum!!"
        os.environ["DRIVEBANK_STAGING_DIR"] = str(root / "staging")
        os.environ["DRIVEBANK_CACHE_DIR"] = str(root / "cache")
        os.environ["DRIVEBANK_PROVIDER_SANDBOX_DIR"] = str(root / "sandbox")
        os.environ["DRIVEBANK_ENABLE_TEST_SANDBOX_PROVIDER"] = "true"
        os.environ["DRIVEBANK_UPLOAD_CHUNK_BYTES"] = str(4 * 1024 * 1024)

        from drivebank_api.core.config import get_settings
        from drivebank_api.core.database import get_session_factory, reset_db_state
        from drivebank_api.main import create_app
        from drivebank_api.models.entities import VirtualFile, VirtualFolder

        get_settings.cache_clear()
        reset_db_state(os.environ["DATABASE_URL"])

        app = create_app()
        with TestClient(app) as client:
            client.post(
                "/api/v1/auth/setup",
                json={"email": "bench@drivebank.local", "password": "BenchAdminPassword!2026"},
            )
            tok = client.post(
                "/api/v1/auth/login",
                json={"email": "bench@drivebank.local", "password": "BenchAdminPassword!2026"},
            ).json()["access_token"]
            hdr = {"Authorization": f"Bearer {tok}"}

            # Connect 10 simulated 5 TB accounts (= 50 TB aggregate bank)
            tb = 1024**4
            for idx in range(1, 11):
                client.post(
                    "/api/v1/google-accounts/sandbox",
                    headers=hdr,
                    json={
                        "email": f"drive{idx:02d}@drivebank.io",
                        "display_name": f"Google Drive {idx:02d}",
                        "limit_bytes": 5 * tb,
                        "usage_bytes": 0,
                        "reserve_bytes": 0,
                    },
                )

            # Seed 5,000 virtual metadata records in batch and measure indexed search latency
            import asyncio

            async def _seed_metadata():
                factory = get_session_factory()
                async with factory() as db:
                    from sqlalchemy import select
                    exp = (
                        await db.execute(select(VirtualFolder).where(VirtualFolder.virtual_path == "/DriveBank/Exports"))
                    ).scalar_one()
                    db.add_all(
                        [
                            VirtualFile(
                                folder_id=exp.id,
                                name=f"render_asset_{i:05d}.mp4",
                                mime_type="video/mp4",
                                size_bytes=104857600,
                                ownership="indexed_existing",
                                write_authorized=False,
                            )
                            for i in range(5000)
                        ]
                    )
                    await db.commit()

            t_idx0 = time.perf_counter()
            asyncio.run(_seed_metadata())
            batch_index_ms = round((time.perf_counter() - t_idx0) * 1000.0, 2)

            t_s0 = time.perf_counter()
            s_resp = client.get("/api/v1/files/search?q=render_asset_042&limit=50", headers=hdr)
            search_latency_ms = round((time.perf_counter() - t_s0) * 1000.0, 2)
            assert s_resp.status_code == 200 and s_resp.json()["count"] > 0

            sum_resp = client.get("/api/v1/storage/summary", headers=hdr).json()

            # Measure 32 MB chunked streaming upload + SHA-256 verification & peak heap
            blob = os.urandom(32 * 1024 * 1024)
            sha = hashlib.sha256(blob).hexdigest()
            tracemalloc.start()
            t_up0 = time.perf_counter()
            sess = client.post(
                "/api/v1/files/upload-sessions",
                headers=hdr,
                json={
                    "folder_path": "/DriveBank/Video Renders",
                    "filename": "bench_32mb_4k.mp4",
                    "total_bytes": len(blob),
                    "mime_type": "video/mp4",
                    "expected_sha256": sha,
                },
            ).json()
            sid = sess["upload_session_id"]
            csz = sess["chunk_size_bytes"]
            off = 0
            while off < len(blob):
                r = client.put(
                    f"/api/v1/files/upload-sessions/{sid}/chunks?offset={off}",
                    headers={**hdr, "Content-Type": "application/octet-stream"},
                    content=blob[off : off + csz],
                )
                off = r.json()["received_bytes"]
            fin = client.post(f"/api/v1/files/upload-sessions/{sid}/finalize", headers=hdr)
            up_sec = max(0.001, time.perf_counter() - t_up0)
            _, peak_bytes = tracemalloc.get_traced_memory()
            tracemalloc.stop()
            assert fin.status_code == 200

            return {
                "accounts_tested": 10,
                "aggregate_capacity_tb": round(sum_resp["verified_aggregate_bytes"] / tb, 2),
                "metadata_records_seeded": 5000,
                "batch_metadata_insert_ms": batch_index_ms,
                "internal_summary_query_ms": sum_resp["internal_metadata_latency_ms"],
                "global_search_5k_records_ms": search_latency_ms,
                "streaming_upload_size_mb": 32.0,
                "local_streaming_throughput_mbps": round(32.0 / up_sec, 2),
                "python_peak_traced_heap_mb": round(peak_bytes / (1024 * 1024), 2),
                "note": "Internal disk/loopback benchmark only; production Google Drive throughput depends on ISP/GCE network and Google Drive API rate limits.",
            }


if __name__ == "__main__":
    print(json.dumps(run_benchmarks(), indent=2))
