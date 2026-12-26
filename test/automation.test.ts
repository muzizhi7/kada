import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { LocalRuntime } from "../src/runtime.js";
import { scriptedFixture, until } from "./helpers.js";

function reminder(at = Date.now() + 500) {
  return { key: "daily-note", kind: "reminder", objective: "Review today's work", at, intervalMs: 120, maxOccurrences: 2, maxRunsPerDay: 10, runTimeoutMs: 5000, missed: "latest" };
}

test("Pi schedules simple reminders without a configured model or a model request", async () => {
  let requests = 0;
  const f = await scriptedFixture(() => { requests++; return fauxAssistantMessage("Unexpected"); }, {}, () => [], { automationMinIntervalMs: 20 });
  const runtime = new LocalRuntime({ ...f.settings, model: undefined }, { models: f.models, automationMinIntervalMs: 20 });
  try {
    // This case verifies two delivered occurrences. Leave enough time for loaded Windows CI
    // so the deliberate missed-run coalescing policy is exercised only by its own tests.
    const task = await runtime.createAutomation({ ...reminder(Date.now() + 1000), intervalMs: 1500 }, f.workspace);
    const done = await until(() => runtime.status(task.id), s => s.automation?.finished === true);
    assert.equal(requests, 0);
    assert.equal(done.automation?.history.filter(h => h.status === "reminded").length, 2);
    assert.equal(new Set(done.automation?.history.map(h => h.key)).size, 2);
    assert.equal(done.budget.estimatedCostUsd, 0);
  } finally { await runtime.close(); await f.close(); }
});

test("the owner key deduplicates identical automation creation and rejects changed authorization", async () => {
  const f = await scriptedFixture(() => fauxAssistantMessage("Unexpected"), {}, () => [], { automationMinIntervalMs: 20 });
  try {
    const spec = reminder(Date.now() + 10000);
    const a = await f.runtime.createAutomation(spec, f.workspace);
    assert.equal((await f.runtime.createAutomation(spec, f.workspace)).id, a.id);
    await assert.rejects(f.runtime.createAutomation({ ...spec, objective: "Different action" }, f.workspace), /key|authorization|changed/i);
    assert.equal((await f.runtime.list()).length, 1);
  } finally { await f.close(); }
});

test("overlapping occurrences are recorded and cannot start another generation", async () => {
  let requests = 0;
  // Hold the first response until the scheduler has processed subsequent ticks.
  // A fixed model delay raced both the first tick and its deadline on loaded CI.
  const response = Promise.withResolvers<void>();
  const f = await scriptedFixture(async () => {
    requests++;
    await response.promise;
    return fauxAssistantMessage(fauxToolCall("task_submit", { summary: "Finished this occurrence", artifacts: [] }), { stopReason: "toolUse" });
  }, {}, () => [], { automationMinIntervalMs: 20 });
  try {
    const task = await f.runtime.createAutomation({ ...reminder(Date.now() + 1000), kind: "goal",
      maxOccurrences: 4, intervalMs: 600, runTimeoutMs: 15000 }, f.workspace);
    await until(() => f.runtime.status(task.id), s => s.automation?.finished === true);
    response.resolve();
    const done = await until(() => f.runtime.status(task.id), s => s.status === "completed");
    assert.equal(requests, 1);
    assert(done.automation?.history.some(h => h.status === "skipped_overlap"));
    assert.equal(done.automation?.history.filter(h => h.status === "completed").length, 1);
  } finally { response.resolve(); await f.close(); }
});

test("each recurring goal uses a fresh Pi context and retains the cumulative budget", async () => {
  const userCounts: number[] = [];
  const f = await scriptedFixture(c => {
    userCounts.push(c.messages.filter(m => m.role === "user").length);
    return fauxAssistantMessage(fauxToolCall("task_submit", { summary: "Occurrence completed", artifacts: [] }), { stopReason: "toolUse" });
  }, {}, () => [], { automationMinIntervalMs: 20 });
  try {
    const task = await f.runtime.createAutomation({ ...reminder(), kind: "goal", intervalMs: 800 }, f.workspace);
    const done = await until(() => f.runtime.status(task.id), s => s.status === "completed" && s.automation?.finished === true);
    assert.deepEqual(userCounts, [1, 1]);
    assert.equal(done.goal?.costLimit, f.settings.maxEstimatedCostUsd ?? 1);
    assert.equal(done.automation?.history.filter(h => h.status === "completed").length, 2);
  } finally { await f.close(); }
});

test("restart coalesces missed occurrences and a UTC daily limit remains enforced", async () => {
  const f = await scriptedFixture(() => fauxAssistantMessage("Unexpected"), {}, () => [], { automationMinIntervalMs: 20 });
  let reopened: LocalRuntime | undefined;
  try {
    const task = await f.runtime.createAutomation({ ...reminder(Date.now() + 500), maxOccurrences: 20, maxRunsPerDay: 1 }, f.workspace);
    await f.runtime.close();
    await setTimeout(1100);
    reopened = new LocalRuntime(f.settings, { models: f.models, automationMinIntervalMs: 20 });
    await reopened.recover();
    const done = await until(() => reopened!.status(task.id), s => s.automation?.finished === true);
    assert.equal(done.automation?.history.filter(h => h.status === "reminded").length, 1);
    assert(done.automation?.history.some(h => h.status === "skipped_missed"));
    assert(done.automation?.history.some(h => h.status === "skipped_daily_limit"));
  } finally { await reopened?.close(); await f.close(); }
});

test("paused and cancelled automations do not emit reminders", async () => {
  const f = await scriptedFixture(() => fauxAssistantMessage("Unexpected"), {}, () => [], { automationMinIntervalMs: 20 });
  try {
    const at = Date.now() + 5000;
    const task = await f.runtime.createAutomation(reminder(at), f.workspace);
    await f.runtime.pause(task.id);
    await setTimeout(Math.max(0, at + 300 - Date.now()));
    assert.equal((await f.runtime.status(task.id)).automation?.history.length, 0);
    await f.runtime.cancel(task.id);
    await f.runtime.recover();
    assert.equal((await f.runtime.status(task.id)).status, "cancelled");
  } finally { await f.close(); }
});

test("unchanged file rules skip model work and a later change fires only once", async () => {
  let requests = 0;
  const f = await scriptedFixture(() => {
    requests++;
    return fauxAssistantMessage(fauxToolCall("task_submit", { summary: "Changed file processed", artifacts: [] }), { stopReason: "toolUse" });
  }, {}, () => [], { automationMinIntervalMs: 20 });
  try {
    await writeFile(join(f.workspace, "selected.txt"), "old");
    const task = await f.runtime.createAutomation({ ...reminder(Date.now() + 800), kind: "goal", intervalMs: 250, maxOccurrences: 6, conditionPath: "selected.txt" }, f.workspace);
    await until(() => f.runtime.status(task.id), s => !!s.automation?.history.some(h => h.status === "skipped_condition"));
    assert.equal(requests, 0);
    await writeFile(join(f.workspace, "selected.txt"), "new");
    const done = await until(() => f.runtime.status(task.id), s => s.automation?.finished === true && s.status === "completed");
    assert.equal(requests, 1);
    assert.equal(done.automation?.history.filter(h => h.status === "fired").length, 1);
  } finally { await f.close(); }
});

test("unattended approval is rejected immediately and its reason reaches the model", async () => {
  let requests = 0;
  const f = await scriptedFixture(c => {
    requests++;
    if (requests === 1) return fauxAssistantMessage(fauxToolCall("task_approval", { proposal: "Publish externally", reason: "Need user decision" }), { stopReason: "toolUse" });
    assert(c.messages.some(m => m.role === "toolResult" && JSON.stringify(m.content).includes("Approval rejected")));
    return fauxAssistantMessage(fauxToolCall("task_submit", { summary: "Kept the report local", artifacts: [] }), { stopReason: "toolUse" });
  }, {}, () => [], { automationMinIntervalMs: 20 });
  try {
    const task = await f.runtime.createAutomation({ ...reminder(Date.now() + 700), kind: "goal", maxOccurrences: 1 }, f.workspace);
    const done = await until(() => f.runtime.status(task.id), s => s.status === "completed");
    assert.equal(done.goal?.approval?.decision, "rejected");
    assert.match(done.goal?.approval?.decisionReason ?? "", /unauthorized/);
    assert.equal(requests, 2);
  } finally { await f.close(); }
});

test("recurring goals cannot replenish an exhausted cumulative token budget", async () => {
  let requests = 0;
  const f = await scriptedFixture(() => {
    requests++;
    return fauxAssistantMessage(fauxToolCall("task_submit", { summary: "Occurrence finished", artifacts: [] }), { stopReason: "toolUse" });
  }, { maxTotalTokens: 1 }, () => [], { automationMinIntervalMs: 20 });
  try {
    const task = await f.runtime.createAutomation({ ...reminder(Date.now() + 700), kind: "goal", intervalMs: 300, maxOccurrences: 4 }, f.workspace);
    const limited = await until(() => f.runtime.status(task.id), s => s.status === "budget_limited");
    assert.equal(limited.goal?.tokenLimit, 1);
    await setTimeout(800);
    assert.equal(requests, 1);
  } finally { await f.close(); }
});

test("manual makeup is explicit, idempotent and retains daily limits", async () => {
  const f = await scriptedFixture(() => fauxAssistantMessage("Unexpected"), {}, () => [], { automationMinIntervalMs: 20 });
  try {
    const task = await f.runtime.createAutomation({ ...reminder(Date.now() - 2000), maxOccurrences: 2, missed: "skip", maxRunsPerDay: 1 }, f.workspace);
    const done = await until(() => f.runtime.status(task.id), s => s.automation?.finished === true);
    const missed = done.automation!.history.find(h => h.status === "skipped_missed")!;
    assert(missed);
    assert.equal((await f.runtime.makeupAutomation(task.id, missed.key)).ignored, false);
    assert.equal((await f.runtime.makeupAutomation(task.id, missed.key)).ignored, true);
    const after = await f.runtime.status(task.id);
    assert.equal(after.automation?.history.filter(h => h.status === "reminded").length, 1);
    assert.equal(after.budget.estimatedCostUsd, 0);
    const other = after.automation?.history.find(h => h.status === "skipped_missed" && h.key !== missed.key);
    if (other) await assert.rejects(f.runtime.makeupAutomation(task.id, other.key), /daily/);
  } finally { await f.close(); }
});

test("goal makeup dispatches one clean occurrence and keeps cumulative usage across restart", async () => {
  const userCounts: number[] = [];
  const f = await scriptedFixture(c => {
    userCounts.push(c.messages.filter(m => m.role === "user").length);
    return fauxAssistantMessage(fauxToolCall("task_submit", { summary: "Made up one occurrence", artifacts: [] }), { stopReason: "toolUse" });
  }, {}, () => [], { automationMinIntervalMs: 20 });
  let reopened: LocalRuntime | undefined;
  try {
    const task = await f.runtime.createAutomation({ ...reminder(Date.now() - 2000), kind: "goal", maxOccurrences: 3, missed: "skip" }, f.workspace);
    const done = await until(() => f.runtime.status(task.id), s => s.automation?.finished === true);
    const events = done.automation!.history.filter(h => h.status === "skipped_missed");
    assert(events.length >= 1);
    await f.runtime.makeupAutomation(task.id, events[0]!.key);
    const first = await until(() => f.runtime.status(task.id), s => s.automation?.history.some(h => h.status === "completed") === true);
    assert.equal(first.goal?.costLimit, done.goal?.costLimit);
    assert(first.budget.totalTokens > done.budget.totalTokens);
    assert.deepEqual(userCounts, [1]);
    await f.runtime.close();
    reopened = new LocalRuntime(f.settings, { models: f.models, automationMinIntervalMs: 20 });
    await reopened.recover();
    assert.equal((await reopened.makeupAutomation(task.id, events[0]!.key)).ignored, true);
    await setTimeout(100);
    const second = await reopened.status(task.id);
    assert.deepEqual(userCounts, [1]);
    assert.equal(second.budget.totalTokens, first.budget.totalTokens);
    assert.equal(second.goal?.costLimit, first.goal?.costLimit);
    assert.equal(second.goal?.tokenLimit, first.goal?.tokenLimit);
  } finally { await reopened?.close(); await f.close(); }
});

test("automation checks cumulative budget before each model request", async () => {
  let requests = 0;
  const f = await scriptedFixture(() => {
    requests++;
    return fauxAssistantMessage(fauxToolCall("task_status", {}), { stopReason: "toolUse" });
  }, { maxTotalTokens: 1 }, () => [], { automationMinIntervalMs: 20 });
  try {
    const task = await f.runtime.createAutomation({ ...reminder(Date.now() + 100), kind: "goal", maxOccurrences: 1 }, f.workspace);
    const stopped = await until(() => f.runtime.status(task.id), s => s.status === "budget_limited");
    assert.equal(requests, 1, "only the first in-flight request may exceed the remaining grant");
    assert(stopped.budget.totalTokens >= 1);
    await setTimeout(100);
    assert.equal(requests, 1);
  } finally { await f.close(); }
});
