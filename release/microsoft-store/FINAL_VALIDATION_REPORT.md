# AtelierOS v1.2.1 — Final Validation Report (GitHub + Microsoft Store)

**Release Version:** `1.2.1` (GitHub Release `v1.2.1` / Microsoft Store MSIX `1.2.1.0`)  
**Main Commit (`v1.2.1` Tag Target):** `2b07ae4` (source/Store/Pages edits landed cleanly in `6f31eb6..53bb977`, CI fix in `2b07ae4`)  
**GitHub Release:** https://github.com/loisekk/AtelierOS/releases/tag/v1.2.1 (`isDraft: false`, CI run `48027891520` `success` in `9m36s`)  
**Privacy Policy (GitHub Pages):** https://loisekk.github.io/AtelierOS/privacy.html (`HTTP 200` verified, workflow run `48012093235` `success`)  
**Reserved Store Product:** https://partner.microsoft.com/en-us/dashboard/products/9MSPJGC54T24/overview (`Loisekk.AtelierOS`, PFN `Loisekk.AtelierOS_25h00r23592d4`)

---

## 1. Automated Code, Security & Packaging Gates (Post-Edit)

| Gate / Verification | Scope & Command | Observed Result |
|---|---|---|
| **2D Layout Validator** | `python scripts/validate-2d-layout.py` | **PASS (`9/9` checks)** — `10` rooms, `226` furniture objects, `8` workstations |
| **Python Engine Tests** | `python test_security.py`, `test_router.py`, `python -m pytest -v` | **PASS (`5 passed, 1 skipped`)** — live LLM completion skipped without API keys |
| **Bun Test Suites (`10/10`)** | `test:starter`, `voice`, `updater`, `scheduler`, `nav`, `rigs`, `2d-evict`, `gateway`, `simclock`, `stabilization` | **PASS (`10/10`)** — includes new Suite 7 testing `ORTHO_ZOOM_LIMITS` (`0.28..4.0`) & `isEditableKeyboardTarget` |
| **TypeScript & ESLint** | `bun run typecheck && bunx eslint . --max-warnings 0` | **PASS (`0` errors, `0` warnings)** |
| **Production Frontend** | `bun run build` (`vite v8.4.0`) | **PASS (`370` modules)** |
| **Frontend Vulnerability Audit** | `bun audit --audit-level high` | **PASS (`0` vulnerabilities across `292` packages)** |
| **Rust Clippy & Tests (GitHub + Store)** | `cargo clippy --locked --all-targets -- -D warnings` & `cargo test --locked` (`default` & `--features microsoft-store`) | **PASS (`8/8` tests x 2)** — zero warnings |
| **GitHub CI Release & Minisign** | Workflow `48027891520` (`windows-2025-vs2026`), `minisign-verify` offline against `tauri.conf.json` pubkey, `msiexec /a` unpack | **PASS** — all `6` GitHub assets live at `HTTP 200`; `SHA256SUMS.txt` matches bit-for-bit; `.exe`, `.msi`, and `latest.json` cryptographically verified; `FileVersion=1.2.1` |
| **Microsoft Store MSIX Build** | `--features microsoft-store --no-bundle` + `makeappx.exe` (`10.0.26100.0`) pack & roundtrip unpack | **PASS** — `AtelierOS_1.2.1_x64.msix` (`9,378,964` bytes, SHA-256 `1D5EE4C320CAAF5AA2B627D9A1D109C5190E5C8EED5025756FEF2F20623DC0F4`), `FileVersion=1.2.1` |

---

## 2. Live Runtime Zoom, Input Isolation & Store Channel QA (`release_121_qa.py`)

Executed against temporary isolated release builds (`--features test-isolation` and `test-isolation,microsoft-store`; deleted immediately afterward). Host `%APPDATA%\com.atelieros.desktop\atelieros.db` SHA-256 remained identical before and after (`0C829639C2FD310B23708FD0DF0ED5760EC9767BB8B22FE868CA0256D8905429`).

- **Fresh Store Launch & Persistence:** Empty isolated DB seeded offline into `["default", "atelier-starter-v1", 291]`; Settings UI displayed `AtelierOS Desktop v1.2.1`, `"Updates are managed automatically by Microsoft Store"`, and `"Managed by Store"` with `hasCheckForUpdatesBtn = false`; setting `Manual Balanced` persisted cleanly across full shutdown and relaunch (`291` items).
- **3D Perspective Camera (`Overview`):** Distance moved `52.74 -> 17.7` on wheel-in, clamped cleanly at `136` (`maxDistance`) on wheel-out, `6` (`minDistance`) on trackpad pinch (`ctrlKey`), `51.17 -> 26.2 -> 63.97` via HUD `Zoom In`/`Zoom Out`, and `40.94 / 79.96 / 52.75 / 52.74` via `+`, `=`, `-`, `R`, `0`.
- **3D Orthographic (`Top Dollhouse View`):** `OrbitControls` enforced `minZoom = 0.28` and `maxZoom = 4.0`, clamping wheel-out at `0.28` and wheel-in at `4.0`.
- **2D Phaser Floorplan:** Camera zoom moved `17.224 -> 45.997` (wheel in), `13.714` (wheel out), `45.997` (trackpad pinch), `17.309 -> 32.825 -> 17.241` (HUD buttons), and `26.48 -> 17.229 -> R=17.224 -> 0=17.224` (keyboard shortcuts).
- **UI Panel Scroll & Editable Input Isolation:** Wheel scrolling `.floating-left` / `.floating-right` caused `<= 0.0001` 3D drift and `0.0` 2D drift. Typing `+`, `-`, `r`, `0`, `Delete`, `Backspace`, `Ctrl+Z`, and `W`/`A`/`S`/`D` inside `<input>` and `contentEditable` elements produced `0.0` camera/zoom/focus drift and preserved all `293` workspace items.

---

## 3. External / Elevation Gates Remaining

1. **Windows App Certification Kit (`appcert.exe`):** Blocked in non-elevated shell (`The request is not supported`); exact Administrator PowerShell script saved in [WACK_REPORT.md](./WACK_REPORT.md).
2. **Partner Center Web Portal Submission:** Blocked on Google Chrome remote debugging / account sign-in (`chrome://inspect/#remote-debugging` inactive, `DevToolsActivePort` missing). Once enabled and signed in at `https://partner.microsoft.com/en-us/dashboard/products/9MSPJGC54T24/overview`, upload `AtelierOS_1.2.1_x64.msix`, paste `LISTING_COPY.md`, attach the 5 screenshots + `StoreListingLogo300x300.png`, verify IARC age rating, and submit with owner approval.
