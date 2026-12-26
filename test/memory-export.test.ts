import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { loadConfig } from "../src/config.js";
import { LocalDiscovery } from "../src/discovery.js";
import { connect } from "../src/memory-access.js";
import { memoryCommand } from "../src/memory-cli.js";
import { buildProfilePack, MANAGED_END, MANAGED_START, stripManagedBlock } from "../src/memory-export.js";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "kada-export-")));
  const data = join(root, "data"), a = join(root, "proj-a"), b = join(root, "proj-b"), config = join(root, "config.json");
  await mkdir(a, { recursive: true }); await mkdir(b, { recursive: true });
  await mkdir(join(a, ".git")); await mkdir(join(b, ".git"));
  await writeFile(config, JSON.stringify({ dataDir: data, discovery: true }));
  const put = async (rel: string, text: string) => {
    const file = join(root, rel);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
    return file;
  };
  await put("USER.md", "回复偏好：请先给结论，再用简短中文说明细节。\n");
  await put(".claude/CLAUDE.md", "# My Handwritten Rules\nAlways keep diffs minimal.\n");
  await put("proj-a/AGENTS.md", "ALPHA_RULE：提交前必须运行 npm test。\n");
  await put("proj-b/AGENTS.md", "BETA_RULE：禁止改动旧接口。\n");
  const local = new LocalDiscovery(data, { home: root });
  const cfg = await loadConfig(config);
  const clients: Client[] = [];
  const startMcp = async (name: string, workspace: string) => {
    const launch = await connect(data, name, workspace, config, { write: false, life: false, handoff: false }, root);
    const client = new Client({ name: "export-test", version: "1.0.0" });
    await client.connect(new StdioClientTransport({ command: launch.command, args: launch.args, env: launch.env, stderr: "pipe" }));
    clients.push(client);
    return async (tool: string, args: Record<string, unknown> = {}) => {
      const res = await client.callTool({ name: tool, arguments: args });
      const text = (res.content as { type: string; text?: string }[]).map(c => c.text ?? "").join("");
      assert.equal(res.isError, undefined, text);
      return JSON.parse(text);
    };
  };
  return {
    root, data, a, b, config, cfg, local, put, startMcp,
    async close() {
      await Promise.all(clients.map(c => c.close().catch(() => {})));
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("layered PROFILE.md and Copy Pack enforce scope isolation and byte budgets", async () => {
  const f = await fixture();
  try {
    const value = await f.local.memory.refresh(await f.local.load(), f.a);
    const profileFile = await readFile(join(f.data, "local-context", "PROFILE.md"), "utf8");
    assert.match(profileFile, /先给结论/);
    assert.doesNotMatch(profileFile, /ALPHA_RULE|BETA_RULE/);

    await f.local.memory.share(f.root, f.a, "已完成接口改造，下一步跑回归测试。");
    const pack = String(await memoryCommand(f.cfg, {} as never, ["export"], { pack: true, workspace: f.a, handoff: true }, f.local));
    assert.match(pack, /## 通用偏好/);
    assert.match(pack, /先给结论/);
    assert.match(pack, /## 当前项目约定/);
    assert.match(pack, /ALPHA_RULE/);
    assert.match(pack, /## 最近任务交接/);
    assert.match(pack, /已完成接口改造/);
    assert.doesNotMatch(pack, /BETA_RULE/);

    const tight = buildProfilePack(value, { project: f.a, maxBytes: 512 });
    assert(tight.bytes <= 640);
  } finally { await f.close(); }
});

test("managed block sync previews safely, preserves handwritten rules, prevents self-feedback loops and undoes cleanly", async () => {
  const f = await fixture();
  try {
    const claudeFile = join(f.root, ".claude", "CLAUDE.md");
    const before = await readFile(claudeFile, "utf8");

    // Preview does not mutate target file.
    const preview = await memoryCommand(f.cfg, {} as never, ["sync", "claude"], {}, f.local) as any;
    assert.equal(preview.applied, false);
    assert.equal(preview.action, "append");
    assert.equal(await readFile(claudeFile, "utf8"), before);

    // Confirm writes managed block while preserving existing handwritten text.
    const applied = await memoryCommand(f.cfg, {} as never, ["sync", "claude"], { yes: true }, f.local) as any;
    assert.equal(applied.applied, true);
    const synced = await readFile(claudeFile, "utf8");
    assert(synced.includes("# My Handwritten Rules\nAlways keep diffs minimal."));
    assert(synced.includes(MANAGED_START) && synced.includes(MANAGED_END));
    assert.match(synced, /先给结论/);

    // Re-syncing is idempotent.
    const repeat = await memoryCommand(f.cfg, {} as never, ["sync", "claude"], { yes: true }, f.local) as any;
    assert.equal(repeat.action, "unchanged");

    // Re-scanning strips the managed block so synced output never creates feedback loop facts.
    const rescanned = await f.local.memory.refresh(await f.local.load(), f.a);
    assert.equal(stripManagedBlock(synced).includes("Kada 用户画像"), false);
    assert(!rescanned.facts.some(fact => fact.text.includes("以下为本机整理的参考背景")));

    // Broken markers fail closed without modifying the user's file.
    await writeFile(claudeFile, before + "\n" + MANAGED_START + "\nbroken without end\n", "utf8");
    await assert.rejects(memoryCommand(f.cfg, {} as never, ["sync", "claude"], { yes: true }, f.local), /不完整/);

    // Restore valid block and verify clean undo restores handwritten text.
    await writeFile(claudeFile, synced, "utf8");
    const undone = await memoryCommand(f.cfg, {} as never, ["sync", "claude"], { undo: true, yes: true }, f.local) as any;
    assert.equal(undone.applied, true);
    assert.equal(undone.action, "removed");
    assert.equal((await readFile(claudeFile, "utf8")).trim(), before.trim());

    // Sync to a new file and undo deletes the empty Kada-only file.
    const codexFile = join(f.root, ".codex", "AGENTS.md");
    await memoryCommand(f.cfg, {} as never, ["sync", "codex"], { yes: true }, f.local);
    assert.match(await readFile(codexFile, "utf8"), /先给结论/);
    await memoryCommand(f.cfg, {} as never, ["sync", "codex"], { undo: true, yes: true }, f.local);
    await assert.rejects(readFile(codexFile, "utf8"), { code: "ENOENT" });
  } finally { await f.close(); }
});

test("MCP tools support brief mode, byte budgets and ifNoneMatch duplicate-injection prevention", async () => {
  const f = await fixture();
  try {
    await f.put("proj-a/AGENTS.md", [
      "ALPHA_1：这是一个非常长的项目约束，用来测试字节预算和 brief 截断。" + "细节说明".repeat(50),
      "ALPHA_2：第二条项目约定，提交前需要验证构建。",
      "ALPHA_3：第三条项目约定，保持配置向后兼容。",
    ].join("\n\n"));
    const call = await f.startMcp("budget-reader", f.a);

    const first = await call("memory_context", { domain: "work", detail: "brief", maxBytes: 420 });
    assert(first.fingerprint && /^[a-f0-9]{16}$/.test(first.fingerprint));
    assert(first.matches.length >= 1);
    assert.equal(first.partial, true);
    assert(first.matches[0].text.length <= 150);

    // Repeating the same call with ifNoneMatch skips duplicate injection.
    const cached = await call("memory_context", { domain: "work", detail: "brief", maxBytes: 420, ifNoneMatch: first.fingerprint });
    assert.deepEqual(cached, { unchanged: true, fingerprint: first.fingerprint });

    // Once an included memory changes, ifNoneMatch returns fresh content with a new fingerprint.
    await f.put("proj-a/AGENTS.md", "ALPHA_1：已更新的项目约束，提交前同时检查构建与文档。\n");
    const updated = await call("memory_context", { domain: "work", detail: "brief", maxBytes: 420, ifNoneMatch: first.fingerprint });
    assert.equal(updated.unchanged, undefined);
    assert.notEqual(updated.fingerprint, first.fingerprint);
  } finally { await f.close(); }
});
