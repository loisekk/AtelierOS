# AtelierOS Microsoft Store MSIX Packaging Prototype

This directory contains the Desktop Bridge (`Windows.FullTrustApplication`) packaging template for **Microsoft Store** distribution of AtelierOS (`x64`).

## Channel Separation Architecture

Store builds must **never** ship an in-app self-updater that downloads GitHub Releases `.exe` binaries (`10.2.1` Microsoft Store policy compliance):

1. Build Rust/Tauri with the `microsoft-store` Cargo feature (`--features microsoft-store`) and `client/atelier-planner/src-tauri/tauri.microsoftstore.conf.json`:
   - Rust compiles out `tauri_plugin_updater` at compile time **and** performs a Win32 runtime MSIX check via `GetCurrentPackageFullName`.
   - `desktopBridge.ts` reports `distributionChannel: "microsoft-store"`, causing `App.tsx` and `updaterService.ts` to disable startup/interval update checks and show `"Updates are managed automatically by Microsoft Store"` in Settings.
   - `tauri.microsoftstore.conf.json` sets `createUpdaterArtifacts: false` and embeds the full Microsoft Edge WebView2 `offlineInstaller`.
2. Notice `.msix` uploaded to Microsoft Partner Center does **not** require a commercial CA Authenticode certificate — Microsoft Store signs the published `.msix` package free of charge using Microsoft's Store trust root. Only **non-Store Win32 `.exe`/`.msi` Store listings** or **direct GitHub/WinGet downloads** require a CA-issued Authenticode signature.

## Local Staging & `makeappx.exe` Verification Commands

After replacing `Identity Name`, `Publisher`, and `PublisherDisplayName` in `packaging/msix/AppxManifest.xml` with your Partner Center Product Identity values:

```powershell
# 1. Build Store-channel binary (standalone WebView2 offlineBootstrapper + no updater plugin)
Push-Location client\atelier-planner
$env:VITE_ATELIER_DISTRIBUTION_CHANNEL = 'microsoft-store'
bun run tauri build --config src-tauri\tauri.microsoftstore.conf.json --features microsoft-store --no-bundle
Remove-Item Env:VITE_ATELIER_DISTRIBUTION_CHANNEL -ErrorAction SilentlyContinue
Pop-Location

# 2. Stage payload directory cleanly
$stage = Join-Path $env:TEMP 'atelier-msix-stage'
Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path (Join-Path $stage 'Assets') -Force | Out-Null
Copy-Item 'client\atelier-planner\src-tauri\target\release\atelier-os.exe' (Join-Path $stage 'atelier-os.exe')
Copy-Item 'client\atelier-planner\src-tauri\resources\python_engine' (Join-Path $stage 'python_engine') -Recurse -Force
Copy-Item 'packaging\msix\AppxManifest.xml' (Join-Path $stage 'AppxManifest.xml')
Copy-Item 'client\atelier-planner\src-tauri\icons\Square44x44Logo.png' (Join-Path $stage 'Assets\Square44x44Logo.png')
Copy-Item 'client\atelier-planner\src-tauri\icons\Square71x71Logo.png' (Join-Path $stage 'Assets\Square71x71Logo.png')
Copy-Item 'client\atelier-planner\src-tauri\icons\Square150x150Logo.png' (Join-Path $stage 'Assets\Square150x150Logo.png')
Copy-Item 'client\atelier-planner\src-tauri\icons\StoreLogo.png' (Join-Path $stage 'Assets\StoreLogo.png')

# 3. Pack MSIX with Windows SDK makeappx.exe
$makeappx = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" | Sort-Object FullName -Descending | Select-Object -First 1
& $makeappx.FullName pack /d $stage /p 'AtelierOS_2.0.1_x64.msix' /o
```

## Partner Center Submission Checklist

1. Register an **Individual** (free) or **Company** account in Microsoft Partner Center (account type cannot be changed later).
2. Reserve the app name (`AtelierOS`) and copy exact `Package/Identity/Name`, `Package/Identity/Publisher`, and `PublisherDisplayName` into `AppxManifest.xml`.
3. Run Windows App Certification Kit (`appcert.exe` / Store WACK) locally against the packed MSIX (requires signing with a temporary test cert imported to `LocalMachine\TrustedPeople` only for local WACK/sideloading, never committed to git).
4. Upload the unsigned `AtelierOS_2.0.1_x64.msix` directly to Partner Center (or `.msixupload` only if bundling `.appxsym` symbols from Visual Studio; never rename `.msix`); Microsoft re-signs the final Store package during certification.
