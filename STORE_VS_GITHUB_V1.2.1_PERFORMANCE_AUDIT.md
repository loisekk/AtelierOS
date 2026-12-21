# AtelierOS — Microsoft Store vs GitHub v1.2.1 Release Forensics & Performance Parity Audit

**Repository:** `loisekk/AtelierOS`  
**Audit Branch:** `fix/store-v1.2.2-performance-parity` (branched from `main` @ `ab9539d`)  
**Published GitHub Reference:** `v1.2.1` (tag `v1.2.1` -> commit `2b07ae4`, CI run `48027891520`)  
**Live Microsoft Store Reference:** `Loisekk.AtelierOS` (`1.2.1.0`, Product ID `9MSPJGC54T24`, PFN `Loisekk.AtelierOS_25h00r23592d4`)  
**Test Host:** Windows 11 Home Single Language (`26H2` x64), 12th Gen Intel Core i5-12450HX, `16 GiB` RAM, `1920x1080 @ 144 Hz`, Power Plan `Balanced`, EdgeWebView2 `158.0.4370.61`  
**Physical GPUs (DXGI Enumeration):**
- **GPU 0 (Integrated):** `Intel(R) UHD Graphics` (`Vendor=0x8086`, `Device=0x468B`, `128 MB` Dedicated, `8045 MB` Shared, `LUID=0x00000000_0x0001007a`)
- **GPU 1 (Discrete):** `NVIDIA GeForce RTX 3050 6GB Laptop GPU` (`Vendor=0x10DE`, `Device=0x25EC`, `6002 MB` Dedicated, `8045 MB` Shared, `LUID=0x00000000_0x000112ad`)
- **Adapter 2 (Software):** `Microsoft Basic Render Driver` (`Vendor=0x1414`, `Device=0x008C`, `LUID=0x00000000_0x00011273`)

---

## Executive Summary (Phase 6 Root-Cause Verdict)

The Microsoft Store `v1.2.1` package (`AtelierOS_1.2.1_x64.msix` and live Store install `Loisekk.AtelierOS_1.2.1.0_x64__25h00r23592d4`) **already contains the exact same optimized frontend code, scheduler (`SingleFrameScheduler.ts`), visibility pause logic (`atelier://window-visibility`), and Rust release optimizations** as the GitHub `v1.2.1` release (`AtelierOS_1.2.1_x64-setup.exe` and `AtelierOS_1.2.1_x64_en-US.msi`). Across all `628` embedded Tauri frontend assets extracted from both executables, `623` files are bit-for-bit identical (`SHA-256`), `4` Vite content-hashed chunks (`index`, `OfficeScene`, `Office2DCanvasFallback`, `hitTest`) + `index.html` differ solely due to chunk-hash propagation from **one single character** (`!0` vs `!1`) where Vite inlines `VITE_ATELIER_DISTRIBUTION_CHANNEL=microsoft-store`.

The severe runtime discrepancy observed between the two installations on hybrid-GPU Windows laptops originates in **Windows GPU adapter selection (`GPU 0` Intel UHD vs `GPU 1` NVIDIA RTX 3050)** combined with **Windows MSIX package identity isolating `UserGpuPreferences`**:

- **Confirmed Root Cause:** Neither build passes `--force-high-performance-gpu` to WebView2 (`msedgewebview2.exe`), so on Windows 11 hybrid laptops WebView2 defaults to **GPU 0 (`Intel(R) UHD Graphics`)** despite WebGL `powerPreference: 'high-performance'`. On this host, `HKCU\Software\Microsoft\DirectX\UserGpuPreferences` contains `C:\Program Files (x86)\Microsoft\EdgeWebView\Application\158.0.4370.61\msedgewebview2.exe = GpuPreference=2;`. Windows applies that path rule to the **unpackaged GitHub build** (routing WebGL to **GPU 1: NVIDIA RTX 3050**, yielding `110.3–136.5 WebGL FPS`, `~713–763 MB` RAM, `358–430 MB` dedicated VRAM), whereas for the **MSIX-packaged Store build** (`Loisekk.AtelierOS_25h00r23592d4!AtelierOS`), Windows ignores the unpackaged `msedgewebview2.exe` path rule and falls back to **GPU 0 (`Intel(R) UHD Graphics`)** — collapsing camera/active WebGL throughput to **`9.4–9.6 WebGL FPS`**, saturating Intel UHD at **`93.6–99.8%`**, and inflating system RAM to **`1,044–1,125 MB`** (`+330–360 MB` from `422–436 MB` shared system GPU memory).
- **Smallest Reliable Correction:** Append `--force-high-performance-gpu` to `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` at Windows startup in `client/atelier-planner/src-tauri/src/lib.rs` (when no explicit GPU/ANGLE override is already present). Verified empirically on both the live Store `v1.2.1` container and clean-registry GitHub `v1.2.1` to select `NVIDIA GeForce RTX 3050` while still honoring explicit user Windows Graphics Settings (`GpuPreference=1;` Power Saving still selects Intel UHD when explicitly requested).

---

## Phase 1 — Artifact & Binary Forensics Report

### 1.1 Outer Package Verification

| Artifact | Location / Source | Size (Bytes) | Calculated SHA-256 | Match? |
|---|---|---:|---|---|
| `AtelierOS_1.2.1_x64.msix` | `release/microsoft-store/AtelierOS_1.2.1_x64.msix` | `9,378,964` | `1D5EE4C320CAAF5AA2B627D9A1D109C5190E5C8EED5025756FEF2F20623DC0F4` | Matches recorded hash; Identity `Loisekk.AtelierOS`, Publisher `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, Version `1.2.1.0`, `x64` |
| `AtelierOS_1.2.1_x64-setup.exe` | GitHub `v1.2.1` release asset | `11,495,503` | `82F9AE01AF543D1A14953A9AA223EA8061107B72CEB93C0B8AD9283AD0B985FD` | Matches `SHA256SUMS.txt` |
| `AtelierOS_1.2.1_x64_en-US.msi` | GitHub `v1.2.1` release asset | `12,333,056` | `2C50F318C184392EB9234F91ABB200DDD6D2553B79BC0A49F03FE422708AB764` | Matches `SHA256SUMS.txt` |
| `AtelierOS_1.2.1_x64-setup.exe.sig` | GitHub `v1.2.1` release asset | `440` | `4280B40D3333AEB2AF94A857FE5FD507D8AABA16ECB421E42223568631211D7C` | Matches `SHA256SUMS.txt` |
| `AtelierOS_1.2.1_x64_en-US.msi.sig` | GitHub `v1.2.1` release asset | `440` | `71CE700BE5171E3BEC7FA4A3701904505B014019D6997A12AD9F22FFC201BEC2` | Matches `SHA256SUMS.txt` |
| `latest.json` | GitHub `v1.2.1` release asset | `4,308` | `EABCFFAB7458F00DB8C16C169B76C933FB2689EE983460659383DF4647652D07` | Matches `SHA256SUMS.txt` |

### 1.2 Inner Binary Comparison (`atelier-os.exe`)

| Binary | Size (Bytes) | PE `TimeDateStamp` (UTC) | SHA-256 | Notes |
|---|---:|---|---|---|
| MSIX `atelier-os.exe` (`release/microsoft-store/AtelierOS_1.2.1_x64.msix`) | `11,712,000` | `2026-12-07T18:48:25+00:00` (`00:18:25 IST`) | `8CF82BAAE1F576C1F64BEFA88FC7FD991B5E64A81B055EC8CFA2E524F3C6B42C` | Identical to `client/atelier-planner/src-tauri/target/release/atelier-os.exe` |
| Live Store `WindowsApps` (`Loisekk.AtelierOS_1.2.1.0_x64__25h00r23592d4\atelier-os.exe`) | `11,712,000` | `2026-12-07T18:48:25+00:00` | `8CF82BAAE1F576C1F64BEFA88FC7FD991B5E64A81B055EC8CFA2E524F3C6B42C` | **Bit-for-bit identical** to `AtelierOS_1.2.1_x64.msix` payload |
| GitHub MSI (`AtelierOS_1.2.1_x64_en-US.msi` -> `PFiles\AtelierOS\atelier-os.exe`) | `13,246,976` | `2026-12-08T09:24:48+00:00` (`14:54:48 IST`) | `86D59F4545F8D2C1CBD7C1ADE88BFA08C8F24FBA406975A0E0029983DDD137F6` | Built on GitHub Actions `windows-2025-vs2026` from tag `v1.2.1` (`2b07ae4`) |
| Local Installed NSIS (`%LOCALAPPDATA%\AtelierOS\atelier-os.exe`) | `13,246,976` | `2026-12-08T09:24:48+00:00` | `6C09FBAFFFDFE46EAA834E709E654E370860FEEBD35751F1DF6FEB4D7599B95C` | Differs from MSI binary by **2 bytes** only (`__TAURI_BUNDLE_TYPE_VAR_NSS` vs `_MSI` at byte offsets `12554666` & `12554668`) |

- **Why the Store binary is `1,534,976` bytes smaller (`11.71 MB` vs `13.25 MB`):**
  - `.text`: `3,596,288` bytes (Store) vs `4,769,280` bytes (GitHub) (`-1,172,992` bytes)
  - `.rdata`: `7,928,320` bytes (Store) vs `8,260,608` bytes (GitHub) (`-332,288` bytes)
  - Compiling with `--features microsoft-store` dead-strips `tauri_plugin_updater` (`reqwest`, TLS/HTTP, Minisign, archive handling) at link time (`lib.rs:639-641`). Both binaries carry identical embedded Win32 `.rsrc` Common-Controls manifests.

### 1.3 Embedded Tauri Frontend Asset Comparison (`phf` Brotli Table)

Extracted and Brotli-decompressed all **`628`** embedded files from both `MSIX/atelier-os.exe` and `MSI_GH/atelier-os.exe`:
- **623 / 628 files** (`three-CkTUlnKw.js`, `phaser-Bj7sBN6X.js`, `vendor-pdf-Ckse_Ivu.js`, `index-BPyTG6fB.css`, `models/agent-build-v1-opt.glb`, all `pbr/*.webp`, all `pixel-world/**`, `data/atelieros-2d-layout.json`): **Bit-for-bit identical SHA-256.**
- **4 content-hashed JS chunks + `index.html` (identical byte lengths across both builds):**
  - `/index.html`: `709` bytes — differs only in hashed script/modulepreload filenames (`index-BXRLE_ec.js` vs `index-B_x4LRvd.js`, `OfficeScene-DxM3hJYw.js` vs `OfficeScene-DMY6Jjlt.js`, `Office2DCanvasFallback-Cs5w2LSy.js` vs `Office2DCanvasFallback-DKntlqpM.js`, `hitTest-VLjlV-hS.js` vs `hitTest-CVeLFEQv.js`).
  - `/assets/OfficeScene-*.js`: `294,412` bytes — **100% identical** after normalizing chunk import filenames.
  - `/assets/Office2DCanvasFallback-*.js`: `26,179` bytes — **100% identical** after normalizing chunk import filenames.
  - `/assets/hitTest-*.js`: `1,932` bytes — **100% identical** after normalizing chunk import filenames.
  - `/assets/index-*.js`: `903,358` bytes — after normalizing chunk import filenames, contains **exactly 1 single differing character** across `903,012` UTF-8 chars (offset `752257`):
    - **MSIX:** ``Channel===`microsoft-store`||!0}`` (`VITE_ATELIER_DISTRIBUTION_CHANNEL=microsoft-store`)
    - **GitHub:** ``Channel===`microsoft-store`||!1}`` (`VITE_ATELIER_DISTRIBUTION_CHANNEL` unset)

---

## Phase 2 & 3 — Build Pipeline, Provenance, and Optimization Audit

- **Build Provenance:**
  - **GitHub `v1.2.1`:** Built from tag `v1.2.1` (`2b07ae4`) in CI run `48027891520` (`2026-12-08T09:24:48Z`).
  - **Store `v1.2.1` (`1.2.1.0`):** Built locally on `2026-12-07T18:48:25Z` (`00:18:25 IST` Dec 8) from the pre-commit working tree containing the complete `v1.2.1` source edits (`6f31eb6..9928598`) prior to the `13:00–14:47 IST` git commit/tag push (`2b07ae4` only patched `.github/workflows/release-windows.yml`). Verified via byte-for-byte frontend asset decompression above.
- **Compiler & Bundler Profiles:** Both use `[profile.release]` (`opt-level = "s"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, `strip = true`), identical `Cargo.lock`, identical `vite.config.ts`, and identical `tauri.conf.json` (`tauri.microsoftstore.conf.json` only sets `bundle.createUpdaterArtifacts = false` and `webviewInstallMode.type = "offlineInstaller"`).
- **Performance Optimization Verification in Store Payload:**
  - `SingleFrameScheduler.ts`: Present and identical in both bundles.
  - `atelier://window-visibility`: Present in Rust (`lib.rs:660-669`) and React (`useAtelier.ts:113`, `Office2DCanvas.tsx:443`). Verified live against Store `Loisekk.AtelierOS_1.2.1.0` via headless CDP (`verify_store_minimize.py`): after `ShowWindow(hwnd, SW_MINIMIZE)` while avatars were actively walking, `windowMinimized = true`, `frameScheduler.isBlocked() = true`, `frameScheduler.isScheduled() = false`, `rafCallbacks = 0`, and `webglRendersSubmitted = 0`.
  - `softwareRenderer.ts`, `qualitySettings.ts`, `PostFX`, `OrbitControls` `ORTHO_ZOOM_LIMITS`, `isEditableKeyboardTarget`, and `Phaser` `preserveDrawingBuffer: false` / 30s eviction are all identical in Store `v1.2.1`.

---

## Phase 4 & 5 — Windows Runtime Investigation & Controlled Comparison

### 4.1 Runtime Environment Observations

1. **Shared Data on This Host:** Both Store `v1.2.1` and GitHub `v1.2.1` opened and updated the exact same `%APPDATA%\com.atelieros.desktop\atelieros.db` (`ultra`, `manual`, `targetFps = 0`, `293` items) and `%LOCALAPPDATA%\com.atelieros.desktop\EBWebView`. (`LocalCache\Roaming\com.atelieros.desktop` did not exist.)
2. **Windows Graphics Settings (`HKCU\Software\Microsoft\DirectX\UserGpuPreferences`):**
   - Registry contains `C:\Program Files (x86)\Microsoft\EdgeWebView\Application\158.0.4370.61\msedgewebview2.exe = GpuPreference=2;` (High Performance).
   - **GitHub `v1.2.1` (Unpackaged):** Child `msedgewebview2.exe` matches that path rule -> loads NVIDIA D3D11 drivers -> renders on **GPU 1 (`NVIDIA RTX 3050`, `0x112AD`)**. When that registry entry was temporarily deleted (`test_clean_reg_gpu.py`), GitHub `v1.2.1` **also** dropped back to **GPU 0 (`Intel UHD Graphics`, `0x1007A`)** (`443.3 MB` shared GPU memory, `0 MB` dedicated VRAM).
   - **Store `v1.2.1` (Packaged MSIX):** Child `msedgewebview2.exe` runs under MSIX package identity `Loisekk.AtelierOS_25h00r23592d4!AtelierOS`. Windows ignores the unpackaged `msedgewebview2.exe` path rule -> WebView2 GPU process loads **only Intel drivers (`igd10um64xe.dll`, `igd10iumd64.dll`, `igc64.dll`)** -> renders on **GPU 0 (`Intel UHD Graphics`, `0x1007A`)**.

### 4.2 Controlled Side-by-Side Benchmark (`v1.2.1` GitHub vs `v1.2.1` Store)

Identical host, `1920x1080 @ 144 Hz`, `Balanced` power plan, identical `atelieros.db` (`ultra`, `manual`, `targetFps=0`, `293` items). Pass 1 ran pure production (DevTools closed, zero debug flags); Pass 2 ran headless CDP WebSocket (DevTools UI closed).

| Scenario | Metric | GitHub `v1.2.1` (`GPU 1`: RTX 3050) | Store `v1.2.1` (`GPU 0`: Intel UHD) | Delta / Observation |
|---|---|---:|---:|---|
| **WebGL Adapter** | `UNMASKED_RENDERER_WEBGL` | `NVIDIA GeForce RTX 3050 6GB` | `Intel(R) UHD Graphics (0x468B)` | Different physical GPU |
| **Hardware Class** | `gpuClass` / `recommendedTier` | `discrete` / `high` | `integrated` / `eco` | Store `Auto` mode would downgrade to `Eco` |
| **A. Startup** | Window visible latency (ms) | `1,750.6` | `2,024.9` | `+274.3 ms` |
| **A. Startup** | Total RAM WS median (MB) | `763.4` (`GPU 269.4`) | `1,124.6` (`GPU 628.6`) | `+361.2 MB` RAM on Store (`422.4 MB` shared GPU mem) |
| **B. Idle (10s)** | WebGL Submit FPS / GPU% med | `0.00 FPS` / `0.0%` | `0.00 FPS` / `0.0%` | Both idle cleanly at `0 FPS` |
| **B. Idle (10s)** | Total RAM WS / Dedicated VRAM | `758.7 MB` / `400.2 MB` | `1,075.1 MB` / `0.0 MB` (`435 MB` shared) | `+316.4 MB` system RAM on Store |
| **C. Interaction** | GPU% med / peak | `0.0%` / `52.49%` (`GPU 1`) | `75.55%` / `99.81%` (`GPU 0`) | Intel UHD pinned near `100%` |
| **D. Camera Move** | **WebGL Submit FPS** | **`110.32 FPS`** | **`9.36 FPS`** | **`-91.5%` FPS collapse on Store** |
| **D. Camera Move** | Engine Tick Hz / Comp rAF FPS | `118.72 Hz` / `132.71 FPS` | `17.52 Hz` / `31.86 FPS` | Compositor throttled by GPU stalls |
| **D. Camera Move** | rAF p95 / max spike (ms) | `7.1 ms` / `131.9 ms` | `159.8 ms` / `340.1 ms` | Heavy frame stutter on Store |
| **D. Camera Move** | Active GPU Engine% med / peak | `38.51%` / `64.17%` (`GPU 1`) | `93.56%` / `99.47%` (`GPU 0`) | Intel UHD saturated (`99.5%`) |
| **D. Camera Move** | Total RAM WS median (MB) | `732.0 MB` | `1,091.4 MB` | `+359.4 MB` RAM on Store |
| **E. Minimized (10s)** | Pass 1 Prod CPU% / GPU% | `0.0%` / `0.0%` | `0.0%` / `0.0%` | Both pause cleanly when iconic (`win32_is_iconic=true`) |
| **F. Restored (8s)** | WebGL Submit FPS (active walkers) | **`136.47 FPS`** | **`9.57 FPS`** | **`-93.0%` FPS collapse on Store** |
| **G. Sustained (120s)** | Total RAM WS median (MB) | `713.0 MB` (`CPU 0.07%`) | `1,050.0 MB` (`CPU 0.07%`) | Stable (`0` leaks), `+337 MB` system RAM on Store |

*(Note: In Pass 2 `E_minimized` for Store `v1.2.1`, the script's `ShowWindow` call did not minimize the HWND (`windowMinimized=false`), whereas Pass 1 `E_minimized` (`win32_is_iconic=true`) and dedicated check `verify_store_minimize.py` confirmed `windowMinimized=true`, `frameScheduler.isBlocked()=true`, `rafCallbacks=0`, and `webglRendersSubmitted=0` on Store `v1.2.1`.)*

---

## Phase 6 — Formal Classification of Findings

1. **What differs between GitHub and Store builds?** Only packaging (`MSIX` vs `NSIS/MSI`), `--features microsoft-store` (strips `tauri_plugin_updater`, `-1.53 MB` binary size), and `VITE_ATELIER_DISTRIBUTION_CHANNEL=microsoft-store` (1-character `!0` vs `!1` literal in `index-*.js`).
2. **Which files differ?** `atelier-os.exe` (`microsoft-store` feature), `index.html`, and 4 Vite chunk hashes (`index`, `OfficeScene`, `Office2DCanvasFallback`, `hitTest`) caused solely by the 1-char `!0`/`!1` constant fold.
3. **Are binaries from the same source commit?** Effectively yes (`MSIX` built locally right before `v1.2.1` commit push, `GitHub` built from `2b07ae4`); decompressed frontend JS/CSS/GLB/PBR/2D assets have 100% functional parity.
4. **Are frontend assets identical?** Yes (`623/628` bit-for-bit identical; remaining `5` functionally identical except `!0` vs `!1`).
5. **Are performance optimizations present in MSIX?** Yes (`SingleFrameScheduler`, `atelier://window-visibility`, `PostFX`, `softwareRenderer.ts`, `Office2DCanvas` eviction/flags).
6. **Is Store using different configuration defaults?** No — same `qualitySettings.ts`, `softwareRenderer.ts`, and `atelieros.db`. However, because WebView2 selects Intel UHD on Store, `Auto` mode classifies the machine as `eco` instead of `high`, and `Manual Ultra` saturates Intel UHD.
7. **Is Windows selecting a different GPU?** **YES.** Unpackaged GitHub uses `GPU 1` (`NVIDIA RTX 3050`) via `msedgewebview2.exe = GpuPreference=2` in `UserGpuPreferences`; packaged Store MSIX ignores that path rule and runs on `GPU 0` (`Intel UHD`).
8. **Is MSIX using a different WebView2/runtime config?** Same EdgeWebView2 `158.0.4370.61` runtime and same `--user-data-dir`, but packaged MSIX process identity bypasses unpackaged `msedgewebview2.exe` registry GPU preferences.
9. **Origin of the issue:** Shared Windows/WebView2 runtime startup configuration (`atelier-os.exe` does not pass `--force-high-performance-gpu` to WebView2, leaving GPU selection dependent on Windows/registry heuristics that diverge between unpackaged and MSIX-packaged executables).
10. **Smallest reliable correction:** Append `--force-high-performance-gpu` to `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` on Windows in `client/atelier-planner/src-tauri/src/lib.rs` (only when the caller hasn't specified a GPU/ANGLE override).

| Finding | Classification | Evidence |
|---|---|---|
| Missing `--force-high-performance-gpu` on WebView2 startup combined with Windows ignoring unpackaged `msedgewebview2.exe` `UserGpuPreferences` for MSIX packages | **Confirmed root cause** | `task-145`, `phase5_benchmark_results.json`, `task-212`, `task-232` |
| Shared system RAM inflation (`+330–360 MB`) and `Auto` tier downgrade (`High` -> `Eco`) when forced onto Intel UHD | **Contributing factor** (downstream consequence of GPU 0 selection) | `phase5_benchmark_results.json`, `softwareRenderer.ts:83-88` |
| Outdated commit / stale `dist` bundle in Store MSIX | **Ruled out** | PHF Brotli extraction of all `628` assets (`623` exact SHA-256 match, `1` char `!0`/`!1` diff) |
| Missing `SingleFrameScheduler.ts` or `atelier://window-visibility` in Store MSIX | **Ruled out** | Present in extracted JS & verified `blocked: true, 0 FPS` in `verify_store_minimize.py` |
| Different Cargo release optimization profile or stale Store-only flag | **Ruled out** | `Cargo.toml` `[profile.release]` shared; `tauri.microsoftstore.conf.json` only sets updater/WebView2 offline installer |
| Separate AppData / different saved `atelieros.db` on this host | **Ruled out** | Both read/wrote `%APPDATA%\com.atelieros.desktop\atelieros.db` (`ultra`, `manual`, `targetFps=0`) |

---

## Phase 7 — Minimum Fix Implemented & Files Changed

No speculative graphics rewrites, frontend shader/scheduler edits, or GitHub `v1.2.1` release changes were made. Only the Windows WebView2 high-performance GPU default and Store `1.2.2` version manifests were updated on branch `fix/store-v1.2.2-performance-parity`:

| File | Change | Reason |
|---|---|---|
| [`client/atelier-planner/src-tauri/src/lib.rs`](client/atelier-planner/src-tauri/src/lib.rs#L606-L645) | Added `HIGH_PERF_GPU_FLAG` (`"--force-high-performance-gpu"`), `merge_high_performance_gpu_browser_args()`, `configure_windows_webview2_gpu_preference()` (called at top of `run()`), and unit test `webview2_gpu_preference_appends_high_performance_without_clobbering_overrides` (lines 1041–1071) | Ensures WebView2 requests the discrete GPU (`NVIDIA RTX 3050`) even inside MSIX containers or unpackaged systems without `UserGpuPreferences` overrides on `msedgewebview2.exe`, while preserving existing `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` and explicit GPU/ANGLE flags (`--force-low-power-gpu`, `--disable-gpu`, `--use-adapter-luid`, `--use-angle`, `--use-gl`) and honoring OS-level Windows Graphics Settings (`GpuPreference=1;`) |
| [`client/atelier-planner/package.json`](client/atelier-planner/package.json#L4) | Version `"1.2.1"` -> `"1.2.2"` | Consistent app metadata for Store `v1.2.2` |
| [`client/atelier-planner/src-tauri/Cargo.toml`](client/atelier-planner/src-tauri/Cargo.toml#L3) | Version `"1.2.1"` -> `"1.2.2"` | Matches Win32 PE `FileVersion` / `ProductVersion` (`1.2.2`) |
| [`client/atelier-planner/src-tauri/Cargo.lock`](client/atelier-planner/src-tauri/Cargo.lock#L183) | `atelier-os` package version `"1.2.1"` -> `"1.2.2"` | Keeps `cargo clippy --locked` / `cargo test --locked` reproducible |
| [`client/atelier-planner/src-tauri/tauri.conf.json`](client/atelier-planner/src-tauri/tauri.conf.json#L4) | Version `"1.2.1"` -> `"1.2.2"` | Consistent Tauri app version across Store build |
| [`packaging/msix/AppxManifest.xml`](packaging/msix/AppxManifest.xml#L11) | `Identity Version` `"1.2.1.0"` -> `"1.2.2.0"` | Four-part MSIX upgrade version > live Store `1.2.1.0`; identity (`Loisekk.AtelierOS`), publisher (`CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`), and `runFullTrust` unchanged |
| [`release/microsoft-store/AppxManifest.xml`](release/microsoft-store/AppxManifest.xml#L11) | `Identity Version` `"1.2.1.0"` -> `"1.2.2.0"` | Synced Partner Center staging manifest |

*Note on shared GitHub source:* The `src-tauri/src/lib.rs` WebView2 GPU preference fix lives in shared source code, so future GitHub releases (after `v1.2.1`, which remains completely untouched) will also benefit on fresh Windows installs that lack per-binary `msedgewebview2.exe` `UserGpuPreferences` entries.

---

## Phase 8 & 9 — Store `v1.2.2` Build Verification & Before/After Benchmark

### 8.1 Built Artifact & Unpacked Payload Parity

- **MSIX Package:** [`release/microsoft-store/AtelierOS_1.2.2_x64.msix`](release/microsoft-store/AtelierOS_1.2.2_x64.msix)
  - **Size:** `9,380,569` bytes (`8.95 MiB`)
  - **SHA-256:** `EEA95BFF65ECB570960B5EA2548C17AE044291B75BD42808E3F72792917E01DA`
  - **Manifest (`makeappx.exe unpack`):** `Name="Loisekk.AtelierOS"`, `Publisher="CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3"`, `Version="1.2.2.0"`, `ProcessorArchitecture="x64"`, `<rescap:Capability Name="runFullTrust" />`, `Executable="atelier-os.exe"`
  - **Unpacked `atelier-os.exe`:** `11,714,560` bytes (`SHA-256: 698979C7A115C0B35E74012A14BCDD8649ED0C72310CC0652FD260D305E27442`), `FileVersion: 1.2.2`, `ProductVersion: 1.2.2`
  - **Updater & Marker Checks:** `tauri_plugin_updater` symbols **stripped** (`False` in Store `v1.2.2` vs `True` in GitHub `v1.2.1`); `--force-high-performance-gpu` and `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` present (`True`); UI Settings renders disabled `"Managed by Store"` button.
  - **Embedded Frontend (`phf` Brotli Table):** Decompressed all `628 / 628` assets — **`628 / 628` bit-for-bit identical SHA-256** to Store `v1.2.1` (`index-BXRLE_ec.js`, `OfficeScene-DxM3hJYw.js`, `Office2DCanvasFallback-Cs5w2LSy.js`, `hitTest-VLjlV-hS.js`), confirming zero stale bundle assets.

### 8.2 Controlled Before/After Performance Comparison (`UserGpuPreferences` Stripped for `v1.2.2`)

Full raw measurements saved in [`release/microsoft-store/STORE_VS_GITHUB_V1.2.2_BENCHMARK.csv`](release/microsoft-store/STORE_VS_GITHUB_V1.2.2_BENCHMARK.csv). Store `v1.2.2` was measured using the exact unpacked `atelier-os.exe` from `AtelierOS_1.2.2_x64.msix` after temporarily stripping `msedgewebview2.exe` from `HKCU\Software\Microsoft\DirectX\UserGpuPreferences` (reproducing MSIX's lack of unpackaged `msedgewebview2.exe` path overrides; entry restored afterward).

| Scenario | Metric | Store `v1.2.1` (`GPU 0`: Intel UHD) | Store `v1.2.2` (`GPU 1`: RTX 3050, Clean Reg) | GitHub `v1.2.1` (`GPU 1`: RTX 3050) | `v1.2.2` vs `v1.2.1` Store Delta |
|---|---|---:|---:|---:|---|
| **WebGL Adapter** | `UNMASKED_RENDERER_WEBGL` | `Intel(R) UHD Graphics (0x468B)` | `NVIDIA GeForce RTX 3050 6GB` | `NVIDIA GeForce RTX 3050 6GB` | Restored discrete NVIDIA adapter |
| **Hardware Class** | `gpuClass` / `recommendedTier` | `integrated` / `eco` | `discrete` / `high` | `discrete` / `high` | Restored `discrete` / `high` |
| **A. Startup** | Total RAM WS median (MB) | `1,124.6` | `760.9` | `763.4` | **`-363.7 MB` system RAM** (`494.8 MB` DedVRAM) |
| **B. Idle (10s)** | WebGL Submit FPS / GPU% med | `0.00 FPS` / `0.0%` | `0.00 FPS` / `0.0%` | `0.00 FPS` / `0.0%` | Idle stays at `0.00 FPS` |
| **B. Idle (10s)** | Total RAM WS median (MB) | `1,075.1` (`435 MB` shared) | `720.7` (`479.7 MB` DedVRAM) | `758.7` (`400.2 MB` DedVRAM) | **`-354.4 MB` system RAM** |
| **D. Camera Move** | **WebGL Submit FPS** | **`9.36 FPS`** | **`117.13 FPS`** | **`110.32 FPS`** | **`+1,151%` (`12.5x` FPS; full parity)** |
| **D. Camera Move** | Engine Tick Hz / Comp rAF FPS | `17.52 Hz` / `31.86 FPS` | `123.72 Hz` / `136.11 FPS` | `118.72 Hz` / `132.71 FPS` | Smooth compositor cadence restored |
| **D. Camera Move** | rAF p95 / max spike (ms) | `159.8 ms` / `340.1 ms` | `7.3 ms` / `97.2 ms` | `7.1 ms` / `131.9 ms` | **`-95.4%` p95 frame time** |
| **D. Camera Move** | Total RAM WS median (MB) | `1,091.4` | `728.0` | `732.0` | **`-363.4 MB` system RAM** |
| **E. Minimized (10s)** | `win32_is_iconic` / Scheduler | `true` / `blocked=true` (`verify_store_minimize`) | `true` / `blocked=true, 0.00 FPS` | `true` / `blocked=true, 0.00 FPS` | Minimized render pause intact (`0%` med GPU) |
| **F. Restored (8s)** | **WebGL Submit FPS** | **`9.57 FPS`** | **`136.21 FPS`** | **`136.47 FPS`** | **`+1,323%` (`14.2x` FPS; exact parity)** |
| **G. Sustained (120s)** | Total RAM WS / CPU% median | `1,050.0 MB` (`0.07%` CPU) | `719.1 MB` (`0.07%` CPU) | `713.0 MB` (`0.07%` CPU) | **`-330.9 MB` system RAM** (`0` leaks) |
| **Override Check** | Explicit `--force-low-power-gpu` | — | `Intel(R) UHD Graphics` (`integrated`) | — | Explicit user GPU flags respected |

- **SQLite Persistence & Integrity:** Live Store `v1.2.2` preserved workspace `default` (`293` items, checksum `d654eb25`) and quality settings (`ultra`, `manual`, `targetFps=0`) during execution; pre-session host `%APPDATA%\com.atelieros.desktop\atelieros.db` (`SHA-256: 839BC8CC8BFA0D62F7A9D997AFED3F44D4F8CC733CAA2B6A507EB5F335805467`) was restored afterward.

### 8.3 Local Sideload Upgrade & WACK Status (Honest Blockers)

1. **Unsigned Partner Center MSIX (`release/microsoft-store/AtelierOS_1.2.2_x64.msix`):** `Add-AppxPackage` returns `HRESULT 0x80073CF0` / `0x800B0100: The app package must be digitally signed for signature validation` — expected, since Partner Center requires an unsigned MSIX that Microsoft signs post-certification.
2. **Temporary Test-Signed Sideload Probe:** Signing a disposable scratch copy (`CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, deleted after check) with `signtool.exe` succeeded (`exit 0`), and `Add-AppxPackage` in a non-elevated session (`IsAdmin=False`, `AppModelUnlock` Developer Mode absent) returned `0x800B0109: The root certificate of the signature in the app package or bundle must be trusted` (AppXSVC requires `LocalMachine` root/TrustedPeople trust needing Admin elevation, and Windows also forbids upgrading `SignatureKind: Store` `1.2.1.0` directly to self-signed `Developer` without uninstalling Store `1.2.1.0`). Therefore, live MSIX container execution of `1.2.2.0` occurs after Partner Center certification or in an Admin/Developer-Mode test VM after removing `Store` `1.2.1.0`.
3. **Windows App Certification Kit (`appcert.exe`):** Not installed on host (`C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe` missing; only `UnionMetadata` exists under `Windows Kits\10`) and requires Admin UAC elevation. WACK was **not run** in this session; complete validation logs are in [`release/microsoft-store/STORE_V1.2.2_BUILD_AND_VALIDATION_LOG.md`](release/microsoft-store/STORE_V1.2.2_BUILD_AND_VALIDATION_LOG.md).
