import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LocalDiscovery } from "../src/discovery.js";
import { MemoryDigest } from "../src/memory-digest.js";
import { buildProfilePack, syncProfileBlock } from "../src/memory-export.js";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "kada-digest-")));
  const data = join(root, "data");
  const put = async (rel: string, text: string) => {
    const file = join(root, rel);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
    return file;
  };
  const local = new LocalDiscovery(data, { home: root });
  return {
    root, data, local, put,
    close: () => rm(root, { recursive: true, force: true }),
  };
}

test("frontmatter parsing classifies Claude feedback as preferences and filters MEMORY.md index links", async () => {
  const f = await fixture();
  try {
    await f.put(".claude/projects/E--MimirQ/memory/MEMORY.md", [
      "# Memory Index",
      "",
      "- [no-verification-after-edits.md](no-verification-after-edits.md) — Always verify edits",
      "- [fix-similar.md](fix-similar.md) — Fix similar cases together",
    ].join("\r\n"));
    await f.put(".claude/projects/E--MimirQ/memory/no-verification-after-edits.md", [
      "---",
      "name: Verify after edits",
      "metadata:",
      "  type: feedback",
      "---",
      "",
      "**组件与端口**",
      "- 后端：8080",
      "",
      "启动命令：",
      "- 修改代码后必须实际运行验证，不能假设已经生效。",
    ].join("\r\n"));

    const mem = await f.local.memory.refresh(await f.local.load());
    const active = mem.facts.filter(x => x.state === "active" && x.category !== "environment");
    assert.equal(active.length, 2);
    assert(active.every(x => x.category === "preferences"));
    assert(!active.some(x => x.text.trim() === "**组件与端口**" || x.text.trim() === "启动命令："));
    assert(active.some(x => x.text.includes("组件与端口：后端：8080")));
    assert(active.some(x => x.text.includes("启动命令：修改代码后必须实际运行验证")));
    assert(!active.some(x => x.text.includes("name: Verify after edits")));
  } finally {
    await f.close();
  }
});

test("owner add and promote actions feed directly into global profile pack and support undo", async () => {
  const f = await fixture();
  try {
    await f.put(".claude/projects/E--MimirQ/memory/habit.md", [
      "---",
      "type: feedback",
      "---",
      "",
      "修复一个 bug 时，顺手检查同类场景并复用公共逻辑。",
    ].join("\n"));
    const inv = await f.local.load();
    const initial = await f.local.memory.refresh(inv);
    assert.equal(buildProfilePack(initial).itemCount, 0);

    // Add a direct global rule.
    await f.local.memory.manage(f.root, { action: "add", text: "回复先给结论，再用简短中文说明细节。", scope: "global", domain: "general" });
    let snap = await f.local.memory.snapshotForPreview(f.root);
    assert.equal(buildProfilePack(snap).itemCount, 1);
    assert.match(buildProfilePack(snap).markdown, /先给结论/);

    // Promote a project feedback rule to global.
    const projFact = initial.facts.find(x => x.text.includes("同类场景"))!;
    assert(projFact);
    await f.local.memory.manage(f.root, { action: "promote", id: projFact.id, domain: "general" });
    snap = await f.local.memory.snapshotForPreview(f.root);
    assert.equal(buildProfilePack(snap).itemCount, 2);
    assert.match(buildProfilePack(snap).markdown, /同类场景/);

    // Refresh keeps promoted global fact active.
    const refreshed = await f.local.memory.refresh(inv);
    assert.equal(buildProfilePack(refreshed).itemCount, 2);

    // Undo removes the promoted fact cleanly.
    await f.local.memory.manage(f.root, { action: "undo" });
    snap = await f.local.memory.snapshotForPreview(f.root);
    assert.equal(buildProfilePack(snap).itemCount, 1);
  } finally {
    await f.close();
  }
});

test("MemoryDigest runs AI cross-project distillation, skips unchanged input with 0 calls, and refreshes synced targets", async () => {
  const f = await fixture();
  try {
    await f.put(".claude/projects/E--MimirQ/memory/verify.md", [
      "---",
      "type: feedback",
      "---",
      "",
      "每次改完代码必须实测验证，不要凭空猜测。",
    ].join("\n"));
    await f.put(".claude/projects/E--fastdata/memory/temp.md", "一次性临时日志：端口 19999 曾冲突过。\n");

    let calls = 0;
    const digest = new MemoryDigest(f.data, f.local, {
      aiAvailable: () => true,
      complete: async () => {
        calls++;
        const snap = await f.local.memory.snapshotForPreview(f.root);
        const noisy = snap.facts.find(x => x.text.includes("19999"));
        return JSON.stringify({
          promote: [{ text: "修改代码后必须运行真实验证，不凭空假设生效。", reason: "来自 MimirQ 的反馈记忆，属通用工程习惯", domain: "general" }],
          forget: noisy ? [{ id: noisy.id, reason: "一次性端口冲突记录，无长期价值" }] : [],
        });
      },
    });

    // Configure manual proposal mode and verify persisted state.
    const cfg = await digest.configure({ enabled: true, intervalHours: 6, autoApply: false, autoSync: true });
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.intervalHours, 6);
    assert.equal(cfg.autoApply, false);
    assert.equal(cfg.autoSync, true);
    assert(typeof cfg.nextRunAt === "number");

    // First run calls AI once and enqueues reviewable proposals.
    const first = await digest.run({ force: false });
    assert.equal(calls, 1);
    assert.equal(first.lastStatus, "digested");
    assert.equal(first.lastMode, "ai");
    assert((first.lastProposed ?? 0) >= 2);

    // Second run without memory changes skips with zero AI calls.
    const second = await digest.run({ force: false });
    assert.equal(calls, 1);
    assert.equal(second.lastStatus, "skipped");

    // Forced re-run does not duplicate near-identical pending promotion proposals.
    const beforeForcedPending = (await f.local.memory.snapshotForPreview(f.root)).pending?.length ?? 0;
    await digest.run({ force: true });
    assert.equal(calls, 2);
    const afterForcedPending = (await f.local.memory.snapshotForPreview(f.root)).pending?.length ?? 0;
    assert.equal(afterForcedPending, beforeForcedPending);

    // Pre-sync codex with an initial global rule, then approve AI proposal and verify refreshSyncedTargets updates codex only.
    await f.local.memory.manage(f.root, { action: "add", text: "沟通保持简明直接。", scope: "global", domain: "general" });
    const inv = await f.local.load();
    await syncProfileBlock(await f.local.memory.refresh(inv), { home: f.root, target: "codex", confirmed: true });

    const pending = (await f.local.memory.snapshotForPreview(f.root)).pending ?? [];
    const promoteProp = pending.find(p => !p.forget && p.text.includes("真实验证"))!;
    assert(promoteProp);
    await f.local.memory.manage(f.root, { action: "approve", id: promoteProp.id });

    const synced = await digest.refreshSyncedTargets();
    assert.deepEqual(synced.updated, ["codex"]);
    const codexAgents = await readFile(join(f.root, ".codex", "AGENTS.md"), "utf8");
    assert.match(codexAgents, /真实验证/);

    // Verify Cursor .mdc rule creation includes alwaysApply frontmatter.
    const cursorRes = await syncProfileBlock(await f.local.memory.refresh(inv), { home: f.root, target: "cursor", confirmed: true });
    assert.equal(cursorRes.action, "create");
    const cursorMdc = await readFile(join(f.root, ".cursor", "rules", "kada-profile.mdc"), "utf8");
    assert.match(cursorMdc, /alwaysApply: true/);
    assert.match(cursorMdc, /真实验证/);
  } finally {
    await f.close();
  }
});

test("MemoryDigest auto-apply evolves the profile, keeps project notes out of global rules, and supports 1-click rollback", async () => {
  const f = await fixture();
  try {
    await f.put(".claude/projects/E--fastdata/memory/stack.md", [
      "- 使用 Java 21 + Maven 多模块",
      "- 本地前端运行在 3000 端口",
      "- 本地后端运行在 8080 端口",
      "- 数据库使用 PostgreSQL 16",
      "- 缓存使用 Redis 7",
      "- 启动前先检查 Docker 容器健康",
      "- Windows 下需要显式设置 UTF-8",
      "- 调试接口走 /health/check 确认连通",
    ].join("\n"));
    const inv = await f.local.load();
    await f.local.memory.refresh(inv);
    await f.local.memory.manage(f.root, { action: "add", text: "沟通保持简短即可。", scope: "global", domain: "general" });
    await syncProfileBlock(await f.local.memory.refresh(inv), { home: f.root, target: "codex", confirmed: true });
    const existingRule = (await f.local.memory.snapshotForPreview(f.root)).facts.find(x => x.text === "沟通保持简短即可。")!;

    const digest = new MemoryDigest(f.data, f.local, {
      aiAvailable: () => true,
      complete: async () => JSON.stringify({
        promote: [{ text: "常规小改动直接汇报结果，不主动跑额外测试命令。", reason: "高区分度验收偏好", domain: "general" }],
        evolve: [{ id: existingRule.id, text: "沟通先给结论再给关键改动路径，高风险变更先确认。", reason: "结合近期反馈细化协作边界" }],
        consolidate: [{ project: "fastdata", text: "fastdata 为 Java 21 + Maven 多模块项目（前端 3000 / 后端 8080，依赖 PG16 + Redis7），Windows 启动需显式 UTF-8 并先验 /health/check。", reason: "由 8 条零散环境记录折叠而成" }],
        forget: [],
      }),
    });

    // Default autoApply=true + autoSync=true applies directly and refreshes Codex AGENTS.md.
    const st = await digest.run({ force: true });
    assert.equal(st.lastStatus, "digested");
    assert.equal(st.lastApplied, 3);
    assert.equal(st.lastUndoSteps, 3);
    assert.deepEqual(st.lastAutoSynced, ["codex"]);
    assert.equal(st.lastChanges?.length, 3);

    let snap = await f.local.memory.snapshotForPreview(f.root);
    assert(snap.facts.some(x => x.state === "active" && x.text.includes("先给结论再给关键改动路径")));
    assert(!snap.facts.some(x => x.state === "active" && x.text === "沟通保持简短即可。"));
    assert(snap.facts.some(x => x.state === "active" && x.scope === "project" && x.origin === "organized" && x.text.includes("Java 21")));

    // Global Codex rules retain the feedback contract but never export project facts.
    const codexAgents = await readFile(join(f.root, ".codex", "AGENTS.md"), "utf8");
    assert.match(codexAgents, /先给结论再给关键改动路径/);
    assert.doesNotMatch(codexAgents, /活跃项目地图|fastdata|Java 21/);
    assert.match(codexAgents, /记忆回流/);

    // 1-click rollback restores exact pre-digest state.
    const rolled = await digest.rollbackLast();
    assert.equal(rolled.undone, 3);
    snap = await f.local.memory.snapshotForPreview(f.root);
    assert(snap.facts.some(x => x.state === "active" && x.text === "沟通保持简短即可。"));
    assert(!snap.facts.some(x => x.state === "active" && x.scope === "project" && x.origin === "organized"));
  } finally {
    await f.close();
  }
});
