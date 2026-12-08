# AtelierOS v1.2.1 (`1.2.1.0`) — Windows App Certification Kit (WACK) Report

**Package Target:** `release/microsoft-store/AtelierOS_1.2.1_x64.msix`  
**Package Identity:** `Loisekk.AtelierOS` (`CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`, Publisher `Loisekk`, Version `1.2.1.0`, `x64`)  
**Package Size / SHA-256:** `9,378,964` bytes (`8.94 MiB`) · `1D5EE4C320CAAF5AA2B627D9A1D109C5190E5C8EED5025756FEF2F20623DC0F4`  
**Status:** **NOT RUN IN NON-ELEVATED AGENT SESSION — ADMINISTRATOR UAC ELEVATION REQUIRED**

---

## 1. Automated Execution Attempt & Exact Blocker

When attempting to invoke the installed Windows SDK certification tool in the agent's standard (non-elevated) Windows 11 session:

- **Tool Checked:** `C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe` (`50,024` bytes) — present alongside Windows SDK `10.0.26100.0` (`makeappx.exe`, `signtool.exe`).
- **Observed Result:** `Program 'appcert.exe' failed to run: The request is not supported` (`ApplicationFailedException`).
- **Cause:** Windows App Certification Kit (`appcert.exe` and `appcertui.exe`) carries a `requireAdministrator` UAC execution manifest and installs/launches packaged containers system-wide, so Windows blocks standard non-elevated shells from launching it without explicit Administrator UAC approval.

---

## 2. Pre-WACK Static & SDK Packaging Checks Completed Without Elevation

Even without UAC elevation, every package-level prerequisite verified cleanly:

1. **Manifest Identity Match (`release/microsoft-store/AppxManifest.xml`):**
   - `Identity/@Name`: `Loisekk.AtelierOS`
   - `Identity/@Publisher`: `CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3`
   - `Properties/PublisherDisplayName`: `Loisekk`
   - `Identity/@Version`: `1.2.1.0` (`ProcessorArchitecture="x64"`)
   - `TargetDeviceFamily`: `Windows.Desktop`, `MinVersion="10.0.19041.0"`, `MaxVersionTested="10.0.26100.0"`
   - `Capabilities`: `<rescap:Capability Name="runFullTrust" />`
2. **SDK `makeappx.exe` Pack & Roundtrip Unpack (`10.0.26100.0`):**
   - `makeappx.exe pack /o` succeeded (`Package creation succeeded`, `6` payload/manifest files).
   - `makeappx.exe unpack /o` extracted every payload file (`AppxManifest.xml`, `AppxBlockMap.xml`, `atelier-os.exe`, `Assets\Square44x44Logo.png`, `Assets\Square71x71Logo.png`, `Assets\Square150x150Logo.png`, `Assets\StoreLogo.png`) with zero errors.
3. **PE Binary & Store Policy `10.2.1` Compliance:**
   - Embedded `atelier-os.exe` compiled with `--features microsoft-store` and `VITE_ATELIER_DISTRIBUTION_CHANNEL=microsoft-store` (`FileVersion = 1.2.1`, `ProductVersion = 1.2.1`).
   - Verified live under isolated runtime execution that GitHub updater checks are disabled (`HasCheckForUpdates = false`, `"Updates are managed automatically by Microsoft Store"` displayed cleanly).
   - Verified `291`-object offline Starter Workspace v1 SQLite seeding without external network dependencies.

---

## 3. Exact Administrator Command to Run Local WACK Pre-Validation

Note that uploading the **unsigned** `AtelierOS_1.2.1_x64.msix` directly to Microsoft Partner Center runs Microsoft's cloud certification pipeline automatically. If you want to execute local WACK pre-certification on this machine beforehand, open **PowerShell as Administrator** inside an interactive desktop session and run:

```powershell
# 1. Copy the unsigned Partner Center MSIX to a temporary local test copy (never sign the Partner Center original)
$orig = 'c:\Users\yashb\Desktop\open-agents\release\microsoft-store\AtelierOS_1.2.1_x64.msix'
$testMsix = Join-Path $env:TEMP 'AtelierOS_1.2.1_x64_wacktest.msix'
$reportXml = 'c:\Users\yashb\Desktop\open-agents\release\microsoft-store\wack_report.xml'
Copy-Item $orig $testMsix -Force

# 2. Temporarily test-sign with the exact Partner Center Publisher Subject and trust under LocalMachine\TrustedPeople
$cert = New-SelfSignedCertificate -Type Custom -Subject 'CN=B9C07C94-6A23-44C4-A8ED-170ED2203BC3' `
  -KeyUsage DigitalSignature -FriendlyName 'AtelierOS Temp WACK Test Cert' `
  -CertStoreLocation 'Cert:\CurrentUser\My' -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
Export-Certificate -Cert $cert -FilePath (Join-Path $env:TEMP 'atelier_wack.cer') | Out-Null
Import-Certificate -FilePath (Join-Path $env:TEMP 'atelier_wack.cer') -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null

$signtool = 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe'
& $signtool sign /fd SHA256 /sha1 $cert.Thumbprint $testMsix

# 3. Run Windows App Certification Kit (Desktop Bridge MSIX)
$appcert = 'C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe'
& $appcert reset
& $appcert test -appxpackagepath $testMsix -reportoutputpath $reportXml

# 4. Clean up temporary test cert & copy afterward (leave original unsigned MSIX untouched)
Remove-Item $testMsix, (Join-Path $env:TEMP 'atelier_wack.cer') -Force -ErrorAction SilentlyContinue
Get-ChildItem 'Cert:\LocalMachine\TrustedPeople' | Where-Object Thumbprint -eq $cert.Thumbprint | Remove-Item
Get-ChildItem 'Cert:\CurrentUser\My' | Where-Object Thumbprint -eq $cert.Thumbprint | Remove-Item
```

*(Inspect the `<OVERALL_RESULT>` element in `wack_report.xml` once complete, and do **not** commit temporary test certificates or `.xml` dumps unless explicitly desired.)*
