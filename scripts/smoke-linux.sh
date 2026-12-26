#!/bin/sh
# Exercise an unpacked archive with its own runtime, an empty home and a browser stand-in.
set -eu
umask 077
[ "$#" -eq 1 ] || { echo 'usage: sh scripts/smoke-linux.sh <Kada.tar.gz>' >&2; exit 2; }
check=$(CDPATH='' cd "$(dirname "$0")" && pwd -P)/test-package.mjs
tmp=$(mktemp -d)
cleanup() {
  if [ -f "$tmp/home/.kada/daemon.json" ]; then
    "$tmp/Kada/kada" stop --yes --no-env-file >/dev/null || true
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
mkdir "$tmp/home" "$tmp/bin"
tar -xzf "$1" -C "$tmp"
cd "$tmp/Kada"
cat >"$tmp/bin/xdg-open" <<'OPEN'
#!/bin/sh
set -eu
printf '%s' "$1" >"$HOME/url.tmp"
mv "$HOME/url.tmp" "$HOME/url"
OPEN
chmod 700 "$tmp/bin/xdg-open"
export HOME="$tmp/home" PATH="$tmp/bin:/usr/bin:/bin" HARNESS_DATA_DIR="$tmp/home/.kada"
HARNESS_PORT=$(runtime/node -e 'const listener = require("node:net").createServer().listen(0,"127.0.0.1",()=>{ console.log(listener.address().port); listener.close() })')
export HARNESS_PORT
case "$(uname -m)" in
  x86_64) arch=x64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) echo 'Unsupported Linux test host' >&2; exit 1 ;;
esac
test "$(runtime/node -p process.arch)" = "$arch"
./kada --version
./kada ui --no-env-file
runtime/node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
const path = process.env.HOME + '/url'
for(let i=0;i<60 && !fs.existsSync(path);i++) await wait(100)
const login = new URL(fs.readFileSync(path,'utf8'))
assert.equal(login.origin,'http://127.0.0.1:'+process.env.HARNESS_PORT)
const response = await fetch(login,{redirect:'manual'})
assert.equal(response.status,302)
const cookie = response.headers.get('set-cookie').split(';')[0]
for(const asset of ['/','/v1/ui-meta','/ui/app.js','/ui/styles.css','/ui/kada-icon.svg','/ui/kada-cube-3d.png','/ui/chunk-Kada3DAvatar.js','/ui/kada-3d.glb']){
  const r = await fetch(login.origin+asset,{headers:{cookie},redirect:'error'})
  assert.equal(r.status,200)
  if(asset==='/v1/ui-meta') assert.equal((await r.json()).version,JSON.parse(fs.readFileSync('package.json')).version)
  else assert.ok((await r.arrayBuffer()).byteLength)
}
console.log(process.platform,process.arch,process.version,'login, UI and assets OK')
NODE
./kada stop --yes --no-env-file
i=0
while [ -f "$HOME/.kada/daemon.json" ] && [ "$i" -lt 50 ]; do sleep 0.1; i=$((i+1)); done
test ! -f "$HOME/.kada/daemon.json"
runtime/node "$check" "$PWD"
