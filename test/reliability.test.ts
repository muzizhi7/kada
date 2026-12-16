import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { JsonObject } from "@earendil-works/pi-durable";
import { LocalRuntime } from "../src/runtime.js";
import { serve } from "../src/server.js";
import { hasTool, scriptedFixture, until } from "./helpers.js";

const call = (name: string, args: JsonObject) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });

for (const [name, deliverables, artifacts, expected] of [
  ["missing file", ["report.csv"], [], false],
  ["partial delivery", ["ready.csv", "report.csv"], ["ready.csv"], false],
  ["directory posing as a file", ["folder.csv"], [], false],
  ["empty file", ["ready.csv"], [], true],
  ["empty directory", [{ kind: "directory", path: "folder.csv" }], [], true],
  ["file posing as directory", [{ kind: "directory", path: "ready.csv" }], [], false],
  ["missing directory", ["missing/"], [], false],
  ["extensionless file", [{ kind: "file", path: "My Report" }], [], false],
  ["explicit text", [{ kind: "text", description: "report.csv" }], [], true],
  ["text only", ["对话中的总结"], [], true],
] as const) test("confirmed inspect criterion checks " + name, async () => {
  const f = await scriptedFixture(c => hasTool(c, "task_prepare")
    ? call("task_prepare", { outcome: "交付结果", deliverables: [...deliverables], inputs: [], scope: ["工作区"],
      assumptions: [], questions: [], criteria: [{ text: "交付完整", method: "inspect" }], checks: [] })
    : call("task_submit", { summary: "已交付", artifacts: [...artifacts], criteria: [{ id: 1, status: "passed", evidence: "已检查" }] }),
  { maxReworks: 0 });
  try {
    await writeFile(join(f.workspace, "ready.csv"), "");
    await mkdir(join(f.workspace, "folder.csv"));
    const { id } = await f.runtime.create("交付结果", f.workspace, [], { prepare: true });
    const read = () => f.runtime.status(id);
    const ready = await until(read, s => s.status === "awaiting_confirmation");
    await f.runtime.confirm(id, ready.goal!.brief!.revision, ready.briefDigest!);
    const done = await until(read, s => ["completed", "failed", "needs_attention"].includes(s.status));
    assert.equal(done.status, expected ? "completed" : "needs_attention");
    assert.equal(done.goal?.mechanical?.passed, expected);
    if (name === "empty file") {
      assert.equal(done.goal?.mechanical?.files[0]?.bytes, 0);
      assert.deepEqual(done.goal?.candidate?.artifacts, ["ready.csv"]);
    }
    if (name === "empty directory") assert.equal(done.goal?.mechanical?.directories?.[0]?.entries, 0);
  } finally { await f.close(); }
});

test("bad task records cannot block recovery, listing or server startup", async t => {
  const warnings = t.mock.method(console, "warn", () => {});
  const f = await scriptedFixture(() => fauxAssistantMessage("hello"));
  try {
    const meta = await f.runtime.create("hello", f.workspace, [], { chat: true });
    await until(() => f.runtime.status(meta.id), s => s.status === "answered");
    await f.runtime.close();
    const tasks = join(f.directory, "tasks");
    const invalid = [];
    for (const content of [undefined, "{", "{}", JSON.stringify(meta)]) {
      const dir = join(tasks, randomUUID());
      await mkdir(dir);
      const path = join(dir, "task.json");
      if (content !== undefined) await writeFile(path, content);
      invalid.push({ path, content });
    }
    const other = randomUUID();
    await mkdir(join(tasks, other));
    await writeFile(join(tasks, other, "task.json"), JSON.stringify({ ...meta, id: other, workspace: join(tasks, meta.id, "task.json") }));
    const damaged = randomUUID(), dir = join(tasks, damaged);
    await mkdir(dir);
    await writeFile(join(dir, "task.json"), JSON.stringify({ ...meta, id: damaged }));
    await writeFile(join(dir, "session.sqlite"), "not a database");
    const r = new LocalRuntime(f.settings, { models: f.models });
    try {
      await r.recover();
      assert.deepEqual((await r.list()).map(t => t.id), [meta.id]);
      await r.followUp(meta.id, "继续");
      await until(() => r.status(meta.id), s => s.status === "answered");
    } finally { await r.close(); }
    const server = await serve({ ...f.settings, port: 0 }, { models: f.models });
    await server.close();
    assert.equal(await readFile(join(dir, "session.sqlite"), "utf8"), "not a database");
    assert.ok(warnings.mock.calls.some(call => String(call.arguments[0]).includes(damaged)));
    for (const { path, content } of invalid) {
      if (content === undefined) await assert.rejects(readFile(path), { code: "ENOENT" });
      else assert.equal(await readFile(path, "utf8"), content);
    }
  } finally { await f.close(); }
});

test("failure to access the task root is still a global error", async () => {
  const f = await scriptedFixture(() => fauxAssistantMessage("hello"));
  try {
    await writeFile(join(f.directory, "tasks"), "unavailable");
    await assert.rejects(f.runtime.recover());
    await assert.rejects(f.runtime.list());
  } finally { await f.close(); }
});

test("idle Pi sessions are released after chat, recovery and history reads, and reopen on follow-up", async () => {
  let replies = 0;
  const f = await scriptedFixture(() => fauxAssistantMessage(String(++replies)));
  const r = new LocalRuntime(f.settings, { models: f.models });
  try {
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const { id } = await f.runtime.create("hello", f.workspace, [], { chat: true });
      await until(() => f.runtime.status(id), s => s.status === "answered");
      ids.push(id);
    }
    await until(async () => f.runtime["active"].size, n => n === 0, 3000);
    await f.runtime.close();
    await r.recover();
    assert.equal(r["active"].size, 0);
    const [tasks] = await Promise.all([r.list(), ...ids.map(id => r.status(id))]);
    assert.equal(tasks.length, ids.length);
    assert.equal(r["active"].size, 0);
    await r.followUp(ids[0]!, "继续", "again");
    await until(() => r.status(ids[0]!), s => s.status === "answered");
    await r.followUp(ids[0]!, "继续", "again");
    assert.equal(replies, ids.length + 1);
  } finally { await r.close(); await f.close(); }
});

test("a saved brief still triggers repair for missing files after reopening", async () => {
  const f = await scriptedFixture(c => {
    if (hasTool(c, "task_prepare")) return call("task_prepare", {
      outcome: "交付报告", deliverables: [{ kind: "file", path: "report.csv" }], inputs: [], scope: ["工作区"],
      assumptions: [], questions: [], criteria: [{ text: "报告已生成", method: "inspect" }],
    });
    const retry = c.messages.some(m => m.role === "user" && String(m.content).includes("SUPERVISOR_REWORK"));
    if (retry && !c.messages.some(m => m.role === "toolResult" && m.toolName === "write")) {
      return call("write", { path: "report.csv", content: "result\n42\n" });
    }
    return call("task_submit", { summary: "已完成", artifacts: [], criteria: [{ id: 1, status: "passed", evidence: "已检查" }] });
  }, { maxReworks: 1 });
  const r = new LocalRuntime(f.settings, { models: f.models });
  try {
    const { id } = await f.runtime.create("交付报告", f.workspace, [], { prepare: true });
    const ready = await until(() => f.runtime.status(id), s => s.status === "awaiting_confirmation");
    await f.runtime.close();
    await r.recover();
    await r.confirm(id, ready.goal!.brief!.revision, ready.briefDigest!);
    const done = await until(() => r.status(id), s => ["completed", "needs_attention", "failed"].includes(s.status));
    assert.equal(done.status, "completed");
    assert.equal(done.goal?.reworks, 1);
    assert.deepEqual(done.goal?.candidate?.artifacts, ["report.csv"]);
    assert.equal(await readFile(join(f.workspace, "report.csv"), "utf8"), "result\n42\n");
    await until(async () => r["active"].size, n => n === 0, 3000);
  } finally { await r.close(); await f.close(); }
});

test("background supervision releases an answered chat even without a status poll", async () => {
  const f = await scriptedFixture(() => fauxAssistantMessage("hello"));
  try {
    const { id } = await f.runtime.create("hello", f.workspace, [], { chat: true });
    await until(async () => f.runtime["active"].size, n => n === 0, 3000);
    assert.equal((await f.runtime.status(id)).status, "answered");
    assert.equal(f.runtime["active"].size, 0);
  } finally { await f.close(); }
});
