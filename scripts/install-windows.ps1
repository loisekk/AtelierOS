<#
.SYNOPSIS
  Securely downloads, SHA-256 verifies, and installs AtelierOS for Windows x64.

.DESCRIPTION
  - Enforces HTTPS (TLS 1.2+) against official GitHub Releases for loisekk/AtelierOS.
  - Verifies the downloaded NSIS installer's SHA-256 digest against SHA256SUMS.txt
    (or an explicit -ExpectedSha256 parameter) before executing anything.
  - Installs per-user under %LOCALAPPDATA%\AtelierOS without requiring Administrator elevation.
  - Safely closes an active AtelierOS instance before upgrading while preserving
    %APPDATA%\com.atelieros.desktop\atelieros.db.

.EXAMPLE
  irm https://raw.githubusercontent.com/loisekk/AtelierOS/v2.0.0/scripts/install-windows.ps1 | iex
#>
[CmdletBinding()]
param(
    [string]$Version = '2.0.0',
    [string]$Repository = 'loisekk/AtelierOS',
    [string]$ExpectedSha256 = '',
    [switch]$Interactive,
    [switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ([Environment]::Is64BitOperatingSystem -eq $false) {
    throw 'AtelierOS Desktop requires 64-bit Windows 10 or Windows 11 (x64).'
}

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13

$cleanVersion = $Version.TrimStart('v')
if ($cleanVersion -notmatch '^\d+\.\d+\.\d+([\-+][A-Za-z0-9\.-]+)?$') {
    throw "Invalid semantic version format: '$Version'"
}
if ($Repository -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') {
    throw "Invalid GitHub repository slug: '$Repository'"
}

$installerName = "AtelierOS_${cleanVersion}_x64-setup.exe"
$releaseBase = "https://github.com/$Repository/releases/download/v$cleanVersion"
$installerUri = "$releaseBase/$installerName"
$checksumsUri = "$releaseBase/SHA256SUMS.txt"

if (-not $installerUri.StartsWith('https://') -or -not $checksumsUri.StartsWith('https://')) {
    throw 'Refusing non-HTTPS download URI.'
}

$stageDir = Join-Path ([IO.Path]::GetTempPath()) ("AtelierOS-Install-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

try {
    $installerPath = Join-Path $stageDir $installerName
    $checksumsPath = Join-Path $stageDir 'SHA256SUMS.txt'

    $requiredHash = $ExpectedSha256.Trim().ToUpperInvariant()
    if (-not $requiredHash) {
        Write-Host "Fetching verified checksums from $checksumsUri ..." -ForegroundColor Cyan
        Invoke-WebRequest -Uri $checksumsUri -OutFile $checksumsPath -UseBasicParsing
        $lines = Get-Content -Path $checksumsPath -Encoding UTF8
        foreach ($line in $lines) {
            if ($line -match '^\s*([A-Fa-f0-9]{64})\s+\*?(.+?)\s*$') {
                $hashCandidate = $Matches[1].ToUpperInvariant()
                $fileCandidate = [IO.Path]::GetFileName($Matches[2].Trim())
                if ($fileCandidate -eq $installerName) {
                    $requiredHash = $hashCandidate
                    break
                }
            }
        }
        if (-not $requiredHash) {
            throw "Could not find SHA-256 entry for $installerName in SHA256SUMS.txt. Aborting."
        }
    } elseif ($requiredHash -notmatch '^[A-F0-9]{64}$') {
        throw 'ExpectedSha256 must be a valid 64-character hexadecimal SHA-256 digest.'
    }

    Write-Host "Downloading $installerUri ..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $installerUri -OutFile $installerPath -UseBasicParsing

    $actualHash = (Get-FileHash -Path $installerPath -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($actualHash -ne $requiredHash) {
        Remove-Item -Path $installerPath -Force -ErrorAction SilentlyContinue
        throw "SHA-256 verification failed for $installerName! Expected: $requiredHash, Actual: $actualHash"
    }

    Write-Host "SHA-256 verified: $actualHash" -ForegroundColor Green

    if ($VerifyOnly) {
        Write-Host "VerifyOnly specified; installer verified cleanly at $installerPath and will be cleaned up." -ForegroundColor Yellow
        return
    }

    # Safely close any running AtelierOS instance before upgrading in place.
    $running = Get-Process -Name 'atelier-os' -ErrorAction SilentlyContinue
    if ($running) {
        Write-Host 'Closing running AtelierOS instance cleanly before installing...' -ForegroundColor Yellow
        foreach ($proc in $running) {
            $null = $proc.CloseMainWindow()
            if (-not $proc.WaitForExit(10000)) {
                throw 'AtelierOS did not exit cleanly within 10 seconds. Please save and close it manually before re-running.'
            }
        }
    }

    Write-Host "Installing AtelierOS v$cleanVersion (current user)..." -ForegroundColor Cyan
    $installArgs = if ($Interactive) { @() } else { @('/S') }
    $procInstall = Start-Process -FilePath $installerPath -ArgumentList $installArgs -Wait -PassThru
    if ($procInstall.ExitCode -ne 0) {
        throw "Installer exited with non-zero code $($procInstall.ExitCode)."
    }

    $installedExe = Join-Path $env:LOCALAPPDATA 'AtelierOS\atelier-os.exe'
    if (Test-Path $installedExe) {
        Write-Host "AtelierOS v$cleanVersion installed successfully at $installedExe" -ForegroundColor Green
    } else {
        Write-Host "AtelierOS v$cleanVersion setup completed." -ForegroundColor Green
    }
}
finally {
    Remove-Item -Path $stageDir -Recurse -Force -ErrorAction SilentlyContinue
}
