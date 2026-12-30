import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { writeConsent } from "../src/memory-consent.js";
import { LocalDiscovery } from "../src/discovery.js";
import { harvestLocalSessions } from "../src/session-harvester.js";
import { MemoryDigest } from "../src/memory-digest.js";
import { inspectMcpMounts, installMcpMount, uninstallMcpMount } from "../src/mcp-installer.js";
import { buildQuickCopyPrompt, syncProfileBlock } from "../src/memory-export.js";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "kada-brain-")));
  const data = join(root, "data");
  const config = join(root, "config.json");
  await writeFile(config, JSON.stringify({ dataDir: data, discovery: true }));
  const put = async (rel: string, text: string) => {
    const file = join(root, rel);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
    return file;
  };
  await mkdir(data);
  await writeConsent(data, { decision: "allowed", selection: { guidance: true, memory: true, sessions: true, modelSessions: true } });
  const local = new LocalDiscovery(data, { home: root });
  return { root, data, config, local, put, close: () => rm(root, { recursive: true, force: true }) };
}

test("Antigravity CLI reads the shared config and legacy mounts do not count as connected", async () => {
  const f = await fixture();
  try {
    const options = { target: "antigravity" as const, home: f.root, dataDir: f.data, configPath: f.config };
    const status = async () => (await inspectMcpMounts(f.root, f.data)).find(s => s.target === options.target)!;
    await mkdir(join(f.root, ".gemini/antigravity-cli"), { recursive: true });
    assert.equal((await status()).detected, true);
    const initial = { mcpServers: { existing: { command: "echo" } } };
    const file = await f.put(".gemini/config/mcp_config.json", JSON.stringify(initial));
    assert.equal((await installMcpMount(options)).file, file);
    const installed = await readFile(file, "utf8");
    assert.ok(JSON.parse(installed).mcpServers["kada-memory"]);
    assert.equal((await status()).mounted, true);
    const legacy = await f.put(".gemini/antigravity/mcp_config.json", installed);
    await uninstallMcpMount(options);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), initial);
    assert.equal((await status()).mounted, false);
    await installMcpMount(options);
    assert.equal(await readFile(legacy, "utf8"), installed);
  } finally { await f.close(); }
});

test("harvestLocalSessions extracts redacted user turns across Codex, Claude and Antigravity", async () => {
  const f = await fixture();
  try {
    const fakeSecret = "sk-" + "a".repeat(24);
    await f.put(".codex/sessions/2026/12/22/rollout-abc.jsonl", [
      JSON.stringify({ type: "session_meta", payload: { session_id: "codex-1", cwd: "E:\\kada" } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "<environment_context>ignore</environment_context>\n请用第一性原则帮我重构记忆模块，不要冗余卡片。" } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: `api_key = ${fakeSecret}` } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: "已完成记忆中枢改造并通过构建。" } }),
    ].join("\n"));

    await f.put(".claude/projects/E--MimirQ/sess-1.jsonl", [
      JSON.stringify({ type: "user", cwd: "E:\\MimirQ", sessionId: "claude-1", message: { role: "user", content: "修完小改动直接汇报，不要自己跑全量测试。" } }),
      JSON.stringify({ type: "assistant", cwd: "E:\\MimirQ", sessionId: "claude-1", message: { role: "assistant", content: "好的，已修复空值处理并直接汇报。" } }),
    ].join("\n"));

    await f.put(".t3/userdata/providers/antigravity/u1/antigravity-acp/brain/conv-1/.system_generated/logs/transcript.jsonl", [
      JSON.stringify({ type: "USER_INPUT", content: "<t3_code_instructions>system</t3_code_instructions>\n帮我把跨 Agent 接力和一键 MCP 挂载补齐。" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", content: "已改造 file:///E:/datakdd/kada/src/memory-digest.ts 并完成验证。" }),
    ].join("\n"));

    const res = await harvestLocalSessions(f.root);
    assert.equal(res.sessions.length, 3);
    assert.equal(res.providers.codex, 1);
    assert.equal(res.providers.claude, 1);
    assert.equal(res.providers.antigravity, 1);
    const codex = res.sessions.find(s => s.provider === "codex")!;
    assert.equal(codex.projectLabel, "kada");
    assert(codex.userTurns.some(t => t.includes("第一性原则")));
    assert(!codex.userTurns.some(t => t.includes(fakeSecret)));
    const ag = res.sessions.find(s => s.provider === "antigravity")!;
    assert.equal(ag.project, undefined, "an assistant file link cannot bind a project");
    assert(ag.userTurns.some(t => t.includes("跨 Agent 接力")));
    assert(!ag.userTurns.some(t => t.includes("t3_code_instructions")));
  } finally {
    await f.close();
  }
});

test("1-click MCP auto-mounter preserves existing TOML/JSON configs and serves memory_continuity over stdio MCP", async () => {
  const f = await fixture();
  const clients: Client[] = [];
  try {
    await f.put(".codex/config.toml", '[desktop]\ntheme = "light"\n');
    await f.put(".claude.json", JSON.stringify({ theme: "dark", mcpServers: { existing: { command: "echo" } } }, null, 2));
    await f.put(".codex/sessions/2026/12/22/rollout-live.jsonl", [
      JSON.stringify({ type: "session_meta", payload: { session_id: "codex-live", cwd: "E:\\kada" } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "用第一性原则把跨 Agent 接力和 MCP 挂载打通。" } }),
    ].join("\n"));

    const digest = new MemoryDigest(f.data, f.local, {
      aiAvailable: () => true,
      complete: async () => JSON.stringify({
        promote: [{ text: "决策偏好第一性原则，反感形式主义与冗余交互。", reason: "跨会话高频原则", domain: "general" }],
        evolve: [],
        consolidate: [],
        continuity: [{
          project: "kada",
          lastAgent: "Codex",
          summary: "正在打通跨 Agent 实时接力与一键 MCP 自动挂载。",
          decisions: ["采用非破坏性 TOML 标记块挂载 Codex MCP"],
          nextSteps: ["完成真机端到端实测"],
        }],
        forget: [],
      }),
    });

    const st = await digest.run({ force: true });
    assert.equal(st.lastStatus, "digested");
    assert.equal((await digest.continuity.read()).entries.length, 1);

    // Only a matching workspace file may receive session continuity.
    const project = join(f.root, "kada");
    const other = join(f.root, "client-b", "kada");
    const entries = (await digest.continuity.read()).entries.map(entry => ({ ...entry, projectPath: project }));
    const value = await f.local.memory.refresh(await f.local.load());
    for (const path of [undefined, project, other]) {
      const synced = await syncProfileBlock(value, {
        home: f.root, target: "codex", project: path, continuityEntries: entries, confirmed: true,
      });
      assert.equal(synced.applied, true);
      assert.equal((await readFile(synced.file, "utf8")).includes("最近跨工具进展"), path === project);
    }

    // Mount Codex TOML + Claude JSON without disturbing existing config keys.
    await installMcpMount({ target: "codex", home: f.root, dataDir: f.data, configPath: f.config });
    await installMcpMount({ target: "claude", home: f.root, dataDir: f.data, configPath: f.config });

    const toml = await readFile(join(f.root, ".codex", "config.toml"), "utf8");
    assert.match(toml, /\[desktop\]\ntheme = "light"/);
    assert.match(toml, /\[mcp_servers\.kada-memory\]/);

    const claudeJson = JSON.parse(await readFile(join(f.root, ".claude.json"), "utf8"));
    assert.equal(claudeJson.theme, "dark");
    assert(claudeJson.mcpServers.existing);
    assert(claudeJson.mcpServers["kada-memory"]);

    const statuses = await inspectMcpMounts(f.root);
    assert.equal(statuses.find(s => s.target === "codex")?.mounted, true);
    assert.equal(statuses.find(s => s.target === "claude")?.mounted, true);

    // Connect a real stdio MCP client using the mounted Claude entry and call memory_continuity!
    const launch = claudeJson.mcpServers["kada-memory"];
    const client = new Client({ name: "continuity-test", version: "1.0.0" });
    await client.connect(new StdioClientTransport({ command: launch.command, args: launch.args, env: launch.env, stderr: "pipe" }));
    clients.push(client);
    const res = await client.callTool({ name: "memory_continuity", arguments: { project: "kada" } });
    const payload = JSON.parse((res.content as { type: string; text?: string }[]).map(c => c.text ?? "").join(""));
    assert.equal(payload.entries.length, 1);
    assert.equal(payload.entries[0].project, "kada");
    assert.match(payload.entries[0].summary, /跨 Agent 实时接力/);

    // Seed a Wiki atom and verify memory_wiki MCP tool over stdio (entity + search + project modes).
    await digest.wiki.upsertAtoms([{
      kind: "decision",
      project: "kada",
      title: "零 Embedding 架构",
      content: "使用本地 Markdown Wiki、Okapi BM25 与实体关联图谱，不依赖外部 Embedding 服务。",
      sources: ["Antigravity"],
      confidence: "high",
    }]);
    await digest.wiki.compileWiki({});
    const wikiRes = await client.callTool({ name: "memory_wiki", arguments: { query: "BM25 实体关联" } });
    const wikiPayload = JSON.parse((wikiRes.content as { type: string; text?: string }[]).map(c => c.text ?? "").join(""));
    assert.equal(wikiPayload.mode, "search");
    assert(wikiPayload.hits.some((h: { kind: string; text: string }) => h.kind === "wiki_atom" && h.text.includes("Okapi BM25")));
    const wikiProjRes = await client.callTool({ name: "memory_wiki", arguments: { project: "kada" } });
    const wikiProjPayload = JSON.parse((wikiProjRes.content as { type: string; text?: string }[]).map(c => c.text ?? "").join(""));
    assert.equal(wikiProjPayload.mode, "project");
    assert.match(wikiProjPayload.markdown ?? "", /零 Embedding 架构/);

    // Uninstall cleanly restores existing TOML & JSON intact.
    await uninstallMcpMount({ target: "codex", home: f.root, dataDir: f.data });
    await uninstallMcpMount({ target: "claude", home: f.root, dataDir: f.data });
    const tomlAfter = await readFile(join(f.root, ".codex", "config.toml"), "utf8");
    assert.match(tomlAfter, /theme = "light"/);
    assert(!tomlAfter.includes("kada-memory"));
    const claudeAfter = JSON.parse(await readFile(join(f.root, ".claude.json"), "utf8"));
    assert(claudeAfter.mcpServers.existing);
    assert.equal(claudeAfter.mcpServers["kada-memory"], undefined);
  } finally {
    await Promise.all(clients.map(c => c.close().catch(() => {})));
    await f.close();
  }
});

test("rebuildProfile discovers multi-project portfolio, rewrites 4-dimension rules, and supports 1-click rollback", async () => {
  const f = await fixture();
  try {
    const repoA = join(f.root, "repos", "microgrid-studio");
    const repoB = join(f.root, "repos", "trusted-space");
    await f.put("repos/microgrid-studio/package.json", JSON.stringify({
      name: "microgrid-studio",
      description: "微电网源网荷储调度平台",
      dependencies: { react: "^19.0.0", vite: "^6.0.0" },
    }));
    await f.put("repos/trusted-space/pyproject.toml", '[project]\nname = "trusted-space"\ndescription = "可信数据空间连接器"\ndependencies = ["fastapi"]\n');
    const tomlPathA = repoA.replaceAll("\\", "\\\\");
    const tomlPathB = repoB.replaceAll("\\", "\\\\");
    await f.put(".codex/config.toml", `[projects."${tomlPathA}"]\ntrust_level = "trusted"\n[projects."${tomlPathB}"]\ntrust_level = "trusted"\n`);
    await f.put(".codex/sessions/2026/12/22/rollout-multi.jsonl", [
      JSON.stringify({ type: "session_meta", payload: { session_id: "s-a", cwd: repoA } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "按第一性原则做，不要冗余弹窗，直接一步到位。" } }),
    ].join("\n"));

    // Seed an old fragmented rule to verify clean replacement + rollback.
    await f.local.memory.manage(f.root, { action: "add", text: "旧的零碎单项目规则", scope: "global", domain: "general" });

    const harvested = await harvestLocalSessions(f.root);
    assert(harvested.projects.some(p => p.name === "microgrid-studio" && p.stack.includes("React")));
    assert(harvested.projects.some(p => p.name === "trusted-space" && p.stack.includes("Python")));
    assert(harvested.tasteSignals.some(t => t.text.includes("第一性原则")));

    let receivedPrompt = "";
    const digest = new MemoryDigest(f.data, f.local, {
      aiAvailable: () => true,
      complete: async (prompt) => {
        if (prompt.includes("个人偏好润色助手")) {
          return JSON.stringify({ text: "【审美】坚持第一性原则，反感冗余弹窗，追求零摩擦一步到位。" });
        }
        receivedPrompt = prompt;
        return JSON.stringify({
          rules: [
            { text: "【身份与领域】跨能源微电网与可信数据空间的全栈构建者，主力 React/TypeScript 与 Python/FastAPI。", reason: "跨仓库实证" },
            { text: "【思维与产品观】坚持第一性原则，反感冗余弹窗和形式主义，追求零摩擦一步到位。", reason: "多项目高频信号" },
          ],
          portfolio: [
            { domain: "能源与微电网", projects: ["microgrid-studio"], summary: "React + Vite 构建微电网调度平台。" },
            { domain: "数据基础设施", projects: ["trusted-space", "microgrid-studio"], summary: "Python + FastAPI 构建可信数据空间连接器。" },
          ],
          continuity: [],
        });
      },
    });

    const st = await digest.rebuildProfile();
    assert.equal(st.lastStatus, "digested");
    assert.equal(st.discoveredProjects, 2);
    assert.equal(st.portfolio?.length, 2);
    // Deterministic cross-domain project deduplication: microgrid-studio stays only in its primary group.
    assert.deepEqual(st.portfolio![0]!.projects, ["microgrid-studio"]);
    assert.deepEqual(st.portfolio![1]!.projects, ["trusted-space"]);
    assert(receivedPrompt.includes("microgrid-studio"));
    assert(receivedPrompt.includes("trusted-space"));

    const after = await f.local.memory.snapshotForPreview(f.root);
    const globals = after.facts.filter(x => x.state === "active" && x.scope === "global" && x.category !== "environment");
    assert.equal(globals.length, 2);
    assert(!globals.some(g => g.text.includes("旧的零碎单项目规则")));
    assert(globals.some(g => g.text.startsWith("【身份与领域】")));

    const copyPack = buildQuickCopyPrompt(after, { portfolio: st.portfolio });
    assert.match(copyPack.text, /## 核心项目与关键约束/);
    assert.match(copyPack.text, /能源与微电网/);

    // 1-click rollback cleanly restores the original rule.
    const rb = await digest.rollbackLast();
    assert(rb.undone >= 3);
    const restored = (await f.local.memory.snapshotForPreview(f.root)).facts.filter(x => x.state === "active" && x.scope === "global" && x.category !== "environment");
    assert.equal(restored.length, 1);
    assert.equal(restored[0]!.text, "旧的零碎单项目规则");

    // 1-click inline refine rewrites a single rule and stores calibration feedback.
    const refined = await digest.refineRule({ id: restored[0]!.id, feedback: "不要把单项目细节写进全局", remember: true });
    assert.match(refined.text, /第一性原则/);
    assert(refined.status.calibrationNotes?.includes("不要把单项目细节写进全局"));
    const afterRemove = await digest.removeCalibration("不要把单项目细节写进全局");
    assert.equal(afterRemove.calibrationNotes?.length ?? 0, 0);
  } finally {
    await f.close();
  }
});
