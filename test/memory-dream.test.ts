import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadConfig } from "../src/config.js";
import { LocalDiscovery } from "../src/discovery.js";
import { memoryCommand } from "../src/memory-cli.js";
import { runDreamPass } from "../src/memory-dream.js";
import { LocalRuntime } from "../src/runtime.js";
import { createModels } from "@earendil-works/pi-ai";
import { until } from "./helpers.js";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "kada-dream-")));
  const data = join(root, "data"), project = join(root, "proj"), config = join(root, "config.json");
  await mkdir(join(project, ".git"), { recursive: true });
  await writeFile(config, JSON.stringify({ dataDir: data, discovery: true }));
  const put = async (rel: string, text: string) => {
    const file = join(root, rel);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
    return file;
  };
  const local = new LocalDiscovery(data, { home: root });
  const cfg = await loadConfig(config);
  return {
    root, data, project, config, cfg, local, put,
    close: () => rm(root, { recursive: true, force: true }),
  };
}

test("memory undo reverts edit, forget and approved proposals cleanly", async () => {
  const f = await fixture();
  try {
    await f.put("USER.md", "回复偏好：先说结论再给细节。\n");
    const initial = await f.local.memory.refresh(await f.local.load());
    const target = initial.facts.find(x => x.text.includes("先说结论"))!;

    // Edit -> Undo restores original fact and removes the edited replacement.
    await f.local.memory.manage(f.root, { action: "edit", id: target.id, text: "以后只说结论。", domain: "general" });
    let facts = (await f.local.memoryView()).facts;
    assert(facts.some(x => x.text === "以后只说结论。"));
    assert(!facts.some(x => x.id === target.id));

    const undoneEdit = await memoryCommand(f.cfg, {} as never, ["undo"], {}, f.local) as any;
    assert.equal(undoneEdit.undone, "edit");
    facts = (await f.local.memoryView()).facts;
    assert(facts.some(x => x.id === target.id));
    assert(!facts.some(x => x.text === "以后只说结论。"));

    // Forget -> Undo unblocks and restores the forgotten fact.
    await f.local.memory.manage(f.root, { action: "forget", id: target.id });
    assert(!(await f.local.memoryView()).facts.some(x => x.id === target.id));
    const undoneForget = await memoryCommand(f.cfg, {} as never, ["undo"], {}, f.local) as any;
    assert.equal(undoneForget.undone, "forget");
    assert((await f.local.memoryView()).facts.some(x => x.id === target.id));

    // Empty undo stack fails gracefully.
    await assert.rejects(memoryCommand(f.cfg, {} as never, ["undo"], {}, f.local), /没有可撤销/);
  } finally { await f.close(); }
});

test("lightweight dream pass proposes cleanup without silent deletion, skips unchanged input and surfaces in inbox", async () => {
  const f = await fixture();
  try {
    // 1) Redundant shorter fragment + 2) contradictory reply preference + 3) aging inferred memory.
    await f.put("USER.md", [
      "回复偏好：请用简短中文回复。",
      "回复偏好：请用简短中文回复，并附上关键文件路径。",
      "回复偏好：请用详细长文回复。",
    ].join("\n\n"));
    await f.put(".codex/memories/MEMORY.md", [
      "回复偏好：以前习惯用英文回答。",
      "协作习惯：审阅方案时更关注最小变更路径。",
    ].join("\n\n"));
    const inventory = await f.local.load();
    await f.local.memory.refresh(inventory);

    // Preview does not write proposals or report.
    const futureNow = Date.now() + 45 * 86_400_000;
    const preview = await runDreamPass(f.local.memory, inventory, { now: futureNow, apply: false });
    assert.equal(preview.skipped, false);
    assert.equal(preview.applied, false);
    assert(preview.findings.some(item => item.kind === "redundant"));
    assert(preview.findings.some(item => item.kind === "conflict"));
    assert(preview.findings.some(item => item.kind === "aging_inferred"));
    assert.equal((await f.local.memory.snapshotForPreview(f.root)).pending?.length ?? 0, 0);

    // Applying creates dream-report.md and queues reviewable forget proposals without deleting anything yet.
    const beforeCount = (await f.local.memoryView()).facts.length;
    const applied = await runDreamPass(f.local.memory, inventory, { now: futureNow, apply: true });
    assert.equal(applied.applied, true);
    assert(applied.proposed >= 2);
    assert.equal((await f.local.memoryView()).facts.length, beforeCount, "dream pass must never silently delete memories");
    const report = await readFile(applied.reportPath, "utf8");
    assert.match(report, /dream-report/);
    assert.match(report, /未静默删除任何记忆/);

    // Second run with unchanged memories skips with zero work.
    const second = await runDreamPass(f.local.memory, inventory, { now: futureNow + 1000, apply: true });
    assert.equal(second.skipped, true);

    // Pending proposals appear in the grouped inbox as memory_review items.
    const runtime = new LocalRuntime(
      { ...f.cfg },
      { models: createModels(), discovery: { home: f.root } },
    );
    try {
      const inbox = await runtime.inbox();
      assert(inbox.items.some(item => item.kind === "memory_review" && item.title.includes("kada-dream")));
    } finally { await runtime.close(); }

    // Rejecting a forget proposal keeps the memory and suppresses repeat nagging on future forced runs.
    const pending = (await f.local.memory.snapshotForPreview(f.root)).pending ?? [];
    const agingProposal = pending.find(p => p.forget && p.text.includes("天前的线索"))!;
    assert(agingProposal?.target);
    await f.local.memory.manage(f.root, { action: "reject", id: agingProposal.id });
    assert((await f.local.memoryView()).facts.some(x => x.id === agingProposal.target));

    const forced = await runDreamPass(f.local.memory, inventory, { now: futureNow + 2000, force: true, apply: true });
    assert(!forced.findings.some(item => item.factId === agingProposal.target));

    // Approving a forget proposal forgets the target, and undo immediately brings it back.
    const remainingPending = (await f.local.memory.snapshotForPreview(f.root)).pending ?? [];
    const forgetProposal = remainingPending.find(p => p.forget && p.target)!;
    assert(forgetProposal);
    await f.local.memory.manage(f.root, { action: "approve", id: forgetProposal.id });
    assert(!(await f.local.memoryView()).facts.some(x => x.id === forgetProposal.target));

    await f.local.memory.manage(f.root, { action: "undo" });
    assert((await f.local.memoryView()).facts.some(x => x.id === forgetProposal.target));
    assert((await f.local.memory.snapshotForPreview(f.root)).pending?.some(p => p.id === forgetProposal.id));
  } finally { await f.close(); }
});

test("scheduled dream automation runs zero-model incremental distillation and surfaces proposals in inbox", async () => {
  const f = await fixture();
  try {
    await f.put("USER.md", [
      "回复偏好：请用简短中文回复。",
      "回复偏好：请用简短中文回复，并附上关键路径。",
    ].join("\n\n"));
    const runtime = new LocalRuntime(
      { ...f.cfg, model: undefined },
      { models: createModels(), discovery: { home: f.root }, automationMinIntervalMs: 20 },
    );
    try {
      const task = await runtime.createAutomation({
        key: "nightly-dream", kind: "dream", objective: "夜间增量记忆整理",
        at: Date.now() + 1000, intervalMs: 1200, maxOccurrences: 2, maxRunsPerDay: 5, runTimeoutMs: 5000, missed: "latest",
      }, f.project);
      const done = await until(() => runtime.status(task.id), s => s.automation?.finished === true, 15_000);
      assert.equal(done.budget.estimatedCostUsd, 0);
      assert(done.automation?.history.some(h => h.status === "dreamed"));
      assert(done.automation?.history.some(h => h.status === "dream_skipped"));
      const report = await readFile(join(f.data, "local-context", "dream-report.md"), "utf8");
      assert.match(report, /dream-report/);
      const inbox = await runtime.inbox();
      assert(inbox.items.some(item => item.kind === "memory_review" && item.title.includes("kada-dream")));
    } finally { await runtime.close(); }
  } finally { await f.close(); }
});
