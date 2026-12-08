# AtelierOS — Microsoft Store Submission Guide (`v1.2.1`)

All Partner Center Product Identity attributes for **AtelierOS** (`Store ID: 9MSPJGC54T24`) are already configured in `AppxManifest.xml`.

## 1. Reserved Partner Center Product Identity (Active)

- **Store ID / Product ID:** `9MSPJGC54T24`
- **Partner Center URL:** `https://partner.microsoft.com/en-us/dashboard/products/9MSPJGC54T24/overview`
- **Package / Identity Name:** `Loisekk.AtelierOS`
- **Package / Identity Publisher:** `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`
- **Publisher Display Name:** `Loisekk`
- **Package Family Name (PFN):** `Loisekk.AtelierOS_25h00r23592d4`
- **Public Privacy Policy URL:** `https://loisekk.github.io/AtelierOS/privacy.html`

## 2. Build & Pack `AtelierOS_1.2.1_x64.msix`

`packaging/msix/AppxManifest.xml` and `release/microsoft-store/AppxManifest.xml` both target `Version="1.2.1.0"` and embed `Loisekk.AtelierOS` / `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`. Build cleanly (suppresses GitHub self-updater via `--features microsoft-store`) and pack via Windows SDK `makeappx.exe`:

```powershell
Push-Location client\atelier-planner
$env:VITE_ATELIER_DISTRIBUTION_CHANNEL = 'microsoft-store'
bun run tauri build --config src-tauri\tauri.microsoftstore.conf.json --features microsoft-store --no-bundle
Remove-Item Env:VITE_ATELIER_DISTRIBUTION_CHANNEL -ErrorAction SilentlyContinue
Pop-Location

$stage = Join-Path $env:TEMP 'atelier-msix-final'
Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path (Join-Path $stage 'Assets') -Force | Out-Null
Copy-Item 'client\atelier-planner\src-tauri\target\release\atelier-os.exe' (Join-Path $stage 'atelier-os.exe')
Copy-Item 'release\microsoft-store\AppxManifest.xml' (Join-Path $stage 'AppxManifest.xml')
foreach ($icon in @('Square44x44Logo.png','Square71x71Logo.png','Square150x150Logo.png','StoreLogo.png')) {
  Copy-Item "release\microsoft-store\Assets\$icon" (Join-Path $stage "Assets\$icon")
}

$makeappx = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" | Sort-Object FullName -Descending | Select-Object -First 1
& $makeappx.FullName pack /d $stage /p 'release\microsoft-store\AtelierOS_1.2.1_x64.msix' /o
```

*(Note: Do **not** sign the uploaded Partner Center `.msix` with a commercial CA cert — Microsoft Store automatically re-signs your `.msix` free of charge during certification.)*

## 3. Local Windows App Certification Kit (`appcert.exe`) Pre-Check (Admin PowerShell)

1. Generate a temporary test cert whose `-Subject` equals your exact Partner Center `Publisher` (`CN=...`), trust it under `Cert:\LocalMachine\TrustedPeople`, sign a test copy of `.msix`, install it, and run **Windows App Cert Kit** (`appcert.exe` elevated) to confirm Store API & container compliance before uploading. Delete temporary test `.pfx`/cert afterward and upload the clean **unsigned** `.msix` to Partner Center.

## 4. Partner Center Submission Form

1. **Packages:** Upload `AtelierOS_1.2.1_x64.msix` (`x64` checked).
2. **Store Listings -> English (en-US):** Paste text from `release/microsoft-store/LISTING_COPY.md`, upload `1920x1080` PNG desktop screenshots from `release/microsoft-store/screenshots/`, and upload `release/microsoft-store/Assets/StoreListingLogo300x300.png` (`300x300` PNG logo).
3. **Properties & Declarations:** Set Primary category **Developer tools**, Secondary **Productivity**, Privacy Policy URL `https://loisekk.github.io/AtelierOS/privacy.html`, complete **Age Rating (IARC)**, and explain `runFullTrust` usage (local SQLite DB + optional loopback AI Gateway) plus offline `Starter Workspace v1` testing in **Notes for certification**.
