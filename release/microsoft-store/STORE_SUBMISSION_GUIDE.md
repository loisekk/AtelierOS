# AtelierOS — Microsoft Store Manual Submission Guide (`v1.2.0`)

Follow these exact steps after completing Partner Center registration (do **not** upload until `Identity/@Name`, `Identity/@Publisher`, and `PublisherDisplayName` match Partner Center verbatim).

## 1. Account Setup & Product Identity (Partner Center)

1. Sign up at Microsoft Partner Center (free **Individual** developer onboarding or **Company** account — **cannot be converted later**).
2. Reserve the app name **`AtelierOS`** under **Apps and games**.
3. Open **Product management -> Product Identity** and copy:
   - `Package/Identity/Name`
   - `Package/Identity/Publisher` (`CN=...`)
   - `PublisherDisplayName`

## 2. Update `AppxManifest.xml` & Rebuild `.msix`

Replace the placeholder identity attributes in both `packaging/msix/AppxManifest.xml` and `release/microsoft-store/AppxManifest.xml` with your real Partner Center values, build the Store binary cleanly (already disables GitHub self-updater via `--features microsoft-store`), stage assets, and repack with Windows SDK `makeappx.exe`:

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
& $makeappx.FullName pack /d $stage /p 'release\microsoft-store\AtelierOS_1.2.0_x64.msix' /o
```

*(Note: Do **not** sign the uploaded Partner Center `.msix` with a commercial CA cert — Microsoft Store automatically re-signs your `.msix` free of charge during certification.)*

## 3. Local Windows App Certification Kit (`appcert.exe`) Pre-Check (Admin PowerShell)

1. Generate a temporary test cert whose `-Subject` equals your exact Partner Center `Publisher` (`CN=...`), trust it under `Cert:\LocalMachine\TrustedPeople`, sign a test copy of `.msix`, install it, and run **Windows App Cert Kit** (`appcert.exe` elevated) to confirm Store API & container compliance before uploading. Delete temporary test `.pfx`/cert afterward and upload the clean **unsigned** `.msix` to Partner Center.

## 4. Partner Center Submission Form

1. **Packages:** Upload `AtelierOS_1.2.0_x64.msix` (`x64` checked).
2. **Store Listings -> English (en-US):** Paste text from `release/microsoft-store/LISTING_COPY.md`, upload desktop screenshots from `release/microsoft-store/screenshots/` (`1920x1080` PNG), and upload `release/microsoft-store/Assets/StoreListingLogo300x300.png` (`300x300` PNG logo).
3. **Properties & Declarations:** Set Primary category **Developer tools**, Secondary **Productivity**, upload/link your hosted **Privacy Policy URL**, complete **Age Rating (IARC)**, and explain `runFullTrust` usage (local SQLite DB + optional localhost AI Gateway) in **Notes for certification** along with notice that no login credentials are required (`Starter Workspace v1` opens offline immediately).
