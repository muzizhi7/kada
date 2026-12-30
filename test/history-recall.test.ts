import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveMemoryBus } from "../src/memory-bus.js";
import { MemoryWikiStore } from "../src/memory-wiki.js";
import { readHookContext } from "../src/memory-hook-context.js";
import { selection, writeConsent, type HistoryRange } from "../src/memory-consent.js";
import { dayOf, resolvePeriod } from "../ui/src/history-range.js";
import { splitSessionProgress } from "../src/session-progress.js";
import { hideNote } from "../src/history-notes.js";

const start = Date.UTC(2025, 0, 1);
const day = 86400000;
function msg(role: string, content: unknown, timestamp: number) {
  return JSON.stringify({ type: "response_item", timestamp, payload: { type: "message", role, content } });
}
async function setup(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "kada-recall-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const data = join(home, ".kada"), cwd = join(home, "alpha");
  const root = join(home, ".codex", "sessions"), log = join(root, "one.jsonl");
  await mkdir(root, { recursive: true });
  await mkdir(cwd);
  const bus = new LiveMemoryBus(data, new MemoryWikiStore(data));
  const grant = (historyRange?: HistoryRange, modelDestination?: string) => writeConsent(data, {
    decision: "allowed", selection: { guidance: false, memory: false, sessions: true, history: true, historyRange,
      modelSessions: !!modelDestination }, modelDestination,
  });
  const meta = JSON.stringify({ type: "session_meta", payload: { cwd, id: "main" } });
  const scan = () => bus.scanOnce(home);
  return { home, data, root, cwd, log, bus, grant, meta, scan };
}

test("calendar includes both dates, preserves a fixed future boundary and never slides", () => {
  const now = +new Date("2025-02-20T12:34:00");
  assert.equal(resolvePeriod("全部", "", "", true, now), undefined);
  for (const [period, from] of [["近 7 天", "2025-02-14"], ["近 30 天", "2025-01-22"], ["近 90 天", "2024-11-23"]] as const)
    assert.equal(dayOf(resolvePeriod(period, "", "", true, now)!.from), from);
  const range = resolvePeriod("自定义", "2025-02-01", "2025-02-05", true, now)!;
  assert.equal(dayOf(range.until!), "2025-02-06");
  assert.equal(range.resumeAt, now);
  assert.deepEqual(resolvePeriod("自定义", "2025-02-01", "2025-02-05", true, now + day, range), range);
  assert.throws(() => resolvePeriod("自定义", "2025-02-05", "2025-02-01", true, now));
  assert.throws(() => resolvePeriod("自定义", "", "2025-02-01", true, now));
  assert.equal(selection.safeParse({ guidance: false, memory: false, sessions: true, history: true,
    historyRange: { from: 1, until: 2, resumeAt: 1 } }).success, false);
});

test("scope change immediately hides stale capsules, local notes and search, independent of file modification time", async t => {
  const { log, grant, meta, scan, data, bus } = await setup(t);
  await writeFile(log, [meta, msg("user", "必须保持过期配置不变。", start - 1),
    msg("user", "要求必须采用分区存储。", start), msg("assistant", "已完成存储测试。", start + day - 1),
    msg("user", "这条请求不在选区", start + day), msg("user", "以后优先使用本机日志。", start + day * 2)].join("\n") + "\n");
  await utimes(log, new Date(), new Date());
  await grant();
  await scan();
  assert.equal((await bus.history.search("过期", 0)).total, 1);
  const range = { from: start, until: start + day };
  await grant(range);
  await assert.rejects(bus.history.search("", 0));
  const offline = await readHookContext(data);
  assert.equal(offline.capsules.capsules.length, 0);
  assert.equal(offline.wiki.atoms.length, 0);
  const narrowed = await scan();
  assert.equal(narrowed.capsules[0]?.lastOutcome, "已完成存储测试。");
  assert.equal((await bus.history.search("", 0)).total, 2);
  const loaded = await readHookContext(data);
  assert.equal(loaded.wiki.atoms.length, 1);
  await hideNote(data, loaded.wiki.atoms[0]!.id);
  assert.equal((await readHookContext(data)).wiki.atoms.length, 0);
  const index = await readFile(join(data, "local-context", "session-history.json"), "utf8");
  assert.doesNotMatch(index, /过期|不在选区|本机日志/);
  await grant({ ...range, resumeAt: start + day * 2 });
  const result = await scan();
  assert.equal(result.capsules[0]?.lastOutcome, undefined);
  assert.equal((await bus.history.search("", 0)).total, 3);
  await appendFile(log, msg("assistant", "新增回复已记录。", start + day * 3));
  await scan();
  assert.equal(bus.history.status.changed, 1);
  await scan();
  assert.equal(bus.history.status.changed, 0);
  assert.equal((await bus.history.search("", 0)).total, 4);
});

test("history preserves earlier evidence and late next steps, isolates workers, secrets and unassigned sessions", async t => {
  const { log, grant, meta, scan, home, cwd, root, data, bus } = await setup(t);
  const claude = join(home, ".claude", "projects", "x");
  await mkdir(claude, { recursive: true });
  await writeFile(join(claude, "anon.jsonl"), JSON.stringify({ timestamp: start, cwd: "/", message: {
    role: "user", content: [{ type: "text", text: "必须保持未归属的要求。" }, { type: "tool_result", text: "工具秘密" }],
  }}));
  await writeFile(log, [meta, msg("user", [{ type: "input_image", image_url: "x".repeat(2200000) },
    { type: "input_text", text: "必须使用离线模式。以后优先使用本机目录。" }], start),
    msg("user", "password=hidden-value", start + 1), msg("assistant", "后端采用 SQLite 存储。运行 npm test 验证结果。", start + 2),
    ...Array.from({ length: 25 }, (_, i) => msg("user", "检查任务" + i, start + 3 + i)),
    msg("assistant", "已核对。".repeat(100) + "下一步：检查部署脚本。", start + 50)].join("\n"));
  await writeFile(join(root, "worker.jsonl"), [JSON.stringify({ type: "session_meta",
    payload: { cwd, id: "child", session_id: "main", source: { subagent: {} } } }),
    meta, // a fork can replay its parent metadata
    msg("user", "禁止把子任务当偏好", start + 29), msg("assistant", "子任务验证结果", start + 30)].join("\n"));
  await grant();
  const { capsules } = await scan();
  assert.equal(capsules.length, 1);
  assert.equal(splitSessionProgress(capsules[0]!.lastOutcome!).nextStep, "检查部署脚本。");
  assert.equal(bus.history.status.linked, 1);
  assert.equal(bus.history.status.unassigned, 1);
  assert.equal(bus.history.status.requests, 27);
  assert.equal((await bus.history.search("", 0, { project: "unassigned" })).total, 1);
  assert.equal((await bus.history.search("子任务", 0)).rows[0]?.role, "worker");
  const match = (await bus.history.search("离线", 0)).rows[0]!;
  assert.equal((await bus.history.search("", 20, { session: match.session })).rows.length, 9);
  const context = await readHookContext(data);
  assert.deepEqual(context.wiki.atoms.map(a => a.kind).sort(), ["architecture", "decision", "preference", "runbook"]);
  assert.doesNotMatch(JSON.stringify(context), /未归属的要求|hidden-value|工具秘密|把子任务/);
  assert.doesNotMatch(await readFile(join(data, "local-context", "session-history.json"), "utf8"), /xxxxxx|hidden-value|工具秘密/);
  await assert.rejects(bus.history.previewDepth());
});

test("local notes preserve scope requirements without turning questions or examples into decisions", async t => {
  const { log, grant, meta, scan, data } = await setup(t);
  await writeFile(log, [meta,
    msg("user", "另一个版本怎么办呢？桌面端也要开发，别只做移动端。", start),
    msg("user", "是不是也要支持平板端。是否需要保留旧的界面。比如另一种格式需要兼容。", start + 1),
    msg("user", "导出文件需要兼容旧版本。", start + 2),
    msg("assistant", "服务也要支持另一种协议。", start + 3),
    msg("user", "不要用临时文件了，能不能试试其他存储方式？", start + 4),
  ].join("\n"));
  await grant();
  await scan();
  const { wiki } = await readHookContext(data);
  assert.deepEqual(wiki.atoms.map(a => a.content), ["不要用临时文件了", "导出文件需要兼容旧版本。", "桌面端也要开发，别只做移动端。"]);
});

test("explicit model preview binds evidence and destination, rejects unsupported claims and reuses completed batches", async t => {
  const { log, grant, meta, scan, bus, data } = await setup(t);
  await writeFile(log, [meta, msg("user", "请在部署之前做一次回滚演练。", start),
    msg("assistant", "系统已经支持一键回滚。", start + 1)].join("\n"));
  await grant(undefined, "model-a");
  await scan();
  const plan = await bus.history.previewDepth();
  assert.equal(plan.excerpts, 2);
  const proposed = (ref: number, quote: string) => ({ ref, quote, kind: "decision", title: "回滚演练", content: "部署之前需要做回滚演练。" });
  await assert.rejects(bus.runDepth(plan.token, async () => JSON.stringify([proposed(0, "对话里面并没有这条证据")])));
  await assert.rejects(bus.runDepth(plan.token, async () => JSON.stringify([proposed(1, "系统已经支持一键回滚")])));
  const complete = async () => JSON.stringify([proposed(0, "部署之前做一次回滚演练")]);
  const out = await bus.runDepth(plan.token, complete);
  assert.equal(out.notes, 1);
  assert.equal((await bus.history.previewDepth()).total, 0);
  assert.equal((await readHookContext(data)).wiki.atoms.length, 1);
  await grant(undefined, "model-b");
  await scan();
  await assert.rejects(bus.runDepth(plan.token, complete));
  assert.equal((await bus.history.previewDepth()).total, 1);
  const another = await bus.history.previewDepth();
  await assert.rejects(bus.runDepth(another.token, async () => {
    await grant();
    return complete();
  }));
});
