#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Archive,
    [Parameter(Mandatory)][ValidateSet('x64','arm64')][string]$Architecture,
    [Parameter(Mandatory)][string]$ReportPath,
    [switch]$RequireSignature
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $IsWindows) { throw 'Use a Windows test machine.' }
$file = Get-Item -LiteralPath $Archive
if ($file.Name -notlike "Kada-*-win-$Architecture.zip") { throw 'Wrong archive name or architecture.' }
$hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
$temp = Join-Path ([IO.Path]::GetTempPath()) ('k-' + [guid]::NewGuid().ToString('N').Substring(0,10))
[void][IO.Directory]::CreateDirectory($temp)
try {
    # Only run this for a trusted build. Always verify the actual files inside the ZIP.
    & "$env:SystemRoot\System32\tar.exe" -xf $file.FullName -C $temp
    if ($LASTEXITCODE -ne 0) { throw 'ZIP extraction failed.' }
    $report = Join-Path $temp 'check.json'
    & "$PSScriptRoot\verify.ps1" -PackageDirectory "$temp\Kada" -Architecture $Architecture -RequireSignature:$RequireSignature -ReportPath $report
    if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne $hash) {
        throw 'ZIP changed during validation.'
    }
    $result = Get-Content -Raw -LiteralPath $report | ConvertFrom-Json -AsHashtable
    $result['archiveSha256'] = $hash
    $destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ReportPath)
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination))
    $json = $result | ConvertTo-Json -Compress
    [IO.File]::WriteAllText($destination, $json, [Text.UTF8Encoding]::new($false))
    Write-Output $json
} finally {
    Remove-Item -LiteralPath $temp -Recurse -Force
}
