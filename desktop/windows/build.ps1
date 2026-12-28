param([string]$OutputDirectory = (Join-Path $PSScriptRoot 'build'))
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework/v4.0.30319/csc.exe' }
if (-not (Test-Path -LiteralPath $compiler)) { throw 'Windows .NET Framework C# compiler was not found.' }
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$output = Join-Path ([System.IO.Path]::GetFullPath($OutputDirectory)) 'KadaPet.exe'
$sources = @((Join-Path $PSScriptRoot 'KadaPet.cs'), (Join-Path $PSScriptRoot 'Capabilities.cs'), (Join-Path $PSScriptRoot 'WebViewHost.cs'))
$iconPath = Join-Path $PSScriptRoot 'kada.ico'
$cscArgs = @('/nologo', '/target:winexe', '/platform:anycpu', '/codepage:65001', '/optimize+', "/out:$output", '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/reference:System.Net.Http.dll', '/reference:System.Web.Extensions.dll')
if (Test-Path -LiteralPath $iconPath) { $cscArgs += "/win32icon:$iconPath" }
$cscArgs += $sources
& $compiler @cscArgs
if ($LASTEXITCODE -ne 0) { throw 'Windows companion compilation failed.' }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'windows-host.mjs') -Destination $OutputDirectory -Force
Write-Output $output
