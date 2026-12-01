# DriveBank HyperDisk X — Virtual Filesystem Compatibility Report

## 1. Test Environment & Toolchain Verified

| Component | Verified Observation |
| --- | --- |
| Operating System | Windows x64 (`Developer Mode: False`, `IsUserAnAdmin: False`) |
| Virtual Filesystem Driver | WinFsp `2026` (`C:\Program Files (x86)\WinFsp\bin\winfsp-x64.dll`) |
| VFS / Cloud Mount Engine | `rclone v1.76.0` (Windows `amd64`, `--vfs-cache-mode full`, `--file-perms 0777`, `--dir-perms 0777`) |
| Origin Adapter | Worker-thread authenticated loopback WebDAV bridge (`127.0.0.1`) forwarding to DriveBank FastAPI (`webdav.py` + `hyperdisk.py`) with `dbk_hd_*` + `X-HyperDisk-Device-Id` |
| Healthy Cache Volumes Probed | NTFS sparse-capable fixed volumes (`C:\`, `D:\`) via Win32 `GetVolumeInformationW` (`FILE_SUPPORTS_SPARSE_FILES`) |
| Rejected Volumes Probed | `E:\` (`FAT`) and `G:\` (`FAT32`) rejected automatically by `DiskSafetyGuard` |

---

## 2. Filesystem & Operations Compatibility Matrix

| Operation / Scenario | Status | Measured Evidence / Notes |
| --- | --- | --- |
| Mount & Drive Letter Assignment (`H:\`) | PASS | Clean WinFsp volume (`HyperDisk X`) online in `< 500 ms` with Z: Drive untouched |
| Directory Enumeration (`MKCOL` + `PROPFIND`) | PASS | Multi-level directory trees and percent-encoded href collections |
| Unicode & Non-ASCII Filenames | PASS | Created, enumerated, and verified `Café_Studio_日本語_🧪.txt` (`unicodeOk: true`) |
| Nested Standard Win32 Paths (`<= 250` chars) | PASS | Created, read, and verified 250-character path under `H:\Applications\CompatMatrix\...` |
| Extended-Length Win32 Paths (`\\?\` prefix) | PASS | Verified `extLongPathOk: true` using extended path prefix; non-extended paths above 260 chars depend on OS `LongPathsEnabled` policy |
| Sequential Create / Read / Write & 0-Byte Files | PASS | 0-byte `empty.flag` returns `HTTP 200` empty payload; binary PUT/GET verified |
| Atomic Temp + Rename & `MOVE` / `COPY` / `DELETE` | PASS | `config.json.tmp` -> `config.json`, overwrite replace, `COPY`, and `DELETE` (`atomicOk: true`) |
| Concurrent Open Read Handles | PASS | Simultaneous handle reads at distinct offsets verified (`concurrentOk: true`) |
| NTFS Sparse File Storage Allocation | PASS | `24.00 MiB` (`25,165,824` B) file queried via `GetCompressedFileSizeW` after random 4 KiB seeks consumed **`196,608` B (`192 KiB`)** physical SSD (`99.2%` sparse savings) |
| Executable Image Mapping (`AppRunner.exe` + `AppCore.dll`) | PASS | Native PE binaries executed cleanly directly from mounted volume (`--file-perms 0777`) |
| `ETag` Revision Invalidation | PASS | Backend WebDAV overwrite incremented version/ETag; stale local cache invalidated and refreshed payload verified (`etagRevisionOk: true`) |
| Unclean Crash Auto-Recovery | PASS | `SIGKILL` against active `rclone` child triggered `HyperDiskMountSupervisor` backoff reconnect -> `H:\` automatically remounted (`crashRecovered: true`, `reconnectCount: 1`) |
| Restart Mount Adoption | PASS | Fresh `HyperDiskEngine` instance adopted existing healthy daemon via `hyperdisk-mount.pid.json` (`mountAdoptedOnRestart: true`) |
| Unprivileged Hybrid Mode Symlinks vs Junctions | PASS | With `Developer Mode: False`, file symlinks are skipped safely and **unprivileged NTFS Directory Junctions** (`Assets\`) succeed cleanly (`junctionActiveWithoutDevMode: true`) |

---

## 3. Architectural Catch Resolved During Validation

1. **Same-Process Loopback Event-Loop Deadlock (Resolved)**: Running synchronous `fs.*Sync` operations on `H:\` inside the same Node event loop hosting `HyperDiskLoopbackBridge` deadlocks `rclone` `PROPFIND` HTTP requests. Moving the loopback HTTP server into a dedicated `node:worker_threads` OS thread (`loopbackBridgeWorkerSource.ts`) eliminated event-loop blocking permanently.
2. **Eager Multi-Stream Read Amplification (Resolved)**: Passing `--vfs-read-chunk-streams 6` caused `rclone v1.76.0` to hydrate a full `16 MiB` random-access file sequentially on sparse seeks. Disabling multi-stream read-ahead (`0`) for `low_bandwidth` and `balanced` profiles restored true sparse allocation (**`192 KiB` physical out of `24 MiB` logical**) and cut upstream transfers dramatically.
3. **Reconnect Counter Reset Bug (Resolved)**: `HyperDiskMountSupervisor` previously zeroed `reconnectAttempts` on every mount completion, masking recovery telemetry. Split tracking into `consecutiveFailures` (backoff reset) and monotonic `totalReconnectCount`.

---

## 4. Known WinFsp / Virtual Filesystem Differences vs Native NTFS

- **Kernel-Mode Anti-Cheat & Kernel Drivers (`.sys`)**: Drivers cannot load directly from user-mode WinFsp filesystems; flagged automatically as `unsupported_anti_cheat` or `incompatible`.
- **Advisory vs Mandatory Byte-Range Locking**: Windows SMB/native NTFS strict opportunistic locks and USNs do not map 1:1 over WebDAV-backed user-mode mounts; mutating databases or exclusive lock-heavy IDEs should use `Full Local` or `Hybrid Optimized` mode.
- **Standard-User Long Paths >260 chars**: Applications that do not declare a `longPathAware` manifest or use `\\?\` paths remain subject to Windows `MAX_PATH` unless Windows `LongPathsEnabled` is enabled system-wide.
