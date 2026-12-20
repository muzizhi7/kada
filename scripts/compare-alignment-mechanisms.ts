import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { Harness, createRegistry, type Conversation } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createModels, fauxProvider, fauxAssistantMessage, fauxToolCall, type TranscriptContext, type JsonObject } from "@earendil-works/pi-ai";
import { LocalRuntime } from "../src/runtime.js";
import { GoalDoc, goalExtension } from "../src/goal.js";
import { localExecution, localEnvironment } from "../src/execution.js";
import { continuityExtension } from "../src/continuity.js";
import { Workspace } from "../src/workspace.js";
import { InboxStore } from "../src/inbox.js";
import { taskUsage } from "../src/budget.js";

// Identical deterministic provider and tools. This measures wiring, never model quality or price.
const root = await mkdtemp(join(tmpdir(), "kada-alignment-paired-"));
const results: unknown[] = [];
const until = async <T>(read: () => Promise<T>, done: (v: T) => boolean) => {
  const end = Date.now() + 10000;
  for (;;) { const value = await read(); if (done(value)) return value;
    if (Date.now() > end) throw new Error("Mechanism fixture timed out"); await setTimeout(25); }
};
const call = (name: string, args: JsonObject) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
try {
  for (const scenario of ["memory-handoff", "restart-wait", "grouped-reminder"] as const) for (const arm of ["pi", "kada"] as const) {
    const data = join(root, scenario, arm), workspace = join(data, "workspace"); await mkdir(workspace, { recursive: true });
    const file = await Workspace.open(workspace); let calls = 0;
    const respond = (c: TranscriptContext) => {
      calls++;
      const tools = c.messages.filter(m => m.role === "toolResult" && !m.isError);
      if (scenario === "restart-wait") return tools.some(m => m.toolName === "task_wait")
        ? call("task_submit", { summary: "Resumed original goal", artifacts: [] })
        : call("task_wait", { until: Date.now() + 600, reason: "Owner-authorized fixture wait" });
      if (!tools.some(m => m.toolName === "read")) return call("read", { path: "handoff.json" });
      if (!tools.some(m => m.toolName === "write")) return call("write", { path: "answer.txt", content: "CURRENT_DECISION_29" });
      return call("task_submit", { summary: "Read current scoped handoff", artifacts: ["answer.txt"] });
    };
    const faux = fauxProvider({ provider: "alignment-fixture", models: [{ id: "same-script" }] });
    faux.setResponses(Array.from({ length: 16 }, () => respond)); const models = createModels(); models.setProvider(faux.provider);
    const model = { provider: "alignment-fixture", modelId: "same-script" };
    const started = Date.now();
    if (scenario === "grouped-reminder") {
      if (arm === "pi") {
        const storage = await openNodeSqliteStorage(join(data, "session.sqlite"));
        const harness = await Harness.open(storage, { models, registry: createRegistry() }, ctx);
        const store = new InboxStore(data, () => Date.parse("2026-12-19T09:00:00Z"));
        const item = { id: "a".repeat(24), kind: "reminder" as const, title: "Review local output", at: 1 };
        try {
          await store.manage({ action: "settings", timezone: "UTC", quiet: { enabled: false, start: 22, end: 8 } }, [item]);
          assert.equal((await store.manage({ action: "claim" }, [item])).notifications.length, 1);
          assert.equal((await store.manage({ action: "claim" }, [item])).notifications.length, 0);
          results.push({ scenario, arm, passed: true, calls, tokens: taskUsage(await harness.usage(ctx)).totalTokens,
            note: "Shared local grouping adapter supplied to plain Pi. No claim that unconfigured Pi has this UI." });
        } finally { await harness.close(ctx); }
      } else {
        const runtime = new LocalRuntime({ dataDir: data, port: 0, model, maxSubagents: 0, maxDurationMs: 10000, review: false, discovery: false, web: false }, { models, automationMinIntervalMs: 20 });
        try {
          await runtime.inbox({ action: "settings", timezone: "UTC", quiet: { enabled: false, start: 22, end: 8 } });
          const task = await runtime.createAutomation({ key: "paired-reminder", kind: "reminder", objective: "Review local output", at: Date.now() + 100,
            intervalMs: 1000, maxOccurrences: 1, maxRunsPerDay: 1, runTimeoutMs: 1000, missed: "latest" }, workspace);
          const done = await until(() => runtime.status(task.id), s => s.status === "completed");
          assert.equal((await runtime.inbox({ action: "claim" })).notifications.length, 1);
          assert.equal((await runtime.inbox({ action: "claim" })).notifications.length, 0);
          assert.equal(calls, 0);
          results.push({ scenario, arm, passed: true, calls, tokens: done.budget.totalTokens, elapsedMs: Date.now() - started });
        } finally { await runtime.close(); }
      }
      continue;
    }
    await file.write("handoff.json", JSON.stringify({ current: "CURRENT_DECISION_29", superseded: "OLD_DECISION_12", provenance: "synthetic owner-reviewed input" }));
    const objective = scenario === "restart-wait" ? "Wait then complete the same goal" : "Read handoff.json and save the current decision to answer.txt";
    if (arm === "kada") {
      let runtime = new LocalRuntime({ dataDir: data, port: 0, model, maxSubagents: 0, maxDurationMs: 10000, review: false, discovery: false, web: false }, { models });
      try {
        const task = await runtime.create(objective, workspace);
        if (scenario === "restart-wait") {
          await until(() => runtime.status(task.id), s => s.status === "waiting_trigger"); await runtime.close(); await setTimeout(700);
          runtime = new LocalRuntime(runtime.config, { models }); await runtime.recover();
        }
        const done = await until(() => runtime.status(task.id), s => s.status === "completed");
        if (scenario === "memory-handoff") assert.equal(await file.read("answer.txt"), "CURRENT_DECISION_29");
        assert.equal(calls, scenario === "restart-wait" ? 2 : 3);
        results.push({ scenario, arm, passed: true, calls, tokens: done.budget.totalTokens, elapsedMs: Date.now() - started, objectivePreserved: done.goal?.objective === objective });
      } finally { await runtime.close(); }
    } else {
      const execution = localExecution(), goal = goalExtension({ advisoryPlan: true }), continuity = continuityExtension(file, async () => Date.now() + 10000);
      const registry = createRegistry(); for (const extension of [execution, goal, continuity]) registry.install(extension);
      const open = async () => {
        const storage = await openNodeSqliteStorage(join(data, "session.sqlite"));
        return Harness.open(storage, { models, registry, env: () => localEnvironment(workspace) }, ctx);
      };
      let harness = await open();
      try {
        let conversation: Conversation = await harness.root(ctx, { agent: { model, cwd: workspace, extensions: [execution, goal, continuity] } });
        await harness.commit(async tx => { const state = await tx.doc(GoalDoc); state.initialized = true; state.objective = objective; }, ctx);
        await conversation.submit({ type: "input", content: objective, requestId: "initial" }, ctx);
        if (scenario === "restart-wait") {
          await until(() => harness.snapshot(GoalDoc, ctx), s => s?.phase === "waiting_trigger");
          await harness.close(ctx); await setTimeout(700); harness = await open(); conversation = await harness.root(ctx); harness.resume();
          const resumed = await until(() => harness.snapshot(GoalDoc, ctx), s => !!s?.outbox);
          await conversation.submit({ type: "input", content: resumed!.outbox!.content, requestId: resumed!.outbox!.requestId }, ctx);
        }
        const done = await until(() => harness.snapshot(GoalDoc, ctx), s => !!s?.candidate);
        if (scenario === "memory-handoff") assert.equal(await readFile(join(workspace, "answer.txt"), "utf8"), "CURRENT_DECISION_29");
        results.push({ scenario, arm, passed: true, calls, tokens: taskUsage(await harness.usage(ctx)).totalTokens, elapsedMs: Date.now() - started,
          objectivePreserved: done?.objective === objective, note: "Same goal and continuity adapters installed on native Pi, host explicitly dispatches its saved outbox." });
      } finally { await harness.close(ctx); }
    }
  }
  const report = { kind: "deterministic mechanism comparison", model: "alignment-fixture/same-script", realProviderRequests: 0,
    qualityOrCostEvidence: false, comparableToolsAndPermissions: true, results,
    limitation: "Shared adapters expose mechanisms to plain Pi. Scripted responses predetermine choices. Token counts are synthetic context bookkeeping and cannot establish quality, savings or equivalence to competitors." };
  const output = resolve("../../outputs/Kada-三场景机制对照.json"); await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ output, armsPassed: results.length, realProviderRequests: 0 }));
} finally { await rm(root, { recursive: true, force: true, maxRetries: 20 }); }
