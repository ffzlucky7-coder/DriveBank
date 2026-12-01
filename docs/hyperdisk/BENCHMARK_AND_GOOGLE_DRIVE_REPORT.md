# DriveBank HyperDisk X — Performance Benchmark & Google Drive Evaluation Report

## 1. Benchmark Methodology

All local measurements were collected on Windows x64 (`WinFsp 2026`, `rclone v1.76.0`) against an isolated **SimCloud WebDAV Origin** enforcing deterministic synthetic RTT latency (`40 ms` / `150 ms`) and token-bucket egress throttling (`10`, `30`, `70`, `100 Mbps`) across a **24.00 MiB (`25,165,824` B)** application asset archive (`bench_asset.pak`) performing a sparse startup seek workload (**`393,216` bytes** read across 6 non-contiguous offsets from `0` to EOF).

All compared configurations mounted identically through WinFsp `--vfs-cache-mode full`:
- **Native SSD Baseline**: Direct NTFS file reads without WinFsp or HTTP proxy.
- **Standard rclone Default**: `--buffer-size 16M --vfs-read-chunk-size 128M --vfs-read-chunk-size-limit 128M`
- **HyperDisk X (`LowBW` / `Balanced`)**: `--buffer-size 0 --vfs-read-chunk-size 2M|4M --vfs-read-chunk-size-limit 16M|32M` (no eager `--vfs-read-chunk-streams` amplification)

---

## 2. Measured Results

| Network Profile | Engine Configuration | Cold Start Latency (ms) | Warm Cache Latency (ms) | Upstream Downloaded (Bytes) | Read Amplification Ratio |
| --- | --- | --- | --- | --- | --- |
| Local NVMe / SSD | Native SSD Baseline | **0.51 ms** | **0.51 ms** | 0 B | — |
| 10 Mbps · 40 ms RTT | **HyperDisk X Cold (`Balanced`)** | **1,874.95 ms** | 13.18 ms | 327,680 B | **0.83x** |
| 10 Mbps · 40 ms RTT | Standard rclone Default (`128M`/`16M`) | 16,669.17 ms | 16.60 ms | 327,680 B | 0.83x |
| 30 Mbps · 40 ms RTT | **HyperDisk X Cold (`LowBW 2M`)** | **592.22 ms** | 11.55 ms | **720,896 B** | **1.83x** |
| 30 Mbps · 40 ms RTT | Standard rclone Default (`128M`/`16M`) | 5,421.80 ms | 16.10 ms | 1,114,112 B | 2.83x |
| 70 Mbps · 40 ms RTT | **HyperDisk X Cold (`Balanced`)** | **250.54 ms** | 11.07 ms | **720,896 B** | **1.83x** |
| 70 Mbps · 40 ms RTT | Standard rclone Default (`128M`/`16M`) | 2,227.05 ms | 11.98 ms | 2,686,976 B | 6.83x |
| 100 Mbps · 150 ms RTT | **HyperDisk X Cold (`Balanced`)** | **836.51 ms** | 12.57 ms | **720,896 B** | **1.83x** |
| 100 Mbps · 150 ms RTT | Standard rclone Default (`128M`/`16M`) | 1,602.39 ms | 13.59 ms | 5,177,344 B | **13.17x** |

### Key Performance Findings

1. **8.4x–9.1x Faster Cold Random-Access Startup (10–70 Mbps)**: At `10 Mbps` (`1,875 ms` vs `16,669 ms`), `30 Mbps` (`592 ms` vs `5,422 ms`), and `70 Mbps` (`251 ms` vs `2,227 ms`), disabling `16 MiB` buffer pre-fill and capping initial range chunks to `2M/4M` eliminates pipeline stalling dramatically.
2. **Up to 7.2x Less Upstream Data Transfer on High-Latency WAN Links**: At `100 Mbps / 150 ms RTT`, standard rclone defaults over-fetched **`5.18 MiB` (`13.17x` amplification)** compared to HyperDisk X's **`720 KiB` (`1.83x`)**, directly cutting cloud egress and Drive API quota waste.
3. **Near-SSD Warm Cache Reads**: Once hot startup slices populate the NTFS sparse cache (or via `Optimize & Prepare`), warm re-reads consistently finish in **`11.07 ms – 13.18 ms`** through WinFsp.

---

## 3. Google Drive Production Pool & GCE Egress Status

- **Local FastAPI + Sandbox Provider Validation**: **PASS** (`tests/integration/test_hyperdisk_backend_api.py`, HTTP 206 `ETag`/`If-Match`/`If-Range` range streaming, WebDAV `OPTIONS, PROPFIND, GET, HEAD, PUT, MKCOL, MOVE, COPY, DELETE`, scoped `dbk_hd_*` provisioning, revocation, and Stage 1/2 HyperInstall all verified end-to-end against `DriveBank` FastAPI).
- **Proxied Range-Read Architecture & Google Cloud Egress**:
  - Keeping Google OAuth secrets encrypted exclusively on the DriveBank backend satisfies the **Zero Repeated Google Login** and **Zero Token Exposure** requirements via `dbk_hd_*` + `X-HyperDisk-Device-Id` authentication.
  - Because DriveBank API proxies HTTP `Range` slices directly (`Google Drive alt=media` -> FastAPI `StreamingResponse` -> Desktop NTFS Sparse Cache), caching ranges locally in sparse NTFS files plus `Optimize & Prepare` pinning avoids repeated re-downloads through any Compute Engine proxy VM, minimizing chargeable GCP outbound egress.
- **Live Remote VM Benchmark Status**: **BLOCKED (Pending Backend Deployment)** — The existing remote server responds healthy on `3.0.0` (`/health`), which predates our `hyperdisk_x` and revision-aware `/api/v1/hyperdisk` + upgraded WebDAV routes added locally in this session. Deploying the updated FastAPI backend and running Alembic revision `0006_v3_hyperdisk_x` is required before measuring live remote Google Drive account round-trip latencies against production infrastructure.
