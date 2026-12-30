// Source checkout launcher. Use the same native hosts and compiled UI as packaged builds.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const {values} = parseArgs({options: {build: {type: 'boolean'}, 'no-env-file': {type: 'boolean'}}})
const win = process.platform === 'win32'
if (!win && process.platform !== 'darwin') throw Error('桌宠支持 Windows 和 macOS。其他平台请使用 kada ui。')
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const run = (command, args) => execFileSync(command, args, {stdio: 'inherit'})
const npm = (...args) => run(process.execPath, [process.env.npm_execpath, ...args])
npm('run', 'build')

// Keep the installed path stable for the lifetime of a build. Never replace a running host.
const version = createHash('sha256').update(process.version).update(process.arch).update(process.platform)
const notices = ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'docs/PRIVACY.md']
for (const file of ['dist/build-id', 'scripts/desktop.mjs', ...notices, ...(win
  ? ['desktop/windows/build.ps1', 'desktop/windows/KadaPet.cs', 'desktop/windows/WebViewHost.cs',
     'desktop/windows/Capabilities.cs', 'desktop/windows/windows-host.mjs', 'desktop/windows/kada.ico']
  : ['desktop/macos/build.sh', 'desktop/macos/Kada.m'])]) version.update(readFileSync(file))
const base = resolve('release-files', 'dev')
const directory = join(base, version.digest('hex').slice(0, 16))
const executable = join(directory, win ? 'KadaPet.exe' : 'Kada.app/Contents/MacOS/Kada')
if (!existsSync(executable)) {
  mkdirSync(base, { recursive: true })
  const work = mkdtempSync(join(base, 'build-'))
  try {
    const payload = join(work, 'payload')
    mkdirSync(join(payload, 'runtime'), {recursive: true})
    copyFileSync(process.execPath, join(payload, 'runtime', win ? 'node.exe' : 'node'))
    mkdirSync(join(payload, 'docs'))
    for (const file of ['package.json', ...notices]) copyFileSync(file, join(payload, file))
    cpSync('dist', join(payload, 'dist'), {recursive: true})
    if (win) {
      // Node resolves dependencies through the checkout's node_modules.
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', 'desktop/windows/build.ps1', '-OutputDirectory', payload])
      renameSync(payload, directory)
    } else {
      // The app must be self-contained for strict macOS code signature verification.
      copyFileSync('package-lock.json', join(payload, 'package-lock.json'))
      npm('ci', '--prefix', payload, '--omit=dev', '--prefer-offline', '--ignore-scripts', '--no-bin-links', '--no-fund', '--no-audit')
      const out = join(work, 'out')
      mkdirSync(out)
      run('bash', ['desktop/macos/build.sh', process.arch, payload, join(out, 'Kada.app'), '--app-only'])
      renameSync(out, directory)
    }
  } finally {
    rmSync(work, {recursive: true, force: true})
  }
}
console.log(executable)
if (!values.build) {
  const desktop = spawn(executable, [], {cwd: directory, stdio: 'ignore', detached: true})
  desktop.unref()
}
