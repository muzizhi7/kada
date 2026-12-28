import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { createClient } from "../src/client.js";
import { LocalDiscovery } from "../src/discovery.js";
import { readConsent, sessionAccess, writeConsent } from "../src/memory-consent.js";
import { MemoryDigest } from "../src/memory-digest.js";
import { runHookCommand } from "../src/memory-hook.js";
import { serve } from "../src/server.js";
import { demoFixture, until } from "./helpers.js";

const rules = { guidance: true, memory: false };
const marker = "APRICOT_LOCAL_ONLY";
async function setup() {
  const f = await demoFixture();
  const home = join(f.directory, "fake-home");
  const sessions = join(home, ".codex", "sessions", "2026", "12", "19");
  await mkdir(sessions, { recursive: true });
  await mkdir(join(f.workspace, ".git"), { recursive: true });
  await writeFile(join(home, "AGENTS.md"), "请优先使用中文回复，验证修改后汇报。\n");
  await writeFile(join(sessions, "rollout-privacy.jsonl"), [
    { type: "session_meta", payload: { session_id: "s-privacy", cwd: f.workspace } },
    { type: "response_item", payload: { type: "message", role: "user", content: "以后所有前端图标优先用 " + marker + " 官方图标，绝对不要再用通用的插头图标。" } },
  ].map(item => JSON.stringify(item)).join("\n"));
  return { ...f, home };
}

test("legacy consent, first opt-in and revocation govern scheduled capture, manual scans and both hook paths", async () => {
  const f = await setup();
  const socket = createServer();
  await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>(resolve => socket.close(() => resolve()));
  const config = { ...f.config, port, discovery: true };
  const file = join(f.directory, "memory-consent.json");
  await writeFile(file, JSON.stringify({ decision: "allowed", selection: rules }));
  const app = await serve(config, { models: f.models, discovery: { home: f.home } });
  const client = createClient(config);
  const grant = (sessions: boolean) => client.request("/v1/portrait", "POST", { action: "allow", selection: { ...rules, sessions } });
  const scan = () => client.request("/v1/environment/live-feed", "POST", { action: "scan" });
  const prompt = { cwd: f.workspace, prompt: "接着做" };
  const online = () => app.runtime.hookInject(prompt);
  const offline = () => runHookCommand("prompt", f.directory, prompt, { skipDaemon: true });
  try {
    assert.deepEqual(await sessionAccess(f.directory), { local: false, model: false });
    assert.equal(app.runtime.digest.liveBus.watching, false);
    await assert.rejects(scan(), /允许读取本机会话/);
    await assert.rejects(app.runtime.digest.ensureDeepIndex(), /允许读取本机会话/);
    await client.request("/v1/portrait", "POST", {
      action: "allow", selection: { guidance: false, memory: false, sessions: true },
    });
    assert.deepEqual(await sessionAccess(f.directory), { local: true, model: false });
    assert.equal(app.runtime.digest.liveBus.watching, true);
    assert.ok(!JSON.stringify(await app.runtime.localMemory()).includes("请优先使用中文回复"));
    await online(); // An empty cache from startup must not hide the first completed scan.
    const feed = await until(() => app.runtime.liveFeedStatus(), status => status.updatedAt > 0);
    assert.ok(JSON.stringify(feed.hotCapsules).includes(marker));
    await app.runtime.localMemory();
    assert.ok(JSON.stringify(await online()).includes(marker));
    assert.ok(JSON.stringify(await offline()).includes(marker));
    const session = { ...prompt, source_agent: "Claude Code", session_id: "first-session" };
    const start = () => app.runtime.hookInject({ ...session, mode: "session-start", prompt: undefined });
    assert.ok(JSON.stringify(await start()).includes(marker));
    assert.ok(JSON.stringify(await app.runtime.hookInject({ ...session, session_id: "another" })).includes(marker));
    assert.ok(!JSON.stringify(await app.runtime.hookInject(session)).includes("跨工具热现场"));
    assert.ok(JSON.stringify(await app.runtime.hookInject(session)).includes(marker));
    const receipt = await until(() => app.runtime.liveFeedStatus(), status =>
      status.receipts.some(r => r.sourceAgent === "Codex" && r.targetAgent === "Claude Code"));
    assert.ok(receipt.receipts.some(r => r.capsuleId === feed.hotCapsules[0]!.id));
    assert.ok(!JSON.stringify(receipt.receipts).includes("first-session"));
    await grant(false);
    assert.equal(app.runtime.digest.liveBus.watching, false);
    const denied = await app.runtime.liveFeedStatus();
    assert.equal(denied.watching, false);
    assert.deepEqual(denied.hotCapsules, []);
    assert.deepEqual(denied.events, []);
    await assert.rejects(scan(), /允许读取本机会话/);
    assert.ok(!JSON.stringify(await online()).includes(marker));
    assert.ok(!JSON.stringify(await offline()).includes(marker));
    assert.ok(!JSON.stringify(await app.runtime.wikiStatus()).includes(marker));
    assert.ok(!JSON.stringify(await app.runtime.quickCopyPrompt()).includes(marker));
    assert.ok((await readFile(app.runtime.digest.liveBus.file, "utf8")).includes(marker), "revocation preserves local history");
    await grant(true);
    await client.request("/v1/portrait", "POST", { action: "skip" });
    assert.equal(app.runtime.digest.liveBus.watching, false);
    assert.equal((await readConsent(f.directory))?.decision, "skipped");
    assert.deepEqual(await offline(), {});
    assert.deepEqual(await online(), {});
  } finally { await app.close(); await f.close(); }
});

test("digest and manual rebuild require independent permission for session prompts and honor sync off", async () => {
  const f = await setup();
  const prompts: string[] = [];
  const digest = new MemoryDigest(f.directory, new LocalDiscovery(f.directory, { home: f.home }), {
    aiAvailable: () => true,
    complete: async text => { prompts.push(text); throw new Error("local interception"); },
  });
  try {
    const cases = [
      { sessions: false, modelSessions: false, includeSessions: true },
      { sessions: true, modelSessions: false, includeSessions: true },
      { sessions: true, modelSessions: true, includeSessions: false },
      { sessions: true, modelSessions: true, includeSessions: true },
    ];
    for (const { sessions, modelSessions, includeSessions } of cases) {
      await writeConsent(f.directory, { decision: "allowed", selection: { ...rules, sessions, modelSessions } });
      await digest.configure({ enabled: false, includeSessions, useAi: true });
      for (const run of [() => digest.run({ force: true }), () => assert.rejects(digest.rebuildProfile(), /local interception/)]) {
        prompts.length = 0;
        await run();
        assert.ok(prompts.length > 0, "control must reach the local model");
        assert.equal(prompts.some(text => text.includes(marker)), sessions && modelSessions && includeSessions);
      }
    }
  } finally { digest.close(); await f.close(); }
});

test("revoking model access blocks retries and disabling discovery blocks queued work", async () => {
  const f = await setup();
  const prompts: string[] = [];
  const digest = new MemoryDigest(f.directory, new LocalDiscovery(f.directory, { home: f.home }), {
    aiAvailable: () => true,
    complete: async text => {
      prompts.push(text);
      await writeConsent(f.directory, { decision: "allowed", selection: { ...rules, sessions: true } });
      throw new Error("local interception");
    },
  });
  try {
    await writeConsent(f.directory, { decision: "allowed", selection: { ...rules, sessions: true, modelSessions: true } });
    await digest.configure({ useAi: true, includeSessions: true });
    const status = await digest.run({ force: true });
    assert.equal(status.lastStatus, "error");
    assert.match(status.lastError!, /会话授权已变更/);
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0]!.includes(marker));
    await writeConsent(f.directory, { decision: "skipped", selection: { guidance: false, memory: false } });
    await assert.rejects(digest.run({ force: true }), /本机记忆已停用/);
    await assert.rejects(digest.rebuildProfile(), /本机记忆已停用/);
    assert.equal(prompts.length, 1);
  } finally { digest.close(); await f.close(); }
});
