import { writeConsent } from "../src/memory-consent.js";
import { execFile } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LocalDiscovery } from "../src/discovery.js";
import { DeepIndexStore } from "../src/deep-index.js";
import { LiveMemoryBus } from "../src/memory-bus.js";
import { ContinuityStore } from "../src/memory-continuity.js";
import { buildQuickCopyPrompt } from "../src/memory-export.js";
import { detectPlaybookTopics, PlaybookStore } from "../src/memory-playbooks.js";
import { hybridRecall } from "../src/memory-recall.js";
import { MemoryWikiStore } from "../src/memory-wiki.js";
import { buildHookInjection } from "../src/memory-hook-injection.js";
import { runHookCommand } from "../src/memory-hook.js";
import { inspectHooks, installHooks, uninstallHooks } from "../src/hook-installer.js";
import { matchHotCapsule } from "../src/hot-context.js";
import { installMcpMount, uninstallMcpMount } from "../src/mcp-installer.js";
import { connect } from "../src/memory-access.js";
import { loadConfig } from "../src/config.js";
import { formatProjectDeepBriefing, RepoAnatomyStore } from "../src/repo-anatomy.js";
import { harvestLocalSessions } from "../src/session-harvester.js";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "kada-hooks-")));
  const data = join(root, "data");
  const put = async (rel: string, text: string) => {
    const file = join(root, rel);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
    return file;
  };
  await writeConsent(data, { decision: "allowed", selection: { guidance: true, memory: true, sessions: true } });
  const local = new LocalDiscovery(data, { home: root });
  return { root, data, local, put, close: () => rm(root, { recursive: true, force: true }) };
}

test("parallel startup receipts survive live scans even when their timestamps match", async t => {
  const f = await fixture();
  t.after(f.close);
  const bus = new LiveMemoryBus(f.data, new MemoryWikiStore(f.data));
  const at = Date.now();
  await Promise.all([
    bus.scanOnce(f.root),
    ...Array.from({ length: 6 }, () => bus.recordReceipt({
      mode: "session-start", at, targetAgent: "Codex", injectedSkills: [],
      injectedCount: 1, latencyMs: 2, preview: "same project",
    })),
  ]);
  const { receipts, updatedAt } = await bus.read();
  assert.ok(updatedAt >= at);
  assert.equal(receipts.length, 6);
  assert.equal(new Set(receipts.map(r => r.id)).size, 6);
});

test("hybridRecall matches semantic concepts across project knowledge cards and continuity", async () => {
  const f = await fixture();
  try {
    await f.local.memory.refresh(await f.local.load());
    await f.local.memory.manage(f.root, { action: "add", text: "常规小改动直接汇报结果，不主动跑额外测试命令。", scope: "global", domain: "general" });
    await f.local.memory.manage(f.root, {
      action: "add",
      text: "fastdata 后端先起 Nacos 8848，Windows 必带 -Dfile.encoding=UTF-8 且设 -Xmx1g。",
      scope: "project",
      domain: "work",
      project: "claude:E--fastdata",
    });
    const cont = new ContinuityStore(f.data);
    await cont.upsertMany([{
      project: "microgrid-source-grid-load-storage",
      lastAgent: "Codex",
      summary: "排查 K8s 内网 NodePort 超时，确认需在跳板机 curl 健康端点。",
      decisions: ["区分 KE 控制台与集群内服务可用性"],
      nextSteps: ["在跳板机验证健康端点"],
    }]);

    const mem = await f.local.memory.snapshotForPreview(f.root);
    const continuityEntries = (await cont.read()).entries;

    // Query "部署报错" does not appear literally, yet hits fastdata startup/Nacos/UTF-8 via concept expansion!
    const deployHits = hybridRecall(mem, "部署报错怎么排查", { continuity: continuityEntries, limit: 5 });
    assert(deployHits.concepts.includes("启动与部署"));
    assert(deployHits.hits.some(h => h.text.includes("Nacos 8848")));

    // Query "集群端口" hits the Codex K8s continuity entry!
    const k8sHits = hybridRecall(mem, "集群端口超时", { continuity: continuityEntries, limit: 5 });
    assert(k8sHits.hits.some(h => h.kind === "continuity" && h.project === "microgrid-source-grid-load-storage"));
  } finally {
    await f.close();
  }
});

test("memory-hook SessionStart and UserPromptSubmit inject relevant context and skip trivial prompts", async () => {
  const f = await fixture();
  try {
    await f.local.memory.refresh(await f.local.load());
    await f.local.memory.manage(f.root, { action: "add", text: "回复先给结论再给细节。", scope: "global", domain: "general" });
    await f.local.memory.manage(f.root, {
      action: "add",
      text: "fastdata 启动必须先起 Nacos 8848 并加 -Dfile.encoding=UTF-8。",
      scope: "project",
      domain: "work",
      project: f.root,
    });

    const startOut = await runHookCommand("session-start", f.data, {});
    assert.equal(startOut.hookSpecificOutput?.hookEventName, "SessionStart");
    assert.match(startOut.hookSpecificOutput?.additionalContext ?? "", /先给结论/);

    // Trivial prompt returns empty object (zero token bloat).
    const trivialOut = await runHookCommand("prompt", f.data, { prompt: "好的" });
    assert.deepEqual(trivialOut, {});

    // Relevant prompt injects the matching project card dynamically!
    const promptOut = await runHookCommand("prompt", f.data, { cwd: f.root, prompt: "服务部署启动报错了怎么办" });
    assert.equal(promptOut.hookSpecificOutput?.hookEventName, "UserPromptSubmit");
    assert.match(promptOut.hookSpecificOutput?.additionalContext ?? "", /Nacos 8848/);
  } finally {
    await f.close();
  }
});

test("hook-installer installs and uninstalls Claude and Codex native hooks without touching existing config", async () => {
  const f = await fixture();
  try {
    await f.put(".claude/settings.json", JSON.stringify({
      theme: "dark",
      hooks: {
        SessionStart: [{ matcher: "startup", hooks: [{ type: "command", command: "echo existing-hook" }] }],
      },
    }, null, 2));
    await mkdir(join(f.root, ".codex"), { recursive: true });

    await installHooks({ target: "claude", home: f.root, dataDir: f.data });
    await installHooks({ target: "codex", home: f.root, dataDir: f.data });

    const statuses = await inspectHooks(f.root);
    assert.equal(statuses.find(s => s.target === "claude")?.installed, true);
    assert.equal(statuses.find(s => s.target === "codex")?.installed, true);

    const claudeDoc = JSON.parse(await readFile(join(f.root, ".claude", "settings.json"), "utf8"));
    assert.equal(claudeDoc.theme, "dark");
    assert.equal(claudeDoc.hooks.SessionStart.length, 2);
    assert.match(claudeDoc.hooks.SessionStart[1].hooks[0].command, / claude$/);
    assert.equal(claudeDoc.hooks.UserPromptSubmit.length, 1);
    assert.equal(claudeDoc.hooks.Stop.length, 1);

    // Uninstall preserves existing theme and non-Kada SessionStart hook.
    await uninstallHooks({ target: "claude", home: f.root });
    await uninstallHooks({ target: "codex", home: f.root });

    const claudeAfter = JSON.parse(await readFile(join(f.root, ".claude", "settings.json"), "utf8"));
    assert.equal(claudeAfter.theme, "dark");
    assert.equal(claudeAfter.hooks.SessionStart.length, 1);
    assert.equal(claudeAfter.hooks.SessionStart[0].hooks[0].command, "echo existing-hook");
    assert.equal(claudeAfter.hooks.UserPromptSubmit, undefined);
  } finally {
    await f.close();
  }
});

test("Playbooks route UI/stack intents into UserPromptSubmit hook, hybridRecall, and scenario quick-copy", async () => {
  const f = await fixture();
  try {
    await f.local.memory.manage(f.root, { action: "add", text: "【协作】能一步到位直接落地并汇报。", scope: "global", domain: "general" });
    const pbStore = new PlaybookStore(f.data);
    await pbStore.replaceAll([{
      topic: "ui_design",
      title: "前端与 UI 设计",
      summary: "偏好 React/TypeScript 组件化与无边框原生桌面质感。",
      practices: ["先探索多套不同构图和配色方案再收敛定稿", "桌面端用留白排版和原生开关控件替代灰框堆砌"],
      avoid: ["拒绝纯手搓 HTML 和浏览器感界面"],
      sources: ["Antigravity", "Codex"],
    }]);
    const evolved = await pbStore.evolve([{
      topic: "ui_design",
      addPractice: "顶栏保持单一主操作，避免多处重复按钮",
      source: "Antigravity",
    }]);
    assert.equal(evolved.changed, 1);

    assert.deepEqual(detectPlaybookTopics("帮我重新设计一下这个页面的前端 UI 排版"), ["ui_design"]);

    const promptOut = await runHookCommand("prompt", f.data, { prompt: "帮我优化这个页面的前端 UI 布局和交互" });
    assert(promptOut.hookSpecificOutput?.additionalContext);
    assert.match(promptOut.hookSpecificOutput.additionalContext, /专项方法论自动注入/);
    assert.match(promptOut.hookSpecificOutput.additionalContext, /无边框原生桌面质感/);

    const snap = await f.local.memory.snapshotForPreview(f.root);
    const recallRes = hybridRecall(snap, "重新设计前端 UI", { playbooks: evolved.data.playbooks, limit: 4 });
    assert(recallRes.hits.some(h => h.kind === "playbook" && h.project === "前端与 UI 设计"));

    const scenarioCopy = buildQuickCopyPrompt(snap, { topic: "ui_design", playbooks: evolved.data.playbooks });
    assert.match(scenarioCopy.text, /## 专项做法 · 前端与 UI 设计/);
    assert.match(scenarioCopy.text, /拒绝纯手搓 HTML/);
  } finally {
    await f.close();
  }
});

test("MemoryWikiStore reinforcement, conflict superseding, Wiki compilation, Okapi BM25 + 1-hop Entity Graph recall and hook injection", async () => {
  const f = await fixture();
  try {
    await f.local.memory.refresh(await f.local.load());
    const wiki = new MemoryWikiStore(f.data);

    // 1. Insert typed atoms across two projects with shared entities (Next.js / Nacos / JDK 8).
    const first = await wiki.upsertAtoms([
      {
        kind: "pitfall",
        project: "fastdata",
        title: "Nacos 注册与编码参数",
        content: "本地启动 fastdata 必须先启动 Nacos 8848，Windows 下必须带 -Dfile.encoding=UTF-8 和 -Xmx1g。",
        sources: ["Claude Code"],
        confidence: "high",
      },
      {
        kind: "runbook",
        project: "fastdata",
        title: "JDK 8 与 Maven 编译",
        content: "后端使用 JDK 8 + Maven 构建，Spring Cloud 微服务通过 /health/check 验收。",
        sources: ["Claude Code"],
        confidence: "high",
      },
      {
        kind: "pitfall",
        project: "dataops-agent-pi", projectPath: f.root,
        title: "Next.js 隔离测试端口",
        content: "不要杀掉主 Next.js 开发进程，测试时单独设置 DATAOPS_BUILD_ID 和端口 3301。",
        sources: ["Codex"],
        confidence: "high",
      },
    ]);
    assert.equal(first.added, 3);

    // 2. Reinforcement: re-observing the same pitfall increments reinforcements instead of duplicating.
    const reinf = await wiki.upsertAtoms([{
      kind: "pitfall",
      project: "fastdata",
      title: "Nacos 注册与编码参数",
      content: "本地启动 fastdata 必须先启动 Nacos 8848，Windows 下必须带 -Dfile.encoding=UTF-8 和 -Xmx1g。",
      sources: ["Codex"],
    }]);
    assert.equal(reinf.reinforced, 1);
    const nacosAtom = (await wiki.read()).atoms.find(a => a.title === "Nacos 注册与编码参数")!;
    assert.equal(nacosAtom.reinforcements, 2);
    assert(nacosAtom.sources.includes("Claude Code") && nacosAtom.sources.includes("Codex"));

    // 3. Conflict superseding: same project+kind+title with new decision supersedes old one cleanly.
    const sup = await wiki.upsertAtoms([{
      kind: "pitfall",
      project: "dataops-agent-pi", projectPath: f.root,
      title: "Next.js 隔离测试端口",
      content: "测试统一使用端口 3302 并设置 DATAOPS_BUILD_ID，切勿干扰主进程。",
      sources: ["Antigravity"],
    }]);
    assert.equal(sup.superseded, 1);
    const activeDataops = (await wiki.read()).atoms.filter(a => a.project === "dataops-agent-pi" && a.state === "active");
    assert.equal(activeDataops.length, 1);
    assert.match(activeDataops[0]!.content, /3302/);
    assert.match(activeDataops[0]!.supersedes ?? "", /3301/);

    // 4. Compile local Markdown Wiki with [[wikilinks]].
    const compiled = await wiki.compileWiki({
      persona: { headline: "测试画像", bio: "能源与 AI 工具构建者" },
      globalRules: ["【协作】常规小改动直接汇报"],
    });
    assert(compiled.pages.some(p => p.slug === "fastdata"));
    const indexMd = await readFile(join(compiled.wikiDir, "INDEX.md"), "utf8");
    assert.match(indexMd, /\[\[projects\/fastdata\|fastdata\]\]/);
    const fastdataMd = await readFile(join(compiled.wikiDir, "projects", "fastdata.md"), "utf8");
    assert.match(fastdataMd, /Nacos 注册与编码参数/);
    assert.match(fastdataMd, /×2/);

    // 5. Okapi BM25 + 1-hop Entity Association Graph recall:
    // Asking about "Nacos" matches the Nacos atom directly AND surfaces fastdata's sibling JDK 8 runbook via 1-hop graph link!
    const snap = await f.local.memory.snapshotForPreview(f.root);
    const activeAtoms = (await wiki.read()).atoms.filter(a => a.state === "active");
    const res = hybridRecall(snap, "Nacos", { wikiAtoms: activeAtoms, limit: 5 });
    assert(res.matchedEntities.includes("Nacos"));
    assert(res.hits.some(h => h.kind === "wiki_atom" && h.atomKind === "pitfall" && h.text.includes("Nacos 8848")));
    assert(res.hits.some(h => h.kind === "wiki_atom" && h.atomKind === "runbook" && h.text.includes("JDK 8")));

    // 6. UserPromptSubmit hook injects typed Wiki atom + matched entity header.
    const hookOut = await runHookCommand("prompt", f.data, { cwd: f.root, prompt: "Next.js 测试环境端口隔离怎么配" });
    assert.equal(hookOut.hookSpecificOutput?.hookEventName, "UserPromptSubmit");
    assert.match(hookOut.hookSpecificOutput?.additionalContext ?? "", /踩坑·dataops-agent-pi/);
    assert.match(hookOut.hookSpecificOutput?.additionalContext ?? "", /3302/);

    // 7. Quick-copy for a specific project uses structured Wiki atoms.
    const projCopy = buildQuickCopyPrompt(snap, { project: "fastdata", wikiAtoms: activeAtoms });
    assert.match(projCopy.text, /\[踩坑避雷\] \*\*Nacos 注册与编码参数\*\*/);
  } finally {
    await f.close();
  }
});

test("LiveMemoryBus captures Codex correction with 0 LLM and DeepIndex routes lossless docs + SKILL.md into cross-tool Hook", async () => {
  const f = await fixture();
  try {
    await f.local.memory.refresh(await f.local.load());
    const repoDir = join(f.root, "demo-ui-app");
    await f.put("demo-ui-app/package.json", JSON.stringify({ name: "demo-ui-app", dependencies: { react: "^19.0.0" } }));
    await f.put("demo-ui-app/CODINGSTANDARD.md", [
      "# Coding Standard",
      "",
      "## 隔离测试端口规范",
      "主开发进程占用 3301 端口，禁止 kill 3301 进程；自动化测试必须设置 BUILD_ISOLATED_PORT=3309 并使用独立构建目录。",
    ].join("\n"));

    // Simulate user correcting Codex in a live session!
    await f.put(".codex/sessions/2026/12/23/rollout-corr.jsonl", [
      JSON.stringify({ type: "session_meta", payload: { session_id: "codex-corr", cwd: repoDir } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "以后所有前端图标优先用软件自己的官方图标，绝对不要再用通用的闪电和插头图标。" } }),
    ].join("\n"));

    const wiki = new MemoryWikiStore(f.data);
    const bus = new LiveMemoryBus(f.data, wiki);
    const scanRes = await bus.scanOnce(f.root);
    assert.equal(scanRes.captured, 1);
    assert.equal(scanRes.data.events[0]!.sourceAgent, "Codex");

    const deepIdx = new DeepIndexStore(f.data);
    const rebuilt = await deepIdx.rebuild({
      projects: [{ name: "demo-ui-app", path: repoDir, stack: ["React"], sessions: 1 }],
      installedSkills: [{
        name: "oil-ui-pro",
        owner: "claude",
        path: join(f.root, ".claude", "skills", "oil-ui-pro", "SKILL.md"),
        description: "Frontend UI design system with real brand icons and clean layout",
      }],
      skillUsage: [{ name: "oil-ui-pro", count: 5, samples: [] }],
    });
    assert(rebuilt.docChunks.some(c => c.heading.includes("隔离测试端口规范")));
    assert(rebuilt.skills.some(s => s.name === "oil-ui-pro"));

    // Now simulate switching to ANOTHER Agent (e.g. Claude Code / Qoder) and asking about UI icons or isolated port!
    const uiHook = await runHookCommand("prompt", f.data, { prompt: "帮我优化这个连接工具页面的前端图标和布局", cwd: repoDir }, { skipDaemon: true });
    const uiCtx = uiHook.hookSpecificOutput?.additionalContext ?? "";
    assert.match(uiCtx, /命中本地 Skill/);
    assert.match(uiCtx, /oil-ui-pro/);
    assert.match(uiCtx, /官方图标/);

    const portHook = await runHookCommand("prompt", f.data, { prompt: "隔离测试端口 3301 怎么避免冲突", cwd: repoDir }, { skipDaemon: true });
    const portCtx = portHook.hookSpecificOutput?.additionalContext ?? "";
    assert.match(portCtx, /BUILD_ISOLATED_PORT=3309/);
  } finally {
    await f.close();
  }
});

test("HotCapsule + Error->Fix trajectory + chatter filter + continuation prompt cross-tool handoff", async () => {
  const f = await fixture();
  try {
    await f.local.memory.refresh(await f.local.load());
    const repoDir = join(f.root, "hot-proj");
    await f.put("hot-proj/package.json", JSON.stringify({ name: "hot-proj" }));

    // Simulate a Codex session with: (a) a casual one-off UI remark (must be filtered),
    // (b) a real tool error followed by an assistant fix explanation (must become error_fix!).
    await f.put(".codex/sessions/2026/12/23/rollout-errfix.jsonl", [
      JSON.stringify({ type: "session_meta", payload: { session_id: "codex-ef", cwd: repoDir } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "图不对，还有感觉不够炫 网址还差点味道 用 oil-ui-pro 优化优化" } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "帮我把 headless Edge 截图脚本跑通" } }),
      JSON.stringify({ type: "response_item", payload: { type: "function_call_output", output: "Error: spawnSync msedge.exe ETIMEDOUT" } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: "根因是 execFileSync 阻塞了同进程 HTTP 服务，已修复：改为异步 spawn 启动 Chromium，2 秒内出图。" } }),
    ].join("\n"));

    const wiki = new MemoryWikiStore(f.data);
    const bus = new LiveMemoryBus(f.data, wiki);
    const scanRes = await bus.scanOnce(f.root);

    // Casual UI chatter must NOT pollute permanent Wiki events; real Error->Fix MUST be captured!
    assert(!scanRes.data.events.some(e => e.text.includes("不够炫")), "casual UI chatter should be filtered");
    assert(scanRes.data.events.some(e => e.kind === "error_fix" && e.text.includes("ETIMEDOUT") && e.text.includes("spawn")));
    assert(scanRes.capsules.some(c => c.project === "hot-proj" && c.lastAgent === "Codex" && c.recentFixes.length > 0));

    // Switch to another Agent in hot-proj and simply say "接着刚才做" -> must NOT be skipped as trivial!
    const resumeHook = await runHookCommand("prompt", f.data, { prompt: "接着刚才做", cwd: repoDir }, { skipDaemon: true });
    const resumeCtx = resumeHook.hookSpecificOutput?.additionalContext ?? "";
    assert.match(resumeCtx, /跨工具热现场 · hot-proj/);
    assert.match(resumeCtx, /Codex/);
    assert.match(resumeCtx, /ETIMEDOUT/);

    // A new client process gets only a few seconds. Detect a cold-start regression
    // deterministically even on machines where loading all of Pi beats the timeout.
    const guard = await f.put("no-pi.mjs", `
      import { registerHooks } from "node:module";
      registerHooks({ resolve(name, context, next) {
        if (name.startsWith("@earendil-works/")) throw Error("Hook loaded " + name);
        return next(name, context);
      } });
    `);
    const stdout = await new Promise<string>((resolve, reject) => {
      const client = execFile(process.execPath, [
        "--import", import.meta.resolve("tsx"), "--import", pathToFileURL(guard).href,
        fileURLToPath(new URL("../src/memory-hook.ts", import.meta.url)), "prompt", f.data, "codex",
      ], {
        cwd: repoDir, encoding: "utf8", timeout: 15_000,
        env: { ...process.env, HOME: f.root, USERPROFILE: f.root },
      }, (error, output) => error ? reject(error) : resolve(output));
      // A client may wait for the hook to exit before closing its input pipe.
      client.stdin!.write(JSON.stringify({ cwd: repoDir, prompt: "接着做" }));
    });
    assert.match(JSON.parse(stdout).hookSpecificOutput.additionalContext, /ETIMEDOUT/);
  } finally {
    await f.close();
  }
});

test("RepoAnatomy + verified session commands + experiment ledger + Hook deduplication", async () => {
  const f = await fixture();
  try {
    await f.local.memory.refresh(await f.local.load());
    const repoDir = join(f.root, "microgrid-lab");
    await f.put("microgrid-lab/package.json", JSON.stringify({
      name: "microgrid-lab",
      engines: { node: ">=20" },
      dependencies: { react: "^19.0.0", vite: "^6.0.0" },
      scripts: { dev: "vite --port 4188", build: "vite build", test: "vitest run" },
    }));
    await f.put("microgrid-lab/Dockerfile", "FROM python:3.10-slim\nEXPOSE 8091\n");
    await f.put("microgrid-lab/.env.example", "GRID_API_PORT=8091\nSECRET_TOKEN=placeholder\n");
    await f.put("microgrid-lab/src/main.ts", "export function boot() { return 1; }\n");
    await f.put("microgrid-lab/decisions.tsv", [
      "exp\tmetric\tdecision",
      "lag_3_6d\tblind_mae_worse\treject_not_reproduced",
      "catboost_base\tbest_blind_mae\tkeep_candidate",
    ].join("\n"));

    await f.put(".codex/sessions/2026/12/23/rollout-lab.jsonl", [
      JSON.stringify({ type: "session_meta", payload: { session_id: "codex-lab", cwd: repoDir } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "把盲测验证跑一下看看滞后特征有没有用" } }),
      JSON.stringify({ type: "response_item", payload: { type: "custom_tool_call", call_id: "c1", name: "exec_command", input: JSON.stringify({ cmd: "pytest tests/test_blind.py -q" }) } }),
      JSON.stringify({ type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c1", output: [{ type: "input_text", text: "15 passed in 2.1s" }] } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: "已验证：3-6天滞后特征在独立盲测未复现，暂不纳入主方案，当前保留 CatBoost 基线。" } }),
    ].join("\n"));

    const harvested = await harvestLocalSessions(f.root, { maxSessions: 8 });
    const labSession = harvested.sessions.find(s => s.projectLabel === "microgrid-lab");
    assert(labSession, "should harvest microgrid-lab session");
    assert(labSession.verifiedCommands?.some(c => c.includes("pytest tests/test_blind.py")));
    assert(labSession.findings?.some(x => x.includes("3-6天滞后特征")));

    const anatomyStore = new RepoAnatomyStore(f.data);
    const rebuilt = await anatomyStore.rebuild(harvested.projects, harvested.sessions);
    const ana = rebuilt.repos.find(r => r.project === "microgrid-lab");
    assert(ana, "should build repo anatomy");
    assert(ana.runtime.some(r => r.includes("Docker python:3.10-slim")));
    assert(ana.ports.includes(":8091"));
    assert(ana.commands.some(c => c.cmd.includes("pytest tests/test_blind.py")));
    assert(ana.experimentNotes.some(n => n.includes("lag_3_6d")));

    const wiki = new MemoryWikiStore(f.data);
    const bus = new LiveMemoryBus(f.data, wiki);
    const scanRes = await bus.scanOnce(f.root);
    const cap = scanRes.capsules.find(c => c.project === "microgrid-lab");
    assert(cap, "should build hot capsule");

    const briefing = formatProjectDeepBriefing({
      project: "microgrid-lab",
      anatomy: ana,
      capsule: cap,
      wikiAtoms: (await wiki.read()).atoms,
      globalRules: ["关键改动必须真机实测"],
    });
    assert.match(briefing, /仓库解剖与代码地图/);
    assert.match(briefing, /pytest tests\/test_blind\.py/);
    assert.match(briefing, /lag_3_6d/);

    // Hook session-start must inject Repo Anatomy alongside Hot Capsule
    const startHook = await runHookCommand("session-start", f.data, { cwd: repoDir }, { skipDaemon: true });
    const startCtx = startHook.hookSpecificOutput?.additionalContext ?? "";
    assert.match(startCtx, /Kada 仓库解剖 · microgrid-lab/);
    assert.match(startCtx, /8091/);

    // Hook prompt must deduplicate the repeated finding across Hot Capsule and Wiki Atoms
    const promptHook = await runHookCommand("prompt", f.data, { cwd: repoDir, prompt: "接着做盲测特征工程" }, { skipDaemon: true });
    const promptCtx = promptHook.hookSpecificOutput?.additionalContext ?? "";
    assert.match(promptCtx, /跨工具热现场 · microgrid-lab/);
    const occurrences = promptCtx.split("3-6天滞后特征").length - 1;
    assert.equal(occurrences, 1, "finding already in Hot Capsule should not be duplicated in Wiki section");

    // The daemon has already sent this capsule and anatomy in SessionStart.
    const ctx: Parameters<typeof buildHookInjection>[2] = {
      project: repoDir, memory: await f.local.memory.snapshotForPreview(f.root),
      hotCapsules: [cap], repoAnatomies: [ana], continuity: [], playbooks: [], wikiAtoms: [],
      deepIndex: { version: 1, updatedAt: Date.now(), skills: [], docChunks: [] },
      omitStartContext: true,
    };
    const skipped = buildHookInjection("prompt", { prompt: "接着做" }, ctx);
    assert.deepEqual(skipped.output, {});
    assert.equal(skipped.meta.injectedCount, 0);
    assert.equal(skipped.meta.injectedCapsule, undefined);
    ctx.deepIndex.skills.push({
      name: "blind-audit", path: "SKILL.md", owner: "codex", id: "lab1",
      description: "Audit held-out data", entities: [], usageCount: 0,
    });
    const extra = buildHookInjection("prompt", { prompt: "接着做 blind-audit" }, ctx);
    assert.match(extra.output.hookSpecificOutput?.additionalContext ?? "", /blind-audit/);
    assert.doesNotMatch(extra.meta.preview, /跨工具热现场|仓库解剖/);
    assert.equal(extra.meta.injectedCount, 1);
    assert.equal(extra.meta.injectedCapsule, undefined);
  } finally {
    await f.close();
  }
});

test("PR review hardening: wildcard MCP read-only, corrupt uninstall, POSIX matchHotCapsule, Gemini BeforeAgent, computer deprecation", async () => {
  const f = await fixture();
  try {
    // 1. Wildcard "*" MCP grant MUST reject write: true or life: true
    const cfgPath = await f.put("harness.config.json", JSON.stringify({ dataDir: f.data, discovery: true, computer: { command: "echo", tools: ["a"] } }));
    await assert.rejects(
      () => connect(f.data, "bad-agent", "*", cfgPath, { write: true, life: false, handoff: false }, f.root),
      /只读/,
    );
    await assert.rejects(
      () => connect(f.data, "bad-life", "*", cfgPath, { write: false, life: true, handoff: false }, f.root),
      /只读/,
    );

    // 2. Global MCP mount defaults to read-only and corrupt JSON uninstall never crashes
    await installMcpMount({ target: "claude", home: f.root, dataDir: f.data, configPath: cfgPath });
    await f.put(".claude.json", "{ corrupted json");
    const removed = await uninstallMcpMount({ target: "claude", home: f.root, dataDir: f.data });
    assert.equal(removed.mounted, false);

    // 3. Cross-platform matchHotCapsule works on macOS/Linux POSIX paths
    const posixCapsule = {
      id: "0123456789abcdef",
      project: "my-service",
      projectPath: "/Users/alice/dev/my-service",
      lastAgent: "Claude Code",
      updatedAt: Date.now(),
      dirtyCount: 1,
      dirtyFiles: ["M src/app.ts"],
      editedSymbols: [],
      recentCommits: [],
      recentRequests: [],
      recentFixes: [],
      verifiedFindings: [],
    };
    const matchedPosix = matchHotCapsule([posixCapsule], "/Users/alice/dev/my-service/");
    assert.equal(matchedPosix?.project, "my-service");

    // 4. Gemini CLI registers BeforeAgent and returns hookEventName === "BeforeAgent"
    await installHooks({ target: "gemini", home: f.root, dataDir: f.data });
    const geminiSettings = JSON.parse(await readFile(join(f.root, ".gemini", "settings.json"), "utf8"));
    assert(Array.isArray(geminiSettings.hooks?.BeforeAgent), "Gemini CLI must register BeforeAgent");
    assert.equal(geminiSettings.hooks?.UserPromptSubmit, undefined, "Gemini CLI must not register UserPromptSubmit");
    await f.local.memory.refresh(await f.local.load());
    const geminiOut = await runHookCommand("prompt", f.data, {
      cwd: "/Users/alice/dev/my-service",
      prompt: "接着刚才做",
      source_agent: "gemini",
      hook_event_name: "BeforeAgent",
    }, { skipDaemon: true });
    if (geminiOut.hookSpecificOutput) {
      assert.equal(geminiOut.hookSpecificOutput.hookEventName, "BeforeAgent");
    }

    // 5. loadConfig warns explicitly when legacy `computer` field is present
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "));
    try {
      await loadConfig(cfgPath);
    } finally {
      console.warn = origWarn;
    }
    assert(warnings.some(w => w.includes("Deprecated config key `computer`")), "loadConfig must emit deprecation warning for computer");
  } finally {
    await f.close();
  }
});
