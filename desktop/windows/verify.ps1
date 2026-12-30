#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$PackageDirectory,
    [ValidateSet('x64', 'arm64')][string]$Architecture = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString(),
    [ValidateRange(30,600)][int]$TimeoutSeconds = 180,
    [switch]$WebView2,
    [switch]$RequireSignature,
    [string]$ReportPath
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Run the packaged WinForms checks in a Windows session.' }
$osArch = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
if ($osArch -ne $Architecture) { throw "Expected a native $Architecture Windows runner, got $osArch." }
$package = (Get-Item -LiteralPath $PackageDirectory).FullName
foreach ($relative in @('KadaPet.exe','windows-host.mjs','package.json','runtime\node.exe',
                       'dist\ui\index.html','dist\ui\kada-pet-motion.png','dist\cli.js','dist\build-id')) {
    if (-not (Test-Path -LiteralPath (Join-Path $package $relative) -PathType Leaf)) { throw "Missing $relative" }
}
Add-Type -AssemblyName System.Drawing
$sheet = [System.Drawing.Bitmap]::new((Join-Path $package 'dist\ui\kada-pet-motion.png'))
try {
    if ($sheet.Width -ne 1536 -or $sheet.Height -ne 1344 -or -not [System.Drawing.Image]::IsAlphaPixelFormat($sheet.PixelFormat)) {
        throw 'Expected 56 transparent pet frames in an 8 x 7 sheet of 192px cells.'
    }
} finally { $sheet.Dispose() }
$exe = Join-Path $package 'KadaPet.exe'
$sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash.ToLowerInvariant()
if ($RequireSignature) {
    $signature = Get-AuthenticodeSignature -LiteralPath $exe
    $expected = ([string]$env:KADA_WINDOWS_CERT_THUMBPRINT -replace '\s', '')
    if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or
        -not $signature.TimeStamperCertificate -or ($expected -and $signature.SignerCertificate.Thumbprint -ne $expected)) {
        throw 'The package does not have the expected valid, timestamped Authenticode signature.'
    }
}
# Older programs ignore unknown flags and may open a normal browser. Both flags
# must be present as UTF-16LE literals in the managed executable before launch.
$metadata = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($exe))
$flags = @('--self-test','--window-test')
if ($WebView2) { $flags += '--companion-test' }
foreach ($flag in $flags) {
    $literal = [Text.Encoding]::ASCII.GetString([Text.Encoding]::Unicode.GetBytes($flag))
    if (-not $metadata.Contains($literal)) { throw "Unsupported test protocol ($flag). Rebuild the Windows host." }
}
$reader = [IO.BinaryReader]::new([IO.File]::OpenRead((Join-Path $package 'runtime\node.exe')))
try {
    $reader.BaseStream.Position = 0x3c
    $reader.BaseStream.Position = $reader.ReadUInt32()
    $machine = if ($Architecture -eq 'arm64') { 0xaa64 } else { 0x8664 }
    if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne $machine) {
        throw "Bundled node.exe is not the expected $Architecture PE."
    }
} finally { $reader.Dispose() }

function Get-LoopbackPort {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try { $listener.Start(); return $listener.LocalEndpoint.Port }
    finally { $listener.Stop() }
}

function Invoke-IsolatedCheck([string]$Flag) {
    $data = Join-Path $sandbox $Flag.Substring(2)
    $info = [Diagnostics.ProcessStartInfo]::new($exe, $Flag)
    $info.WorkingDirectory = $package
    $info.UseShellExecute = $false
    $info.Environment.Clear()
    foreach ($name in 'SystemRoot','SystemDrive','WINDIR','ProgramData','ComSpec','PATHEXT','OS',
             'PROCESSOR_ARCHITECTURE','PROCESSOR_ARCHITEW6432','NUMBER_OF_PROCESSORS','ProgramFiles',
             'ProgramFiles(x86)','ProgramW6432','CommonProgramFiles','CommonProgramFiles(x86)') {
        $value = [Environment]::GetEnvironmentVariable($name)
        if ($value) { $info.Environment[$name] = $value }
    }
    $info.Environment['PATH'] = "$package\runtime;$env:SystemRoot\System32;$env:SystemRoot"
    foreach ($name in 'HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TMP','TEMP') {
        $info.Environment[$name] = $sandbox
    }
    $info.Environment['GIT_CONFIG_NOSYSTEM'] = '1'
    $info.Environment['GIT_CONFIG_GLOBAL'] = Join-Path $sandbox 'empty.gitconfig'
    $info.Environment['KADA_WINDOWS_DATA_DIR'] = $data
    $info.Environment['KADA_WINDOWS_PORT'] = [string](Get-LoopbackPort)
    $process = [Diagnostics.Process]::Start($info)
    try {
        if ($Flag -eq '--window-test') {
            $marker = Join-Path $data 'window.handle'
            $watch = [Diagnostics.Stopwatch]::StartNew()
            $opened = $false
            while ($watch.Elapsed.TotalSeconds -lt 30 -and -not $process.HasExited) {
                $process.Refresh()
                $handle = $process.MainWindowHandle.ToInt64()
                if ($handle -ne 0 -and $process.MainWindowTitle -eq 'Kada WinForms smoke' -and
                    (Test-Path -LiteralPath $marker)) {
                    try { $reported = [IO.File]::ReadAllText($marker) } catch [IO.IOException] { continue }
                    if ($reported -eq [string]$handle) { $opened = $true; break }
                }
                Start-Sleep -Milliseconds 100
            }
            if (-not $opened) { throw 'The native WinForms window did not become visible within 30 seconds.' }
            if (-not $process.CloseMainWindow() -or -not $process.WaitForExit(10000)) {
                throw 'The visible WinForms window did not close normally.'
            }
        } elseif (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
            throw "$Flag timed out after $TimeoutSeconds seconds."
        }
        if ($process.ExitCode -ne 0) {
            $logFile = Join-Path $data 'windows-pet-selftest.log'
            if (Test-Path -LiteralPath $logFile) { Get-Content -LiteralPath $logFile }
            throw "$Flag failed with exit code $($process.ExitCode)."
        }
        if ($Flag -eq '--self-test') {
            $log = Get-Content -LiteralPath (Join-Path $data 'windows-pet-selftest.log')
            if (-not ($log -match '^PASS one-time login') -or -not ($log -match '^PASS mascot') -or
                -not ($log -match '^PASS companion welcome') -or ($log -match '^FAIL')) {
                throw 'Self-test report is incomplete.'
            }
            $log
        }
        if ($Flag -ne '--window-test') {
            $endpoint = Join-Path $data 'daemon.json'
            for ($attempt=0; $attempt -lt 100 -and (Test-Path -LiteralPath $endpoint); $attempt++) {
                Start-Sleep -Milliseconds 100
            }
            if (Test-Path -LiteralPath $endpoint) { throw 'Isolated daemon did not stop.' }
            if ($Flag -eq '--companion-test') {
                Write-Output "PASS WebView2 companion login, welcome, date selection, close and unchanged access on $Architecture Windows"
            }
        } else {
            Write-Output "PASS visible native WinForms window opened and closed on $Architecture Windows"
        }
    } finally {
        if (-not $process.HasExited) {
            $process.Kill($true)
            [void]$process.WaitForExit(10000)
        }
        $process.Dispose()
    }
}

$sandbox = Join-Path ([IO.Path]::GetTempPath()) ('kada-windows-check-' + [guid]::NewGuid())
[void][IO.Directory]::CreateDirectory($sandbox)
try {
    Invoke-IsolatedCheck '--self-test'
    Invoke-IsolatedCheck '--window-test'
    if ($WebView2) { Invoke-IsolatedCheck '--companion-test' }
    & "$package\runtime\node.exe" "$PSScriptRoot\..\..\scripts\test-package.mjs" $package
    if ($LASTEXITCODE -ne 0) { throw 'Packaged handoff checks failed.' }
} finally {
    # Allow the detached test daemon to close its last log handle before cleanup.
    for ($attempt=0; $attempt -lt 30; $attempt++) {
        try { Remove-Item -LiteralPath $sandbox -Recurse -Force; break }
        catch { if ($attempt -eq 29) { throw }; Start-Sleep -Milliseconds 200 }
    }
}
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash -ne $sha256) {
    throw 'KadaPet.exe changed during verification.'
}
if ($ReportPath) {
    $destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ReportPath)
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination))
    $report = [ordered]@{
        architecture = $Architecture.ToLowerInvariant()
        executableSha256 = $sha256
        signed = $RequireSignature.IsPresent
    } | ConvertTo-Json -Compress
    [IO.File]::WriteAllText($destination, $report, [Text.UTF8Encoding]::new($false))
}
