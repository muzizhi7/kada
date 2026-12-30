// Node >= 24.7, Git. Use only on a trusted Kada build. No real client or model required.
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { createServer } from 'node:net'
import http from 'node:http'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { isDeepStrictEqual, promisify } from 'node:util'

let pkg = resolve(process.argv[2] || '.')
const read = p => readFileSync(p, 'utf8')
if (process.argv[3] !== '--isolated') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kada-check-')))
  try {
    if (!process.argv[2]) {
      if (!process.env.npm_execpath) throw Error('Use npm run test:package after npm run build')
      if (process.platform === 'win32' && process.arch === 'x64') {
        // Exercise the release packager and its ZIP readback without touching local builds.
        execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', 'desktop/windows/package.ps1',
          '-StageDir', join(dir, 'stage'), '-OutputDir', join(dir, 'release'), '-SkipInstaller'],
          { stdio: 'inherit' })
      }
      const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {encoding:'utf8'})
      const [archive] = JSON.parse(npm('pack', '--ignore-scripts', '--json', '--pack-destination', dir))
      npm('install', '--prefix', dir, '--no-fund', '--no-audit', '--ignore-scripts',
        '--prefer-offline', '--fetch-timeout=45000', join(dir, archive.filename))
      pkg = join(dir, 'node_modules', '@kada-ai', 'kada')
    }
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), pkg, '--isolated'], {
      env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir,
        SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT, TEMP: dir, TMP: dir, LANG: 'en_US.UTF-8',
        KADA_CHECK_TEMP: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(dir, 'empty-gitconfig') },
      stdio: 'inherit', cwd: dir, timeout: 120000
    })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 2
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
} else {
  const home = process.env.KADA_CHECK_TEMP
  if (!home || homedir() !== home || realpathSync(home) !== realpathSync('.')) throw Error('HOME 未隔离，退出')
  const meta = JSON.parse(read(join(pkg, 'package.json')))
  if (meta.name !== '@kada-ai/kada') throw Error('Unexpected package')
  const get = name => import(pathToFileURL(join(pkg, 'dist', name + '.js')).href)
  const { serve } = await get('server')
  const { loadConfig } = await get('config')
  const { runHookCommand, hookPort } = await get('memory-hook')
  const { writeConsent } = await get('memory-consent')
  const cfg = await loadConfig()
  console.log('Kada', meta.version, process.platform, process.arch, process.version, '| 模拟 Codex 会话与模型，最长等待约 46 秒')
  let total = 0, failed = 0
  function check(pass, title, info = '') {
    total++
    if (!pass) failed++
    console.log(pass ? 'PASS' : 'FAIL', title, info)
  }
  const cli = (...args) => execFileSync(process.execPath, [join(pkg, meta.bin.kada), ...args], { encoding: 'utf8' })
  check(cli('--version').includes(meta.version), 'CLI 版本与 npm 包一致')
  for (const file of ['THIRD_PARTY_NOTICES.md', 'dist/ui/THIRD_PARTY_LICENSES.md', 'dist/ui/kada-pet-motion.png', 'docs/PRIVACY.md']) {
    check(existsSync(join(pkg, file)), '已打包 ' + file)
  }
  const marker = 'BLUEAPRICOT'
  const marked = value => JSON.stringify(value ?? '').includes(marker)
  const A = join(home, 'client-a/api'), B = join(home, 'client-b/api')
  for (const path of [A, B]) {
    mkdirSync(path, { recursive: true })
    execFileSync('git', ['init', '-q', path])
  }
  const sessions = join(home, '.codex/sessions', new Date().toISOString().slice(0,10).replaceAll('-', '/'))
  mkdirSync(sessions, { recursive: true })
  writeFileSync(join(home, '.codex/AGENTS.md'), '代码评审默认先列出错误和对应的测试，再简短总结。\n')
  const hookPath = join(home, '.codex/hooks.json')
  const original = { hooks: { SessionStart: [{ hooks: [
    { type: 'command', command: 'node /other-vendor/memory-hook.js' },
    { type: 'command', command: 'node /vendor/check-config.js' }
  ] }] } }
  writeFileSync(hookPath, JSON.stringify(original))
  const nativeFetch = globalThis.fetch
  const nativeRequest = http.request
  const endpoints = []
  function checkLocal(addr, init) {
    const url = new URL(addr.url ?? addr)
    if (url.hostname !== '127.0.0.1' || url.port !== String(currentPort)) throw Error('仅允许本测试服务')
    if (init?.method === 'POST') endpoints.push(url.pathname)
  }
  http.request = (addr, init, cb) => {
    checkLocal(addr, init)
    return nativeRequest(addr, init, cb)
  }
  globalThis.fetch = async (addr, init) => {
    checkLocal(addr, init)
    return nativeFetch(addr, { ...init, redirect: 'error' })
  }
  let currentPort, promptCount = 0, markedCount = 0
  const fake = {
    aiAvailable: () => true,
    complete: async text => {
      promptCount++
      if (marked(text)) markedCount++
      throw Error('LOCAL_MODEL_INTERCEPT')
    }
  }
  async function withServer(dataDir, fn) {
    const socket = createServer().listen(0, '127.0.0.1')
    await once(socket, 'listening')
    currentPort = socket.address().port
    await new Promise(resolve => socket.close(resolve))
    const app = await serve({ ...cfg, port: currentPort, dataDir }, { discovery: {home}, digest: fake })
    try {
      const token = read(join(dataDir, 'token')).trim()
      const request = async (path, body) => {
        const res = await fetch('http://127.0.0.1:' + currentPort + path, {
          method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(10000),
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: body ? JSON.stringify(body) : undefined
        })
        if (!res.ok) throw Error(path + ' ' + res.status + ' ' + await res.text())
        return res.json()
      }
      await fn(request, app.runtime)
    } finally { await app.close() }
  }
  const live = '/v1/environment/live-feed', tools = '/v1/environment/tools'
  const fullDir = join(home, 'all-sources')
  await withServer(fullDir, async request => {
    const health = await request('/health')
    check(health.status === 'ok' && health.version === meta.version &&
      health.buildId === read(join(pkg, 'dist/build-id')).trim(), '本地服务版本与构建标识一致')
    const initial = await request('/v1/portrait')
    check(!initial.selection.sessions && !initial.selection.modelSessions && !(await request(live)).watching,
      '首次启动默认不扫描或发送会话')
    async function desktopSession() {
      // The isolated daemon runs on this event loop, so allow it to answer the child.
      const {stdout} = await promisify(execFile)(process.execPath,
        [join(pkg, meta.bin.kada), 'ui', '--desktop-session', '--no-env-file'], {
          env: { ...process.env, HARNESS_PORT: String(currentPort), HARNESS_DATA_DIR: fullDir },
          timeout: 15000, windowsHide: true
        })
      return JSON.parse(stdout)
    }
    const {url, firstRun} = await desktopSession()
    check(firstRun === true && new URL(url).origin === 'http://127.0.0.1:' + currentPort, '桌面端首次启动与本机登录地址')
    const login = await nativeFetch(url, {redirect: 'manual'})
    const cookie = login.headers.get('set-cookie')?.split(';')[0]
    const root = new URL(url).origin
    const metaResp = await fetch(root + '/v1/ui-meta', {headers:{cookie}})
    check(login.status === 302 && metaResp.ok && (await metaResp.json()).version === meta.version, '一次性登录与控制台版本')
    const replay = await nativeFetch(url, {redirect: 'manual'})
    check(!replay.headers.has('set-cookie') && (await fetch(root + '/v1/ui-meta')).status === 401,
      '登录链接不可重复兑换，未登录请求被拒绝')
    const assets = ['/', '/ui/app.js', '/ui/styles.css', '/ui/kada-icon.svg', '/ui/kada-cube-3d.png', '/ui/chunk-Kada3DAvatar.js', '/ui/kada-3d.glb']
    check((await Promise.all(assets.map(path => fetch(root + path)))).every(r => r.ok), '控制台首页、JS、CSS、宠物静态图与 3D 资源')
    await request('/v1/portrait', { action: 'allow', selection: { guidance: true, memory: true, sessions: true, modelSessions: false } })
    check((await desktopSession()).firstRun === false, '已授权的桌面端安静启动')
    writeFileSync(join(sessions, 'rollout-kada.jsonl'), [
      { type: 'session_meta', payload: { session_id: 'kada-check-a', cwd: A } },
      { type: 'response_item', payload: { type: 'message', role: 'user',
        content: '以后所有前端图标优先用 ' + marker + ' 官方图标，绝对不要再用通用的闪电和插头图标。' } }
    ].map(row => JSON.stringify(row)).join('\n') + '\n')
    for (let i = 0; i < 38 && !marked((await request(live)).hotCapsules); i++) await wait(1000)
    const feed = await request(live)
    check(marked(feed.hotCapsules), '首次允许本机会话后 38 秒内自动出现项目 A 的现场',
      'watching=' + feed.watching + ' updatedAt=' + feed.updatedAt)
    if (!marked(feed.hotCapsules)) await request(live, { action: 'scan' })
    const capsule = (await request(live)).hotCapsules.find(marked)
    const handoff = capsule && await request(live, {action: 'copy_capsule', id: capsule.id})
    check(marked(handoff?.markdown) && !(await request('/v1/tasks')).length, '复制交接包含拟接续内容且不会启动任务')
    // The console loads this view, populating user-memory.json for offline readers.
    await request('/v1/environment/memory')
    const prompt = cwd => runHookCommand('prompt', fullDir, { cwd, prompt: '接着做' }, { skipDaemon: true })
    const control = marked(await prompt(A))
    check(control, '扫描后 A 能续接自己（阳性对照）')
    if (!control) throw Error('阳性对照无效，不能判定跨项目隔离')
    check(!marked(await prompt(B)), '同名仓库 B 的离线 Hook 不含项目 A 标记')
    const byApi = cwd => request('/v1/environment/hook-inject', {mode:'prompt', cwd, prompt:'接着做'})
    const onlineControl = marked(await byApi(A))
    check(onlineControl, '常驻服务中 A 能续接自己（阳性对照）')
    if (!onlineControl) throw Error('服务端阳性对照无效，不能判定跨项目隔离')
    check(!marked(await byApi(B)), '同名仓库 B 在常驻服务中不含项目 A 标记')
    endpoints.length = 0
    await runHookCommand('prompt', fullDir, { cwd: A, prompt: '接着做' })
    await runHookCommand('stop', fullDir, { cwd: A })
    check(await hookPort(fullDir) === currentPort && endpoints.includes('/v1/environment/hook-inject')
      && endpoints.includes(live), '自定义端口收到提问和收尾扫描')
    const codex = (await request(tools)).items.find(i => i.target === 'codex')
    check(codex && !codex.connected, '仅有第三方 Hook 时未显示 Kada 已接入')
    await request(tools, { target: 'codex', connect: true })
    const commands = JSON.parse(read(hookPath)).hooks.UserPromptSubmit.flatMap(g => g.hooks)
    check(commands.some(entry => entry.command.endsWith(' codex')), '安装的 Hook 带有正确的客户端名称')
    await request(tools, { target: 'codex', connect: false })
    check(existsSync(hookPath) && isDeepStrictEqual(JSON.parse(read(hookPath)), original),
      '断开后第三方 Hook 配置完整保留')
    await request('/v1/portrait', { action: 'skip' })
    check(!(await request(live)).watching && !marked(await prompt(A)) && !marked(await byApi(A)),
      '撤销后停止监听并禁用已缓存的会话')
    const revoked = await fetch(root + '/v1/tasks', {
      method: 'POST', headers: {cookie, 'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'handoff', workspace: A, objective: handoff?.markdown})
    })
    check(revoked.status === 403 && !(await request('/v1/tasks')).length, '撤权前复制的草稿不得在撤权后提交')
  })
  check(!existsSync(join(fullDir, 'daemon.json')), '停止后清除运行端口')
  const rules = join(home, 'rules-only')
  mkdirSync(rules)
  await writeConsent(rules, { decision: 'allowed', selection: { guidance: true, memory: false } })
  await withServer(rules, async (request, runtime) => {
    await wait(7600)
    const feed = await request(live)
    check(!feed.watching && !marked(feed.hotCapsules) && !marked(feed.events), '仅允许工具规则的冷启动不采集模拟对话',
      'capsules=' + feed.hotCapsules.length + ' events=' + feed.events.length)
    await runtime.digest.configure({ includeSessions: false, enabled: false })
    promptCount = markedCount = 0
    try { await runtime.digest.rebuildProfile() } catch (err) {
      if (!promptCount) console.log('画像更新未到达模型，请核对拦截原因', err.message)
    }
    check(promptCount > 0 && !markedCount, '已关闭近期对话，手动更新画像时模型输入无对话标记',
      '本地拦截含标记/总数（含重试）=' + markedCount + '/' + promptCount)
    if (!promptCount) console.log('注意：模型替身未被调用，需人工确认是否因授权拦截。')
  })
  // A clean directory with no custom port configuration. Do not contact either port.
  const defaults = join(home, 'defaults')
  mkdirSync(defaults)
  writeFileSync(join(defaults, 'token'), 'a'.repeat(64))
  const ports = []
  http.request = url => {
    ports.push(new URL(url).port)
    throw Error('仅记录本地端口')
  }
  globalThis.fetch = async url => {
    ports.push(new URL(url.url ?? url).port)
    return { ok: true, json: async () => ({}) }
  }
  await writeConsent(defaults, {decision: 'allowed', selection: {guidance:true, memory:false, sessions:true}})
  for (const mode of ['prompt', 'stop']) await runHookCommand(mode, defaults, { prompt: '接着做', cwd: B })
  check(ports.length === 2 && ports.every(p => +p === cfg.port),
    'prompt 和 stop 使用默认服务端口', 'service=' + cfg.port + ' hooks=' + ports.join(','))
  writeFileSync(join(defaults, 'windows.config.json'), JSON.stringify({port:14317}))
  check(await hookPort(defaults) === 14317, '兼容旧版 Windows 自定义端口')
  console.log('共 ' + total + ' 项，未通过 ' + failed + ' 项')
  process.exitCode = failed ? 1 : 0
}
