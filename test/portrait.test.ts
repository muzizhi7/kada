import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { LocalDiscovery } from "../src/discovery.js";
import { Portrait } from "../src/portrait.js";
import { scriptedFixture, until } from "./helpers.js";
import { assertPrivate } from "./permissions.js";

async function fixture(reply: (text: string, signal?: AbortSignal) => Promise<string>,
  summarize: (text: string) => string | Promise<string> = () => JSON.stringify({ text: "你习惯用中文沟通。", refs: [1] })) {
  const calls: string[] = [];
  const f = await scriptedFixture(async (ctx, signal) => {
    assert.equal(ctx.messages.length, 1);
    const m = ctx.messages[0]!;
    assert.equal(m.role, "user");
    const text = String(m.content);
    calls.push(text);
    return fauxAssistantMessage(text.startsWith("Kada 画像概括") ? await summarize(text) : await reply(text, signal));
  });
  const home = join(f.directory, "test-home");
  await mkdir(home);
  const guidance = join(home, "AGENTS.md");
  await writeFile(guidance, "请用中文回答。\n\n我的家庭有一只小猫。\n\napi_key=DO_NOT_SEND\n");
  await writeFile(join(home, "MEMORY.md"), "请用英文回答。\n");
  const discovery = new LocalDiscovery(f.directory, { home });
  const config = { ...f.settings, discovery: true, model: undefined };
  const portrait = new Portrait(config, f.models);
  await portrait.initialize();
  const act = (action: string, input = {}) => portrait.action(discovery, { action, ...input });
  const connect = () => act("test", { model: "local-test/scripted", apiKey: "local-dummy" });
  const allow = () => act("allow", { selection: { guidance: true, memory: false } });
  const snippets = async () => (await discovery.memoryView()).facts.filter(f => f.origin === "imported" && f.category !== "environment");
  const choose = async () => [(await snippets()).find(f => f.text.includes("中文"))!.id];
  return { f, home, guidance, discovery, portrait, act, connect, allow, snippets, choose, calls, config,
    async close() { portrait.close(); await f.close(); } };
}
test("skip persists, disabled discovery cannot be bypassed, and Pi connection test has no user context", async () => {
  const t = await fixture(async () => "OK");
  try {
    await t.act("skip");
    const reopened = new Portrait({ ...t.config, discovery: true }, t.f.models);
    await reopened.initialize();
    assert.equal(reopened.status().decision, "skipped");
    await assert.rejects(reopened.action(t.discovery, { action: "preview" }));
    const disabled = new Portrait({ ...t.config, discovery: false }, t.f.models);
    await disabled.initialize();
    await assert.rejects(disabled.action(t.discovery, { action: "allow" }));
    await assert.rejects(t.act("test", { model: "http://example.invalid", apiKey: "local-dummy" }));
    await assert.rejects(t.act("test", { model: "local-test/scripted", apiKey: "bad key" }));
    await t.connect();
    assert.deepEqual(t.calls, ["Reply OK"]);
    assert(!JSON.stringify(t.portrait.status()).includes("local-dummy"));
    await assertPrivate(join(t.f.directory, "desktop-model.json"), 0o600);
    await assert.rejects(stat(t.discovery.directory), { code: "ENOENT" });
    await t.allow();
    const facts = await t.snippets();
    assert.equal(facts.length, 2);
    assert(facts.every(f => !/英文|DO_NOT_SEND/.test(f.text)));
    assert.equal(t.calls.length, 1);
  } finally { await t.close(); }
});
test("session model consent is bound to the selected destination across restarts", async () => {
  const t = await fixture(async () => "OK");
  try {
    const selection = { guidance: true, memory: false, sessions: true, modelSessions: true };
    await assert.rejects(t.act("allow", { selection }), /请先配置对话模型/);
    await t.connect();
    await assert.rejects(t.act("allow", { selection, model: "old/model" }), /当前模型已变更/);
    await assert.rejects(t.act("allow", { selection, model: "local-test/scripted", baseUrl: "http://127.0.0.1:1" }), /当前模型已变更/);
    await t.act("allow", { selection, model: "local-test/scripted" });
    assert.deepEqual(t.portrait.status().selection, selection);
    const reopened = new Portrait({ ...t.config, discovery: true }, t.f.models);
    await reopened.initialize();
    assert.deepEqual(reopened.status().selection, selection);
    reopened.close();
    const changed = new Portrait({ ...t.config, discovery: true, model: undefined }, t.f.models);
    await changed.initialize();
    assert.deepEqual(changed.status().selection, { ...selection, modelSessions: false });
    changed.close();
  } finally { await t.close(); }
});
test("preview binds the exact selection, sends no paths or unselected material and saves reviewed edits only", async () => {
  const t = await fixture(async text => text === "Reply OK" ? "OK" : JSON.stringify([{ text: "更喜欢中文。", refs: [1] }]));
  try {
    await t.allow(); await t.connect();
    const ids = await t.choose();
    const preview = await t.act("preview", { ids });
    assert("snippets" in preview);
    assert.equal(preview.snippets[0]?.text, "请用中文回答。");
    await assert.rejects(t.act("start", { ids, digest: "stale" }));
    await assert.rejects(t.act("start", { ids: (await t.snippets()).map(f => f.id), digest: preview.digest }));
    assert.equal(t.calls.length, 1);
    await t.act("start", { ids, digest: preview.digest });
    const result = await until(async () => t.portrait.status(), s => s.state !== "running");
    assert.equal(result.state, "ready");
    assert.equal(result.rows?.[0]?.evidence[0]?.quote, "请用中文回答。");
    assert.match(t.calls[1]!, /中文/);
    assert.doesNotMatch(t.calls[1]!, /小猫|英文|DO_NOT_SEND|AGENTS.md|test-home/);
    assert(!(await readFile(t.discovery.memory.profile, "utf8")).includes("更喜欢中文。"));
    const save = (text: string) => t.act("save", { digest: result.digest, rows: [{ index: 0, text }] });
    await assert.rejects(save("api_key=DO_NOT_SAVE"));
    await save("希望用中文交流。");
    const saved = (await t.discovery.memoryView()).facts.find(f => f.origin === "organized");
    assert.equal(saved?.text, "希望用中文交流。");
    assert(!saved?.overview); // The omitted summary is not saved.
    assert.equal(saved?.evidence[0]?.quote, "请用中文回答。");
    assert.equal(t.portrait.status().state, "idle");
  } finally { await t.close(); }
});
test("source replacement invalidates both the approved preview and the draft before save", async () => {
  const t = await fixture(async () => '[{"text":"中文沟通","refs":[1]}]');
  try {
    await t.allow(); await t.connect();
    const ids = await t.choose();
    const preview = await t.act("preview", { ids });
    await writeFile(t.guidance, "请用中文回答。\n\n新版本\n");
    await assert.rejects(t.act("start", { ids, digest: preview.digest }));
    assert.equal(t.calls.length, 1);
    const updated = await t.act("preview", { ids });
    await t.act("start", { ids, digest: updated.digest });
    await until(async () => t.portrait.status(), s => s.state === "ready");
    await writeFile(t.guidance, "中文已删除");
    await assert.rejects(t.act("save", { digest: t.portrait.status().digest, rows: [{ index: 0, text: "中文沟通" }] }));
    await t.act("discard");
    assert(!(await t.discovery.memoryView()).facts.some(f => f.origin === "organized"));
  } finally { await t.close(); }
});
test("pause discards in-flight output, invalid references never create facts, and resume is explicit", async () => {
  let count = 0;
  const t = await fixture(async (text, signal) => {
    if (text === "Reply OK") return "OK";
    count++;
    if (count === 1) await setTimeout(4000, undefined, { signal });
    return JSON.stringify([{ text: "使用中文", refs: [count === 2 ? 99 : 1] }]);
  });
  try {
    await t.allow(); await t.connect();
    const ids = await t.choose();
    const preview = await t.act("preview", { ids });
    await t.act("start", { ids, digest: preview.digest });
    await until(async () => count, n => n === 1);
    await t.act("pause");
    assert.equal(t.portrait.status().state, "paused");
    await t.act("resume");
    await until(async () => t.portrait.status(), s => s.state === "failed");
    assert(!t.portrait.status().rows);
    assert.equal(count, 2);
    await t.act("resume");
    await until(async () => t.portrait.status(), s => s.state === "ready");
    await t.act("discard");
    assert.equal(count, 3);
    assert(!(await t.discovery.memoryView()).facts.some(f => f.origin === "organized"));
  } finally { await t.close(); }
});
test("desktop model switch and restart retain prior provider credentials without exposing keys", async ctx => {
  const t = await fixture(async () => "OK");
  try {
    const p = new Portrait({ ...t.config, discovery: true });
    await p.initialize();
    const mock = ctx.mock.method(p.models, "completeSimple", async () => fauxAssistantMessage("OK"));
    const connect = (model: string, apiKey: string) => p.action(t.discovery, { action: "test", model, apiKey });
    await connect("deepseek/deepseek-flash", "offline-dummy-key");
    await connect("openai/gpt-4.1-mini", "offline-second-key");
    assert.equal(mock.mock.callCount(), 2);
    mock.mock.mockImplementation(async () => { throw new Error("offline-rejected-key"); });
    await assert.rejects(connect("openai/gpt-4.1-mini", "offline-rejected-key"), /连接失败/);
    const reopened = new Portrait({ ...t.config, discovery: true });
    await reopened.initialize();
    assert.equal(reopened.status().model, "openai/gpt-4.1-mini");
    assert.equal((await reopened.models.getAuth("deepseek"))?.auth.apiKey, "offline-dummy-key");
    assert.equal((await reopened.models.getAuth("openai"))?.auth.apiKey, "offline-second-key");
    assert(!JSON.stringify(reopened.status()).includes("offline-"));
  } finally { await t.close(); }
});
test("a different endpoint cannot inherit a key or replace a working provider on failed verification", async ctx => {
  const t = await fixture(async () => "OK");
  const p = new Portrait({ ...t.config, discovery: true });
  try {
    await p.initialize();
    const complete = ctx.mock.method(p.models, "completeSimple", async () => fauxAssistantMessage("OK"));
    const fetch = ctx.mock.method(globalThis, "fetch", async () => new Response("offline failure", { status: 400 }));
    const model = "openai/gpt-4.1-mini";
    await p.action(t.discovery, { action: "test", model, apiKey: "offline-existing-key" });
    await p.action(t.discovery, { action: "allow", model, selection: {
      guidance: false, memory: false, sessions: true, modelSessions: true,
    } });
    const before = p.models.getProvider("openai");
    const baseUrl = "https://different.invalid/v1";
    for (const action of ["test", "fetch_models"]) {
      await assert.rejects(p.action(t.discovery, { action, provider: "openai", modelId: "gpt-4.1-mini", baseUrl }), /接口地址已变更/);
    }
    assert.equal(fetch.mock.callCount(), 0);
    await assert.rejects(p.action(t.discovery, {
      action: "test", model, apiKey: "replacement-key", baseUrl: "http://127.0.0.1:1/v1",
    }), /连接失败/);
    assert.equal(complete.mock.callCount(), 1, "verification uses an isolated Pi registry");
    assert.equal(p.models.getProvider("openai"), before);
    assert.equal((await p.models.getAuth("openai"))?.auth.apiKey, "offline-existing-key");
    assert.equal(p.status().selection.modelSessions, true);
  } finally { p.close(); await t.close(); }
});
test("identical excerpts from two files stay individually selectable and both citations survive review", async () => {
  const t = await fixture(async () => '[{"text":"中文沟通","refs":[1,2]}]');
  try {
    await writeFile(join(t.home, "USER.md"), "请用中文回答。\n");
    await t.allow(); await t.connect();
    const ids = (await t.snippets()).filter(f => f.text.includes("中文")).map(f => f.id);
    assert.equal(new Set(ids).size, 2);
    const preview = await t.act("preview", { ids });
    await t.act("start", { ids, digest: preview.digest });
    const draft = await until(async () => t.portrait.status(), s => s.state !== "running");
    assert.equal(draft.rows?.[0]?.evidence.length, 2);
    await t.act("save", { digest: draft.digest, rows: [{ index: 0, text: "中文沟通" }] });
    const saved = (await t.discovery.memoryView()).facts.find(f => f.origin === "organized");
    assert.equal(saved?.evidence.length, 2);
    assert.equal((await t.snippets()).filter(f => f.text.includes("中文")).length, 2);
  } finally { await t.close(); }
});
test("a cached project excerpt must still match its file before dispatch", async () => {
  const t = await fixture(async () => "OK");
  try {
    const project = join(t.home, "sample");
    await mkdir(project);
    const path = join(project, "AGENTS.md");
    await writeFile(path, "项目内请使用英文。");
    await t.allow(); await t.connect();
    await t.discovery.memory.refresh(await t.discovery.load(), project);
    const ids = (await t.snippets()).filter(f => f.scope === "project").map(f => f.id);
    assert.equal(ids.length, 1);
    const preview = await t.act("preview", { ids });
    await writeFile(path, "项目内请使用中文。");
    await assert.rejects(t.act("start", { ids, digest: preview.digest }), /项目原文已变化/);
    assert.deepEqual(t.calls, ["Reply OK"]);
  } finally { await t.close(); }
});

test("a single model overview spans batches, traces citations, survives edit, and appears before details", async () => {
  const t = await fixture(async text => {
    if (text === "Reply OK") return "OK";
    const rows = JSON.parse(text.split("\n").at(-1)!);
    return JSON.stringify([{ text: rows.length === 8 ? "用户自述是编辑" : "用户习惯先看结论", refs: [1] }]);
  }, text => {
    assert.match(text, /自述是编辑/);
    assert.match(text, /先看结论/);
    assert.doesNotMatch(text, /test-home|AGENTS.md|原始内容/);
    return JSON.stringify({ text: "你是一名编辑，习惯先看结论。", refs: [1, 2, 2] });
  });
  try {
    await writeFile(t.guidance, Array.from({ length: 9 }, (_, i) => "用中文回答原始内容" + i).join("\n\n"));
    await t.allow(); await t.connect();
    const ids = (await t.snippets()).map(f => f.id);
    const plan = await t.act("preview", { ids });
    assert("summaries" in plan && plan.summaries === 1 && plan.count === 2);
    await t.act("start", { ids, digest: plan.digest });
    const draft = await until(async () => t.portrait.status(), s => s.state !== "running");
    assert.equal(draft.state, "ready");
    const summary = draft.rows!.find(r => r.overview)!;
    assert.equal(summary.evidence.length, 2);
    assert.equal(draft.total, 3);
    assert.equal(t.calls.length, 4);
    assert(!(await t.discovery.memoryView()).facts.some(f => f.overview));
    const text = "我负责编辑，审稿时习惯先看结论。";
    const rows = [{ index: 0, text: "审稿细节" }, { index: summary.index, text }];
    await assert.rejects(t.act("save", { digest: "invalid", rows }));
    await t.act("save", { digest: draft.digest, rows });
    const top = (await t.discovery.memoryView()).facts[0]!;
    assert(top.overview && top.text === text && top.evidence.length === 2);
    const profile = await readFile(t.discovery.memory.profile, "utf8");
    assert(profile.includes(text) && profile.indexOf(text) < profile.indexOf("审稿细节"));
    await t.discovery.memory.manage(t.home, { action: "edit", id: top.id, text: "更正后的概括" });
    const edited = (await t.discovery.memoryView()).facts[0]!;
    assert(edited.overview && edited.text === "更正后的概括");
    await t.discovery.memory.manage(t.home, { action: "forget", id: edited.id });
    assert(!(await t.discovery.memoryView()).facts.some(f => f.overview));
  } finally { await t.close(); }
});
test("overview isolates domains, rejects invented references and resumes only the unfinished summary", async () => {
  let attempts = 0;
  const t = await fixture(async text => text === "Reply OK" ? "OK" : JSON.stringify([
    { text: text.includes("小猫") ? "家里有小猫" : "习惯中文", refs: [1] },
  ]), text => {
    assert.notEqual(text.includes("小猫"), text.includes("习惯中文"));
    return JSON.stringify({ text: text.includes("小猫") ? "你养了一只小猫。" : "你习惯中文。", refs: [++attempts === 2 ? 2 : 1] });
  });
  try {
    await t.allow(); await t.connect();
    const ids = (await t.snippets()).map(f => f.id);
    const plan = await t.act("preview", { ids });
    await t.act("start", { ids, digest: plan.digest });
    const failed = await until(async () => t.portrait.status(), s => s.state !== "running");
    assert.equal(failed.state, "failed");
    assert.equal(failed.completed, 3);
    assert(!failed.rows);
    await t.act("resume");
    const draft = await until(async () => t.portrait.status(), s => s.state !== "running");
    const summaries = draft.rows!.filter(r => r.overview);
    assert.equal(attempts, 3);
    assert.equal(t.calls.length, 6);
    assert.equal(summaries.length, 2);
    assert.equal(summaries.find(r => r.domain === "life")?.evidence[0]?.quote, "我的家庭有一只小猫。");
    await writeFile(t.guidance, "原文已变更。");
    await assert.rejects(t.act("save", { digest: draft.digest, rows: summaries.map(({ index, text }) => ({ index, text })) }));
    await t.act("discard");
    assert(!(await t.discovery.memoryView()).facts.some(f => f.overview));
  } finally { await t.close(); }
});

test("existing reviewed memories can be summarized directly without sending the original or duplicating details", async () => {
  const t = await fixture(async () => '[{"text":"中文沟通","refs":[1]}]', text => {
    if (text.includes("审稿")) {
      assert(!text.includes("请用中文回答。"));
      return JSON.stringify({ text: "审稿时你希望看到重点。", refs: [1] });
    }
    return JSON.stringify({ text: "你用中文沟通。", refs: [1] });
  });
  try {
    await t.allow(); await t.connect();
    const ids = await t.choose();
    const plan = await t.act("preview", { ids });
    await t.act("start", { ids, digest: plan.digest });
    const first = await until(async () => t.portrait.status(), s => s.state !== "running");
    await t.act("save", { digest: first.digest, rows: [{ index: 0, text: "审稿先看重点" }] });
    const detail = (await t.discovery.memoryView()).facts[0]!;
    await assert.rejects(t.act("preview", { ids: [detail.id, ...ids] }));
    const saved = [detail.id];
    const direct = await t.act("preview", { ids: saved });
    assert("snippets" in direct && direct.count === 0 && direct.summaries === 1);
    assert.equal(direct.snippets[0]?.text, "审稿先看重点");
    assert.equal(t.calls.length, 3);
    await t.act("start", { ids: saved, digest: direct.digest });
    const result = await until(async () => t.portrait.status(), s => s.state !== "running");
    assert.equal(t.calls.length, 4);
    assert.equal(result.rows?.length, 1);
    const summary = result.rows![0]!;
    assert(summary.overview);
    assert.equal(summary.evidence[0]?.quote, "请用中文回答。");
    await t.act("save", { digest: result.digest, rows: [{ index: 0, text: summary.text }] });
    const facts = (await t.discovery.memoryView()).facts.filter(f => f.origin === "organized");
    assert.equal(facts.length, 2);
    assert(facts[0]?.overview && facts[1]?.id === detail.id);
    await assert.rejects(t.act("preview", { ids: [facts[0].id] }));
    await t.discovery.memory.manage(t.home, { action: "forget", id: detail.id });
    assert(!(await t.discovery.memoryView()).facts.some(f => f.overview));
  } finally { await t.close(); }
});

test("understand connects once, reads all batches and projects, and saves the owner synthesis without review", async () => {
  const model = "local-test/scripted";
  const t = await fixture(async () => "OK", text => JSON.stringify({
    text: text.includes("综合各领域") ? "你是一名编辑，习惯先看结论。" : "你习惯先看结论。", refs: [1],
  }));
  try {
    await assert.rejects(t.act("understand", { model }));
    assert.equal(t.portrait.status().decision, "pending");
    await writeFile(t.guidance, Array.from({ length: 101 }, (_, i) => "用中文回答原始内容" + i).join("\n\n") + "\n\napi_key=DO_NOT_SEND\n");
    await t.connect();
    await assert.rejects(t.act("understand", { model: "wrong" }));
    assert.deepEqual(t.calls, ["Reply OK"]);
    await t.act("understand", { model });
    const wait = () => until(async () => t.portrait.status(), s => s.state !== "running");
    const ready = await wait();
    assert.equal(ready.state, "ready");
    assert.equal(ready.completed, ready.total);
    assert.equal(ready.processed, 102);
    const requests = t.calls.slice(1);
    assert(requests.length >= 5);
    assert(!requests.some(s => /test-home|AGENTS.md|DO_NOT_SEND/.test(s)));
    const rows = requests.flatMap(s => JSON.parse(s.split("\n").at(-1)!));
    for (let i = 0; i < 101; i++) assert.equal(rows.filter(r => r.text === "用中文回答原始内容" + i).length, 1);
    await t.act("ack");
    for (const name of ["alpha", "beta"]) {
      const root = join(t.home, name);
      await mkdir(root);
      await writeFile(join(root, "AGENTS.md"), "仅在该项目使用 " + name);
      await t.discovery.memory.refresh(await t.discovery.load(), root);
    }
    await t.act("understand", { model });
    assert.equal((await wait()).state, "ready");
    const view = await t.discovery.memoryView();
    assert.equal(view.understanding?.count, 104);
    assert.equal(view.understanding?.text, "你是一名编辑，习惯先看结论。");
    assert.equal(view.understanding?.sections.filter(s => s.project).length, 2);
    assert(!t.calls.some(s => s.includes("alpha") && s.includes("beta")));
    assert(!view.facts.some(f => f.text === view.understanding?.text));
    await t.discovery.memory.manage(t.home, { action: "forget", id: view.facts.find(f => f.text.includes("原始内容99"))!.id });
    assert.equal((await t.discovery.memoryView()).understanding, undefined);
  } finally { await t.close(); }
});

test("automatic synthesis pauses, rejects invalid references and resumes at the unfinished step", async () => {
  let invalid = true;
  const t = await fixture(async () => "OK", text => {
    if (invalid && text.includes("综合各领域")) {
      invalid = false;
      return JSON.stringify({ text: "无效", refs: [500] });
    }
    return JSON.stringify({ text: "你喜欢中文。", refs: [1] });
  });
  try {
    await t.connect();
    await t.act("understand", { model: "local-test/scripted" });
    await t.act("pause");
    assert.equal(t.portrait.status().state, "paused");
    await t.act("resume");
    await until(async () => t.portrait.status(), s => s.state === "failed");
    const count = t.calls.length;
    assert.equal((await t.discovery.memoryView()).understanding, undefined);
    await t.act("resume");
    await until(async () => t.portrait.status(), s => s.state === "ready");
    assert.equal(t.calls.length, count + 1);
    assert.equal((await t.discovery.memoryView()).understanding?.text, "你喜欢中文。");
  } finally { await t.close(); }
});

test("global files yield grounded project summaries, with same-name projects reduced across batches", async () => {
  const t = await fixture(async () => "OK", text => {
    const rows = JSON.parse(text.split("\n").at(-1)!);
    const projects = rows[0].text.includes("星河") ? [
      { name: "星河", text: "你关注图表清晰度。", refs: [1] },
      { name: "不存在", text: "没有证据。", refs: [1] },
    ] : undefined;
    return JSON.stringify({ text: text.includes("概括这个项目") ? "合并的项目理解" : "你喜欢简洁。", refs: [1], projects });
  });
  try {
    await writeFile(t.guidance, Array.from({ length: 65 }, (_, i) => "星河图表设计记录" + i).join("\n\n"));
    await t.connect();
    await t.act("understand", { model: "local-test/scripted" });
    const ready = await until(async () => t.portrait.status(), s => s.state !== "running");
    assert.equal(ready.state, "ready");
    const view = await t.discovery.memoryView();
    const projects = view.understanding!.sections.filter(s => s.project);
    assert.equal(projects.length, 1);
    assert.equal(projects[0]!.project, "星河");
    assert.equal(projects[0]!.text, "合并的项目理解");
  } finally { await t.close(); }
});

test("automatic analysis with no usable inputs makes no memory request", async () => {
  const t = await fixture(async () => "OK");
  try {
    await writeFile(t.guidance, "api_key=DO_NOT_SEND");
    await t.allow(); await t.connect();
    await t.act("understand", { model: "local-test/scripted" });
    const failed = await until(async () => t.portrait.status(), s => s.state !== "running");
    assert.equal(failed.state, "failed");
    assert.equal(failed.count, 0);
    assert.deepEqual(t.calls, ["Reply OK"]);
  } finally { await t.close(); }
});

const automatic = { model: "local-test/scripted" };
const waitForAnalysis = (portrait: Portrait) => until(async () => portrait.status(), s => s.state !== "running");
const notes = (n: number) => Array.from({ length: n }, (_, i) => "用中文回复第" + i + "条");

test("edits at final synthesis rebase only the affected batch, then survive restart and append", async () => {
  const rows = notes(113);
  let edited = false;
  const t = await fixture(async () => "OK", async text => {
    if (!edited && text.includes("综合各领域")) {
      edited = true;
      rows[1] = "用中文回复修改后内容";
      await writeFile(t.guidance, rows.join("\n\n"));
    }
    return JSON.stringify({ text: text.includes("修改后") ? "修改后" : "初始", refs: [1] });
  });
  try {
    await writeFile(t.guidance, rows.join("\n\n"));
    await t.allow(); await t.connect();
    await t.act("understand", automatic);
    const done = await waitForAnalysis(t.portrait);
    assert.equal(done.state, "ready");
    assert.equal(done.completed, done.total);
    assert.equal(done.reused, 65);
    assert.equal(done.processed, 113);
    assert.equal(t.calls.filter(p => p.includes("第48条")).length, 1);
    assert.equal(t.calls.filter(p => p.includes("第112条")).length, 1);
    assert.equal(t.calls.filter(p => p.includes("第2条")).length, 2);
    const view = await t.discovery.memoryView();
    assert.equal(view.understanding?.text, "修改后");
    assert.equal(view.understanding?.count, 113);
    const file = join(t.discovery.directory, "understanding-cache.json");
    await assertPrivate(file, 0o600);
    assert.doesNotMatch(await readFile(file, "utf8"), /第112条|test-home|local-dummy/);
    t.portrait.close();
    const next = new Portrait(t.config, t.f.models);
    await next.initialize();
    const count = t.calls.length;
    await next.action(t.discovery, { action: "understand", ...automatic });
    assert.equal((await waitForAnalysis(next)).state, "ready");
    assert.equal(t.calls.length, count);
    await next.action(t.discovery, { action: "ack" });
    await writeFile(t.guidance, ["用中文回复新增内容", ...rows].join("\n\n"));
    await next.action(t.discovery, { action: "understand", ...automatic });
    const updated = await waitForAnalysis(next);
    assert.equal(updated.state, "ready");
    assert.equal(updated.reused, 113);
    assert.equal(updated.processed, 114);
    assert(t.calls.slice(count).some(p => p.includes("新增内容")));
    assert(!t.calls.slice(count).some(p => p.includes("第48条")));
    next.close();
  } finally { await t.close(); }
});

test("forget during a request prevents later dispatch of revoked facts, including on resume", async () => {
  let forgot = false;
  const t = await fixture(async () => "OK", async text => {
    if (!forgot && text.includes("第0条")) {
      forgot = true;
      const fact = (await t.snippets()).find(f => f.text.includes("第55条"))!;
      await t.discovery.memory.manage(t.home, { action: "forget", id: fact.id });
    }
    return JSON.stringify({ text: "已确认", refs: [1] });
  });
  try {
    await writeFile(t.guidance, notes(102).join("\n\n"));
    await t.allow(); await t.connect();
    await t.act("understand", automatic);
    const ready = await waitForAnalysis(t.portrait);
    assert.equal(ready.state, "ready");
    assert.equal(ready.count, 101);
    assert.equal(t.calls.filter(p => p.includes("第0条")).length, 1);
    assert(!t.calls.some(p => p.includes("第55条")));
    assert.equal((await t.discovery.memoryView()).understanding?.count, 101);
  } finally { await t.close(); }
});

test("unfinished analysis resumes from a persisted checkpoint after daemon restart and deletion", async () => {
  let fail = true;
  const t = await fixture(async () => "OK", text => {
    if (fail && text.includes("第49条")) { fail = false; return "{}"; }
    return JSON.stringify({ text: "已确认", refs: [1] });
  });
  try {
    const rows = notes(103);
    await writeFile(t.guidance, rows.join("\n\n"));
    await t.allow(); await t.connect();
    await t.act("understand", automatic);
    assert.equal((await waitForAnalysis(t.portrait)).state, "failed");
    t.portrait.close();
    rows.splice(49, 1);
    await writeFile(t.guidance, rows.join("\n\n"));
    const next = new Portrait(t.config, t.f.models);
    await next.initialize();
    await next.action(t.discovery, { action: "understand", ...automatic });
    const ready = await waitForAnalysis(next);
    assert.equal(ready.state, "ready");
    assert.equal(ready.processed, 102);
    assert.equal(ready.reused, 48);
    assert.equal(t.calls.filter(p => p.includes("第0条")).length, 1);
    assert.equal(t.calls.filter(p => p.includes("第49条")).length, 1);
    next.close();
  } finally { await t.close(); }
});

test("a new fact between final scan and commit is included without replaying completed batches", async () => {
  const t = await fixture(async () => "OK");
  try {
    await t.allow(); await t.connect();
    const memory = t.discovery.memory, save = memory.saveUnderstanding.bind(memory);
    let once = true;
    memory.saveUnderstanding = async (...args) => {
      if (once) {
        once = false;
        await writeFile(t.guidance, "请用中文回答。\n\n我的家庭有一只小猫。\n\n用中文回答新增问题。");
        await memory.refresh(await t.discovery.load());
      }
      return save(...args);
    };
    await t.act("understand", automatic);
    const done = await waitForAnalysis(t.portrait);
    assert.equal(done.state, "ready");
    assert.equal(done.processed, 3);
    assert.equal(t.calls.filter(p => p.includes("我的家庭")).length, 1);
    assert.equal(t.calls.filter(p => p.includes("新增问题")).length, 1);
    assert.equal((await t.discovery.memoryView()).understanding?.count, 3);
  } finally { await t.close(); }
});

test("a continuously changing source pauses with a resumable checkpoint and bounded spending", async () => {
  let changing = true, changes = 0;
  const rows = notes(51);
  const t = await fixture(async () => "OK", async text => {
    if (changing && text.includes("综合各领域")) {
      rows[50] = "用中文回复变化" + ++changes;
      await writeFile(t.guidance, rows.join("\n\n"));
    }
    return JSON.stringify({ text: "概括" + changes, refs: [1] });
  });
  try {
    await writeFile(t.guidance, rows.join("\n\n"));
    await t.allow(); await t.connect();
    await t.act("understand", automatic);
    const paused = await waitForAnalysis(t.portrait);
    assert.equal(paused.state, "paused");
    assert.equal(changes, 4);
    assert.equal((await t.discovery.memoryView()).understanding, undefined);
    changing = false;
    await t.act("resume");
    const ready = await waitForAnalysis(t.portrait);
    assert.equal(ready.state, "ready");
    assert.equal(ready.reused, 48);
    assert.equal(t.calls.filter(p => p.includes("第0条")).length, 1);
  } finally { await t.close(); }
});
