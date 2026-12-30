// Assemble from the same npm tarball as the web download. Run on macOS, or Linux for the portable archives.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import assert from 'node:assert/strict'

const {values} = parseArgs({options:{
  files:{type:'string',default:'release-files'}, cache:{type:'string'},
  windows:{type:'string'}, targets:{type:'string',default:'mac-arm64,mac-x64,win-x64,win-arm64,linux-x64,linux-arm64'},
}})
const files = resolve(values.files)
const runtimeCache = values.cache && resolve(values.cache)
const windows = values.windows && resolve(values.windows)
const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
const read = p => readFileSync(p,'utf8')
const {version} = JSON.parse(read('package.json'))
const tgz = join(files, `kada-ai-kada-${version}.tgz`)
const hash = p => createHash('sha256').update(readFileSync(p)).digest('hex')
const run = (cmd,args,cwd=root) => execFileSync(cmd,args,{cwd,stdio:'inherit',env:{...process.env,COPYFILE_DISABLE:'1'}})
const checks = read('scripts/node-runtime.sha256').trim().split('\n').map(line => line.split(/\s+/))
// Exclude host ownership, attributes and AppleDouble records from both portable formats.
const archiveOpts = ['--no-mac-metadata','--no-xattrs','--no-acls','--no-fflags',
  '--uid','0','--gid','0','--uname','root','--gname','root']
const targets = values.targets.split(',')
assert(targets.every(id => /^(mac|win|linux)-(arm64|x64)$/.test(id)), 'invalid target')
if (targets.some(t => t.startsWith('win-'))) {
  assert(windows && existsSync(join(windows,'KadaPet.exe')), 'pass --windows <directory containing the compiled Windows host>')
  const normalized = path => read(path).replaceAll('\r\n','\n')
  assert.equal(normalized(join(windows,'windows-host.mjs')),normalized('desktop/windows/windows-host.mjs'),'rebuild the Windows host')
}
assert(existsSync(tgz), 'run npm run build and npm pack --ignore-scripts --pack-destination <files> first')
const work = mkdtempSync(join(tmpdir(),'kada-platforms-'))
const cache = runtimeCache || join(work,'cache')
mkdirSync(cache,{recursive:true})
const prod = join(work,'production')
const payload = join(work,'Kada')
mkdirSync(prod)
mkdirSync(payload)
function extractRuntime(os, arch) {
  const platform = os==='mac'?'darwin':os
  const suffix = `-${platform}-${arch}.${os==='win'?'zip':os==='linux'?'tar.xz':'tar.gz'}`
  const [digest, name] = checks.find(([,filename]) => filename.endsWith(suffix))
  const archive = join(cache,name)
  const base = name.replace(/\.(tar\.(xz|gz)|zip)$/,'')
  if (!existsSync(archive)) {
    const url = `https://nodejs.org/dist/${base.split('-')[1]}/${name}`
    const temp = archive+'.'+process.pid
    run('curl',['-fsSL','--proto','=https','--proto-redir','=https','--retry','3','--max-time','600','-o',temp,url])
    assert.equal(hash(temp),digest,name)
    renameSync(temp,archive)
  }
  assert.equal(hash(archive),digest,name)
  const dir = join(payload,'runtime')
  mkdirSync(dir)
  const bin = os==='win'?'node.exe':'bin/node'
  if(process.platform==='linux' && os==='win') {
    run('unzip',['-q',archive,base+'/'+bin,base+'/LICENSE','-d',work])
  } else {
    run('tar',['-xf',archive,'-C',work,base+'/'+bin,base+'/LICENSE'])
  }
  renameSync(join(work,base,bin),join(dir,os==='win'?'node.exe':'node'))
  renameSync(join(work,base,'LICENSE'),join(dir,'LICENSE'))
  if(os!=='win') chmodSync(join(dir,'node'),0o755)
  rmSync(join(work,base),{recursive:true})
}
function assemble(id) {
  const [os,arch] = id.split('-')
  for (const name of ['runtime','kada','KadaPet.exe','windows-host.mjs','START.txt']) {
    rmSync(join(payload,name),{recursive:true,force:true})
  }
  const ext = {mac:'dmg',win:'zip',linux:'tar.gz'}[os]
  const name = `Kada-${version}-${os}-${arch}.${ext}`
  const output = join(files,name)
  assert(!existsSync(output),`File already exists: ${output}`)
  console.log('Assembling', name)
  extractRuntime(os,arch)
  const temp = join(work,name)
  if(os==='mac') {
    run('bash',['desktop/macos/build.sh',arch,payload,temp])
  } else if(os==='win') {
    copyFileSync(join(windows,'KadaPet.exe'),join(payload,'KadaPet.exe'))
    copyFileSync('desktop/windows/windows-host.mjs',join(payload,'windows-host.mjs'))
    writeFileSync(join(payload,'START.txt'),'\uFEFF'+`Kada ${version} · Windows ${arch}\r\n\r\n请将整个 Kada 文件夹解压到固定的本地短路径，例如用户目录下的 Apps\\Kada，再打开 KadaPet.exe。请勿直接从压缩包内运行。\r\n点击桌宠查看并复制项目进度，点击系统托盘图标选择项目，右键可隐藏或恢复桌宠。首次可先试用示例。缺少 WebView2 时，主动打开小窗将使用浏览器。\r\n需要 ${arch==='arm64'?'Windows 11 ARM64 和 .NET Framework 4.8.1':'64 位 Windows 和 .NET Framework 4.8'}，建议安装 Git。已包含 Node.js。\r\n数据保存在 %LocalAppData%\\KadaWindows\\data。移动目录或更新前，请先断开已接入的工具、保存任务并停止后台。删除程序目录会保留个人数据。\r\n请核对官网 SHA256SUMS.txt 和 KadaPet.exe 属性中的数字签名。未签名的候选包仅供测试。详见 docs\\PRIVACY.md 和 docs\\USAGE.md。\r\n`)
    if (process.platform==='linux') run('zip',['-Xqr',temp,'Kada'],work)
    else run('bsdtar',[...archiveOpts,'--format','zip','-cf',temp,'-C',work,'Kada'])
  } else {
    writeFileSync(join(payload,'kada'),`#!/bin/sh
set -eu
root=$(CDPATH= cd -P "$(dirname "$0")" && pwd)
export PATH="$root/runtime:$PATH"
exec "$root/runtime/node" "$root/dist/cli.js" "$@"
`,{mode:0o755})
    writeFileSync(join(payload,'START.txt'),`Kada ${version} · Linux ${arch} · glibc
解压到固定位置，进入 Kada 目录，运行 ./kada ui 打开本机控制台。
需要图形桌面、浏览器、xdg-open，建议安装 Git。已经包含 Node.js。
终端用户可以运行 ./kada --help。接入后移动或删除目录前，请运行 ./kada disconnect 预览，确认后用 ./kada disconnect --yes 断开工具。保存任务后用 ./kada stop --yes 停止后台。
默认数据目录为 ~/.kada。请参阅 docs/PRIVACY.md 和 docs/USAGE.md。
`)
    if (process.platform==='linux') run('tar',['--owner=0','--group=0','--numeric-owner','-czf',temp,'-C',work,'Kada'])
    else run('bsdtar',[...archiveOpts,'-czf',temp,'-C',work,'Kada'])
  }
  copyFileSync(temp,output)
  rmSync(temp)
  console.log(hash(output),name)
}
try {
  for (const p of ['package.json','package-lock.json']) copyFileSync(p,join(prod,p))
  run('npm',['ci','--omit=dev','--no-bin-links','--ignore-scripts','--no-fund','--no-audit','--prefer-offline'],prod)
  run('tar',['-xf',tgz,'-C',payload,'--strip-components=1'])
  assert.equal(hash(join(payload,'dist/build-id')),hash('dist/build-id'),'npm tarball is stale')
  assert.equal(JSON.parse(read(join(payload,'package.json'))).version,version)
  renameSync(join(prod,'node_modules'),join(payload,'node_modules'))
  for (const id of targets) assemble(id)
} finally {
  rmSync(work,{recursive:true,force:true})
}
