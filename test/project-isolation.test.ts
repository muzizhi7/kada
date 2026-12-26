import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createModels } from "@earendil-works/pi-ai";
import { LocalRuntime } from "../src/runtime.js";
import { digest } from "../src/memory-policy.js";
import { LocalDiscovery } from "../src/discovery.js";
import { DeepIndexStore } from "../src/deep-index.js";
import { HotCapsuleStore, matchHotCapsule } from "../src/hot-context.js";
import { connect, revoke } from "../src/memory-access.js";
import { LiveMemoryBus } from "../src/memory-bus.js";
import { writeConsent } from "../src/memory-consent.js";
import { ContinuityStore, continuityEntrySchema } from "../src/memory-continuity.js";
import { buildProfilePack, buildQuickCopyPrompt } from "../src/memory-export.js";
import { runHookCommand } from "../src/memory-hook.js";
import { hybridRecall } from "../src/memory-recall.js";
import { MemoryWikiStore } from "../src/memory-wiki.js";
import { RepoAnatomyStore } from "../src/repo-anatomy.js";
import { harvestLocalSessions } from "../src/session-harvester.js";

async function setup() {
  const home = await realpath(await mkdtemp(join(tmpdir(), "kada-scope-")));
  const data = join(home, "data");
  await writeConsent(data, { decision: "allowed", selection: { guidance: true, memory: true, sessions: true } });
  const sessions = join(home, ".codex", "sessions");
  await mkdir(sessions, { recursive: true });
  const projects = [];
  for (const marker of ["BLUEAPRICOT", "GREENCHERRY"]) {
    const root = join(home, marker, "api");
    const cwd = join(root, "src");
    await mkdir(cwd, { recursive: true });
    execFileSync("git", ["init", "-q", root]);
    await writeFile(join(root, "package.json"), JSON.stringify({ name: "api", scripts: { build: "echo " + marker } }));
    await writeFile(join(root, "README.md"), "# Deployment\nUse the dedicated " + marker + " API instance for deployment verification.\n");
    await writeFile(join(sessions, "rollout-" + marker + ".jsonl"), [
      JSON.stringify({ type: "session_meta", payload: { session_id: marker, cwd } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "以后前端图标必须用 " + marker + " 官方图标，禁止使用通用插图。" } }),
    ].join("\n"));
    projects.push({ root, cwd, marker });
  }
  const local = new LocalDiscovery(data, { home });
  const memory = await local.memory.refresh(await local.load());
  const wiki = new MemoryWikiStore(data);
  await new LiveMemoryBus(data, wiki).scanOnce(home);
  const cont = new ContinuityStore(data);
  const continuity = await cont.upsertMany(projects.map(({ root, marker }) => ({
    project: "api", projectPath: root, lastAgent: "Codex",
    summary: "上次部署了 " + marker + " 版本。", decisions: [], nextSteps: [],
  })));
  const compiled = await wiki.compileWiki({ continuity: continuity.entries });
  return { home, data, memory, projects, compiled, continuity: continuity.entries };
}

test("same-name repositories stay separate through harvesting, indexing, handoff and online/offline hooks", async t => {
  const { home, data, memory, projects, compiled, continuity } = await setup();
  const runtime = new LocalRuntime({
    dataDir: data, port: 0, maxSubagents: 1, maxDurationMs: 30_000, review: false, web: false, discovery: true,
  }, { models: createModels(), discovery: { home } });
  t.after(async () => { await runtime.close(); await rm(home, { recursive: true, force: true, maxRetries: 4 }); });
  const harvested = await harvestLocalSessions(home);
  assert.deepEqual(new Set(harvested.projects.map(p => p.path)), new Set(projects.map(p => p.root)));
  const { repos } = await new RepoAnatomyStore(data).rebuild(harvested.projects, harvested.sessions);
  const { docChunks } = await new DeepIndexStore(data).rebuild({ projects: harvested.projects, installedSkills: [], skillUsage: [] });
  const { capsules } = await new HotCapsuleStore(data).read();
  assert.equal(new Set(capsules.map(c => c.id)).size, 2);
  assert.equal(new Set(continuity.map(c => c.id)).size, 2);
  assert.equal(new Set(compiled.pages.map(p => p.file)).size, 2);
  assert.equal(matchHotCapsule(capsules, undefined, "接着做 api"), undefined);
  assert.equal(matchHotCapsule(capsules, join(home, "other", "api"), "api"), undefined);
  const atoms = compiled.atoms;
  for (const { marker, root, cwd } of projects) {
    const other = projects.find(p => p.root !== root)!;
    const check = (value: unknown) => {
      assert(JSON.stringify(value).includes(marker), "own positive control missing");
      assert(!JSON.stringify(value).includes(other.marker), "another repository was returned " + JSON.stringify(value));
    };
    check(matchHotCapsule(capsules, root, "接着做 api " + other.marker));
    check(repos.find(r => r.path === root));
    check(await readFile(compiled.pages.find(p => p.projectPath === root)!.file, "utf8"));
    check(buildProfilePack(memory, { project: root, wikiAtoms: atoms, continuityEntries: continuity }).markdown);
    check(buildQuickCopyPrompt(memory, { project: root, wikiAtoms: atoms, continuityEntries: continuity }).text);
    check(hybridRecall(memory, "api 部署 deployment " + other.marker, { cwd: root, wikiAtoms: atoms, continuity, docChunks }).hits);
    check(await runtime.copyProjectDossier({ project: "api", projectPath: root }));
    for (const mode of ["session-start", "prompt"]) {
      const hook = { mode, cwd, prompt: "接着做 api 部署 " + other.marker };
      check(await runHookCommand(mode, data, hook, { skipDaemon: true }));
      check(await runtime.hookInject(hook));
    }
  }
  const input = { prompt: "api 部署 BLUEAPRICOT GREENCHERRY" };
  const unknown = join(home, "unknown", "api");
  await mkdir(unknown, { recursive: true });
  execFileSync("git", ["init", "-q", unknown]);
  for (const cwd of [undefined, ".", unknown]) {
    assert.deepEqual(await runHookCommand("prompt", data, { ...input, cwd }, { skipDaemon: true }), {});
    assert.deepEqual(await runtime.hookInject({ ...input, cwd }), {});
  }
  await assert.rejects(runtime.copyProjectDossier({ project: "api" }), /项目路径/);
  await writeConsent(data, { decision: "allowed", selection: { guidance: true, memory: false } });
  const out = await runHookCommand("prompt", data, { ...input, cwd: projects[0]!.root }, { skipDaemon: true });
  assert.doesNotMatch(JSON.stringify(out), /BLUEAPRICOT|GREENCHERRY/);
});

test("a project-bound MCP grant scopes wiki index, text, entity graph, pages and continuity before matching", async t => {
  const { home, data, projects } = await setup();
  const client = new Client({ name: "test", version: "1.0" });
  t.after(async () => { await client.close(); await rm(home, { recursive: true, force: true }); });
  const own = projects[0]!, other = projects[1]!;
  const launch = await connect(data, "isolated", own.cwd, join(home, "config.json"), { write: false, life: false, handoff: false }, home);
  await client.connect(new StdioClientTransport({ ...launch, stderr: "pipe" }));
  const call = async (name: string, args: Record<string, string>) => {
    const result = await client.callTool({ name, arguments: args });
    assert(!result.isError, JSON.stringify(result.content));
    const block = result.content[0]!;
    assert.equal(block.type, "text");
    const { entity, ...payload } = JSON.parse(block.text);
    if (entity === other.marker) assert.equal(payload.found, false);
    const text = JSON.stringify(payload);
    assert(!text.includes(other.marker), "the other project was exposed " + text);
    return text;
  };
  assert.match(await call("memory_continuity", {}), /BLUEAPRICOT/);
  for (const args of [{}, { project: "api" }, { query: "前端图标" }, { entity: "BLUEAPRICOT" }]) {
    assert.match(await call("memory_wiki", args), /BLUEAPRICOT/);
  }
  await call("memory_continuity", { project: other.root });
  await call("memory_wiki", { entity: other.marker });
  await call("memory_wiki", { project: other.root, query: "前端图标" });
  await writeConsent(data, { decision: "allowed", selection: { guidance: true, memory: false } });
  assert.doesNotMatch(await call("memory_continuity", {}), /BLUEAPRICOT/);
  assert.doesNotMatch(await call("memory_wiki", {}), /BLUEAPRICOT/);
});

test("live MCP continuity works without a digest, enforces scope and follows consent changes", async t => {
  const { home, data, projects, continuity } = await setup();
  const [own, other] = [projects[0]!, projects[1]!];
  const clients: Client[] = [];
  t.after(async () => {
    await Promise.all(clients.map(client => client.close()));
    await rm(home, { recursive: true, force: true });
  });
  const store = new ContinuityStore(data);
  await store.replace([]);
  const outcome = "已修改 src/price.js，实付最低为 0。已验证 50 减 80 为 0，下一步在 tests/coupon.test.js 补充 CAPZERO 用例，然后跑 npm test。";
  await writeFile(join(home, ".codex", "sessions", "rollout-" + own.marker + ".jsonl"), [
    { type: "session_meta", payload: { session_id: own.marker, cwd: own.cwd } },
    { type: "response_item", payload: { type: "message", role: "user", content: "请检查优惠券抵扣超出实付金额的问题。" } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: outcome } },
  ].map(row => JSON.stringify(row)).join("\n"));
  const { capsules } = await new LiveMemoryBus(data, new MemoryWikiStore(data)).scanOnce(home);
  const live = capsules.find(c => c.projectPath === own.root)!;
  assert.deepEqual(live.verifiedFindings, ["已验证 50 减 80 为 0"]);
  assert.equal(live.lastOutcome, outcome);
  const open = async (name: string, scope: string) => {
    const launch = await connect(data, name, scope, join(home, "config.json"), { write: false, handoff: false, life: false }, home);
    const client = new Client({ name, version: "1.0" });
    clients.push(client);
    await client.connect(new StdioClientTransport({ ...launch, stderr: "pipe" }));
    return async (project?: string, denied = false) => {
      const result = await client.callTool({ name: "memory_continuity", arguments: { project } });
      assert.equal(!!result.isError, denied, JSON.stringify(result.content));
      if (denied) return;
      const block = result.content[0]!;
      assert.equal(block.type, "text");
      return JSON.parse(block.text);
    };
  };
  const scoped = await open("scoped", own.cwd);
  const global = await open("global", "*");
  const empty = { updatedAt: 0, entries: [] };
  const current = await scoped();
  assert.equal(current.entries.length, 1);
  const entry = continuityEntrySchema.parse(current.entries[0]);
  assert.equal(entry.projectPath, own.root);
  assert.match(entry.summary, /src\/price\.js/);
  assert.doesNotMatch(entry.summary, /CAPZERO|GREENCHERRY/);
  assert.deepEqual(entry.nextSteps, ["在 tests/coupon.test.js 补充 CAPZERO 用例，然后跑 npm test。"]);
  assert.deepEqual(await scoped("api"), current);
  assert.deepEqual(await scoped(other.root), empty);
  assert.deepEqual(await global(own.root), current);
  assert.match((await global(other.root)).entries[0].summary, /GREENCHERRY/);
  await global("api", true);
  assert.equal((await global()).entries.length, 2);
  assert.deepEqual((await store.read()).entries, []);
  const saved = continuity.find(c => c.projectPath === own.root)!;
  await store.replace([{ ...saved, updatedAt: live.updatedAt - 1 }]);
  assert.deepEqual(await scoped(), current);
  await store.replace([{ ...saved, updatedAt: live.updatedAt + 1 }]);
  assert.equal((await scoped()).entries[0].summary, saved.summary);
  await writeConsent(data, { decision: "allowed", selection: { guidance: true, memory: true, sessions: false } });
  assert.deepEqual(await scoped(), empty);
  assert.deepEqual(await global(), empty);
  await writeConsent(data, { decision: "allowed", selection: { guidance: true, memory: true, sessions: true } });
  assert.equal((await global()).entries.length, 2);
  await revoke(data, "global");
  await global(other.root, true);
  await writeConsent(data, { decision: "skipped", selection: { guidance: false, memory: false } });
  await scoped(own.root, true);
});

test("Chinese descriptions and exact command identifiers survive harvesting and Wiki compilation", async t => {
  const { home, data, projects } = await setup();
  t.after(() => rm(home, { recursive: true, force: true }));
  const descriptions = [
    "本项目用于支付验收，提交前必须执行订单检查。",
    "发布前执行 npm run build_ui，检查 ALPHA_ONLY 和 __init__.py。",
  ];
  for (const [index, { root }] of projects.entries()) {
    await writeFile(join(root, "AGENTS.md"), "# 项目说明\n\n" + descriptions[index]!.replace("npm run build_ui", "`npm run build_ui`"));
  }
  const { projects: repos } = await harvestLocalSessions(home);
  const { pages } = await new MemoryWikiStore(data).compileWiki({ repos });
  for (const [index, { root }] of projects.entries()) {
    const page = pages.find(p => p.projectPath === root)!;
    assert.equal(page.summary, descriptions[index]);
    assert.ok(repos.find(r => r.path === root)?.docExcerpt?.includes(descriptions[index]!));
    assert.ok((await readFile(page.file, "utf8")).includes(descriptions[index]!));
  }
});

test("legacy name-keyed summaries and pages remain in local history without being attached to a repository", async t => {
  const { home, data, continuity, compiled, projects } = await setup();
  t.after(() => rm(home, { recursive: true, force: true }));
  const context = join(data, "local-context");
  const old = { ...continuity[0]!, id: digest("api").slice(0, 16) };
  await writeFile(join(context, "memory-continuity.json"), JSON.stringify({ version: 1, updatedAt: Date.now(), entries: [old] }));
  const { scopedByPath, ...previous } = compiled;
  assert.equal(scopedByPath, true);
  const wiki = new MemoryWikiStore(data);
  await writeFile(wiki.file, JSON.stringify(previous));
  const notes = await wiki.read();
  assert.equal(notes.atoms.length, 2);
  assert.equal(notes.pages.length, 2);
  for (const note of [...notes.atoms, ...notes.pages, ...(await new ContinuityStore(data).read()).entries]) {
    assert.equal(note.projectPath, undefined);
    assert.ok(projects.some(p => p.root === note.legacyProjectPath));
  }
  const fresh = await wiki.upsertAtoms([{ ...compiled.atoms[0]!, sources: ["Codex"] }]);
  assert.equal(fresh.added, 1);
  assert.equal((await wiki.read()).atoms.filter(a => a.projectPath).length, 1);
});

test("sessions changing cwd stay within a single Git root or are excluded", async t => {
  const { home, projects } = await setup();
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = projects[0]!.root;
  for (const { marker, cwd } of projects) {
    await writeFile(join(home, ".codex", "sessions", "moved-" + marker + ".jsonl"), [
      JSON.stringify({ type: "session_meta", payload: { session_id: "moved-" + marker, cwd: root } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "检查项目的部署验证文档。" } }),
      JSON.stringify({ type: "turn_context", payload: { cwd } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "继续修复此项目下的部署脚本。" } }),
    ].join("\n"));
  }
  const { sessions } = await harvestLocalSessions(home);
  const moved = sessions.filter(s => s.sessionId.startsWith("moved-"));
  assert.deepEqual(moved.map(s => [s.sessionId, s.project]), [["moved-" + projects[0]!.marker, root]]);
});
