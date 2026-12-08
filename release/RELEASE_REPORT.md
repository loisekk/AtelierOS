# AtelierOS v1.2.1 — Coordinated GitHub & Microsoft Store Release Report

**Version:** `1.2.1` (MSIX `1.2.1.0`, `com.atelieros.desktop` / `Loisekk.AtelierOS`)  
**Release Tag & Commit SHA:** `v1.2.1` -> `2b07ae4` (branch `main`; code/Store/Pages edits in `6f31eb6..53bb977`, CI fix in `2b07ae4`)  
**Public GitHub Release:** https://github.com/loisekk/AtelierOS/releases/tag/v1.2.1 (`AtelierOS v1.2.1 (Windows Desktop)`, `isDraft: false`, `isPrerelease: false`)  
**CI Build Workflow Run:** https://github.com/loisekk/AtelierOS/actions/runs/48027891520 (`windows-2025-vs2026`, `success` in `9m36s`, auto-published!)  
**Public Privacy Policy (GitHub Pages):** https://loisekk.github.io/AtelierOS/privacy.html (`HTTP 200`, workflow `48012093235` `success`)  
**Microsoft Partner Center Product:** https://partner.microsoft.com/en-us/dashboard/products/9MSPJGC54T24/overview (`Store ID: 9MSPJGC54T24`)

---

## 1. Coordinated Changes Delivered in `v1.2.1`

1. **Orthographic Top-View Zoom & Keyboard Input Isolation:**
   - Added `client/atelier-planner/src/platform/keyboardUtils.ts` (`ORTHO_ZOOM_LIMITS = { min: 0.28, max: 4.0 }`, `isEditableKeyboardTarget`).
   - Enforced `controls.minZoom = 0.28` / `controls.maxZoom = 4.0` in both `applyOrbitLimits()` and `relaxOrbitLimits()` inside `AtelierEngine.ts`.
   - Guarded `Delete`, `Backspace`, `Ctrl/Cmd+Z`, `+`, `=`, `-`, `R`, `0`, `Q`, `E`, `F`, and 2D WASD/Arrow keys across `App.tsx`, `AtelierEngine.ts`, and `OfficeScene.ts` whenever an `<input>`, `<textarea>`, `<select>`, or `contentEditable` element holds focus.
2. **Microsoft Partner Center Identity & Public Privacy Policy:**
   - Updated both `release/microsoft-store/AppxManifest.xml` and `packaging/msix/AppxManifest.xml` with verbatim reserved values (`Loisekk.AtelierOS`, `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, `Loisekk`, `Version="1.2.1.0"`).
   - Authored code-verified `PRIVACY.md`, `release/microsoft-store/PRIVACY_POLICY.md`, and live GitHub Pages site (`docs/pages/index.html`, `docs/pages/privacy.html`, `.github/workflows/pages.yml`).
3. **CI Auto-Publish Fix (`.github/workflows/release-windows.yml`):**
   - Reset `$global:LASTEXITCODE = 0` inside `finally { ... }` after `gh release view` probes in `pwsh` so new tag pushes flow seamlessly into `softprops/action-gh-release@v3` without manual intervention.

---

## 2. Verification & Artifact Summary

- All automated Python (`validate-2d-layout.py`, `test_security.py`, `test_router.py`, `pytest`), Bun (`10/10` scripts incl. `test:stabilization` `7/7`), TypeScript, ESLint, Vite production build, `bun audit` (`0` high/critical across `292` packages), and Rust (`clippy` + `8/8` tests on both `default` and `--features microsoft-store`) checks passed after all source changes.
- All `6` GitHub `v1.2.1` release assets + `https://loisekk.github.io/AtelierOS/privacy.html` verified `HTTP 200`; `minisign-verify` verified `.exe`, `.msi`, and `latest.json` cryptographically against the unrotated `v1.0.0–v1.2.0` Minisign pubkey; `msiexec /a` confirmed `FileVersion=1.2.1`.
- Store package `release/microsoft-store/AtelierOS_1.2.1_x64.msix` (`9,378,964` bytes, SHA-256 `1D5EE4C320CAAF5AA2B627D9A1D109C5190E5C8EED5025756FEF2F20623DC0F4`) packed and roundtrip-unpacked via `makeappx.exe`, with isolated runtime QA confirming `291`-object offline seeding, Store updater suppression (`Managed by Store`), full 3D/Ortho/2D zoom behavior, and `0.0` camera drift when typing in inputs.
- Full verification details and external elevation/login boundaries are recorded in [release/microsoft-store/FINAL_VALIDATION_REPORT.md](./microsoft-store/FINAL_VALIDATION_REPORT.md), [release/microsoft-store/WACK_REPORT.md](./microsoft-store/WACK_REPORT.md), and [release/microsoft-store/STORE_PUBLICATION_STATUS.md](./microsoft-store/STORE_PUBLICATION_STATUS.md).
