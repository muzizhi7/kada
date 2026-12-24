import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { LocalRuntime } from "../src/runtime.js";
import { Workspace } from "../src/workspace.js";
import { ChatSession, type ChatEvent } from "../src/chat.js";
import { scriptedFixture, until } from "./helpers.js";

function continuation(tool: string, args: Record<string, unknown>, count: { value: number }) {
  const delay = typeof args.until === "number" ? args.until - Date.now() : undefined;
  return () => {
    count.value++;
    return fauxAssistantMessage(fauxToolCall(count.value === 1 ? tool : "task_submit", count.value === 1 ? { ...args, ...(delay !== undefined ? { until: Date.now() + delay } : {}) } : { summary: "Verified continuation", artifacts: [] }), { stopReason: "toolUse" });
  };
}

test("a Pi durable wait resumes one goal with unchanged cumulative budgets", async () => {
  const calls = { value: 0 };
  const f = await scriptedFixture(continuation("task_wait", { until: Date.now() + 900, reason: "Wait for the authorized time" }, calls));
  try {
    const task = await f.runtime.create("Wait then finish", f.workspace);
    const waiting = await until(() => f.runtime.status(task.id), s => s.status === "waiting_trigger");
    assert(waiting.goal?.wait?.remainingMs! > 0);
    const done = await until(() => f.runtime.status(task.id), s => s.status === "completed");
    assert.equal(calls.value, 2);
    assert.equal(done.id, task.id);
    assert.equal(done.goal?.costLimit, waiting.goal?.costLimit);
    assert.equal(done.goal?.tokenLimit, waiting.goal?.tokenLimit);
    assert.equal(done.goal?.events.filter(e => e.type === "wait_fired").length, 1);
    assert.equal((await f.runtime.list()).length, 1);
  } finally { await f.close(); }
});

test("waiting survives closing and reopening the original Pi storage", async () => {
  const calls = { value: 0 };
  const f = await scriptedFixture(continuation("task_wait", { until: Date.now() + 1000, reason: "Resume after restart" }, calls));
  let reopened: LocalRuntime | undefined;
  try {
    const task = await f.runtime.create("Persist wait", f.workspace);
    await until(() => f.runtime.status(task.id), s => s.status === "waiting_trigger");
    await f.runtime.close();
    await setTimeout(1100);
    reopened = new LocalRuntime(f.settings, { models: f.models });
    await reopened.recover();
    const done = await until(() => reopened!.status(task.id), s => s.status === "completed");
    assert.equal(calls.value, 2);
    assert.equal(done.goal?.events.filter(e => e.type === "wait_fired").length, 1);
  } finally { await reopened?.close(); await f.close(); }
});

test("file conditions stay model-free until a bounded workspace file changes", async () => {
  const calls = { value: 0 };
  const f = await scriptedFixture(continuation("task_wait", { until: Date.now() + 5000, path: "signal.txt", reason: "Await new input" }, calls), {}, () => [], { waitPollMs: 40 });
  try {
    await writeFile(join(f.workspace, "signal.txt"), "old");
    const task = await f.runtime.create("Wait for signal", f.workspace);
    await until(() => f.runtime.status(task.id), s => s.status === "waiting_trigger");
    await setTimeout(180);
    assert.equal(calls.value, 1);
    await writeFile(join(f.workspace, "signal.txt"), "new");
    const done = await until(() => f.runtime.status(task.id), s => s.status === "completed");
    assert.equal(calls.value, 2);
    assert.match(done.goal!.events.find(e => e.type === "wait_fired")!.detail, /file_changed/);
  } finally { await f.close(); }
});

test("an unchanged file times out without making another model request", async () => {
  const calls = { value: 0 };
  const f = await scriptedFixture(continuation("task_wait", { until: Date.now() + 700, path: "missing.txt", reason: "Await delivery" }, calls), {}, () => [], { waitPollMs: 30 });
  try {
    const task = await f.runtime.create("Wait with expiry", f.workspace);
    const ended = await until(() => f.runtime.status(task.id), s => s.status === "blocked");
    assert.equal(calls.value, 1);
    assert(ended.goal?.events.some(e => e.type === "wait_timed_out"));
  } finally { await f.close(); }
});

test("a transient file snapshot race is retried within the persisted wait", async () => {
  const calls = { value: 0 };
  const f = await scriptedFixture(continuation("task_wait", { until: Date.now() + 5000, path: "glitch.txt", reason: "Await stable input" }, calls), {}, () => [], { waitPollMs: 40 });
  const original = Workspace.prototype.inspect;
  let reads = 0;
  Workspace.prototype.inspect = async function(input, cwd, budget) {
    if (input === "glitch.txt" && ++reads === 2) throw new Error("File changed while checking");
    return original.call(this, input, cwd, budget);
  };
  try {
    await writeFile(join(f.workspace, "glitch.txt"), "old");
    const task = await f.runtime.create("Wait through a transient snapshot race", f.workspace);
    await until(() => f.runtime.status(task.id), s => s.status === "waiting_trigger");
    await writeFile(join(f.workspace, "glitch.txt"), "new");
    await until(() => f.runtime.status(task.id), s => s.status === "completed");
    assert(reads >= 3);
    assert.equal(calls.value, 2);
  } finally { Workspace.prototype.inspect = original; await f.close(); }
});

test("a paused wait stays paused after its deadline and resumes without refilling", async () => {
  const calls = { value: 0 };
  const f = await scriptedFixture(continuation("task_wait", { until: Date.now() + 750, reason: "Delayed work" }, calls));
  try {
    const task = await f.runtime.create("Pause waiting goal", f.workspace);
    const before = await until(() => f.runtime.status(task.id), s => s.status === "waiting_trigger");
    await f.runtime.pause(task.id);
    await setTimeout(850);
    assert.equal((await f.runtime.status(task.id)).status, "paused");
    assert.equal(calls.value, 1);
    await f.runtime.resume(task.id);
    const done = await until(() => f.runtime.status(task.id), s => s.status === "completed");
    assert.equal(done.goal?.costLimit, before.goal?.costLimit);
  } finally { await f.close(); }
});

test("approval decisions bind to the displayed proposal and feed rejection reasons back", async () => {
  const calls = { value: 0 };
  const f = await scriptedFixture(continuation("task_approval", { proposal: "Upload the selected report", reason: "External publication requires a decision" }, calls));
  try {
    const task = await f.runtime.create("Prepare report and ask before upload", f.workspace);
    const pending = await until(() => f.runtime.status(task.id), s => s.status === "awaiting_approval");
    assert.equal(calls.value, 1);
    const id = pending.goal!.approval!.id;
    await assert.rejects(f.runtime.followUp(task.id, "Go ahead"), /approval/i);
    await assert.rejects(f.runtime.decideApproval(task.id, "wrong", false, "Keep it local"), /proposal|approval/i);
    assert.equal(calls.value, 1);
    await f.runtime.decideApproval(task.id, id, false, "Keep it local");
    const done = await until(() => f.runtime.status(task.id), s => s.status === "completed");
    assert.equal(done.goal?.approval?.decision, "rejected");
    assert.equal(done.goal?.approval?.decisionReason, "Keep it local");
    assert(done.messages.some(m => m.role === "user" && JSON.stringify(m.content).includes("Keep it local")));
    await f.runtime.decideApproval(task.id, id, false, "Keep it local");
    assert.equal(calls.value, 2);
    await assert.rejects(f.runtime.decideApproval(task.id, id, true, "Changed my mind"), /already|decided/i);
  } finally { await f.close(); }
});

test("new user instructions interrupt a wait without leaving an idle timer blocking delivery", async () => {
  const calls = { value: 0 };
  const f = await scriptedFixture(continuation("task_wait", { until: Date.now() + 60000, reason: "Wait for input" }, calls));
  try {
    const task = await f.runtime.create("Wait unless I reply", f.workspace);
    await until(() => f.runtime.status(task.id), s => s.status === "waiting_trigger");
    await f.runtime.followUp(task.id, "The input is ready. Continue now.", "ready-once");
    const done = await until(() => f.runtime.status(task.id), s => s.status === "completed");
    assert.equal(done.goal?.wait?.status, "interrupted");
    assert.equal(calls.value, 2);
    assert.equal(done.goal?.events.filter(e => e.type === "wait_interrupted").length, 1);
  } finally { await f.close(); }
});

test("cancelled waits never wake or create a replacement goal", async () => {
  const calls = { value: 0 };
  const f = await scriptedFixture(continuation("task_wait", { until: Date.now() + 700, reason: "Will be cancelled" }, calls));
  try {
    const task = await f.runtime.create("Cancel a wait", f.workspace);
    await until(() => f.runtime.status(task.id), s => s.status === "waiting_trigger");
    await f.runtime.cancel(task.id);
    await setTimeout(800);
    await f.runtime.recover();
    assert.equal((await f.runtime.status(task.id)).status, "cancelled");
    assert.equal(calls.value, 1);
  } finally { await f.close(); }
});

test("terminal approval acts only on a proposal already displayed to the owner", async () => {
  const calls = { value: 0 }, events: ChatEvent[] = [];
  const f = await scriptedFixture(continuation("task_approval", { proposal: "Send the draft externally", reason: "Publication needs a decision" }, calls));
  try {
    const task = await f.runtime.create("Prepare and confirm before sending", f.workspace);
    await until(() => f.runtime.status(task.id), s => s.status === "awaiting_approval");
    const chat = new ChatSession({ healthy: async () => true, request: async (path, _method, input: any) => {
      if (path.endsWith("/approval")) { await f.runtime.decideApproval(task.id, input.approvalId, input.approved, input.reason); return { ok: true } as any; }
      return await f.runtime.status(task.id) as any;
    } }, e => events.push(e));
    chat.taskId = task.id;
    await assert.rejects(chat.handle("/approve"), /查看|展示|proposal/i);
    await chat.attach(task.id);
    assert(events.some(e => e.text.includes("Send the draft externally")));
    await chat.handle("/reject 保留在本机");
    const done = await until(() => f.runtime.status(task.id), s => s.status === "completed");
    assert.equal(done.goal?.approval?.decisionReason, "保留在本机");
  } finally { await f.close(); }
});
