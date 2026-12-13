# AtelierOS — Store v1.2.2 Production Supportability & Phase 2/3 Gate Report

**Candidate:** [`release/microsoft-store/AtelierOS_1.2.2_x64.msix`](AtelierOS_1.2.2_x64.msix) (`9,380,569` bytes, `SHA-256: EEA95BFF65ECB570960B5EA2548C17AE044291B75BD42808E3F72792917E01DA`)  
**Identity / Version:** `Loisekk.AtelierOS` / `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3` / `1.2.2.0` (`x64`, `runFullTrust`)  
**Branch / GitHub Ref:** `fix/store-v1.2.2-performance-parity` (branched from `ab9539d`); GitHub `origin/main` is `ab9539d`, tag `v1.2.1` (`2b07ae4` / `fdbca6a`), no `v1.2.2` tag exists.

---

## 1. Verdict: No Supported WebView2 / Windows API Exists Today — Explicit Owner Decision Required

Per Microsoft Learn ([`webview-features-flags.md`](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/webview-features-flags), `ms.date: 08/28/2026`):
- *"For production apps, do not use these flags... Apps in production shouldn't use WebView2 browser flags, because these flags might be removed or altered at any time, and aren't necessarily supported long-term."*
- `--force-high-performance-gpu` does **not** appear in Microsoft Edge's documented WebView2 flag table; it is a Chromium-owned GPU switch (`gpu/config/gpu_switches.cc`: `kForceHighPerformanceGPU[] = "force-high-performance-gpu"`), mapped by `content/browser/gpu/gpu_process_host.cc` to GPU workaround `gpu::FORCE_HIGH_PERFORMANCE_GPU` (`--force_high_performance_gpu`).
- Upstream `MicrosoftEdge/WebView2Feedback` Issue [#5072](https://github.com/MicrosoftEdge/WebView2Feedback/issues/5072) (*"[Feature]: Force high-performance GPU for WebView2"*) requested a native `ICoreWebView2EnvironmentOptions::put_ForceGPUPreference` API and was closed on `2025-12-11` (`completed`) because `--force_high_performance_gpu` via `CoreWebView2EnvironmentOptions` began working reliably in Chromium 145+.

**Therefore, `--force-high-performance-gpu` is strictly an unsupported Chromium command-line workaround, NOT a supported long-term Microsoft WebView2 production API.**

---

## 2. Why Every Documented / Supported Alternative Is Insufficient

| Mechanism | Supported API? | Why Insufficient for Out-of-the-Box MSIX Hybrid-GPU Parity |
|---|---|---|
| **`ICoreWebView2EnvironmentOptions`** | Yes (for non-flag options) | Exposes no native GPU adapter or `DXGI_GPU_PREFERENCE` property (confirmed in `WebView2Feedback#5072`). |
| **WebGL `powerPreference: 'high-performance'`** (`AtelierEngine.ts`) | Standard WebGL2 | Ignored for primary compositing on Chromium Windows when WebView2 boots on integrated `GPU 0` (`gpu_init_win.cc:259`), leaving Store `v1.2.1` on `Intel UHD` at `9.4 FPS`. |
| **PE Exports (`NvOptimusEnablement`, `AmdPowerXpressRequestHighPerformance`)** | Legacy Win32 export | Applies only to host `atelier-os.exe`, not dynamically spawned child `msedgewebview2.exe --type=gpu-process` (confirmed in `WebView2Feedback#5072`). |
| **MSIX `AppxManifest.xml` Declarations** | Official MSIX schema | MSIX / AppX schema provides zero elements/capabilities for GPU preference. |
| **Programmatic `HKCU\Software\Microsoft\DirectX\UserGpuPreferences`** | **No** (undocumented internal Windows Settings key) | Manual Windows Graphics Settings (`Loisekk.AtelierOS_25h00r23592d4!AtelierOS = GpuPreference=2;`) fixes Store `v1.2.1` onto `RTX 3050` empirically, **but** Microsoft provides no public Win32/WinRT API to set it, it requires end-user manual configuration in Windows Settings, and mutating OS registry internals from an MSIX Store app risks fighting user preferences and MSIX Store policy/virtualization behavior. |

*(Additional `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` caveat from `webview-features-flags.md`: Windows ignores the `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` env var if the host `.exe` runs **elevated** as Administrator; `wry` uses `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` unless configured via COM `CoreWebView2EnvironmentOptions`.)*

---

## 3. Empirical Matrix Verified on Hybrid Test Host (Intel UHD + RTX 3050)

Observed via `scratch/phase2_supportability_probe.py` and `scratch/phase2_min_power_check.py`:

1. **Hybrid Intel + NVIDIA Default (`v1.2.2` clean `UserGpuPreferences`):**
   - `msedgewebview2.exe --type=gpu-process` receives `--force_high_performance_gpu` -> selects `NVIDIA GeForce RTX 3050 6GB Laptop GPU` (`discrete`, `117.13 FPS` camera, `136.21 FPS` restored, `719–761 MB` WS RAM).
2. **Windows Per-App Power Saving (`GpuPreference=1;`):**
   - **Packaged MSIX Store container (`Loisekk.AtelierOS_25h00r23592d4!AtelierOS = GpuPreference=1;` + `--force-high-performance-gpu`):** **OS Power Saving wins** -> `Intel(R) UHD Graphics` (`integrated`, `recommendedTier: eco`). Windows propagates the package AUMID rule to child `msedgewebview2.exe`.
   - **Unpackaged `.exe` nuance (`atelier-os.exe = GpuPreference=1;` with no `msedgewebview2.exe` entry):** Setting Power Saving only on unpackaged `atelier-os.exe` does **not** propagate to child `msedgewebview2.exe` -> still uses `RTX 3050` unless `msedgewebview2.exe` itself has `GpuPreference=1;`.
3. **Normal Windows High Performance Override (`Store v1.2.1` + `AUMID GpuPreference=2;`, NO Chromium switch):**
   - Cleanly selects `NVIDIA GeForce RTX 3050 6GB Laptop GPU` (`discrete`), proving Windows Settings on the packaged AUMID works if configured manually by the user.
4. **Systems Without a Discrete GPU (Single-GPU Source Verification):**
   - Confirmed directly in [`chromium/src/gpu/ipc/service/gpu_init_win.cc`](https://chromium.googlesource.com/chromium/src/+/main/gpu/ipc/service/gpu_init_win.cc) (`SetupGLDisplayManagerEGL`, lines 231–247):
     `if (gpu_info.GpuCount() <= 1)` executes **before** checking `FORCE_HIGH_PERFORMANCE_GPU`, and `if (gpu_feature_info.IsWorkaroundEnabled(FORCE_HIGH_PERFORMANCE_GPU) && system_device_id_high_perf)` skips the workaround if no discrete LUID exists. Single-GPU devices safely use their single iGPU.
5. **Unavailable / Disabled GPU Fallbacks (`msedgewebview2.exe`):**
   - `--use-adapter-luid=0,999999` (non-existent discrete adapter): `lib.rs` skips injecting `--force-high-performance-gpu`; Chromium cleanly falls back to `Intel(R) UHD Graphics` (`integrated`).
   - `--disable-gpu`: `lib.rs` skips injecting `--force-high-performance-gpu`; Chromium falls back to ANGLE WARP (`Microsoft Basic Render Driver`) and `softwareRenderer.ts` automatically engages `Eco` (`effectiveDpr: 0.5`).
6. **Measured Discrete GPU Power & Battery Implications (`nvidia-smi` on AC `Balanced` power plan):**
   - **Chromium Flag Warning (`chrome/browser/flag_descriptions.h:4801-4803`):** *"Forces use of high performance GPU if available. Warning: this flag may increase power consumption leading to shorter battery time."*
   - **Measured RTX 3050 Board Power Draw:**
     - **Desktop Baseline (no AtelierOS):** `5.42 W` median (`5.51 W` mean, `308 MiB` VRAM, `P3/P5`).
     - **Store `v1.2.1` (`Intel UHD`):** `5.62 W` Idle / `5.64 W` Active Camera / `5.89 W` Minimized (`win32_is_iconic=True`, `~309 MiB` RTX VRAM).
     - **Store `v1.2.2` (`RTX 3050` + `--force-high-performance-gpu`):**
       - **Idle (`0 FPS` via `SingleFrameScheduler`):** `5.62 W` median (`5.58 W` mean, `P3/P5`, `763 MiB` VRAM).
       - **Minimized (`win32_is_iconic=True`, `blocked=true`):** `5.50 W` median (`5.31 W` mean, `P3/P5`, `752 MiB` VRAM).
       - **Active 3D Camera Movement (`117+ FPS`):** **`57.45 W` median (`46.71 W` mean, `64.26 W` max, `P0 @ 1942 MHz`)**.
   - **Unmeasured / Battery Caveat:** Power was measured plugged into AC (`BatteryStatus = 2`, `99%` charge), not on DC battery discharge; also on laptops where the dGPU would otherwise power-gate completely into `0 W` `D3cold` sleep when idle, keeping an active D3D11/ANGLE context allocated on dGPU (`752–763 MiB` VRAM) can prevent `D3cold` entry even at `0 FPS`.

---

## 4. Decision Matrix for Store `v1.2.2`

- **If the `--force-high-performance-gpu` switch is REMOVED:** Store `v1.2.2` returns to the exact `v1.2.1` behavior on hybrid laptops — out-of-the-box WebView2 selects `GPU 0` (`Intel UHD`: `9.4–9.6 FPS`, `99.5%` iGPU saturation, `+331–363 MB` shared RAM, `Auto` tier degrades to `Eco`) unless each user manually navigates to Windows Settings > System > Display > Graphics > AtelierOS > High Performance.
- **If the `--force-high-performance-gpu` switch is RETAINED:** Store `v1.2.2` delivers out-of-the-box parity (`117.13–136.21 FPS`, `719–761 MB` RAM) while honoring MSIX Windows `Power Saving` overrides and single-GPU fallbacks, at the cost of:
  1. Depending on an **unsupported Chromium flag** via `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` (can change/break in future Evergreen WebView2 updates, and is ignored if launched elevated).
  2. Higher active rendering power (`47–64 W` dGPU draw during active 3D motion) and holding a dGPU context while running (may impact laptop battery life, especially unplugged).
- **Supportability Classification:** The current `AtelierOS_1.2.2_x64.msix` candidate is **suitable only as a deliberate temporary/pragmatic hotfix** with known WebView2 supportability & battery trade-offs — or alternatively, if we want zero unsupported browser flags, it would need an in-app guidance prompt/link to Windows Graphics Settings instead of the Chromium switch (which sacrifices automatic parity).

---

## 5. Phase 3 Local Validation Blockers (Host Status)

- **Windows App Certification Kit (`appcert.exe`):** `Microsoft.WindowsSDK.10.0.26100.7705` exists in `winget`, is **not installed** on this host (`Windows Kits\10` holds only `UnionMetadata`), and requires **Administrator UAC elevation** to install and execute (`IsAdmin=False`).
- **Live Signed MSIX In-Place Upgrade (`1.2.1.0` -> `1.2.2.0`):** Blocked locally in non-elevated session (`0x800B0100` on unsigned Partner Center MSIX; `0x800B0109` on test-signed copy because `AppXSVC` requires `LocalMachine` cert trust via Admin UAC, and Windows prohibits replacing `SignatureKind: Store` with self-signed `Developer` without uninstalling Store `1.2.1.0`).
