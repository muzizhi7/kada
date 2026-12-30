import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { previewHistory } from "../src/history-import.js";
import { LiveMemoryBus } from "../src/memory-bus.js";
import { writeConsent } from "../src/memory-consent.js";
import { MemoryWikiStore } from "../src/memory-wiki.js";
import { readHookContext } from "../src/memory-hook-context.js";

test("background import starts immediately and follows saved turns without an open window or a polling tick", async t => {
  const home = await mkdtemp(join(tmpdir(), "kada-follow-"));
  const data = join(home, ".kada");
  const bus = new LiveMemoryBus(data, new MemoryWikiStore(data));
  t.after(async () => {
    bus.stop();
    await rm(home, { recursive: true, force: true });
  });
  const dir = join(home, ".codex", "sessions", "2026", "01", "20");
  const file = join(dir, "rollout.jsonl");
  const turn = (role: string, content: string) =>
    JSON.stringify({ type: "response_item", payload: { type: "message", role, content } }) + "\n";
  await mkdir(dir, { recursive: true });
  await writeFile(file, JSON.stringify({ type: "session_meta", payload: { cwd: home, id: "follow" } }) + "\n" +
    turn("user", "帮我检查项目页面的测试进度。"));
  await writeConsent(data, { decision: "allowed", selection: { guidance: false, memory: false, sessions: true, history: true } });
  const waitForMessages = async (count: number) => {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      if (bus.history.status.phase === "ready" && bus.history.status.messages === count) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(`Expected ${count} messages, got ${bus.history.status.messages} in phase ${bus.history.status.phase}`);
  };
  bus.start(async () => home, 60_000);
  await waitForMessages(1);
  await appendFile(file, turn("assistant", "项目测试已通过。下一步更新使用文档。"));
  await waitForMessages(2);
  bus.stop();
  assert.equal(bus.watching, false);
});

test("history requires explicit consent, imports archived and older projects, and reuses unchanged summaries across restarts", async t => {
  const home = await mkdtemp(join(tmpdir(), "kada-history-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const data = join(home, ".kada");
  const bus = () => new LiveMemoryBus(data, new MemoryWikiStore(data));
  const live = bus();
  const root = join(home, ".codex", "sessions");
  const archive = join(home, ".codex", "archived_sessions");
  const index = join(data, "local-context", "session-history.json");
  const msg = (role: string, content: string) => JSON.stringify({ type: "response_item", payload: { type: "message", role, content } });
  const put = async (i: number, folder = root) => {
    const path = join(folder, i + ".jsonl");
    const cwd = join(home, "project-" + (i % 38));
    await mkdir(cwd, { recursive: true });
    await writeFile(path, [JSON.stringify({ type: "session_meta", payload: { cwd, id: "id-" + i } }),
      msg("user", "检查第 " + i + " 个项目的进度"), msg("assistant", "已确认项目 " + i + " 可以运行。下一步检查部署配置。")].join("\n") + "\n");
    await utimes(path, 1000000000 + i, 1000000000 + i);
    return path;
  };
  await mkdir(root, { recursive: true });
  await mkdir(archive, { recursive: true });
  for (let i = 0; i < 42; i++) await put(i);
  await put(0, archive);
  const archived = await put(42, archive);
  await writeFile(join(root, "invalid.jsonl"), "{");
  const grant = (sessions: boolean, history = false) => writeConsent(data, {
    decision: "allowed", selection: { guidance: false, memory: false, sessions, history },
  });
  assert.equal((await previewHistory(home)).total, 45);
  await assert.rejects(live.history.update(home));
  await grant(true);
  assert.equal((await live.scanOnce(home)).capsules.length, 0);
  await assert.rejects(readFile(index));
  await grant(true, true);
  const [a, b] = await Promise.all([live.scanOnce(home), live.scanOnce(home)]);
  assert.equal(a.capsules.length, 38);
  assert.deepEqual(a, b);
  assert.equal(live.history.status.imported, 43);
  assert.equal(live.history.status.skipped, 2);
  assert.equal((await live.history.timeline(a.capsules[0]!.id, 0)).total, 2);
  const first = await readFile(index, "utf8");
  const again = bus();
  await again.scanOnce(home);
  assert.equal(again.history.status.added, 0);
  assert.equal(again.history.status.changed, 0);
  assert.equal(await readFile(index, "utf8"), first);
  await put(43);
  await appendFile(archived, msg("assistant", "已完成部署验证。下一步补充发布说明。"));
  await rm(join(root, "2.jsonl"));
  const next = await again.scanOnce(home);
  assert.equal(again.history.status.added, 1);
  assert.equal(again.history.status.changed, 1);
  assert.equal(again.history.status.removed, 1);
  assert.equal((await again.history.timeline(next.capsules[0]!.id, 0)).rows[0]?.nextStep, "补充发布说明。");
  await grant(false);
  await assert.rejects(again.history.timeline(next.capsules[0]!.id, 0));
  assert.equal((await again.capsules.read()).capsules.length, 0);
  await assert.rejects(again.scanOnce(home));
  await grant(true);
  assert.equal((await readHookContext(data)).capsules.capsules.length, 0);
});

test("full import checks the middle of long logs for project changes and skips ambiguous progress", async t => {
  const home = await mkdtemp(join(tmpdir(), "kada-long-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = join(home, ".codex", "sessions");
  const data = join(home, ".kada");
  await mkdir(root, { recursive: true });
  await writeConsent(data, { decision: "allowed", selection: { guidance: false, memory: false, sessions: true, history: true } });
  const live = new LiveMemoryBus(data, new MemoryWikiStore(data));
  const log = (project: string) => [
    JSON.stringify({ type: "session_meta", payload: { cwd: join(home, "alpha") } }),
    "x".repeat(60000),
    JSON.stringify({ type: "turn_context", payload: { cwd: join(home, project) } }),
    JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: "请检查今天的测试报告" } }),
    "x".repeat(400000),
    JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: "已完成测试报告。" } }),
  ].join("\n");
  await writeFile(join(root, "one.jsonl"), log("alpha"));
  await writeFile(join(root, "two.jsonl"), log("beta"));
  await live.scanOnce(home);
  assert.equal(live.history.status.imported, 1);
  assert.equal(live.history.status.skipped, 1);
});
