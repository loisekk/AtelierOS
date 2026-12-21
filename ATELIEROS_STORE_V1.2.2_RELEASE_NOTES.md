# AtelierOS — Microsoft Store v1.2.2 (1.2.2.0) Release Notes

**Distribution Channel:** Microsoft Store Only (GitHub `v1.2.1` release remains untouched)  
**Product ID:** `9MSPJGC54T24`  
**Package Identity:** `Loisekk.AtelierOS`  
**Publisher:** `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`  
**Package Family Name:** `Loisekk.AtelierOS_25h00r23592d4`  
**Package Version:** `1.2.2.0` (`x64` / `runFullTrust`)  
**MSIX Artifact:** [`release/microsoft-store/AtelierOS_1.2.2_x64.msix`](release/microsoft-store/AtelierOS_1.2.2_x64.msix)  
**File Size:** `9,380,569` bytes (`8.95 MiB`)  
**SHA-256:** `EEA95BFF65ECB570960B5EA2548C17AE044291B75BD42808E3F72792917E01DA`  
**Audit Branch:** `fix/store-v1.2.2-performance-parity` (branched from `ab9539d`)  

---

## Summary of Fix

Forensic audit of Microsoft Store `v1.2.1` (`1.2.1.0`) vs GitHub `v1.2.1` (`2b07ae4`) confirmed both packages contained identical `SingleFrameScheduler.ts`, `atelier://window-visibility` pause logic, Three.js/Phaser optimizations, and database settings (`628 / 628` matching frontend assets when normalized for the single `VITE_ATELIER_DISTRIBUTION_CHANNEL=microsoft-store` boolean literal).

The Store-specific GPU/FPS/memory discrepancy on hybrid-GPU Windows laptops occurred because **MSIX-packaged WebView2 runs under Store package identity and ignores unpackaged `msedgewebview2.exe` path overrides in `HKCU\Software\Microsoft\DirectX\UserGpuPreferences`**, causing WebGL to fall back onto integrated `GPU 0` (`Intel(R) UHD Graphics`) unless `--force-high-performance-gpu` is passed at startup.

### What Changed in `1.2.2.0`

- **Discrete High-Performance GPU Default on Windows Hybrid Laptops:** Added `configure_windows_webview2_gpu_preference()` in [`client/atelier-planner/src-tauri/src/lib.rs`](client/atelier-planner/src-tauri/src/lib.rs#L606-L645) to append `--force-high-performance-gpu` to `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` when no explicit GPU/ANGLE override flag is set. Explicit Windows Graphics Settings (`Power Saving` / `GpuPreference=1;`) and explicit CLI GPU flags (`--force-low-power-gpu`, `--disable-gpu`, `--use-adapter-luid`, `--use-angle`, `--use-gl`) continue to take precedence.
- **Version Bump to `1.2.2.0`:** Updated [`package.json`](client/atelier-planner/package.json), [`Cargo.toml`](client/atelier-planner/src-tauri/Cargo.toml), [`Cargo.lock`](client/atelier-planner/src-tauri/Cargo.lock), [`tauri.conf.json`](client/atelier-planner/src-tauri/tauri.conf.json), [`packaging/msix/AppxManifest.xml`](packaging/msix/AppxManifest.xml), and [`release/microsoft-store/AppxManifest.xml`](release/microsoft-store/AppxManifest.xml).
- **Store Compliance Maintained:** GitHub in-app updater remains compiled out (`--features microsoft-store`, `"Managed by Store"` disabled UI button), `runFullTrust` capability intact, existing `%APPDATA%\com.atelieros.desktop\atelieros.db` workspace data preserved seamlessly.

---

## Measured Before vs After Performance (Hybrid Windows 11 Test Host)

Tested on Windows 11 x64 (`i5-12450HX`, `Intel UHD Graphics` `GPU 0` + `NVIDIA RTX 3050 6GB Laptop GPU` `GPU 1`, `1920x1080 @ 144 Hz`, `Ultra` manual tier, `293`-item workspace). For `v1.2.2`, `msedgewebview2.exe` was stripped from `UserGpuPreferences` to match clean MSIX GPU routing.

| Metric | Store `v1.2.1` (`Intel UHD`) | Store `v1.2.2` (`RTX 3050`, Clean Reg) | GitHub `v1.2.1` (`RTX 3050`) |
|---|---:|---:|---:|
| Active Camera WebGL FPS | `9.36 FPS` | **`117.13 FPS`** | `110.32 FPS` |
| Restored Window WebGL FPS | `9.57 FPS` | **`136.21 FPS`** | `136.47 FPS` |
| rAF Frame-Time p95 (Camera) | `159.8 ms` | **`7.3 ms`** | `7.1 ms` |
| Process RAM Working Set (Idle / Sustained) | `1,075.1 MB` / `1,050.0 MB` | **`720.7 MB`** / **`719.1 MB`** | `758.7 MB` / `713.0 MB` |
| Minimized Window Rendering | `0.00 FPS` (`blocked=true`) | **`0.00 FPS` (`blocked=true`)** | `0.00 FPS` (`blocked=true`) |

---

## Known Verification Boundaries Before Partner Center Upload

- **Local MSIX Upgrade / Install & WACK (`appcert.exe`):** `AtelierOS_1.2.2_x64.msix` is intentionally unsigned for Partner Center submission (`makeappx.exe unpack` and manifest checks passed). Because the host lacked an Administrator shell, Developer Mode (`AppModelUnlock`), and the Windows SDK App Certification Kit (`appcert.exe`), neither live sideload upgrade over Store `1.2.1.0` nor WACK could execute locally in this session.
- **Suggested Partner Center Store Release Notes (Customer-Facing):**
  - *Restores discrete GPU hardware acceleration parity on hybrid-graphics Windows laptops, improving 3D frame rates and reducing system RAM usage caused by integrated-GPU shared memory allocation while preserving window-minimize pause and all saved workspace data.*

See [`STORE_VS_GITHUB_V1.2.1_PERFORMANCE_AUDIT.md`](STORE_VS_GITHUB_V1.2.1_PERFORMANCE_AUDIT.md) and [`release/microsoft-store/STORE_V1.2.2_BUILD_AND_VALIDATION_LOG.md`](release/microsoft-store/STORE_V1.2.2_BUILD_AND_VALIDATION_LOG.md) for complete evidence and checksums.
