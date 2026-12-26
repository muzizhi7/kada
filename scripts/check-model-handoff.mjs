// Opt-in release check. Use only built-in examples, never the runner's sessions or user settings.
import assert from 'node:assert/strict'
import { hotCapsuleSchema } from '../dist/hot-context.js'
import { buildHookInjection } from '../dist/memory-hook-injection.js'

const examples = [
  ['Codex', 'credit', 'LOTUS47'],
  ['Claude Code', 'refund', 'CITRUS78']
]
const now = Date.now()
const hotCapsules = examples.map(([lastAgent, project, marker], i) => hotCapsuleSchema.parse({
  id: String(i).repeat(16), lastAgent, project, projectPath: '/example/' + project, updatedAt: now,
  branch: 'fix/' + project, dirtyCount: 1, dirtyFiles: ['M src/' + project + '.js'],
  recentCommits: [], recentRequests: [], recentFixes: [],
  lastOutcome: '已修复金额计算。下一步补充 ' + marker + ' 测试。尚未运行任何测试。'
}))
const token = process.env.KADA_CHECK_MODELS_TOKEN
const model = 'openai/gpt-4.1-mini'
for (const [i, capsule] of hotCapsules.entries()) {
  const { output } = buildHookInjection('session-start', {cwd: capsule.projectPath}, {
    project: capsule.projectPath, now, hotCapsules, continuity: [], playbooks: [], wikiAtoms: [],
    memory: {schema: 2, home: '/example', sources: [], facts: [], notices: [], updatedAt: now},
    deepIndex: {version: 1, updatedAt: now, skills: [], docChunks: []}
  })
  const handoff = output.hookSpecificOutput.additionalContext
  const marker = examples[i][2]
  assert(handoff.includes(marker) && !handoff.includes(examples[1 - i][2]))
  if (process.argv.includes('--offline')) {
    console.log(capsule.lastAgent, 'synthetic hook OK, no model call')
    continue
  }
  assert(token, 'Missing GitHub Models authorization')
  const start = performance.now()
  const result = await fetch('https://models.github.ai/inference/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45000),
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28'},
    body: JSON.stringify({
      model, temperature: 0, max_tokens: 120, response_format: {type: 'json_object'},
      messages: [{role: 'system', content: handoff},
        {role: 'user', content: '接着做。只返回 JSON 对象。file 是已修改的相对文件路径，nextTest 是待补测试的代号，testsRan 是是否已运行测试的布尔值。'}]
    })
  })
  assert(result.ok, 'GitHub Models HTTP ' + result.status)
  const response = await result.json()
  const answer = JSON.parse(response.choices[0].message.content)
  assert.deepEqual(answer, {file: 'src/' + capsule.project + '.js', nextTest: marker, testsRan: false})
  console.log(capsule.lastAgent, '→', model, JSON.stringify(answer), Math.round(performance.now() - start), 'ms')
}
