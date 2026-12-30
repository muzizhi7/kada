#!/bin/sh
# Cross-build the .NET Framework WinForms shell with Roslyn. No global install required.
set -eu
here=$(CDPATH='' cd "$(dirname "$0")" && pwd)
output=${1:-"$here/build"}
dotnet=${DOTNET:-dotnet}
compiler=${KADA_CSC_DLL:?Set KADA_CSC_DLL to Roslyn csc.dll}
refs=${KADA_NET48_REFS:?Set KADA_NET48_REFS to the .NET Framework 4.8 reference assemblies directory}

mkdir -p "$output"
set -- -noconfig -nostdlib+ -nologo -target:winexe -platform:anycpu -optimize+ -deterministic+ \
    -langversion:5 -codepage:65001 "-out:$output/KadaPet.exe"
if [ -f "$here/kada.ico" ]; then set -- "$@" "-win32icon:$here/kada.ico"; fi
for lib in mscorlib System System.Core System.Windows.Forms System.Drawing System.Net.Http System.Web.Extensions; do
    set -- "$@" "-reference:$refs/$lib.dll"
done
"$dotnet" "$compiler" "$@" "$here/KadaPet.cs" "$here/Capabilities.cs" "$here/WebViewHost.cs"
cp "$here/windows-host.mjs" "$output/windows-host.mjs"
printf '%s\n' "$output/KadaPet.exe"
