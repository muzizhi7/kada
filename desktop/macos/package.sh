#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

VERSION="${1:-}"
ARCH="${2:-$(uname -m)}"
if [[ "$ARCH" == "x86_64" ]]; then
  ARCH="x64"
fi
if [[ "$ARCH" != "arm64" && "$ARCH" != "x64" ]]; then
  echo "Unsupported macOS arch: $ARCH (expected arm64 or x64)" >&2
  exit 1
fi

if [[ -z "$VERSION" ]]; then
  VERSION="$(node -p "require('$REPO_ROOT/package.json').version")"
fi
VERSION="${VERSION#v}"

SWIFT_ARCH="arm64"
if [[ "$ARCH" == "x64" ]]; then
  SWIFT_ARCH="x86_64"
fi

STAGE_ROOT="$SCRIPT_DIR/build/$ARCH"
OUT_DIR="$SCRIPT_DIR/release"
APP_BUNDLE="$STAGE_ROOT/Kada.app"
CONTENTS="$APP_BUNDLE/Contents"
MACOS_DIR="$CONTENTS/MacOS"
RES_DIR="$CONTENTS/Resources"
APP_RES="$RES_DIR/app"
RUNTIME_DIR="$RES_DIR/runtime"

echo "[kada-mac] Packaging Kada v${VERSION} (${ARCH}) ..."

cd "$REPO_ROOT"
npm run build

rm -rf "$STAGE_ROOT"
mkdir -p "$MACOS_DIR" "$APP_RES" "$RUNTIME_DIR" "$OUT_DIR"

# 1. Compile native Swift companion binary
xcrun swiftc -O -parse-as-library \
  -target "${SWIFT_ARCH}-apple-macosx13.0" \
  "$REPO_ROOT/desktop/PetCore.swift" \
  "$REPO_ROOT/desktop/PetAppearance.swift" \
  "$REPO_ROOT/desktop/PetInput.swift" \
  "$REPO_ROOT/desktop/PetHandoff.swift" \
  "$REPO_ROOT/desktop/PetPortrait.swift" \
  "$REPO_ROOT/desktop/PetApp.swift" \
  -framework AppKit -framework SwiftUI \
  -o "$MACOS_DIR/LocalPiPet"

# 2. Generate AppIcon.icns from 3D Kada mascot if available
MASCOT_PNG="$REPO_ROOT/site/assets/kada-cube-3d.png"
ICON_PLIST_KEY=""
if [[ -f "$MASCOT_PNG" ]] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICONSET="$STAGE_ROOT/AppIcon.iconset"
  mkdir -p "$ICONSET"
  for sz in 16 32 128 256 512; do
    sips -z "$sz" "$sz" "$MASCOT_PNG" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
    sz2=$((sz * 2))
    sips -z "$sz2" "$sz2" "$MASCOT_PNG" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$RES_DIR/AppIcon.icns"
  rm -rf "$ICONSET"
  ICON_PLIST_KEY="<key>CFBundleIconFile</key><string>AppIcon</string>"
fi

# 3. Copy backend dist + clean production dependencies + bundled Node runtime
cp -R "$REPO_ROOT/dist" "$APP_RES/dist"
cp "$REPO_ROOT/package.json" "$APP_RES/package.json"
cp "$REPO_ROOT/package-lock.json" "$APP_RES/package-lock.json"
cp "$SCRIPT_DIR/macos-host.mjs" "$APP_RES/macos-host.mjs"

(
  cd "$APP_RES"
  npm ci --omit=dev --ignore-scripts --no-audit --no-fund
  rm -f package-lock.json
)

# 4. Safe runtime-only trimming (NEVER touch .js/.mjs/.cjs/.json/.node/.wasm; keep LICENSE/NOTICE/SKILL.md)
find "$APP_RES/dist" -type f -name '*.map' -delete
find "$APP_RES/node_modules" -type d ! -path '*/dist/*' \( -iname 'test' -o -iname 'tests' -o -iname '__tests__' -o -iname 'example' -o -iname 'examples' -o -iname '.github' -o -iname 'benchmark' -o -iname 'benchmarks' \) -prune -exec rm -rf {} +
find "$APP_RES/node_modules" -type f \( -name '*.map' -o -name '*.tsbuildinfo' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -iname '*.md' -o -iname '*.markdown' \) ! -iname 'license*' ! -iname 'notice*' ! -iname 'skill.md' -delete

NODE_BIN="$(command -v node)"
cp "$NODE_BIN" "$RUNTIME_DIR/node"
chmod +x "$RUNTIME_DIR/node"

# 5. Write self-contained launcher executable
cat > "$MACOS_DIR/Kada" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
CONTENTS="$(cd "$(dirname "$0")/.." && pwd)"
RES="$CONTENTS/Resources"
SUPPORT="$HOME/Library/Application Support/Kada"
DATA_DIR="$SUPPORT/data"
CONFIG_FILE="$DATA_DIR/macos.config.json"
CONN_FILE="$SUPPORT/connection.json"

mkdir -p "$DATA_DIR"
if [[ ! -f "$CONFIG_FILE" ]]; then
  cat > "$CONFIG_FILE" <<JSON
{"dataDir":"$DATA_DIR","port":4317,"discovery":true,"web":true,"learning":false,"review":false}
JSON
fi

"$RES/runtime/node" "$RES/app/macos-host.mjs" "$CONFIG_FILE" "$CONN_FILE"
exec "$CONTENTS/MacOS/LocalPiPet" --configuration "$CONN_FILE" "$@"
EOF
chmod +x "$MACOS_DIR/Kada"

# 6. Write Info.plist
cat > "$CONTENTS/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Kada</string>
<key>CFBundleIdentifier</key><string>ai.kada.desktop</string>
<key>CFBundleName</key><string>Kada</string>
<key>CFBundleDisplayName</key><string>Kada</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${VERSION}</string>
<key>CFBundleVersion</key><string>${VERSION}</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
<key>NSHighResolutionCapable</key><true/>
${ICON_PLIST_KEY}
</dict></plist>
EOF

# Ad-hoc sign bundle so local launch does not fail signature structure check
if command -v codesign >/dev/null 2>&1; then
  codesign --force --deep --sign - "$APP_BUNDLE" || true
fi

# 7. Output portable .zip
ZIP_PATH="$OUT_DIR/Kada-${VERSION}-macos-${ARCH}.zip"
rm -f "$ZIP_PATH"
echo "[kada-mac] Creating $ZIP_PATH ..."
ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$ZIP_PATH"

# 8. Output drag-to-install .dmg
DMG_STAGE="$STAGE_ROOT/dmg-stage"
rm -rf "$DMG_STAGE"
mkdir -p "$DMG_STAGE"
cp -R "$APP_BUNDLE" "$DMG_STAGE/Kada.app"
ln -s /Applications "$DMG_STAGE/Applications"
DMG_PATH="$OUT_DIR/Kada-${VERSION}-macos-${ARCH}.dmg"
rm -f "$DMG_PATH"
echo "[kada-mac] Creating $DMG_PATH ..."
hdiutil create -volname "Kada ${VERSION}" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG_PATH"

echo "[kada-mac] Done:"
ls -lh "$ZIP_PATH" "$DMG_PATH"
