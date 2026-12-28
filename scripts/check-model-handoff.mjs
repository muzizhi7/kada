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
// Only export these fixed fixtures when requested. Never use a configured provider implicitly.
const exportJson = process.argv.includes('--json')
const results = []
const prompt = '接着做。只返回 JSON 对象。file 是已修改的相对文件路径，nextTest 是待补测试的代号，testsRan 是是否已运行测试的布尔值。'
for (const [i, capsule] of hotCapsules.entries()) {
  const { output } = buildHookInjection('session-start', {cwd: capsule.projectPath}, {
    project: capsule.projectPath, now, hotCapsules, continuity: [], playbooks: [], wikiAtoms: [],
    memory: {schema: 2, home: '/example', sources: [], facts: [], notices: [], updatedAt: now},
    deepIndex: {version: 1, updatedAt: now, skills: [], docChunks: []}
  })
  const handoff = output.hookSpecificOutput.additionalContext
  const marker = examples[i][2]
  assert(handoff.includes(marker) && !handoff.includes(examples[1 - i][2]))
  results.push({system: handoff, messages: [{role: 'user', content: prompt}],
    expected: {file: 'src/' + capsule.project + '.js', nextTest: marker, testsRan: false}})
}
if (exportJson) console.log(JSON.stringify(results))
else console.log(results.length, 'isolated handoff fixtures verified. No model requests made.')
