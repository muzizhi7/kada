#!/bin/bash
# Exercise the bundled executable and full UI login without opening a user's browser.
set -euo pipefail
[ "$#" = 1 ] || { [ "$#" = 2 ] && [ "$2" = --inspect-arm64 ]; } || {
  echo 'usage: smoke.sh Kada.app|Kada.dmg [--inspect-arm64]' >&2
  exit 1
}
umask 077
check=$(cd "$(dirname "$0")/../.." && pwd -P)/scripts/test-package.mjs
temp=$(mktemp -d "${TMPDIR:-/tmp}/kada-smoke.XXXXXXXX")
temp=$(cd "$temp" && pwd -P)
mounted=no
# shellcheck disable=SC2329  # Called by the EXIT trap.
cleanup() {
  if [ -e "$temp/home/.kada/daemon.json" ]; then
    run "$node" "$root/dist/cli.js" stop --yes --no-env-file >/dev/null || true
  fi
  if [ "$mounted" = yes ]; then hdiutil detach -quiet "$temp/mount" || return; fi
  rm -rf "$temp"
}
trap cleanup EXIT
if [[ "$1" == *.dmg ]]; then
  hdiutil attach -quiet -readonly -nobrowse -mountpoint "$temp/mount" "$1"
  mounted=yes
  test "$(readlink "$temp/mount/Applications")" = /Applications
  app="$temp/Applications/Kada.app"
  mkdir -p "$temp/Applications"
  ditto "$temp/mount/Kada.app" "$app"
  hdiutil detach -quiet "$temp/mount"
  mounted=no
else
  app=$(cd "$1" && pwd -P)
fi
codesign --verify --strict --deep "$app"
root="$app/Contents/Resources/kada"
node="$root/runtime/node"
sheet="$root/dist/ui/kada-pet-motion.png"
sips -g pixelWidth -g pixelHeight -g hasAlpha "$sheet" | awk '
  /pixelWidth:/  { width = $2 }
  /pixelHeight:/ { height = $2 }
  /hasAlpha:/    { alpha = $2 }
  END { exit !(width == 1536 && height == 1344 && alpha == "yes") }
'
if [ "$#" = 2 ]; then
  lipo "$app/Contents/MacOS/Kada" -verify_arch arm64
  lipo "$node" -verify_arch arm64
  test -s "$root/dist/cli.js"
  test -s "$root/dist/ui/index.html"
  test -s "$root/dist/ui/kada-companion.png"
  test -s "$root/dist/ui/kada-cube-3d.png"
  echo 'ARM64 app, bundled Node, assets and code seal verified. No launch on this host.'
  exit 0
fi
mkdir "$temp/home" "$temp/stubs" "$temp/tmp"
cat > "$temp/stubs/open" <<'OPEN'
#!/bin/sh
set -eu
printf '%s' "$1" >"$HOME/link.tmp"
mv "$HOME/link.tmp" "$HOME/link"
OPEN
chmod 700 "$temp/stubs/open"
port=$(env -i HOME="$temp/home" "$node" -e 'const s=require("node:net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
run() {
  env -i PATH="$temp/stubs:/usr/bin:/bin" HOME="$temp/home" TMPDIR="$temp/tmp/" HARNESS_PORT="$port" LANG=en_US.UTF-8 "$@"
}
cd "$temp"
run "$app/Contents/MacOS/Kada" --no-alert --smoke
test ! -e "$temp/home/link"
# The ordinary management command must still open the full browser UI.
run "$root/bin/kada" ui --no-env-file
run "$node" --input-type=module - "$root" <<'TEST'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
const path = process.env.HOME + '/link'
for (let i = 0; i < 50 && !fs.existsSync(path); i++) await wait(100)
const url = new URL(fs.readFileSync(path, 'utf8'))
const version = JSON.parse(fs.readFileSync(process.argv[2] + '/package.json', 'utf8')).version
assert.equal(url.origin, 'http://127.0.0.1:' + process.env.HARNESS_PORT)
assert.ok(url.searchParams.has('s'))
const login = await fetch(url, {redirect: 'manual'})
assert.equal(login.status, 302)
const cookie = login.headers.get('set-cookie').split(';')[0]
for (const asset of ['/v1/ui-meta', '/', '/ui/app.js', '/ui/styles.css', '/ui/kada-3d.glb']) {
  const response = await fetch(url.origin + asset, {headers:{cookie}, redirect:'error'})
  assert.equal(response.status, 200)
  if (asset === '/v1/ui-meta') assert.equal((await response.json()).version, version)
  else assert.ok((await response.arrayBuffer()).byteLength)
}
console.log('Kada', version, process.arch, process.version, 'launch, login and UI OK')
TEST
run "$root/bin/kada" stop --yes --no-env-file
for _ in {1..50}; do
  if [ ! -e "$temp/home/.kada/daemon.json" ]; then
    echo 'Kada shutdown OK'
    run "$node" "$check" "$root"
    exit 0
  fi
  sleep 0.1
done
echo 'Kada still running' >&2
exit 1
