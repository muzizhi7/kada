#!/bin/bash
# Assemble one architecture from an already staged, production-only Kada distribution.
set -euo pipefail
fail() { echo "Kada: $*" >&2; exit 1; }
[ "$#" = 3 ] || { [ "$#" = 4 ] && [ "$4" = --app-only ]; } || fail 'usage: build.sh arm64|x64 PAYLOAD OUT.dmg|OUT.app [--app-only]'
case "$1" in arm64) arch=arm64 ;; x64) arch=x86_64 ;; *) fail 'expected arm64 or x64' ;; esac
here=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source=desktop/macos/signing.sh
source "$here/signing.sh"
release=no
if [ "${KADA_MAC_SIGN_IDENTITY+x}${KADA_NOTARY_PROFILE+x}${KADA_MAC_SIGN_ONLY+x}" != '' ]; then
  [ "$#" = 3 ] || fail 'Distribution signing requires the complete DMG.'
  prepare_release
  release=yes
fi
payload=$(cd "$2" && pwd -P)
target=$3
[ ! -e "$target" ] && [ ! -L "$target" ] || fail "output exists: $target"
if [ "$#" = 4 ]; then [[ "$target" == *.app ]] || fail 'expected an .app path'
else [[ "$target" == *.dmg ]] || fail 'expected a .dmg path'; fi
for f in dist/cli.js dist/build-id dist/ui/index.html dist/ui/kada-cube-3d.png dist/ui/kada-companion.png \
         dist/ui/kada-pet-motion.png package.json node_modules/@earendil-works/pi-coding-agent/package.json runtime/node; do
  test -f "$payload/$f" || fail "missing $f"
done
for f in .env .harness .kada .git desktop-model.json memory-consent.json harness.config.json token; do
  test ! -e "$payload/$f" || fail "private data in package: $f"
done
runtime="$payload/runtime/node"
[ -x "$runtime" ] || fail 'runtime/node must be executable'
minimum=$(xcrun vtool -arch "$arch" -show-build "$runtime" | awk '$1 == "minos" {print $2}')
[[ "$minimum" =~ ^[0-9]+(\.[0-9]+){1,2}$ ]] || fail 'missing target architecture or minimum OS version'
version=$(plutil -extract version raw -o - "$payload/package.json")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.-]+)?$ ]] || fail 'invalid package version'

mkdir -p "$(dirname "$target")"
temp=$(mktemp -d "${TMPDIR:-/tmp}/kada-mac.XXXXXXXX")
mounted=no
# shellcheck disable=SC2329  # Called by the EXIT trap.
cleanup() {
  if [ "$mounted" = yes ]; then hdiutil detach -quiet "$temp/mount" || return; fi
  rm -rf "$temp"
}
trap cleanup EXIT
stage="$temp/image"
app="$stage/Kada.app"
resources="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$resources"
ditto --norsrc --noextattr --noacl "$payload" "$resources/kada"
if [ ! -e "$resources/kada/bin/kada" ]; then
  mkdir -p "$resources/kada/bin"
  cat > "$resources/kada/bin/kada" <<'KADA_CLI'
#!/bin/sh
set -eu
root=$(cd "$(dirname "$0")/.." && pwd -P)
export PATH="$root/runtime:$PATH" HARNESS_DATA_DIR="${HARNESS_DATA_DIR:-$HOME/.kada}"
exec "$root/runtime/node" "$root/dist/cli.js" "$@"
KADA_CLI
  chmod 755 "$resources/kada/bin/kada"
fi
xcrun clang -arch "$arch" -mmacosx-version-min="$minimum" -Os -fobjc-arc \
  -framework AppKit -framework WebKit -o "$app/Contents/MacOS/Kada" "$here/Kada.m"

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Kada</string>
<key>CFBundleIdentifier</key><string>com.github.muzizhi7.kada</string>
<key>CFBundleName</key><string>Kada</string>
<key>CFBundleIconFile</key><string>Kada.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version%%-*}</string>
<key>CFBundleVersion</key><string>${version%%-*}</string>
<key>KadaVersion</key><string>$version</string>
<key>LSMinimumSystemVersion</key><string>$minimum</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
icon="$temp/Kada.iconset"
mkdir "$icon"
for size in 16 32 128 256 512; do
  for scale in 1 2; do
    suffix=''; [ "$scale" = 1 ] || suffix='@2x'
    pixels=$((size * scale))
    sips -z "$pixels" "$pixels" "$here/../../site/assets/kada-cube-3d.png" \
      --out "$icon/icon_${size}x${size}${suffix}.png" >/dev/null
  done
done
iconutil -c icns "$icon" -o "$resources/Kada.icns"
if [ "$release" = yes ]; then
  sign_app "$app" "$temp" "$arch"
else
  codesign --sign - --timestamp=none "$app"
fi
codesign --verify --strict --deep "$app"
if [ "$#" = 4 ]; then
  mv "$app" "$target"
else
  ln -s /Applications "$stage/Applications"
  cp "$here/Read Me.txt" "$stage/Read Me.txt"
  if [ "$release" = no ]; then
    printf '\n这是本机临时签名的测试版，未通过 Apple 公证。若系统阻止启动，请参阅同版本的源码安装说明。\n' >> "$stage/Read Me.txt"
  elif [ "${KADA_MAC_SIGN_ONLY:-}" = 1 ]; then
    printf '\n此测试版使用 Developer ID 签名，未提交 Apple 公证。首次启动可能被 macOS 阻止。\n' >> "$stage/Read Me.txt"
  fi
  hdiutil create -quiet -srcfolder "$stage" -volname "Kada $version" -format UDZO -fs HFS+ "$temp/Kada.dmg"
  hdiutil verify -quiet "$temp/Kada.dmg"
  if [ "$release" = yes ]; then
    sign_dmg "$temp/Kada.dmg"
    if [ "${KADA_MAC_SIGN_ONLY:-}" != 1 ]; then notarize_dmg "$temp/Kada.dmg" "$temp"; fi
  fi
  mv "$temp/Kada.dmg" "$target"
fi
printf 'Kada %s, %s, macOS %s+  %s\n' "$version" "$arch" "$minimum" "$target"
