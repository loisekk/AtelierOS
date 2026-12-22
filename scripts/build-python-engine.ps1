<#
.SYNOPSIS
  Builds the self-contained Windows x64 Python Core Engine bundle for Tauri v2 & MSIX packaging.

.DESCRIPTION
  - Downloads official PSF-signed CPython 3.12.10 embeddable distribution and verifies its SHA-256.
  - Installs pinned Windows x64 cp312 binary wheels into runtime/Lib/site-packages.
  - Writes a hermetic python312._pth file so host PYTHONPATH / user site-packages cannot interfere.
  - Copies only non-test Python Engine source modules and builtin_skills (zero tests, .env, venv, ML weights).
  - Verifies Python executable Authenticode signature and runs a PATH-stripped import & skills smoke check.
#>
[CmdletBinding()]
param(
    [string]$OutputDir = '',
    [string]$RequirementsFile = '',
    [switch]$SkipSmoke
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-StrictMode -Version Latest

$repoRoot = Split-Path -Parent $PSScriptRoot
if (-not $OutputDir) {
    $OutputDir = Join-Path $repoRoot 'client\atelier-planner\src-tauri\resources\python_engine'
}
if (-not $RequirementsFile) {
    $lockCandidate = Join-Path $repoRoot 'python_engine\requirements.runtime.lock.txt'
    $RequirementsFile = if (Test-Path $lockCandidate) {
        $lockCandidate
    } else {
        Join-Path $repoRoot 'python_engine\requirements.runtime.txt'
    }
}
if (-not (Test-Path $RequirementsFile)) {
    throw "Requirements file not found: $RequirementsFile"
}

$pyVersion = '3.12.10'
$embedName = "python-$pyVersion-embed-amd64.zip"
$embedUrl = "https://www.python.org/ftp/python/$pyVersion/$embedName"
$expectedZipSha256 = '4ACBED6DD1C744B0376E3B1CF57CE906F9DC9E95E68824584C8099A63025A3C3'

$cacheDir = Join-Path $env:TEMP 'atelier-python-embed-cache'
New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null
$zipPath = Join-Path $cacheDir $embedName

$needDownload = -not (Test-Path $zipPath)
if (-not $needDownload) {
    $existingSha = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($existingSha -ne $expectedZipSha256) {
        Write-Host "Cached $embedName SHA-256 mismatch ($existingSha); re-downloading..." -ForegroundColor Yellow
        Remove-Item -Path $zipPath -Force
        $needDownload = $true
    }
}
if ($needDownload) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
    Write-Host "Downloading $embedUrl ..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $embedUrl -OutFile $zipPath -UseBasicParsing
}

$actualZipSha = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToUpperInvariant()
if ($actualZipSha -ne $expectedZipSha256) {
    throw "SHA-256 verification failed for $embedName! Expected $expectedZipSha256, got $actualZipSha"
}
Write-Host "Verified $embedName SHA-256: $actualZipSha" -ForegroundColor Green

$stageDir = Join-Path $env:TEMP ("atelier-py-engine-stage-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$runtimeDir = Join-Path $stageDir 'runtime'
$sitePkgs = Join-Path $runtimeDir 'Lib\site-packages'
New-Item -ItemType Directory -Path $sitePkgs -Force | Out-Null

try {
    Write-Host "Extracting CPython $pyVersion embeddable runtime..." -ForegroundColor Cyan
    Expand-Archive -Path $zipPath -DestinationPath $runtimeDir -Force

    # Hermetic ._pth disables user site-packages, global PYTHONPATH, and arbitrary CWD imports.
    # Engine root (..) precedes python312.zip so local modules (e.g. mailbox.py) match standard python main.py sys.path[0].
    $pthPath = Join-Path $runtimeDir 'python312._pth'
    @(
        '..'
        'python312.zip'
        '.'
        'Lib\site-packages'
        'import site'
    ) | Set-Content -Path $pthPath -Encoding ascii

    # Remove unneeded pip/test/venv artifacts if any and install cp312 win_amd64 wheels only.
    Write-Host "Installing production wheels from $RequirementsFile ..." -ForegroundColor Cyan
    $pipArgs = @(
        '-m', 'pip', 'install',
        '--target', $sitePkgs,
        '--python-version', '3.12',
        '--platform', 'win_amd64',
        '--implementation', 'cp',
        '--abi', 'cp312',
        '--only-binary=:all:',
        '--no-warn-script-location',
        '--no-compile',
        '-r', $RequirementsFile
    )
    & python @pipArgs
    if ($LASTEXITCODE -ne 0) {
        throw "pip wheel installation failed with exit code $LASTEXITCODE"
    }

    # Remove __pycache__ and any accidental .pyc inside site-packages; keep dist-info for importlib.metadata.
    Get-ChildItem -Path $sitePkgs -Directory -Recurse -Filter '__pycache__' -ErrorAction SilentlyContinue |
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

    # Verify PSF Authenticode signature on embedded python.exe.
    $bundledPy = Join-Path $runtimeDir 'python.exe'
    if (-not (Test-Path $bundledPy)) {
        throw "Bundled python.exe missing at $bundledPy"
    }
    $sig = Get-AuthenticodeSignature -FilePath $bundledPy
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Python Software Foundation') {
        throw "Embedded python.exe Authenticode verification failed: status=$($sig.Status), subject=$($sig.SignerCertificate.Subject)"
    }
    Write-Host "Verified PSF Authenticode signature: $($sig.SignerCertificate.Subject)" -ForegroundColor Green

    # Copy ONLY production Python Engine modules (no test_*, no .env*, no venv, no index.html, no caches).
    $engineSrc = Join-Path $repoRoot 'python_engine'
    Get-ChildItem -Path $engineSrc -File -Filter '*.py' | Where-Object {
        $_.Name -notlike 'test_*' -and $_.Name -ne 'conftest.py'
    } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination (Join-Path $stageDir $_.Name) -Force
    }

    $builtinSkillsSrc = Join-Path $engineSrc 'builtin_skills'
    if (Test-Path $builtinSkillsSrc) {
        Copy-Item -Path $builtinSkillsSrc -Destination (Join-Path $stageDir 'builtin_skills') -Recurse -Force
    }

    $adaptersSrc = Join-Path $engineSrc 'adapters'
    if (-not (Test-Path $adaptersSrc)) {
        throw "Required package directory missing: $adaptersSrc"
    }
    $adaptersDst = Join-Path $stageDir 'adapters'
    New-Item -ItemType Directory -Path $adaptersDst -Force | Out-Null
    Get-ChildItem -Path $adaptersSrc -File -Filter '*.py' | Where-Object {
        $_.Name -notlike 'test_*'
    } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination (Join-Path $adaptersDst $_.Name) -Force
    }

    # Write build manifest for diagnostics & auditing (zero secrets/user paths).
    $manifest = [ordered]@{
        pythonVersion = $pyVersion
        embedSha256   = $expectedZipSha256
        requirements  = [IO.Path]::GetFileName($RequirementsFile)
        hermeticPth   = $true
        builtAtUtc    = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    }
    $manifest | ConvertTo-Json | Set-Content -Path (Join-Path $stageDir 'runtime-manifest.json') -Encoding utf8

    # Security check: ensure zero forbidden files leaked into the staged bundle (match relative segment to avoid 8.3 RUNNER~1 mismatch).
    $forbidden = @(Get-ChildItem -Path $stageDir -Recurse -File -Force | Where-Object {
        ($_.DirectoryName -notmatch '[\\/]runtime[\\/]Lib[\\/]site-packages([\\/]|$)') -and (
            $_.Name -like '.env*' -or
            $_.Name -like 'test_*.py' -or
            $_.Extension -in @('.onnx', '.gguf', '.pt', '.pth', '.safetensors', '.key', '.pem')
        )
    })
    if ($forbidden.Count -gt 0) {
        $names = ($forbidden | Select-Object -ExpandProperty FullName) -join ', '
        throw "Forbidden file(s) detected in Python Engine bundle: $names"
    }

    # Atomically swap staged dir into OutputDir.
    if (Test-Path $OutputDir) {
        Remove-Item -Path $OutputDir -Recurse -Force
    }
    $outParent = Split-Path -Parent $OutputDir
    if (-not (Test-Path $outParent)) {
        New-Item -ItemType Directory -Path $outParent -Force | Out-Null
    }
    Move-Item -Path $stageDir -Destination $OutputDir -Force

    if (-not $SkipSmoke) {
        Write-Host "Running hermetic Python-free import smoke check..." -ForegroundColor Cyan
        $pyExe = Join-Path $OutputDir 'runtime\python.exe'
        $prevPath = $env:PATH
        $prevPyPath = $env:PYTHONPATH
        $prevPyHome = $env:PYTHONHOME
        try {
            $env:PATH = "$env:SystemRoot\System32"
            Remove-Item Env:PYTHONPATH -ErrorAction SilentlyContinue
            Remove-Item Env:PYTHONHOME -ErrorAction SilentlyContinue
            Push-Location $OutputDir
            $smokeCode = @'
import json, sys, os, importlib
import fastapi, uvicorn, pydantic, httpx, websockets, dotenv, certifi, urllib3
import langgraph, langchain_core, mcp
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client
import main
engine_dir = os.path.dirname(main.__file__)
assert os.path.isdir(os.path.join(engine_dir, "builtin_skills")), "builtin_skills missing"
assert os.path.isfile(os.path.join(engine_dir, "adapters", "base.py")), "adapters/base.py missing"
top_modules = sorted(
    os.path.splitext(name)[0]
    for name in os.listdir(engine_dir)
    if name.endswith(".py") and not name.startswith("test_") and name != "conftest.py"
)
for mod in top_modules:
    importlib.import_module(mod)
adapter_modules = sorted(
    "adapters." + os.path.splitext(name)[0]
    for name in os.listdir(os.path.join(engine_dir, "adapters"))
    if name.endswith(".py") and name != "__init__.py" and not name.startswith("test_")
)
for mod in adapter_modules:
    importlib.import_module(mod)
assert "PythonSoftwareFoundation" in sys.executable or sys.executable.lower().endswith("runtime\\python.exe"), sys.executable
print(json.dumps({
    "ok": True,
    "executable": sys.executable,
    "version": sys.version.split()[0],
    "routes": len(main.app.routes),
    "modulesImported": len(top_modules) + len(adapter_modules),
    "builtinSkills": len(os.listdir(os.path.join(engine_dir, "builtin_skills"))),
    "sysPath": sys.path,
}))
'@
            $smokeCode | & $pyExe -
            if ($LASTEXITCODE -ne 0) {
                throw "Hermetic Python Engine smoke check failed (exit $LASTEXITCODE)"
            }
            Pop-Location
        } finally {
            $env:PATH = $prevPath
            if ($null -ne $prevPyPath) { $env:PYTHONPATH = $prevPyPath }
            if ($null -ne $prevPyHome) { $env:PYTHONHOME = $prevPyHome }
        }
    }

    $stats = Get-ChildItem -Path $OutputDir -Recurse -File | Measure-Object -Property Length -Sum
    Write-Host ("Bundled Python Engine ready: {0} ({1} files, {2:N2} MiB uncompressed)" -f $OutputDir, $stats.Count, ($stats.Sum / 1MB)) -ForegroundColor Green
}
finally {
    if (Test-Path $stageDir) {
        Remove-Item -Path $stageDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
