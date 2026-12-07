# AtelierOS — Windows Code-Signing & Distribution Audit (`v1.2.0`)

**Date:** 2026-12-07  
**Repository State:** Merged `main` (`eedcada7bb9ac170b0650553d6611c915eeb6e36`)  
**Release Status:** Source stabilization merged to `main`; public GitHub `v1.2.0` Release & WinGet `1.2.0` remain **gated on Windows Authenticode signing**; Microsoft Store **MSIX** requires Partner Center registration and submission (no external CA certificate required).

---

## 1. Current Signing State in Repository

AtelierOS separates **in-app updater authenticity**, **Windows OS publisher trust**, **git commit provenance**, and **Microsoft Store packaging**:

| Layer | Mechanism | Current State | Purpose |
|---|---|---|---|
| **In-App Updater Integrity** | Tauri Minisign (`tauri.conf.json` pubkey + `TAURI_SIGNING_PRIVATE_KEY` `.sig` / `latest.json`) | **Active (`v1.1.0` shipped)** | Prevents tampered GitHub update downloads inside AtelierOS desktop builds. **Do NOT rotate** the existing `v1.1.0` public key without a bridging release or `v1.1.0` installs will reject updates. |
| **Git Commit Provenance** | Developer SSH/GPG commit signing on `github.com` | **Developer workflow** | Verifies git author identity on GitHub commits; provides **zero** Windows PE / SmartScreen trust. |
| **Windows PE Publisher Trust** | Authenticode X.509 (`signtool.exe` SHA-256 + RFC 3161 timestamp) | **Not Configured (External Blocker)** | Required for `Get-AuthenticodeSignature -> Valid`, publisher display in UAC/Windows Defender SmartScreen, WinGet trust, and direct `.exe`/`.msi` Store listings. |
| **Store Channel Separation** | `microsoft-store` Cargo feature + runtime `GetCurrentPackageFullName` detection | **Implemented on `main`** | Removes GitHub self-updater checks/plugin in Microsoft Store MSIX builds and sets Settings updater status to Microsoft Store managed. |

> **CI Note (`.github/workflows/release-windows.yml`):** The release workflow supports optional Authenticode hooks (`WINDOWS_SIGNING_PFX_BASE64`, `WINDOWS_SIGNING_PFX_PASSWORD`, `WINDOWS_SIGNING_TIMESTAMP_URL`), falling back cleanly with a log warning when unconfigured so unsigned builds are clearly marked rather than silently pretending to be trusted. Under current **CA/Browser Forum Baseline Requirements**, newly issued commercial OV/EV keys cannot live in plain exportable `.pfx` files, so when a commercial Cloud HSM certificate is adopted, replace the `.pfx` hook with the provider's Cloud HSM CLI (`signtool` + KSP/PKCS#11/API wrapper) in `signCommand`.

---

## 2. Option Evaluation for Windows Distribution

### A. SignPath Foundation (Free Open-Source Signing)

- **How it works:** SignPath Foundation provides free automated Authenticode signing from its FIPS-compliant cloud HSM for qualifying OSI-approved open-source repositories built transparently on public CI. The resulting signature displays **`SignPath Foundation`** as the Windows publisher rather than the author or project name.
- **Eligibility Assessment for AtelierOS:**
  - First-party code (`client/`, `python_engine/`, `scripts/`) is **MIT** licensed (`LICENSE`), with zero GPL/AGPL runtime dependencies (`docs/release/ASSET_LICENSE_AUDIT.md`).
  - **Qualification Caveat:** Compiled binaries and installers currently embed non-OSI visual asset packs documented in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md):
    1. **LimeZu** (`Modern Interiors`) — Complete Version Commercial License (commercial app embedding allowed; standalone pack redistribution prohibited).
    2. **The Higalina Vault** (`100 Fantasy Trees`) — Fab Standard License (**No AI/ML Training** restriction).
  - SignPath Foundation requires repositories/artifacts to qualify as clean open-source builds without proprietary/restricted components conflicting with program rules. Whether bundled third-party art packs permit Foundation enrollment **cannot be assumed without formal application review by SignPath**.
- **Verdict:** Viable zero-cost option *only if* SignPath Foundation approves AtelierOS during application (or if Store distribution + commercial cert is used). Mark as **External Decision / Pending Review**.

### B. Commercial CA OV / EV Code Signing (India / Global Context)

- **CA/B Forum Hardware Key Mandate:** Since June 2023, CA/Browser Forum rules require OV and EV private keys to be generated and stored inside **FIPS 140-2 Level 2** (or Common Criteria EAL 4+) certified hardware — either a physical USB crypto token or a vendor **Cloud HSM** (required for automated GitHub Actions CI).
- **Commercial Comparison:**

| Provider / Tier | Key Custody | CI Automation (`GitHub Actions`) | Indicative Cost (Approx.) | Trade-Offs |
|---|---|---|---|---|
| **Cloud HSM OV / Signing Service** (e.g., SSL.com eSigner, Sectigo/Certum Cloud, DigiCert KeyLocker) | Vendor Cloud HSM | **Yes** (native CLI / API token secrets) | ~$129–$400+/yr (~₹15,000–₹35,000+/yr + GST depending on CA/channel) | Works cleanly in GitHub Actions; requires individual/organization KYC (sole-prop/company OV generally smoother than individual vetting). |
| **USB Hardware Token OV/EV** (Global/Indian resellers + FIPS token) | Local physical USB token (₹600–₹1,500 token add-on) | **No** (manual local signing + CI artifact upload) | ~₹15,000–₹35,000+/yr + GST | Cheapest commercial hardware route, but blocks fully unattended GitHub Releases; risks token lockout/shipping delays. |
| **Azure Artifact / Trusted Signing** | Microsoft Azure HSM | **Yes** | Per-month subscription | Primarily scoped to US/Canada/EU/UK verified entities unless eligibility expands; verify India entity eligibility before purchasing. |

- **Important SmartScreen Expectation:** A brand-new **OV** Authenticode signature immediately gives a valid publisher identity (`Valid` in `Get-AuthenticodeSignature`), **but SmartScreen warning reputation is still built across downloads over time** (whereas **Microsoft Store MSIX** carries immediate Microsoft trust from download #1).

### C. Microsoft Store Distribution (`MSIX` vs. `EXE/MSI`)

According to Microsoft Learn Store publishing requirements:

| Distribution Format | Publisher Certificate Required? | Who Signs Final Store Binary? | Update Mechanism | AtelierOS Fit |
|---|---|---|---|---|
| **MSIX Desktop Bridge (`Windows.FullTrustApplication`)** | **No CA certificate required** | **Microsoft re-signs** the uploaded `.msix` after certification (free) | **Microsoft Store manages updates** (`microsoft-store` channel disables in-app GitHub updater) | **Recommended** for immediate zero-warning Windows trust & automatic Store updates without buying a CA cert. |
| **Traditional Win32 `.exe` / `.msi` in Store** | **Yes (CA-issued Authenticode mandatory; self-signed rejected)** | Publisher must pre-sign PE + installer before submission | Self-managed + must embed `offlineInstaller` WebView2 + silent `/S` (NSIS) or `/quiet` (MSI) switches | Blocked by same commercial CA Authenticode prerequisite as GitHub Releases. |

---

## 3. Recommended Distribution Strategy

1. **Public GitHub `v1.2.0` + WinGet `1.2.0`:**
   - Do **not** publish unsigned installers as a trusted public `v1.2.0` release or submit `1.2.0` to `microsoft/winget-pkgs` until a commercial Cloud HSM / SignPath / Authenticode certificate signs `atelier-os.exe`, `AtelierOS_1.2.0_x64-setup.exe`, and `AtelierOS_1.2.0_x64_en-US.msi` and confirms `Get-AuthenticodeSignature -> Valid`.
   - Keep existing public `v1.1.0` tag (`d207e56db6c890831d5bf9b2ce90f02e0620c972`) and GitHub Release untouched.
2. **Microsoft Store MSIX Track (`v1.2.0` Ready for Partner Center):**
   - Build exclusively with `--features microsoft-store`, `VITE_ATELIER_DISTRIBUTION_CHANNEL=microsoft-store`, and `client/atelier-planner/src-tauri/tauri.microsoftstore.conf.json`.
   - Pack with `packaging/msix/AppxManifest.xml` via Windows SDK `makeappx.exe`, test locally with WACK (`appcert.exe`), and upload to Partner Center once the developer account & Product Identity are created.
   - Store MSIX installs automatically bypass the GitHub Minisign self-updater (`isStoreManagedChannel` returns `true` at build time and via Win32 `GetCurrentPackageFullName` at runtime), satisfying Store Policy `10.2.1`.
