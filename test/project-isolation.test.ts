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
import { connect } from "../src/memory-access.js";
import { LiveMemoryBus } from "../src/memory-bus.js";
import { writeConsent } from "../src/memory-consent.js";
import { ContinuityStore } from "../src/memory-continuity.js";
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
