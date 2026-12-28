# shellcheck shell=bash
# Sourced by build.sh. Only use an unambiguous Developer ID Application identity.
prepare_release() {
  local requested=${KADA_MAC_SIGN_IDENTITY:-}
  # A missing profile must never silently downgrade a notarized build.
  [ -n "$requested" ] || fail 'Distribution signing requires KADA_MAC_SIGN_IDENTITY.'
  if [ "${KADA_MAC_SIGN_ONLY+x}" = x ]; then
    [ "$KADA_MAC_SIGN_ONLY" = 1 ] || fail 'KADA_MAC_SIGN_ONLY must be 1 or unset.'
    [ -z "${KADA_NOTARY_PROFILE+x}" ] || fail 'Unset KADA_NOTARY_PROFILE for a sign-only build.'
  else
    [[ "${KADA_NOTARY_PROFILE:-}" =~ [^[:space:]] ]] || fail 'Notarization requires KADA_NOTARY_PROFILE.'
  fi
  [[ "$requested" == 'Developer ID Application: '* || "$requested" =~ ^[[:xdigit:]]{40}$ ]] ||
    fail 'Expected a Developer ID Application name or SHA-1 fingerprint.'
  # Match the complete name or fingerprint, never a substring or Apple Development identity.
  identity=$(security find-identity -p codesigning -v | awk -v requested="$requested" '
    $1 ~ /^[0-9]+\)$/ && length($2)==40 && $3=="\"Developer" && $4=="ID" && $5=="Application:" {
      hash=toupper($2)
      sub(/^[^"]*"/, ""); sub(/"$/, "")
      if ($0 == requested || hash == toupper(requested)) print hash
    }' | sort -u)
  [[ "$identity" =~ ^[[:xdigit:]]{40}$ ]] ||
    fail 'No unique usable Developer ID Application identity. Check the certificate and private key in Keychain.'
  [[ $(LC_ALL=C spctl --status) == 'assessments enabled' ]] || fail 'Gatekeeper must be enabled for distribution checks.'
  if [ "${KADA_MAC_SIGN_ONLY:-}" != 1 ]; then
    xcrun --find notarytool >/dev/null
    xcrun --find stapler >/dev/null
  fi
}

verify_developer_id() {
  # Apple's TN3127 requires both the Developer ID CA and the Developer ID Application leaf.
  codesign --verify --strict -R='anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' "$1"
}

sign_app() {
  local app=$1 temp=$2 arch=$3 payload="$1/Contents/Resources/kada"
  local file entitlements="$temp/node.entitlements"
  local sign=(codesign --sign "$identity" --force --timestamp --options runtime)
  # Sign the native add-ons individually. The same module directory also contains Linux and Windows files.
  find "$payload/node_modules" -type f \( -name '*.node' -o -name '*.dylib' -o -name '*.so' -o -perm +111 \) -print0 > "$temp/native"
  while IFS= read -r -d '' file; do
    [[ $(/usr/bin/file -b "$file") == *Mach-O* ]] || continue
    "${sign[@]}" "$file"
    verify_developer_id "$file"
  done < "$temp/native"

  # Replace Node's upstream debug entitlements. Only Intel V8 needs the legacy executable-memory exception.
  cp "${here:?}/node.entitlements" "$entitlements"
  if [ "$arch" = x86_64 ]; then
    /usr/libexec/PlistBuddy -c 'Add :com.apple.security.cs.allow-unsigned-executable-memory bool true' "$entitlements"
  fi
  "${sign[@]}" --identifier com.github.muzizhi7.kada.node --entitlements "$entitlements" "$payload/runtime/node"
  verify_developer_id "$payload/runtime/node"
  "${sign[@]}" "$app"
  verify_developer_id "$app"
}

sign_dmg() {
  local dmg=$1
  codesign --sign "$identity" --timestamp --identifier com.github.muzizhi7.kada.diskimage "$dmg"
  verify_developer_id "$dmg"
  hdiutil verify -quiet "$dmg"
}

notarize_dmg() {
  local dmg=$1 temp=$2 report="$2/notary.json" code=0 submission status
  # The outermost signed container covers the app and its nested code in one submission.
  xcrun notarytool submit "$dmg" --keychain-profile "$KADA_NOTARY_PROFILE" \
    --wait --timeout 60m --output-format json --no-progress > "$report" || code=$?
  submission=$(plutil -extract id raw -o - "$report" 2>/dev/null || printf 'unknown')
  status=$(plutil -extract status raw -o - "$report" 2>/dev/null || printf 'unknown')
  echo "Apple notarization $submission ($status)"
  [ "$code" = 0 ] && [ "$status" = Accepted ] && [[ "$submission" =~ ^[[:xdigit:]-]{36}$ ]] ||
    fail 'Notarization failed or timed out. Check the submission with xcrun notarytool log before retrying.'
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"
  verify_developer_id "$dmg"
  hdiutil verify -quiet "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose=4 "$dmg"
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$temp/mount" "$dmg"
  mounted=yes
  codesign --verify --strict --deep "$temp/mount/Kada.app"
  spctl --assess --type execute --verbose=4 "$temp/mount/Kada.app"
  hdiutil detach -quiet "$temp/mount"
  # shellcheck disable=SC2034  # The build.sh cleanup trap checks this flag.
  mounted=no
}
