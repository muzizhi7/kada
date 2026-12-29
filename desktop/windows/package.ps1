param(
  [string]$Version = '',
  [string]$StageDir = (Join-Path $PSScriptRoot 'build'),
  [string]$OutputDir = (Join-Path $PSScriptRoot 'release'),
  [switch]$SkipSelfTest,
  [switch]$SkipInstaller
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$pkg = Get-Content (Join-Path $repoRoot 'package.json') -Raw | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($Version)) {
  $Version = [string]$pkg.version
}
$Version = $Version.TrimStart('v')

Write-Host "[kada-win] Packaging Kada v$Version ..."

# 1. Build TypeScript backend + Web UI
Push-Location $repoRoot
try {
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'npm run build failed.' }
} finally {
  Pop-Location
}

# 2. Prepare clean staging directory
if (Test-Path -LiteralPath $StageDir) {
  Remove-Item -LiteralPath $StageDir -Recurse -Force
}
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

# 3. Compile native WinForms desktop shell (KadaPet.exe + windows-host.mjs)
& (Join-Path $PSScriptRoot 'build.ps1') -OutputDirectory $StageDir
if ($LASTEXITCODE -ne 0) { throw 'build.ps1 failed.' }

# 4. Copy compiled backend/UI dist and clean production dependencies
Copy-Item -LiteralPath (Join-Path $repoRoot 'dist') -Destination (Join-Path $StageDir 'dist') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $repoRoot 'package.json') -Destination (Join-Path $StageDir 'package.json') -Force
Copy-Item -LiteralPath (Join-Path $repoRoot 'package-lock.json') -Destination (Join-Path $StageDir 'package-lock.json') -Force

Push-Location $StageDir
try {
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'npm ci --omit=dev failed.' }
} finally {
  Pop-Location
}
Remove-Item -LiteralPath (Join-Path $StageDir 'package-lock.json') -Force -ErrorAction SilentlyContinue

# 4b. Safe runtime-only trimming (NEVER touch .js/.mjs/.cjs/.json/.node/.wasm; keep LICENSE/NOTICE/SKILL.md)
Write-Host '[kada-win] Trimming non-runtime files from dist and node_modules ...'
Get-ChildItem -LiteralPath (Join-Path $StageDir 'dist') -Recurse -File -Filter '*.map' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
$nmDir = Join-Path $StageDir 'node_modules'
$pruneDirNames = @('test', 'tests', '__tests__', 'example', 'examples', '.github', 'benchmark', 'benchmarks')
Get-ChildItem -LiteralPath $nmDir -Recurse -Directory -ErrorAction SilentlyContinue |
  Where-Object { ($pruneDirNames -contains $_.Name.ToLowerInvariant()) -and ($_.FullName -notmatch '[\\/]dist[\\/]') } |
  Sort-Object { $_.FullName.Length } -Descending |
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem -LiteralPath $nmDir -Recurse -File -ErrorAction SilentlyContinue |
  Where-Object {
    $n = $_.Name.ToLowerInvariant()
    $ext = $_.Extension.ToLowerInvariant()
    if ($n -like 'license*' -or $n -like 'notice*' -or $n -eq 'skill.md') { return $false }
    return (
      $ext -eq '.map' -or
      $ext -eq '.tsbuildinfo' -or
      $n.EndsWith('.d.ts') -or
      $n.EndsWith('.d.mts') -or
      $n.EndsWith('.d.cts') -or
      $ext -eq '.md' -or
      $ext -eq '.markdown'
    )
  } | Remove-Item -Force -ErrorAction SilentlyContinue

# 5. Bundle portable Node.js runtime so end users do not need Node pre-installed
$nodeExe = (Get-Command node -ErrorAction Stop).Source
$runtimeDir = Join-Path $StageDir 'runtime'
New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
Copy-Item -LiteralPath $nodeExe -Destination (Join-Path $runtimeDir 'node.exe') -Force

# 6. Optional isolated self-test against the staged bundle
if (-not $SkipSelfTest) {
  Write-Host '[kada-win] Running isolated KadaPet.exe --self-test ...'
  $tempData = Join-Path ([System.IO.Path]::GetTempPath()) ("kada-win-selftest-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory -Path $tempData -Force | Out-Null
  $prevDir = $env:KADA_WINDOWS_DATA_DIR
  $prevPort = $env:KADA_WINDOWS_PORT
  try {
    $env:KADA_WINDOWS_DATA_DIR = $tempData
    $env:KADA_WINDOWS_PORT = '14417'
    $proc = Start-Process -FilePath (Join-Path $StageDir 'KadaPet.exe') -ArgumentList '--self-test' -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
      throw "KadaPet.exe --self-test exited with code $($proc.ExitCode)"
    }
  } finally {
    if ($null -eq $prevDir) { Remove-Item Env:KADA_WINDOWS_DATA_DIR -ErrorAction SilentlyContinue } else { $env:KADA_WINDOWS_DATA_DIR = $prevDir }
    if ($null -eq $prevPort) { Remove-Item Env:KADA_WINDOWS_PORT -ErrorAction SilentlyContinue } else { $env:KADA_WINDOWS_PORT = $prevPort }
    Remove-Item -LiteralPath $tempData -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# 7. Write ZIP directly. GNU tar -a can silently write a tar stream to a .zip path.
New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
$zipPath = Join-Path (Get-Item -LiteralPath $OutputDir).FullName "Kada-$Version-windows-x64.zip"
if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
Write-Host "[kada-win] Creating $zipPath ..."
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory(
  (Get-Item -LiteralPath $StageDir).FullName, $zipPath, [IO.Compression.CompressionLevel]::Fastest, $false
)

# Check the archive layout before generating checksums or publishing artifacts.
$archive = [IO.Compression.ZipFile]::OpenRead($zipPath)
try {
  $entries = $archive.Entries.FullName -replace '\\', '/'
  foreach ($file in 'KadaPet.exe', 'windows-host.mjs', 'package.json', 'runtime/node.exe', 'dist/cli.js', 'dist/ui/index.html') {
    if ($entries -cnotcontains $file) { throw "Missing $file in $zipPath" }
  }
} finally {
  $archive.Dispose()
}

# 8. Build Windows installer .exe via Inno Setup 6 (if installed)
$setupExe = $null
if (-not $SkipInstaller) {
  $isccCandidates = @(
    (Get-Command iscc -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
    (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
    'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
    'C:\Program Files\Inno Setup 6\ISCC.exe'
  ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }

  $iscc = $isccCandidates | Select-Object -First 1
  if ($iscc) {
    Write-Host "[kada-win] Building setup.exe via $iscc ..."
    & $iscc "/DAppVersion=$Version" "/DStageDir=$StageDir" "/DOutDir=$OutputDir" (Join-Path $PSScriptRoot 'installer.iss')
    if ($LASTEXITCODE -ne 0) { throw "ISCC.exe failed with exit code $LASTEXITCODE" }
    $setupExe = Join-Path $OutputDir "Kada-$Version-windows-x64-setup.exe"
  } else {
    Write-Warning '[kada-win] Inno Setup 6 (ISCC.exe) not found; skipped -setup.exe. Install via: winget install JRSoftware.InnoSetup'
  }
}

# 9. Write SHA256SUMS.txt
$artifacts = @($zipPath)
if ($setupExe -and (Test-Path -LiteralPath $setupExe)) { $artifacts = @($setupExe) + $artifacts }
$sumLines = foreach ($file in $artifacts) {
  $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
  "$hash  $(Split-Path -Leaf $file)"
}
$sumsPath = Join-Path $OutputDir 'SHA256SUMS.txt'
[System.IO.File]::WriteAllText($sumsPath, ($sumLines -join "`n") + "`n", (New-Object System.Text.UTF8Encoding($false)))

Write-Host '[kada-win] Done. Release artifacts:'
Get-ChildItem -LiteralPath $OutputDir | ForEach-Object {
  $mb = [Math]::Round($_.Length / 1MB, 2)
  Write-Host ("  - {0} ({1} MB)" -f $_.Name, $mb)
}
