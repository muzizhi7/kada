import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { createModels, fauxProvider, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { LocalRuntime } from "../../src/runtime.js";

const [mode, kind, directory] = process.argv.slice(2) as [string, string, string];
const workspace = join(directory, "workspace"); await mkdir(workspace, { recursive: true });
const faux = fauxProvider({ provider: "crash-fixture", models: [{ id: "local" }] });
faux.setResponses(Array.from({ length: 8 }, () => c => {
  const waited = c.messages.some(m => m.role === "toolResult" && m.toolName === "task_wait" && !m.isError);
  return fauxAssistantMessage(fauxToolCall(waited ? "task_submit" : "task_wait", waited
    ? { summary: "Resumed the original goal", artifacts: [] }
    : { until: Date.now() + 1600, reason: "Authorized persisted wait" }), { stopReason: "toolUse" });
}));
const models = createModels(); models.setProvider(faux.provider);
const runtime = new LocalRuntime({ dataDir: directory, port: 0, model: { provider: "crash-fixture", modelId: "local" },
  maxSubagents: 0, maxDurationMs: 30000, maxEstimatedCostUsd: .25, maxTotalTokens: 20000,
  discovery: false, review: false, web: false }, { models, automationMinIntervalMs: 20 });
try {
  if (mode === "create") {
    if (kind === "wait") await runtime.create("Resume this exact goal after a forced exit", workspace);
    else {
      await runtime.inbox({ action: "settings", timezone: "UTC", quiet: { enabled: false, start: 22, end: 8 } });
      await runtime.createAutomation({ key: "forced-exit-reminder", kind: "reminder", objective: "Check the original local result",
        at: Date.now() + 1600, intervalMs: 1000, maxOccurrences: 1, maxRunsPerDay: 1, runTimeoutMs: 1000, missed: "latest" }, workspace);
    }
  } else await runtime.recover();
  const task = (await runtime.list())[0]!;
  const end = Date.now() + 15000;
  for (;;) {
    const status = await runtime.status(task.id);
    if (mode === "create" && status.status === (kind === "wait" ? "waiting_trigger" : "scheduled")) {
      console.log(JSON.stringify({ type: "ready", id: task.id, objective: status.objective,
        costLimit: status.goal?.costLimit, tokenLimit: status.goal?.tokenLimit, tokens: status.budget.totalTokens }));
      // The parent deliberately terminates this process without runtime.close().
      await new Promise(() => {});
    }
    if (status.status === "completed") {
      const first = kind === "reminder" ? await runtime.inbox({ action: "claim" }) : null;
      const second = kind === "reminder" ? await runtime.inbox({ action: "claim" }) : null;
      console.log(JSON.stringify({ type: "completed", id: task.id, objective: status.objective,
        costLimit: status.goal?.costLimit, tokenLimit: status.goal?.tokenLimit, tokens: status.budget.totalTokens,
        waitEvents: status.goal?.events.filter(e => e.type === "wait_fired").length,
        reminded: status.automation?.history.filter(e => e.status === "reminded").length,
        notifications: first?.notifications.length ?? 0, repeatedNotifications: second?.notifications.length ?? 0 }));
      break;
    }
    if (Date.now() > end) throw new Error(JSON.stringify(status));
    await setTimeout(25);
  }
} finally { await runtime.close(); }
