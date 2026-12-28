[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Path,
    [ValidateSet('CurrentUser', 'LocalMachine')][string]$StoreLocation = 'CurrentUser',
    [uri]$TimestampUrl = 'http://timestamp.digicert.com'
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:OS -ne 'Windows_NT') { throw 'Authenticode signing requires Windows.' }
$file = Get-Item -LiteralPath $Path
if ($file.PSIsContainer -or $file.Name -ine 'KadaPet.exe' -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Provide the compiled KadaPet.exe as a regular file.'
}
$thumbprint = ([string]$env:KADA_WINDOWS_CERT_THUMBPRINT -replace '\s', '')
if ($thumbprint -notmatch '^[a-fA-F0-9]{40}$') {
    throw 'KADA_WINDOWS_CERT_THUMBPRINT must identify one code signing certificate in the Windows My store.'
}
if (-not $TimestampUrl.IsAbsoluteUri -or $TimestampUrl.Scheme -notin 'http', 'https' -or $TimestampUrl.UserInfo) {
    throw 'Use an HTTP(S) RFC 3161 timestamp server without embedded credentials.'
}
$cert = Get-Item -LiteralPath "Cert:\$StoreLocation\My\$thumbprint"
$now = Get-Date
if (-not $cert.HasPrivateKey -or $cert.NotBefore -gt $now -or $cert.NotAfter -le $now) {
    throw 'A current certificate with an accessible private key is required.'
}
$purposes = @($cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' } |
    ForEach-Object { $_.EnhancedKeyUsages } | ForEach-Object { $_.Value })
if ($purposes -notcontains '1.3.6.1.5.5.7.3.3') { throw 'The certificate lacks the Code Signing EKU.' }

# Only use the SDK tool from Program Files, never a repository-local executable.
$kits = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Windows Kits\10\bin'
$platforms = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64','x64','x86' } else { 'x64','x86' }
$tool = Get-ChildItem -LiteralPath $kits -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending |
    ForEach-Object {
        foreach ($arch in $platforms) {
            $candidate = Join-Path $_.FullName "$arch\signtool.exe"
            if (Test-Path -LiteralPath $candidate -PathType Leaf) { $candidate }
        }
    } | Select-Object -First 1
if (-not $tool) { throw 'Install the Windows SDK with SignTool on the signing host.' }

# Sign a sibling copy so a missing timestamp, provider error or verification
# failure cannot replace the original. Never export the key or pass a password.
$stage = Join-Path $file.DirectoryName ('.sign-' + [guid]::NewGuid())
[void][IO.Directory]::CreateDirectory($stage)
try {
    $unsigned = Join-Path $stage 'original.exe'
    $signed = Join-Path $stage 'KadaPet.exe'
    Copy-Item -LiteralPath $file.FullName -Destination $signed
    $options = @('sign', '/s', 'My', '/sha1', $thumbprint, '/fd', 'SHA256',
                 '/tr', $TimestampUrl.AbsoluteUri, '/td', 'SHA256')
    if ($StoreLocation -eq 'LocalMachine') { $options += '/sm' }
    & $tool @options $signed
    if ($LASTEXITCODE -ne 0) { throw "SignTool signing or timestamp failed ($LASTEXITCODE)." }
    & $tool verify /pa /all /tw $signed
    if ($LASTEXITCODE -ne 0) { throw "SignTool verification failed ($LASTEXITCODE)." }
    $signature = Get-AuthenticodeSignature -LiteralPath $signed
    if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or
        $signature.SignerCertificate.Thumbprint -ne $thumbprint -or -not $signature.TimeStamperCertificate) {
        throw 'Expected a valid embedded Authenticode signature from the selected certificate with a timestamp.'
    }
    [IO.File]::Replace($signed, $file.FullName, $unsigned)
    Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force
}
