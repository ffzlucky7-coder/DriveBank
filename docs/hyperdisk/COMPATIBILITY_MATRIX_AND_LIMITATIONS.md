# DriveBank HyperDisk X — Application Compatibility Matrix & Limitations

## 1. Compatibility Classification System

Every installed or registered application is inspected statically via DriveBank's header-only PE32/PE32+ analyzer (`peInspector.ts`) and host environment probe (`win32Bridge.ts`), then assigned one of seven classifications:

| Classification | Description | Recommended Execution Mode |
| --- | --- | --- |
| `verified_compatible` | Verified clean runtime (or creative asset library) + passed 60s stability gate or pure streamed assets | `hybrid_optimized` or `cloud_direct` |
| `requires_prepare` | Compatible workload > 512 MiB whose startup slice should be pre-warmed via `Optimize & Prepare` | `hybrid_optimized` |
| `requires_hybrid_mode` | Desktop runtime > 256 MiB requiring local `.exe`/`.dll` runtime + Directory Junction asset streaming | `hybrid_optimized` |
| `experimental` | Clean PE scan (`x64`/`x86`/`arm64`/`.NET`), awaiting first 60-second verified run | `hybrid_optimized` |
| `unsupported_anti_cheat` | Detects EasyAntiCheat, BattlEye, Riot Vanguard, GameGuard, or XIGNCODE3 | `full_local` (streaming disabled) |
| `unsupported_kernel_drm` | Detects kernel/anti-tamper DRM (Denuvo, SecuROM) incompatible with virtual mount relocation | `full_local` |
| `incompatible` | Bundles kernel `.sys` drivers requiring physical installation | `full_local` or native C: install |

---

## 2. HyperInstall Acceptance Test Records

### Stage 1: Purpose-Built Windows Installer (`Stage1Installer.exe`) + Native Multi-Module App (`AppRunner.exe` + `AppCore.dll`)
- **Target Destination**: `H:\Applications\Stage1Suite` (`/DriveBank/HyperDisk/Applications/Stage1Suite`)
- **PE Inspection**: Detected `.NET` managed assembly (`peArchitecture: "managed_dotnet"`), clean scan
- **Logical Footprint**: `50,340,410` bytes (`48.01 MiB`, including `48 MiB` `Assets\world.pak`)
- **Local SSD Footprint (Hybrid Optimized Before Reclaim)**: **`8,762` bytes (`8.56 KiB`)** for `AppCore.dll` + `AppRunner.exe` + configs; `Assets\` linked via **unprivileged NTFS Directory Junction** (`junctionActiveWithoutDevMode: true`)
- **Storage Saved**: `50,331,648` bytes (`48.00 MiB`, **99.98% local runtime saving**)
- **Cloud Sync & Manifest**: `manifestSha256: 167945bf65ad3795d511e80d4b0f746cfd977fa5fcfe1455dc929f4fd23897a7` verified via `/api/v1/hyperdisk/applications/sync-manifest`
- **Optimize & Prepare**: `stage: "ready"`
- **Execution Verification**: Launched `AppRunner.exe` -> verified `AppCore.dll` load, sparse range verification (`262,144` B across `0`, `1 MiB`, `24 MiB`, `47 MiB`), and writable user-data update (`LAUNCH_VERIFIED|262144|...`) with `85` parsed telemetry samples
- **Safe Space Reclaim**: `reclaimAppLocalSpace` freed `50,340,410` cached VFS bytes cleanly only after `verifiedSynced: true` confirmation

### Stage 2: Native x64 Windows Binary Portable Import (`rclone.exe`, `85.6 MB`)
- **Target Destination**: `H:\Applications\RclonePortable`
- **PE Inspection**: Detected `x64` native PE32+ executable (`peArchitecture: "x64"`)
- **Logical Footprint**: `85,647,905` bytes (`81.68 MiB`)
- **Execution Mode Tested**: `cloud_direct` + `Prepare` + `Launch`
- **Execution Result**: Clean launch & exit (`lastLaunchStatus: "exited_cleanly"`)

---

## 3. Execution Modes & Privilege Behavior

- **Hybrid Optimized (Default)**: Keeps hot binaries (`.exe`, `.dll`, `.ini`, `.cfg`, `.json`, `.manifest`, `<4 MiB` scripts) local under `%LOCALAPPDATA%\DriveBank\HyperDisk\HybridApps\<appKey>` and links bulky asset directories back to `H:\` via unprivileged **NTFS Directory Junctions** (`fs.symlinkSync(..., "junction")`). When Windows Developer Mode is disabled (`Developer Mode: False`), bulky root-level non-folder files are copied locally with an explicit UI/diagnostic warning instead of failing.
- **Cloud Direct (Gated)**: Streams all files through `H:\`. Disabled by default unless the application passes a 60-second stability verification run or the user explicitly enables `Experimental Cloud Direct` in HyperDisk Settings.
- **Full Local**: Mirrors all files cleanly to SSD while preserving cloud synchronization records.

---

## 4. Explicit Architectural Honesty & Limitations

- Computation runs **100% locally** on the user's CPU, GPU, RAM, and Windows OS; HyperDisk X virtualizes storage capacity, not GPU VRAM or remote execution.
- Anti-cheat games, kernel DRM titles, kernel driver packages, and exclusive byte-range-locked databases should remain on native NTFS (`Full Local` or C:/D:).
- Predictive Streaming automatically disables itself (`autoDisabled = true`) if measured hit accuracy drops below `15%` after `>= 50` dispatches so misprediction never wastes bandwidth.
