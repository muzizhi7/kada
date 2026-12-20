import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalDiscovery } from "../src/discovery.js";
import { UserMemoryStore } from "../src/user-memory.js";
import { memoryCommand } from "../src/memory-cli.js";
import { loadConfig } from "../src/config.js";
import { createAssistantMessageEventStream, fauxAssistantMessage, fauxToolCall, getCurrentTools, type TranscriptContext } from "@earendil-works/pi-ai";
import { scriptedFixture, until } from "./helpers.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeConsent } from "../src/memory-consent.js";
import { LocalRuntime } from "../src/runtime.js";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "kada-knowledge-")));
  const a = join(root, "项目 A"), b = join(root, "项目 B"), data = join(root, "state");
  await mkdir(a); await mkdir(b);
  await writeFile(join(a, "AGENTS.md"), "项目启动应同时检查源码入口与编译入口。\n\n不要采用只修改编译产物的方法。");
  await writeFile(join(b, "AGENTS.md"), "项目 B 只使用独立的发布检查。");
  const local = new LocalDiscovery(data, { home: root });
  const inventory = await local.load();
  const value = await local.memory.refresh(inventory, a);
  const fact = value.facts.find(f => f.project === a && f.text.includes("同时检查"))!;
  assert(fact);
  const directory = local.memory.directory;
  const read = async () => JSON.parse(await readFile(join(directory, "user-memory.json"), "utf8"));
  const run = (request: unknown, workspace = a, store = local.memory) => {
    assert.equal(typeof (store as any).project, "function", "project knowledge API must exist");
    return (store as any).project(root, workspace, request);
  };
  const offer = () => run({ action: "offer", boundary: "stage:1", kind: "decision", text: fact.text, refs: [fact.id] });
  return { root, a, b, data, local, inventory, directory, fact, run, read, offer,
    async close() { await rm(root, { recursive: true, force: true }); } };
}

test("project reads and disabled capture preserve schema 1", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.read()).schema, 1);
    assert.equal((await f.run({ action: "status" })).enabled, false);
    assert.equal((await f.offer()).ignored, true);
    assert.equal((await f.read()).schema, 1);
  } finally { await f.close(); }
});

test("explicit project capture migrates once and preserves owner controls", async () => {
  const f = await fixture();
  try {
    await f.local.memory.manage(f.root, { action: "archive", enabled: true });
    const before = await f.read();
    await f.run({ action: "capture", enabled: true });
    await f.run({ action: "capture", enabled: true });
    const after = await f.read();
    assert.equal(after.schema, 2);
    assert.equal(after.archiveOriginals, true);
    assert.deepEqual(after.facts, before.facts);
    assert.equal((await readdir(f.directory)).filter(x => x.startsWith("user-memory.schema1-")).length, 1);
    assert.equal((await f.run({ action: "status" }, f.b)).enabled, false);
  } finally { await f.close(); }
});

test("source-bound offers are durable and repeated boundaries are deduplicated", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const first = await f.offer();
    assert.equal((await f.offer()).id, first.id);
    const reopened = new UserMemoryStore(f.directory);
    const state = await f.run({ action: "status" }, f.a, reopened);
    assert.equal(state.candidates.length, 1);
    assert.equal(state.candidates[0].certainty, "stated");
    assert.equal(state.candidates[0].status, "pending");
    assert.equal((await f.run({ action: "status" }, f.b)).candidates.length, 0);
  } finally { await f.close(); }
});

test("project status exposes saved validity without changing knowledge revision", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const candidate = await f.offer();
    const validUntil = Date.now() + 86400000, reviewAfter = Date.now() + 3600000;
    const changed = await f.run({ action: "validity", id: candidate.id, validUntil, reviewAfter, reason: "Owner review" });
    const state = await f.run({ action: "status" });
    assert.deepEqual(state.validity, [{ id: candidate.id, validUntil, reviewAfter, reason: "Owner review" }]);
    assert.equal(state.revision, changed.revision);
    assert.equal((await f.run({ action: "status" })).revision, changed.revision);
    assert.deepEqual((await f.run({ action: "status" }, f.b)).validity, []);
  } finally { await f.close(); }
});

test("editing validity cannot reactivate an owner-disabled candidate", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const offered = await f.offer();
    await f.run({ action: "reconfirm", id: offered.id, valid: false, reason: "No longer correct" });
    const before = await f.run({ action: "status" });
    await f.run({ action: "validity", id: offered.id, reviewAfter: Date.now() + 86400000, reason: "Review later" });
    const after = await f.run({ action: "status" });
    assert.equal(after.validity[0].disabled, true);
    assert.equal(after.validity[0].reviewedAt, before.validity[0].reviewedAt);
    assert.deepEqual(after.reviews, [{ id: offered.id, reason: "invalidated" }]);
    await f.run({ action: "reconfirm", id: offered.id, valid: true, reason: "Owner checked again" });
    assert.deepEqual((await f.run({ action: "status" })).reviews, []);
  } finally { await f.close(); }
});

test("offers reject forged, foreign, stale and credential-bearing evidence", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const input = { action: "offer", boundary: "stage:1", kind: "decision", text: f.fact.text, refs: [f.fact.id] };
    await assert.rejects(f.run({ ...input, refs: ["a".repeat(24)] }), /source|来源/i);
    await f.run({ action: "capture", enabled: true }, f.b);
    await assert.rejects(f.run(input, f.b), /scope|project|来源|项目/i);
    await assert.rejects(f.run({ ...input, text: "password=" + "test-sensitive-value" }), /credential|凭据/i);
    await writeFile(join(f.a, "AGENTS.md"), "原有约束已修改。");
    await assert.rejects(f.run(input), /source|来源|变化/i);
    assert.equal((await f.run({ action: "status" })).candidates.length, 0);
  } finally { await f.close(); }
});

test("rejected and forgotten candidates cannot be revived by replay", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const offered = await f.offer();
    await f.run({ action: "reject", id: offered.id });
    assert.equal((await f.offer()).state, "rejected");
    await f.local.memory.manage(f.root, { action: "forget", id: f.fact.id });
    await assert.rejects(f.run({ action: "draft", items: [{ candidateId: offered.id, title: "启动约束" }] }), /rejected|source|来源|拒绝/i);
  } finally { await f.close(); }
});

test("manual publication and rollback always apply the latest forget controls", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const offered = await f.offer();
    const draft = await f.run({ action: "draft", items: [{ candidateId: offered.id, title: "入口核查", condition: "Windows 发布" }] });
    assert.equal((await f.run({ action: "read", level: "index" })).matches.length, 0);
    const published = await f.run({ action: "publish", id: draft.id });
    assert.equal((await f.run({ action: "publish", id: draft.id })).id, published.id);
    const index = await f.run({ action: "read", level: "index" });
    assert.equal(index.matches.length, 1);
    assert.equal(index.matches[0].text, undefined);
    const detail = await f.run({ action: "read", level: "detail", ids: [index.matches[0].id] });
    assert.equal(detail.matches[0].text, f.fact.text);
    await f.local.memory.manage(f.root, { action: "forget", id: f.fact.id });
    await f.run({ action: "rollback", id: published.id });
    assert.equal((await f.run({ action: "read", level: "index" })).matches.length, 0);
  } finally { await f.close(); }
});

test("source changes invalidate a preview and corrupt immutable objects fail closed", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const offered = await f.offer();
    const draft = await f.run({ action: "draft", items: [{ candidateId: offered.id, title: "入口核查" }] });
    await writeFile(join(f.a, "AGENTS.md"), "已改变的入口要求。");
    await assert.rejects(f.run({ action: "publish", id: draft.id }), /source|来源|变化/i);
    assert.equal((await f.run({ action: "read", level: "index" })).matches.length, 0);
    const names = await readdir(join(f.directory, "project-knowledge"));
    assert(names.length);
    await writeFile(join(f.directory, "project-knowledge", names[0]!), "{}");
    await assert.rejects(f.run({ action: "publish", id: draft.id }), /object|对象|损坏/i);
  } finally { await f.close(); }
});

test("time validity and reconfirmation hide expired knowledge without rewriting published history", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const offered = await f.offer();
    const draft = await f.run({ action: "draft", items: [{ candidateId: offered.id, title: "入口规则" }] });
    await f.run({ action: "publish", id: draft.id });
    const files = await readdir(join(f.directory, "project-knowledge"));
    const original = await readFile(join(f.directory, "project-knowledge", files[0]!), "utf8");
    await f.run({ action: "validity", id: offered.id, validUntil: Date.now() - 1, reason: "Temporary rule has expired" });
    assert.equal((await f.run({ action: "read", level: "detail" })).matches.length, 0);
    const status = await f.run({ action: "status" });
    assert.equal(status.reviews[0].reason, "expired");
    await f.run({ action: "reconfirm", id: offered.id, valid: true, reviewAfter: Date.now() + 86400000, reason: "Still applicable" });
    assert.equal((await f.run({ action: "read", level: "detail" })).matches.length, 1);
    await f.run({ action: "validity", id: offered.id, reviewAfter: Date.now() - 1, reason: "Check again" });
    assert.equal((await f.run({ action: "read", level: "index" })).matches.length, 0);
    assert.equal((await f.run({ action: "status" })).reviews[0].reason, "review_due");
    assert.equal(await readFile(join(f.directory, "project-knowledge", files[0]!), "utf8"), original);
  } finally { await f.close(); }
});

test("unresolved project conflicts are withheld and owner resolution survives rollback", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const first = await f.offer();
    const second = await f.run({ action: "offer", boundary: "stage:2", kind: "decision", text: "另一种入口检查策略", refs: [f.fact.id] });
    const draft = await f.run({ action: "draft", items: [{ candidateId: first.id, title: "策略 A" }, { candidateId: second.id, title: "策略 B" }] });
    await f.run({ action: "publish", id: draft.id });
    const conflict = await f.run({ action: "conflict", ids: [first.id, second.id], reason: "Strategies disagree under the same condition" });
    assert.equal((await f.run({ action: "read", level: "index" })).matches.length, 0);
    await assert.rejects(f.run({ action: "resolve", id: conflict.id, winner: "a".repeat(24), reason: "Unrelated" }), /member|candidate/i);
    await f.run({ action: "resolve", id: conflict.id, winner: first.id, reason: "The original requirement remains current" });
    await f.run({ action: "rollback", id: draft.id });
    const result = await f.run({ action: "read", level: "index" });
    assert.deepEqual(result.matches.map((m: any) => m.id), [first.id]);
    assert.equal((await f.run({ action: "status" })).conflicts[0].reason, "Strategies disagree under the same condition");
  } finally { await f.close(); }
});

test("version reads reject an outdated index and diffs apply current forgetting decisions", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const offered = await f.offer();
    const first = await f.run({ action: "draft", items: [{ candidateId: offered.id, title: "初版" }] });
    await f.run({ action: "publish", id: first.id });
    const second = await f.run({ action: "draft", items: [{ candidateId: offered.id, title: "改进版" }] });
    await f.run({ action: "publish", id: second.id });
    await assert.rejects(f.run({ action: "read", level: "detail", expectedVersion: first.id }), /version|版本/i);
    const diff = await f.run({ action: "diff", from: first.id, to: second.id });
    assert.equal(diff.diff.changed.length, 1);
    assert.equal(diff.diff.changed[0].after.title, "改进版");
    await f.run({ action: "forget", id: offered.id });
    assert.equal((await f.run({ action: "diff", from: first.id, to: second.id })).diff.changed.length, 0);
  } finally { await f.close(); }
});

test("unknown and malformed knowledge versions never reset privacy controls", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const value = await f.read();
    value.knowledge.schema = 999;
    const raw = JSON.stringify(value);
    await writeFile(join(f.directory, "user-memory.json"), raw);
    await assert.rejects(f.run({ action: "status" }), /异常|version|版本/i);
    assert.equal(await readFile(join(f.directory, "user-memory.json"), "utf8"), raw);
  } finally { await f.close(); }
});

test("CLI project operations require a workspace and publication remains explicit", async () => {
  const f = await fixture();
  try {
    const configPath = join(f.root, "config.json");
    await writeFile(configPath, JSON.stringify({ dataDir: f.data }));
    const config = await loadConfig(configPath), client = { healthy: async () => false } as any;
    const run = (args: string[], yes = false, input?: unknown) => memoryCommand(config, client, ["project", ...args],
      { workspace: f.a, yes }, f.local, (async function* () { if (input) yield Buffer.from(JSON.stringify(input)); })());
    await assert.rejects(memoryCommand(config, client, ["project", "status"], {}, f.local), /workspace|项目/);
    await run(["capture", "on"]);
    const offer: any = await run(["offer"], false, { boundary: "stage:cli", kind: "constraint", text: f.fact.text, refs: [f.fact.id] });
    const draft: any = await run(["draft"], false, { items: [{ candidateId: offer.id, title: "CLI 核查" }] });
    await run(["publish", draft.id]);
    assert.equal((await f.run({ action: "read", level: "index" })).matches.length, 0);
    await run(["publish", draft.id], true);
    assert.equal((await f.run({ action: "read", level: "index" })).matches.length, 1);
    let routed = false;
    const liveClient = { healthy: async () => true, request: async (path: string, method: string, input: any) => {
      assert.equal(path, "/v1/project-knowledge"); assert.equal(method, "POST"); assert.equal(input.confirmed, true);
      routed = true; return f.run(input.request);
    } } as any;
    await memoryCommand(config, liveClient, ["project", "publish", draft.id], { workspace: f.a, yes: true }, f.local);
    assert.equal(routed, true);
    await assert.rejects(memoryCommand({ ...config, discovery: false }, client, ["project", "status"], { workspace: f.a }, f.local), /关闭/);
  } finally { await f.close(); }
});

test("layered reads respect the complete JSON byte budget and permit pagination", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const ids: string[] = [];
    for (let i = 0; i < 16; i++) ids.push((await f.run({ action: "offer", boundary: "stage:" + i,
      kind: "decision", text: f.fact.text + i, refs: [f.fact.id] })).id);
    const draft = await f.run({ action: "draft", items: ids.map((candidateId, i) => ({ candidateId, title: "条目" + i })) });
    await f.run({ action: "publish", id: draft.id });
    const small = await f.run({ action: "read", level: "index", maxBytes: 512 });
    assert(Buffer.byteLength(JSON.stringify(small)) <= 512);
    const first = await f.run({ action: "read", level: "index", limit: 6 });
    assert(first.cursor);
    const second = await f.run({ action: "read", level: "index", limit: 12, after: first.cursor });
    assert.equal(first.matches.length + second.matches.length, 16);
    assert.equal(first.bytes, Buffer.byteLength(JSON.stringify(first)));
  } finally { await f.close(); }
});

test("source-bound remember calls also leave project candidates without another model call", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const ext = f.local.memory.extension("remember-owner", f.root, () => f.local.load(), async () => [], f.a);
    const tool = ext.tools!.find(t => t.name === "user_remember")!;
    const args = { facts: [{ text: f.fact.text, category: "projects", domain: "work", scope: "project", certainty: "stated",
      evidence: [{ sourceId: f.fact.evidence[0]!.sourceId, quote: f.fact.evidence[0]!.quote }] }] };
    await (tool.execute as any)(args, { taskId: "remember-tool" }, {});
    await (tool.execute as any)(args, { taskId: "remember-tool" }, {});
    const state = await f.run({ action: "status" });
    assert.equal(state.candidates.length, 1);
  } finally { await f.close(); }
});

test("completed Pi tasks record a durable boundary without inventing a semantic decision", async () => {
  const home = await fixture();
  let calls = 0;
  const f = await scriptedFixture(() => { calls++; return fauxAssistantMessage(fauxToolCall("task_submit", { summary: "已完成一次核查。", artifacts: [] }), { stopReason: "toolUse" }); },
    { discovery: true }, () => [], { discovery: { home: home.root } });
  try {
    await f.runtime.discovery.context(true, f.workspace);
    await f.runtime.discovery.memory.project(home.root, f.workspace, { action: "capture", enabled: true });
    const task = await f.runtime.create("提供一次简短核查结论。", f.workspace);
    await until(() => f.runtime.status(task.id), s => s.status === "completed");
    const result: any = await until(() => f.runtime.discovery.memory.project(home.root, f.workspace, { action: "status" }),
      s => !!(s as any).boundaries?.length);
    assert.equal(result.boundaries.length, 1);
    assert.equal(result.boundaries[0].status, "completed");
    assert.equal(result.candidates.length, 0);
    assert.equal(calls, 1);
    await f.runtime.recover();
    assert.equal(((await f.runtime.discovery.memory.project(home.root, f.workspace, { action: "status" })) as any).boundaries.length, 1);
  } finally { await f.close(); await home.close(); }
});

test("optional Pi consolidation sees selected evidence only and produces an unpublished draft", async () => {
  const home = await fixture();
  await writeFile(join(home.root, "USER.md"), "用户生活安排 DO_NOT_SEND_UNSELECTED。");
  let candidateId = "", calls = 0;
  const contexts: TranscriptContext[] = [];
  const f = await scriptedFixture(context => {
    contexts.push(context); calls++;
    return fauxAssistantMessage(fauxToolCall(calls === 1 ? "knowledge_sources" : "knowledge_draft",
      calls === 1 ? {} : { items: [{ candidateId, title: "入口检查", condition: "发布时" }] }), { stopReason: "toolUse" });
  }, { discovery: true }, () => [], { discovery: { home: home.root } });
  try {
    assert.equal(typeof (f.runtime as any).organizeKnowledge, "function", "Pi consolidation entry must exist");
    const value = await f.runtime.discovery.memory.refresh(await f.runtime.discovery.load(), home.a);
    const fact = value.facts.find(x => x.project === home.a)!;
    const run = (input: unknown) => f.runtime.discovery.memory.project(home.root, home.a, input);
    await run({ action: "capture", enabled: true });
    candidateId = (await run({ action: "offer", boundary: "model:1", kind: "constraint", text: fact.text, refs: [fact.id] })).id!;
    const preview: any = await run({ action: "selection", ids: [candidateId] });
    const task = await (f.runtime as any).organizeKnowledge(home.a, [candidateId], preview.selectionDigest);
    const result: any = await until(() => f.runtime.status(task.id), s => s.status === "answered");
    assert(result.knowledgeDraft?.id);
    assert.equal(result.goal, undefined);
    assert.equal((await run({ action: "read", level: "index" })).matches!.length, 0);
    assert.equal(calls, 2);
    for (const context of contexts) assert.deepEqual(getCurrentTools(context.messages).map(t => t.name).sort(), ["knowledge_draft", "knowledge_sources"]);
    assert(!JSON.stringify(contexts).includes("DO_NOT_SEND_UNSELECTED"));
    assert(!JSON.stringify(contexts).includes(home.root));
  } finally { await f.close(); await home.close(); }
});

test("Pi consolidation accounts for spending and blocks the next model request after exhaustion", async () => {
  const home = await fixture();
  let calls = 0;
  const f = await scriptedFixture(() => {
    calls++;
    return fauxAssistantMessage(fauxToolCall("knowledge_sources", {}), { stopReason: "toolUse" });
  }, { discovery: true, maxEstimatedCostUsd: 0.1 }, () => [], { discovery: { home: home.root } });
  // Faux recomputes zero-price usage. Attach billing to its terminal provider response, as a real provider does.
  const provider = f.models.getProvider("local-test")!, original = provider.streamSimple.bind(provider);
  provider.streamSimple = (...args) => {
    const inner = original(...args), outer = createAssistantMessageEventStream();
    void (async () => {
      for await (const event of inner) {
        if (event.type === "done") event.message.usage.cost.total = 0.2;
        outer.push(event);
      }
      outer.end(await inner.result());
    })();
    return outer;
  };
  try {
    assert.equal(typeof (f.runtime as any).organizeKnowledge, "function", "Pi consolidation entry must exist");
    const value = await f.runtime.discovery.memory.refresh(await f.runtime.discovery.load(), home.a);
    const fact = value.facts.find(x => x.project === home.a)!;
    const run = (input: unknown) => f.runtime.discovery.memory.project(home.root, home.a, input);
    await run({ action: "capture", enabled: true });
    const candidateId = (await run({ action: "offer", boundary: "model:budget", kind: "constraint", text: fact.text, refs: [fact.id] })).id!;
    const preview: any = await run({ action: "selection", ids: [candidateId] });
    const task = await (f.runtime as any).organizeKnowledge(home.a, [candidateId], preview.selectionDigest);
    const result = await until(() => f.runtime.status(task.id), s => ["failed", "budget_limited"].includes(s.status));
    assert.equal(calls, 1);
    assert.equal(result.budget.estimatedCostUsd, 0.2);
    await assert.rejects(f.runtime.resume(task.id), /budget|预算/i);
    assert.equal(calls, 1);
  } finally { await f.close(); await home.close(); }
});

test("new empty stores can enable capture without a nonexistent migration source", async () => {
  const f = await fixture();
  try {
    const directory = join(f.root, "empty-local-context"), store = new UserMemoryStore(directory);
    assert.equal((await store.project(f.root, f.a, { action: "capture", enabled: true })).enabled, true);
    assert.equal(JSON.parse(await readFile(join(directory, "user-memory.json"), "utf8")).schema, 2);
  } finally { await f.close(); }
});

test("explicit project imports outside the workspace remain source-bound and unregister immediately invalidates them", async () => {
  const f = await fixture();
  try {
    const path = join(f.root, "export.md");
    await writeFile(path, "构建之前应核查导出的配置说明。");
    await f.local.memory.updateImports({ path, provider: "external", domain: "work", project: f.a });
    const value = await f.local.memory.refresh(await f.local.load(), f.a);
    const fact = value.facts.find(x => x.evidence.some(e => e.path === path))!;
    assert(fact);
    await f.run({ action: "capture", enabled: true });
    const offer = await f.run({ action: "offer", boundary: "import:1", kind: "constraint", text: fact.text, refs: [fact.id] });
    const draft = await f.run({ action: "draft", items: [{ candidateId: offer.id, title: "导出配置" }] });
    await f.run({ action: "publish", id: draft.id });
    assert.equal((await f.run({ action: "read", level: "evidence" })).matches.length, 1);
    await f.local.memory.updateImports({ remove: path });
    assert.equal((await f.run({ action: "read", level: "evidence" })).matches.length, 0);
  } finally { await f.close(); }
});

test("Pi consolidation stops at four requests and cannot expand its selected input through follow-up", async () => {
  const home = await fixture(); let calls = 0;
  const f = await scriptedFixture(() => { calls++; return fauxAssistantMessage("暂未完成整理。"); },
    { discovery: true }, () => [], { discovery: { home: home.root } });
  try {
    const value = await f.runtime.discovery.memory.refresh(await f.runtime.discovery.load(), home.a);
    const fact = value.facts.find(x => x.project === home.a)!;
    const run = (input: unknown) => f.runtime.discovery.memory.project(home.root, home.a, input);
    await run({ action: "capture", enabled: true });
    const candidate = await run({ action: "offer", boundary: "requests", kind: "constraint", text: fact.text, refs: [fact.id] });
    const preview = await run({ action: "selection", ids: [candidate.id!] });
    const task = await f.runtime.organizeKnowledge(home.a, [candidate.id!], preview.selectionDigest!);
    await until(() => f.runtime.status(task.id), s => s.status === "failed");
    assert.equal(calls, 4);
    await assert.rejects(f.runtime.followUp(task.id, "UNSELECTED_NEW_CONTEXT"), /selected|整理|selection/i);
    await f.runtime.recover();
    assert.equal(calls, 4);
  } finally { await f.close(); await home.close(); }
});

test("revocation during a Pi request blocks both its returned draft and the next dispatch", async () => {
  const home = await fixture(); let calls = 0, release!: () => void, arrived!: () => void;
  const waiting = new Promise<void>(resolve => { arrived = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await scriptedFixture(async () => {
    calls++; arrived(); await gate;
    return fauxAssistantMessage(fauxToolCall("knowledge_draft", { items: [{ candidateId, title: "过期结果" }] }), { stopReason: "toolUse" });
  }, { discovery: true }, () => [], { discovery: { home: home.root } });
  let candidateId = "";
  try {
    const value = await f.runtime.discovery.memory.refresh(await f.runtime.discovery.load(), home.a);
    const fact = value.facts.find(x => x.project === home.a)!;
    const run = (input: unknown) => f.runtime.discovery.memory.project(home.root, home.a, input);
    await run({ action: "capture", enabled: true });
    candidateId = (await run({ action: "offer", boundary: "revoke", kind: "constraint", text: fact.text, refs: [fact.id] })).id!;
    const preview = await run({ action: "selection", ids: [candidateId] });
    const task = await f.runtime.organizeKnowledge(home.a, [candidateId], preview.selectionDigest!);
    await waiting;
    await f.runtime.discovery.memory.manage(home.root, { action: "forget", id: fact.id });
    release();
    const result = await until(() => f.runtime.status(task.id), s => s.status === "failed");
    assert.equal(calls, 1);
    assert.equal(result.knowledgeDraft?.id, null);
    assert.equal((await run({ action: "history" })).history?.length, 0);
  } finally { release(); await f.close(); await home.close(); }
});

test("CLI organize previews selected evidence and only starts the model from the displayed digest", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const candidate = await f.offer();
    const config = { discovery: true, dataDir: f.data, maxDurationMs: 30000, maxEstimatedCostUsd: 0.2 } as any;
    const calls: unknown[] = [];
    const client = { healthy: async () => true, request: async (...args: unknown[]) => { calls.push(args); return { id: "organize-task" }; } } as any;
    const run = (input: unknown, yes = false) => memoryCommand(config, client, ["project", "organize"], { workspace: f.a, yes }, f.local,
      (async function* () { yield Buffer.from(JSON.stringify(input)); })());
    const preview = await run({ ids: [candidate.id] }) as any;
    assert(preview.selectionDigest);
    assert.equal(preview.model, null);
    assert.equal(calls.length, 0);
    await assert.rejects(run({ ids: [candidate.id] }, true), /digest|预览/i);
    await run({ ids: [candidate.id], digest: preview.selectionDigest }, true);
    assert.equal(calls.length, 1);
    assert.equal((calls[0] as any)[0], "/v1/project-knowledge/organize");
  } finally { await f.close(); }
});

test("Kada native memory extension can recall published project knowledge and offer source-bound candidates", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const ext = f.local.memory.extension("native-owner", f.root, () => f.local.load(), async () => [], f.a);
    const offer = ext.tools!.find(t => t.name === "user_project_offer");
    const read = ext.tools!.find(t => t.name === "user_project_knowledge");
    assert(offer); assert(read);
    const result = await (offer.execute as any)({ kind: "constraint", text: f.fact.text, refs: [f.fact.id] }, { taskId: "stage-1" }, {});
    const candidateId = JSON.parse(result.output[0].text).id;
    const draft = await f.run({ action: "draft", items: [{ candidateId, title: "原生召回" }] });
    await f.run({ action: "publish", id: draft.id });
    const found = await (read.execute as any)({ level: "detail", limit: 6, maxBytes: 8192 }, {}, {});
    assert.equal(JSON.parse(found.output[0].text).matches[0].text, f.fact.text);
    assert(!ext.tools!.some(t => /publish|rollback|draft/.test(t.name)));
  } finally { await f.close(); }
});

test("two processes preserve concurrent candidates and owner changes under the existing memory lock", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const module = new URL("../src/user-memory.ts", import.meta.url).href;
    const run = promisify(execFile);
    await Promise.all(Array.from({ length: 2 }, (_, index) => run(process.execPath,
      ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", `
        import { UserMemoryStore } from ${JSON.stringify(module)};
        const store = new UserMemoryStore(${JSON.stringify(f.directory)});
        await store.project(${JSON.stringify(f.root)}, ${JSON.stringify(f.a)}, ${JSON.stringify({ action: "offer", boundary: "process:" + index,
          kind: "constraint", text: f.fact.text + index, refs: [f.fact.id] })});
        await store.manage(${JSON.stringify(f.root)}, { action: "archive", enabled: true });
      `], { timeout: 15000 })));
    assert.equal((await f.run({ action: "status" })).candidates.length, 2);
    assert.equal((await f.read()).archiveOriginals, true);
  } finally { await f.close(); }
});

test("skipped memory consent rejects new project work without changing stored owner decisions", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const before = await readFile(join(f.directory, "user-memory.json"), "utf8");
    await writeConsent(f.data, { decision: "skipped", selection: { guidance: false, memory: false } });
    await assert.rejects(f.run({ action: "read", level: "index" }), /关闭/);
    await assert.rejects(f.offer(), /关闭/);
    assert.equal(await readFile(join(f.directory, "user-memory.json"), "utf8"), before);
  } finally { await f.close(); }
});

test("capacity rejects a new pending candidate while keeping accepted records and history", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const value = await f.read(), state = value.knowledge.projects[0];
    const offer = await f.offer(), c = (await f.read()).knowledge.projects[0].candidates[0];
    state.candidates = Array.from({ length: 100 }, (_, index) => ({ ...c, id: index.toString(16).padStart(24, "0"), boundary: "capacity:" + index }));
    await writeFile(join(f.directory, "user-memory.json"), JSON.stringify(value));
    await assert.rejects(f.run({ action: "offer", boundary: "new", kind: "decision", text: "A distinct pending decision", refs: [f.fact.id] }), /Review|capacity/i);
    assert.equal((await f.read()).knowledge.projects[0].candidates.length, 100);
    assert(offer.id);
  } finally { await f.close(); }
});

test("failed boundary writes remain pending and recover exactly once without changing completion", async () => {
  const home = await fixture();
  const f = await scriptedFixture(() => fauxAssistantMessage(fauxToolCall("task_submit", { summary: "结果保留。", artifacts: [] }), { stopReason: "toolUse" }),
    { discovery: true }, () => [], { discovery: { home: home.root } });
  const original = f.runtime.discovery.memory.project.bind(f.runtime.discovery.memory);
  let deny = true;
  f.runtime.discovery.memory.project = async (...args) => {
    if ((args[2] as any)?.action === "record" && deny) throw new Error("SIMULATED_BOUNDARY_WRITE_FAILURE");
    return original(...args);
  };
  try {
    await f.runtime.discovery.context(true, f.workspace);
    await original(home.root, f.workspace, { action: "capture", enabled: true });
    const task = await f.runtime.create("给出检查结果。", f.workspace);
    const result = await until(() => f.runtime.status(task.id), s => s.status === "completed" && !!s.goal?.memoryCaptureOutbox?.length);
    assert.equal(result.goal!.memoryCaptureOutbox!.length, 1);
    deny = false;
    await f.runtime.recover();
    await until(() => f.runtime.status(task.id), s => s.status === "completed" && s.goal?.memoryCaptureOutbox?.length === 0);
    assert.equal((await original(home.root, f.workspace, { action: "status" })).boundaries?.length, 1);
    await f.runtime.recover();
    assert.equal((await original(home.root, f.workspace, { action: "status" })).boundaries?.length, 1);
  } finally { await f.close(); await home.close(); }
});

test("Pi consolidation cannot call shell or save an unselected source", async () => {
  const home = await fixture(); let calls = 0, candidateId = "";
  const f = await scriptedFixture(() => {
    calls++;
    const tool = calls === 1 ? "bash" : calls === 2 ? "knowledge_draft" : calls === 3 ? "knowledge_sources" : "knowledge_draft";
    const args = calls === 1 ? { command: "echo UNAUTHORIZED > forbidden.txt" } : calls === 3 ? {} :
      { items: [{ candidateId: calls === 2 ? "0".repeat(24) : candidateId, title: "核查约束" }] };
    return fauxAssistantMessage(fauxToolCall(tool, args), { stopReason: "toolUse" });
  }, { discovery: true }, () => [], { discovery: { home: home.root } });
  try {
    const value = await f.runtime.discovery.memory.refresh(await f.runtime.discovery.load(), home.a), fact = value.facts.find(x => x.project === home.a)!;
    const run = (input: unknown) => f.runtime.discovery.memory.project(home.root, home.a, input);
    await run({ action: "capture", enabled: true });
    candidateId = (await run({ action: "offer", boundary: "tool-scope", kind: "constraint", text: fact.text, refs: [fact.id] })).id!;
    const preview = await run({ action: "selection", ids: [candidateId] });
    const task = await f.runtime.organizeKnowledge(home.a, [candidateId], preview.selectionDigest!);
    const result = await until(() => f.runtime.status(task.id), s => s.status === "answered");
    assert(result.knowledgeDraft?.id);
    const errors = result.messages.filter(m => m.role === "toolResult" && m.isError);
    assert.equal(errors.length, 2);
    await assert.rejects(readFile(join(home.a, "forbidden.txt")), { code: "ENOENT" });
    assert.equal(calls, 4);
  } finally { await f.close(); await home.close(); }
});

test("unknown model prices stop project consolidation before the first provider dispatch", async () => {
  const home = await fixture(); let calls = 0;
  const f = await scriptedFixture(() => { calls++; return fauxAssistantMessage("不应派发。"); },
    { discovery: true }, () => [], { discovery: { home: home.root } });
  try {
    const provider = f.models.getProvider("local-test")!, model = provider.getModels()[0]!;
    provider.getModels = () => [{ ...model, cost: { ...model.cost, input: NaN } }];
    const value = await f.runtime.discovery.memory.refresh(await f.runtime.discovery.load(), home.a), fact = value.facts.find(x => x.project === home.a)!;
    const run = (input: unknown) => f.runtime.discovery.memory.project(home.root, home.a, input);
    await run({ action: "capture", enabled: true });
    const candidateId = (await run({ action: "offer", boundary: "unknown-cost", kind: "constraint", text: fact.text, refs: [fact.id] })).id!;
    const preview = await run({ action: "selection", ids: [candidateId] });
    const task = await f.runtime.organizeKnowledge(home.a, [candidateId], preview.selectionDigest!);
    await until(() => f.runtime.status(task.id), s => s.status === "failed");
    assert.equal(calls, 0);
  } finally { await f.close(); await home.close(); }
});

test("Pi consolidation request reservations survive pause and reopening without silent refill", async () => {
  const home = await fixture(); let calls = 0, arrived!: () => void;
  const waiting = new Promise<void>(resolve => { arrived = resolve; });
  const f = await scriptedFixture(async (_context, signal) => {
    calls++;
    if (calls === 1) {
      arrived();
      await new Promise<void>((_resolve, reject) => {
        if (signal?.aborted) reject(new Error("paused"));
        else signal?.addEventListener("abort", () => reject(new Error("paused")), { once: true });
      });
    }
    return fauxAssistantMessage("尚未保存草稿。");
  }, { discovery: true }, () => [], { discovery: { home: home.root } });
  let reopened: LocalRuntime | undefined;
  try {
    const value = await f.runtime.discovery.memory.refresh(await f.runtime.discovery.load(), home.a), fact = value.facts.find(x => x.project === home.a)!;
    const run = (input: unknown) => f.runtime.discovery.memory.project(home.root, home.a, input);
    await run({ action: "capture", enabled: true });
    const candidateId = (await run({ action: "offer", boundary: "reopen-budget", kind: "constraint", text: fact.text, refs: [fact.id] })).id!;
    const preview = await run({ action: "selection", ids: [candidateId] });
    const task = await f.runtime.organizeKnowledge(home.a, [candidateId], preview.selectionDigest!);
    await waiting;
    await f.runtime.pause(task.id);
    await f.runtime.close();
    reopened = new LocalRuntime(f.settings, { models: f.models, discovery: { home: home.root } });
    await reopened.resume(task.id);
    await until(() => reopened!.status(task.id), s => s.status === "failed");
    assert.equal(calls, 4);
  } finally { await reopened?.close(); await f.close(); await home.close(); }
});

test("published root remains authoritative when the derived Markdown display cannot be replaced", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const candidateId = (await f.offer()).id;
    const draft = await f.run({ action: "draft", items: [{ candidateId, title: "展示故障" }] });
    await rm(f.local.memory.profile);
    await mkdir(f.local.memory.profile);
    const published = await f.run({ action: "publish", id: draft.id });
    assert.equal(published.id, draft.id);
    assert.match(published.notice, /展示|Markdown/i);
    assert.equal((await f.run({ action: "read", level: "index" })).matches.length, 1);
    assert.equal((await f.run({ action: "history" })).history.length, 1);
  } finally { await f.close(); }
});

test("owners can reject invalidated candidates without redisplaying stale source content", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const candidateId = (await f.offer()).id;
    await writeFile(join(f.a, "AGENTS.md"), "发布入口要求已经改变。");
    const state = await f.run({ action: "status" });
    assert.equal(state.candidates.length, 0);
    assert.deepEqual(state.unavailableCandidates, [{ id: candidateId, status: "pending", reason: "source_unavailable" }]);
    assert(!JSON.stringify(state.unavailableCandidates).includes(f.fact.text));
    await f.run({ action: "reject", id: candidateId });
    assert.equal((await f.run({ action: "status" })).unavailableCandidates[0].status, "rejected");
  } finally { await f.close(); }
});

test("identical source-bound knowledge merges across work boundaries", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const first = await f.offer();
    const second = await f.run({ action: "offer", boundary: "another-task:2", kind: "decision", text: f.fact.text, refs: [f.fact.id] });
    assert.equal(second.id, first.id);
    assert.equal((await f.run({ action: "status" })).candidates.length, 1);
  } finally { await f.close(); }
});

test("authorized scheduled consolidation saves a report without publishing or deleting", async () => {
  const home = await fixture(); let candidateId = "", calls = 0;
  const f = await scriptedFixture(c => {
    calls++;
    assert.deepEqual(getCurrentTools(c.messages).map(t => t.name).sort(), ["knowledge_draft", "knowledge_sources"]);
    return fauxAssistantMessage(fauxToolCall("knowledge_draft", { items: [{ candidateId, title: "周期检查" }], deletionProposals: [{ id: candidateId, reason: "Ask the owner to review relevance" }] }), { stopReason: "toolUse" });
  }, { discovery: true }, () => [], { discovery: { home: home.root }, automationMinIntervalMs: 20 });
  try {
    const memory = await f.runtime.discovery.memory.refresh(await f.runtime.discovery.load(), home.a);
    const fact = memory.facts.find(x => x.project === home.a)!;
    const run = (request: unknown) => f.runtime.discovery.memory.project(home.root, home.a, request);
    await run({ action: "capture", enabled: true });
    candidateId = (await run({ action: "offer", boundary: "night", kind: "decision", text: fact.text, refs: [fact.id] })).id!;
    const selection = await run({ action: "selection", ids: [candidateId] });
    const task = await f.runtime.createAutomation({ key: "night-draft", kind: "knowledge", objective: "Draft selected project knowledge", at: Date.now() + 1000,
      intervalMs: 2000, maxOccurrences: 2, maxRunsPerDay: 2, runTimeoutMs: 10000, missed: "latest", knowledge: { ids: [candidateId], digest: selection.selectionDigest } }, home.a);
    const done = await until(() => f.runtime.status(task.id), s => s.status === "completed" && s.automation?.finished === true);
    assert.equal(calls, 2);
    assert.equal(done.automation?.history.filter(e => e.status === "completed").length, 2);
    assert.equal(done.automation?.history.filter(e => e.knowledgeDraft?.report?.included.includes(candidateId)).length, 2);
    assert.deepEqual(done.knowledgeDraft?.report?.included, [candidateId]);
    assert.equal(done.knowledgeDraft?.report?.deletionProposals[0]?.id, candidateId);
    assert.equal((await run({ action: "read", level: "index" })).matches!.length, 0);
    assert.equal((await run({ action: "status" })).candidates?.[0]?.status, "pending");
  } finally { await f.close(); await home.close(); }
});

test("portable migration preserves versions, conflict decisions and forget controls without file grants", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const a = await f.offer();
    const b = await f.run({ action: "offer", boundary: "second", kind: "constraint", text: "Preserve source provenance", refs: [f.fact.id] });
    const draft = await f.run({ action: "draft", items: [{ candidateId: a.id, title: "Source checks" }, { candidateId: b.id, title: "Provenance" }] });
    await f.run({ action: "publish", id: draft.id });
    const conflict = await f.run({ action: "conflict", ids: [a.id, b.id], reason: "Owner must choose" });
    await f.run({ action: "resolve", id: conflict.id, winner: a.id, reason: "Use original evidence" });
    await f.run({ action: "forget", id: b.id });
    const packet = await f.local.memory.exportProject(f.root, f.a);
    const target = join(f.root, "migration-target"); await mkdir(target);
    assert.equal((await f.local.memory.importProject(f.root, target, packet)).ignored, false);
    assert.equal((await f.local.memory.importProject(f.root, target, packet)).ignored, true);
    const status = await f.run({ action: "status" }, target);
    assert.equal(status.enabled, false);
    assert.equal(status.conflicts[0].winner, a.id);
    const index = await f.run({ action: "read", level: "index" }, target);
    assert.deepEqual(index.matches.map((m: any) => m.id), [a.id]);
    await f.run({ action: "rollback", id: draft.id }, target);
    assert.deepEqual((await f.run({ action: "read", level: "index" }, target)).matches.map((m: any) => m.id), [a.id]);
    const after = await f.local.memory.snapshotForPreview(f.root);
    assert(after.sources.filter(s => s.project === target).every(s => s.path.startsWith("user:portable:") && !s.original && !s.registered));
    assert(!JSON.stringify(packet).includes("AGENTS.md"));
    await assert.rejects(f.local.memory.importProject(f.root, target, { ...packet, facts: [] }), /Invalid|sensitive/);
    await assert.rejects(f.local.memory.importProject(f.root, f.a, packet), /empty target/);
  } finally { await f.close(); }
});

test("portable directory is immutable and single-writer", async () => {
  const { writePortableDirectory, readPortableFile } = await import("../src/memory-portable.js");
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true }); await f.offer();
    const packet = await f.local.memory.exportProject(f.root, f.a);
    const sync = join(f.root, "sync"); await mkdir(sync);
    const written = await writePortableDirectory(sync, "a".repeat(64), packet);
    assert.equal((await readPortableFile(written.file)).id, packet.id);
    assert.equal((await writePortableDirectory(sync, "a".repeat(64), packet)).file, written.file);
    await assert.rejects(writePortableDirectory(sync, "b".repeat(64), packet), /another writer/);
    await writeFile(written.file, '{"schema":');
    await writePortableDirectory(sync, "a".repeat(64), packet);
    assert.equal((await readPortableFile(written.file)).id, packet.id);
    const retained = (await readdir(sync)).find(name => name.startsWith(packet.id + ".invalid-"));
    assert(retained);
    assert.equal(await readFile(join(sync, retained), "utf8"), '{"schema":');
  } finally { await f.close(); }
});

test("knowledge publication appends one passive notice and preserves the existing Pi prefix", async () => {
  const home = await fixture(); let calls = 0;
  const f = await scriptedFixture(() => { calls++; return fauxAssistantMessage("Keep this answer unchanged."); }, { discovery: true }, () => [], { discovery: { home: home.root } });
  try {
    const memory = await f.runtime.discovery.memory.refresh(await f.runtime.discovery.load(), home.a), fact = memory.facts.find(f => f.project === home.a)!;
    const run = (request: unknown) => f.runtime.discovery.memory.project(home.root, home.a, request);
    await run({ action: "capture", enabled: true });
    const offered = await run({ action: "offer", boundary: "publication", kind: "decision", text: fact.text, refs: [fact.id] });
    const draft = await run({ action: "draft", items: [{ candidateId: offered.id, title: "Source checks" }] });
    const chat = await f.runtime.create("Explain project context", home.a, [], { chat: true });
    const before = await until(() => f.runtime.status(chat.id), s => s.status === "answered");
    await run({ action: "publish", id: draft.id });
    await f.runtime.notifyKnowledge(home.a, draft.id!); await f.runtime.notifyKnowledge(home.a, draft.id!);
    const after = await f.runtime.status(chat.id);
    assert.deepEqual(after.messages.slice(0, before.messages.length), before.messages);
    assert.equal(after.messages.length, before.messages.length + 1);
    assert.equal(calls, 1);
    assert.equal(after.status, "answered");
    await f.runtime.recover(); await f.runtime.notifyKnowledge(home.a, draft.id!);
    assert.equal((await f.runtime.status(chat.id)).messages.length, after.messages.length);
  } finally { await f.close(); await home.close(); }
});

test("portable migration retains outdated evidence and keeps it stale after refresh", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true }); await f.offer();
    await writeFile(join(f.a, "AGENTS.md"), "A newly observed project policy.");
    await f.local.memory.refresh(f.inventory, f.a);
    const packet = await f.local.memory.exportProject(f.root, f.a);
    assert(packet.facts.some(x => x.state === "stale"));
    const target = join(f.root, "stale-target"); await mkdir(target);
    await f.local.memory.importProject(f.root, target, packet);
    await f.local.memory.refresh(f.inventory, target);
    const imported = await f.local.memory.snapshotForPreview(f.root);
    assert(imported.facts.filter(x => x.project === target && x.portableStale).every(x => x.state === "stale"));
    assert.equal((await f.run({ action: "status" }, target)).unavailableCandidates.length, 1);
  } finally { await f.close(); }
});

test("single-writer replicas accept newer snapshots and refuse to overwrite local decisions", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true });
    const candidate = await f.offer();
    const firstDraft = await f.run({ action: "draft", items: [{ candidateId: candidate.id, title: "Original rule" }] });
    await f.run({ action: "publish", id: firstDraft.id });
    const first = await f.local.memory.exportProject(f.root, f.a);
    const target = join(f.root, "replica"); await mkdir(target);
    await f.local.memory.importProject(f.root, target, first);
    await f.local.memory.refresh(f.inventory, target);
    const secondDraft = await f.run({ action: "draft", items: [{ candidateId: candidate.id, title: "Updated rule" }] });
    await f.run({ action: "publish", id: secondDraft.id });
    const second = await f.local.memory.exportProject(f.root, f.a);
    assert.equal(second.writer, first.writer); assert(second.revision! > first.revision!);
    await f.local.memory.importProject(f.root, target, second);
    assert.equal((await f.run({ action: "read", level: "index" }, target)).matches[0].title, "Updated rule");
    assert.equal((await f.local.memory.importProject(f.root, target, first)).ignored, true);
    await f.run({ action: "forget", id: candidate.id }, target);
    await f.run({ action: "validity", id: candidate.id, reviewAfter: Date.now() + 86400000, reason: "New review interval" });
    const third = await f.local.memory.exportProject(f.root, f.a);
    await assert.rejects(f.local.memory.importProject(f.root, target, third), /local replica changed/i);
    assert.equal((await f.run({ action: "read", level: "index" }, target)).matches.length, 0);
    assert.equal((await f.run({ action: "history" }, target)).history.length, 2);
  } finally { await f.close(); }
});

test("selected Git reconciliation is snapshot-bound and requires an explicit per-candidate assessment", async () => {
  const { gitKnowledgeEvidence } = await import("../src/knowledge-git.js");
  const { consolidationExtension, selectedGit } = await import("../src/knowledge-consolidation.js");
  const f = await fixture(), git = promisify(execFile);
  try {
    await git("git", ["init", f.a]);
    await git("git", ["-C", f.a, "add", "AGENTS.md"]);
    await git("git", ["-C", f.a, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "Preserve build entry checks"]);
    await f.run({ action: "capture", enabled: true }); const candidate = await f.offer();
    const selection = await f.run({ action: "selection", ids: [candidate.id] });
    const gitEvidence = await gitKnowledgeEvidence(f.a, { paths: ["AGENTS.md"] });
    const task = { ids: [candidate.id], digest: selection.selectionDigest, git: { paths: ["AGENTS.md"], digest: gitEvidence.selectionDigest } };
    const extension = consolidationExtension({ store: f.local.memory, home: f.root, workspace: f.a, task, enabled: () => true });
    const sources = extension.tools!.find(t => t.name === "knowledge_sources")!;
    const sourceResult = await (sources.execute as any)({}, {}, {});
    assert.equal(JSON.parse(sourceResult.output[0].text).git.files[0].text.includes("同时检查"), true);
    const draft = extension.tools!.find(t => t.name === "knowledge_draft")!;
    const items = [{ candidateId: candidate.id, title: "Build checks" }];
    await assert.rejects((draft.execute as any)({ items }, {}, {}), /Git evidence/);
    const state: any = {};
    await (draft.execute as any)({ items, gitReview: [{ id: candidate.id, status: "consistent", reason: "Selected instructions retain both build checks" }] }, { commit: async (fn: any) => fn({ doc: async () => state }) }, {});
    assert.equal(state.report.git.digest, gitEvidence.selectionDigest);
    assert.equal((await f.run({ action: "read", level: "index" })).matches.length, 0);
    await writeFile(join(f.a, "AGENTS.md"), "Changed instructions");
    await assert.rejects(selectedGit(f.a, task), /changed/);
  } finally { await f.close(); }
});

test("consolidation can exclude every candidate and save only a report", async () => {
  const { consolidationExtension } = await import("../src/knowledge-consolidation.js");
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true }); const candidate = await f.offer();
    const selection = await f.run({ action: "selection", ids: [candidate.id] });
    const extension = consolidationExtension({ store: f.local.memory, home: f.root, workspace: f.a,
      task: { ids: [candidate.id], digest: selection.selectionDigest }, enabled: () => true });
    const tool = extension.tools!.find(t => t.name === "knowledge_draft")!;
    const state: any = {};
    const result = await (tool.execute as any)({ items: [], excluded: [{ id: candidate.id, reason: "Evidence is insufficient" }] },
      { commit: async (fn: any) => fn({ doc: async () => state }) }, {});
    assert.equal(state.draftId, null);
    assert.deepEqual(state.report.included, []);
    assert.equal(state.report.excluded[0].id, candidate.id);
    assert.equal(JSON.parse(result.output[0].text).reportOnly, true);
    assert.equal((await f.run({ action: "history" })).history.length, 0);
    const otherFact = (await f.read()).facts.find((x: any) => x.project === f.a && x.id !== f.fact.id);
    const other = await f.run({ action: "offer", boundary: "contradiction", kind: "constraint", text: otherFact.text, refs: [otherFact.id] });
    const pair = await f.run({ action: "selection", ids: [candidate.id, other.id] });
    const pairExtension = consolidationExtension({ store: f.local.memory, home: f.root, workspace: f.a,
      task: { ids: [candidate.id, other.id], digest: pair.selectionDigest }, enabled: () => true });
    const pairTool = pairExtension.tools!.find(t => t.name === "knowledge_draft")!;
    await assert.rejects((pairTool.execute as any)({ items: [], excluded: [{ id: candidate.id, reason: "Review" }, { id: other.id, reason: "Review" }],
      conflictProposals: [{ ids: [candidate.id, "f".repeat(24)], reason: "Unselected" }] }, {}, {}), /selected candidates/);
    await (pairTool.execute as any)({ items: [], excluded: [{ id: candidate.id, reason: "Review" }, { id: other.id, reason: "Review" }],
      conflictProposals: [{ ids: [candidate.id, other.id], reason: "Potentially incompatible applicability conditions" }] },
      { commit: async (fn: any) => fn({ doc: async () => state }) }, {});
    assert.equal(state.report.conflictProposals.length, 1);
    assert.equal((await f.run({ action: "status" })).conflicts.length, 0, "model suggestions do not modify owner conflict decisions");
  } finally { await f.close(); }
});

test("publication preserves selected evidence authorization while owner validity changes revoke it", async () => {
  const f = await fixture();
  try {
    await f.run({ action: "capture", enabled: true }); const candidate = await f.offer();
    const before = await f.run({ action: "selection", ids: [candidate.id] });
    const draft = await f.run({ action: "draft", items: [{ candidateId: candidate.id, title: "Build entry" }] });
    await f.run({ action: "publish", id: draft.id });
    assert.equal((await f.run({ action: "selection", ids: [candidate.id] })).selectionDigest, before.selectionDigest);
    await f.run({ action: "validity", id: candidate.id, reviewAfter: Date.now() + 60000, reason: "Review later" });
    assert.notEqual((await f.run({ action: "selection", ids: [candidate.id] })).selectionDigest, before.selectionDigest);
  } finally { await f.close(); }
});

test("ordinary follow-up offers a relevant review once without resolving it or extra model work", async () => {
  const home = await fixture(); let calls = 0; const prompts: string[] = [];
  const f = await scriptedFixture(c => { calls++; prompts.push(JSON.stringify(c)); return fauxAssistantMessage("继续当前请求"); },
    { discovery: true }, () => [], { discovery: { home: home.root } });
  try {
    const inventory = await f.runtime.discovery.load();
    const memory = await f.runtime.discovery.memory.refresh(inventory, home.a);
    const fact = memory.facts.find(f => f.project === home.a)!;
    const run = (request: unknown) => f.runtime.discovery.memory.project(home.root, home.a, request);
    await run({ action: "capture", enabled: true });
    const candidate = await run({ action: "offer", boundary: "review", kind: "constraint", text: fact.text, refs: [fact.id] });
    await run({ action: "validity", id: candidate.id, reviewAfter: Date.now() - 1, reason: "Needs owner review" });
    await f.runtime.inbox({ action: "settings", timezone: "UTC", quiet: { enabled: false, start: 22, end: 8 } });
    const task = await f.runtime.create("你好", home.a, [], { chat: true });
    await until(() => f.runtime.status(task.id), s => s.status === "answered");
    await f.runtime.followUp(task.id, "继续检查源码入口与编译入口");
    await until(() => f.runtime.status(task.id), s => s.status === "answered");
    assert.match(prompts[1]!, /Optional owner review suggestion/);
    await f.runtime.followUp(task.id, "继续检查源码入口与编译入口");
    await until(() => f.runtime.status(task.id), s => s.status === "answered");
    assert.equal(prompts[2]!.split("Optional owner review suggestion").length, prompts[1]!.split("Optional owner review suggestion").length,
      "the historical Pi prompt may remain, but no new hint is appended during the cooldown");
    assert.equal(calls, 3);
    assert.equal((await run({ action: "status" })).reviews?.[0]?.reason, "review_due");
  } finally { await f.close(); await home.close(); }
});
