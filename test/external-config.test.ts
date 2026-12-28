import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { loadConfig } from "../src/config.js";
import { inspectHooks, installHooks, uninstallHooks } from "../src/hook-installer.js";
import { inspectMcpMounts, installMcpMount, uninstallMcpMount } from "../src/mcp-installer.js";
import { authorize, connections } from "../src/memory-access.js";
import { writeConsent } from "../src/memory-consent.js";
import { LocalRuntime } from "../src/runtime.js";

async function fixture(t: TestContext) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "kada mounts ")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const dataDir = join(home, "data");
  const configPath = join(home, "local.json");
  await writeFile(configPath, JSON.stringify({ dataDir, discovery: true }));
  const put = async (path: string, content: string) => {
    const file = join(home, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
    return file;
  };
  return { home, dataDir, configPath, put };
}
const read = (path: string) => readFile(path, "utf8");

test("a vendor's memory-hook.js does not count as Kada, even in a mixed group", async t => {
  const f = await fixture(t);
  const options = { ...f, target: "codex" as const };
  const vendor = { type: "command", command: "node /other-vendor/memory-hook.js" };
  const other = { type: "command", command: "node /vendor/check-config.js", statusMessage: "Kada Shared Brain" };
  const original = { custom: 2, hooks: { SessionStart: [{ matcher: "startup", extra: 1, hooks: [vendor, other] }] } };
  const file = await f.put(".codex/hooks.json", JSON.stringify(original));
  assert.equal((await inspectHooks(f.home)).find(h => h.target === "codex")?.installed, false);
  await uninstallHooks(options);
  assert.equal(await read(file), JSON.stringify(original));
  await installHooks(options);
  const once = await read(file);
  await installHooks(options);
  assert.equal(await read(file), once);
  const mixed = JSON.parse(once);
  const groups = mixed.hooks.SessionStart;
  groups[0].hooks.splice(1, 0, groups.pop().hooks[0]);
  await writeFile(file, JSON.stringify(mixed));
  await installHooks(options);
  assert.deepEqual(JSON.parse(await read(file)).hooks.SessionStart[0], original.hooks.SessionStart[0]);
  await uninstallHooks(options);
  await uninstallHooks(options);
  assert.deepEqual(JSON.parse(await read(file)), original);
  const dir = join(f.home, ".kada/backups/tools");
  const entries = await readdir(dir);
  const backup = join(dir, entries.find(entry => entry.endsWith(".original"))!);
  assert.equal(entries.length, 2);
  assert.equal(await read(backup), JSON.stringify(original));
  if (process.platform !== "win32") assert.equal((await stat(backup)).mode & 0o077, 0);
});

test("unknown or ambiguous Hook layouts are kept intact and reported", async t => {
  const f = await fixture(t);
  const options = { ...f, target: "claude" as const };
  for (const raw of ['{"hooks":[]}', '{"hooks":{"Stop":false}}', '{"hooks":{"Stop":[{}]}}', '{"a":1,"a":2}', "{"]) {
    const file = await f.put(".claude/settings.json", raw);
    await assert.rejects(installHooks(options));
    await assert.rejects(uninstallHooks(options));
    assert.equal(await read(file), raw);
    assert((await inspectHooks(f.home)).find(h => h.target === "claude")?.warning);
  }
});

test("MCP refuses foreign entries and damaged TOML blocks without changing other config or issuing grants", async t => {
  const f = await fixture(t);
  for (const [target, path, raw] of [
    ["claude", ".claude.json", '{"mcpServers":{"kada-memory":{"command":"another"}}}'],
    ["gemini", ".gemini/settings.json", '{"mcpServers":[]}'],
    ["opencode", ".config/opencode/opencode.json", '{"mcp":{"kada-memory":{"command":["vendor"]}}}'],
    ["codex", ".codex/config.toml", '[mcp_servers.kada-memory]\ncommand = "vendor"\n'],
    ["codex", ".codex/config.toml", '# kada:mcp:start\n[desktop]\ntheme = "dark"\n'],
    ["codex", ".codex/config.toml", '# kada:mcp:start\n[desktop]\ntheme = "dark"\n# kada:mcp:end\n'],
  ] as const) {
    const file = await f.put(path, raw);
    const options = { ...f, target };
    await assert.rejects(installMcpMount(options));
    assert.equal((await inspectMcpMounts(f.home)).find(m => m.target === target)?.mounted, false);
    assert((await uninstallMcpMount(options)).warning);
    assert.equal(await read(file), raw);
    assert.deepEqual(await connections(f.dataDir), []);
  }
});

test("reconnecting is idempotent and failed edits do not rotate tokens, while disconnect always revokes grants", async t => {
  const f = await fixture(t);
  const opts = { ...f, target: "claude" as const };
  const file = await f.put(".claude.json", '{"mcpServers":{"other":{"command":"keep"}}}');
  await installMcpMount(opts);
  const valid = await read(file);
  const token = JSON.parse(valid).mcpServers["kada-memory"].env.KADA_MEMORY_TOKEN;
  await installMcpMount(opts);
  assert.equal(await read(file), valid);
  await writeFile(file, "{broken");
  await assert.rejects(installMcpMount(opts));
  assert.equal((await authorize(f.dataDir, "mount-claude", token)).project, "*");
  await writeConsent(f.dataDir, { decision: "skipped", selection: { guidance: true, memory: true } });
  await assert.rejects(authorize(f.dataDir, "mount-claude", token), /Discovery disabled/);
  assert((await uninstallMcpMount(opts)).warning);
  assert.equal(await read(file), "{broken");
  assert.deepEqual(await connections(f.dataDir), []);
});

test("unified connect and disconnect preserve user config and allow cleanup after discovery is disabled", async t => {
  const f = await fixture(t);
  const cfg = await loadConfig(f.configPath);
  const rules = "# Project notes  \r\nLine two  \r\n\r\n";
  const file = await f.put(".codex/AGENTS.md", rules);
  const original = '[desktop]\r\ntheme = "light"\r\n\r\n';
  const toml = await f.put(".codex/config.toml", original);
  const runtime = new LocalRuntime(cfg, { models: createModels(), discovery: { home: f.home } });
  try {
    await runtime.discovery.memory.manage(f.home, { action: "add", text: "先给结论，再说步骤。", scope: "global", domain: "general" });
    for (let n = 0; n < 2; n++) await runtime.toolAction({ target: "codex", connect: true });
    assert.match(await read(file), /kada:profile:start/);
    await assert.rejects(runtime.toolAction({ target: "codex" }));
    cfg.discovery = false;
    await assert.rejects(runtime.toolAction({ target: "codex", connect: true }));
    assert((await runtime.toolsStatus()).items.find(item => item.target === "codex")?.connected);
    await runtime.toolAction({ action: "disconnect_all" });
    await runtime.toolAction({ target: "codex", connect: false });
    assert.equal((await runtime.toolsStatus()).connectedCount, 0);
    assert.equal(await read(file), rules);
    assert.equal(await read(toml), original);
    assert.deepEqual(await connections(f.dataDir), []);
  } finally { await runtime.close(); }
});

test("unified disconnect reports per-channel failures and cleans other channels", async t => {
  const f = await fixture(t);
  const runtime = new LocalRuntime(await loadConfig(f.configPath), { models: createModels(), discovery: { home: f.home } });
  try {
    await runtime.toolAction({ target: "codex", connect: true });
    const hook = await f.put(".codex/hooks.json", "{invalid");
    await assert.rejects(runtime.toolAction({ target: "codex", connect: false }), /Hook .*hooks\.json/);
    assert.equal(await read(hook), "{invalid");
    assert.deepEqual(await connections(f.dataDir), []);
    await assert.rejects(runtime.toolAction({ target: "codex", connect: true }), /Hook .*hooks\.json/);
    assert.deepEqual(await connections(f.dataDir), []);
  } finally { await runtime.close(); }
});

test("linked and read-only config files are never replaced", { skip: process.platform === "win32" }, async t => {
  const f = await fixture(t);
  const original = await f.put("vendor.json", "{}");
  await mkdir(join(f.home, ".codex"));
  await symlink(original, join(f.home, ".codex/hooks.json"));
  await assert.rejects(installHooks({ ...f, target: "codex" }), /链接/);
  assert.equal(await read(original), "{}");
  const file = await f.put(".claude.json", "{}");
  await chmod(file, 0o400);
  await assert.rejects(installMcpMount({ ...f, target: "claude" }), /只读/);
  assert.equal(await read(file), "{}");
  assert.deepEqual(await connections(f.dataDir), []);
});
