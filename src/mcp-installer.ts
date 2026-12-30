import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";
import { connect, revoke, type McpLaunch } from "./memory-access.js";
import { isObject, readExternal, settingsJson, writeExternal } from "./external-config.js";
import { errorText, SerialQueue } from "./util.js";

export type McpMountTarget = "codex" | "claude" | "pi" | "qwen" | "qoder" | "gemini" | "antigravity" | "cursor" | "copilot" | "opencode";

export const MCP_MOUNT_TARGETS: readonly McpMountTarget[] = [
  "codex", "claude", "pi", "qwen", "qoder", "gemini", "antigravity", "cursor", "copilot", "opencode",
];

export type McpMountStatus = {
  target: McpMountTarget;
  name: string;
  file: string;
  detected: boolean;
  mounted: boolean;
  warning?: string;
};

const SERVER_KEY = "kada-memory";
const TOML_START = "# kada:mcp:start";
const TOML_END = "# kada:mcp:end";
type ConfigFormat = "toml" | "json" | "opencode";

const TARGETS: ReadonlyArray<{ target: McpMountTarget; name: string; format: ConfigFormat; rel: string; detectRels: readonly string[] }> = [
  { target: "codex", name: "Codex", format: "toml", rel: ".codex/config.toml", detectRels: [".codex"] },
  { target: "claude", name: "Claude Code", format: "json", rel: ".claude.json", detectRels: [".claude", ".claude.json"] },
  { target: "pi", name: "Pi", format: "json", rel: ".pi/agent/mcp.json", detectRels: [".pi/agent", ".pi"] },
  { target: "qwen", name: "Qwen Code", format: "json", rel: ".qwen/settings.json", detectRels: [".qwen", ".qwenworkcn"] },
  { target: "qoder", name: "Qoder", format: "json", rel: ".qoder.json", detectRels: [".qoder", ".qoder-cn", ".qoder.json"] },
  { target: "gemini", name: "Gemini CLI", format: "json", rel: ".gemini/settings.json", detectRels: [".gemini"] },
  { target: "antigravity", name: "Antigravity", format: "json", rel: ".gemini/config/mcp_config.json", detectRels: [".gemini/antigravity", ".gemini/antigravity-cli", ".antigravity_tools"] },
  { target: "copilot", name: "Copilot CLI", format: "json", rel: ".copilot/mcp-config.json", detectRels: [".copilot"] },
  { target: "cursor", name: "Cursor", format: "json", rel: ".cursor/mcp.json", detectRels: [".cursor"] },
  { target: "opencode", name: "OpenCode", format: "opencode", rel: ".config/opencode/opencode.json", detectRels: [".config/opencode"] },
];

async function detectAny(home: string, rels: readonly string[]): Promise<boolean> {
  for (const r of rels) {
    if (await stat(join(home, r)).catch(() => undefined)) return true;
  }
  return false;
}

function targetSpec(target: McpMountTarget) {
  const found = TARGETS.find(t => t.target === target);
  if (!found) throw new Error(`不支持的 MCP 挂载目标：${String(target)}`);
  return found;
}

function tomlStr(value: string): string {
  return JSON.stringify(value);
}

function renderTomlBlock(launch: { command: string; args: string[]; env: Record<string, string> }): string {
  const argsList = launch.args.map(tomlStr).join(", ");
  const envLines = Object.entries(launch.env).map(([k, v]) => `${k} = ${tomlStr(v)}`);
  return [
    TOML_START,
    `[mcp_servers.${SERVER_KEY}]`,
    `command = ${tomlStr(launch.command)}`,
    `args = [${argsList}]`,
    "",
    `[mcp_servers.${SERVER_KEY}.env]`,
    ...envLines,
    TOML_END,
  ].join("\n");
}

const conflict = "kada-memory 已被其他服务占用或已被手动修改，已保留原配置";
const mounts = new SerialQueue();

function ownedLaunch(entry: unknown, target: McpMountTarget, dataDir?: string): McpLaunch {
  if (!isObject(entry)) throw new Error(conflict);
  const open = target === "opencode";
  const fields = open ? ["type", "command", "environment", "enabled"] : ["command", "args", "env"];
  if (Object.keys(entry).some(key => !fields.includes(key))) throw new Error(conflict);
  if (open && (entry.type !== "local" || entry.enabled !== true || !Array.isArray(entry.command))) throw new Error(conflict);
  const command = open ? (entry.command as unknown[])[0] : entry.command;
  const args = open ? (entry.command as unknown[]).slice(1) : entry.args;
  const env = open ? entry.environment : entry.env;
  if (typeof command !== "string" || !Array.isArray(args) || !args.every(a => typeof a === "string")
      || !(args.length === 3 || (args.length === 5 && args[0] === "--import"))
      || !/[/\\](?:dist[/\\]memory-mcp\.js|src[/\\]memory-mcp\.ts)$/.test(args.at(-3)!)
      || (dataDir && resolve(args.at(-2)!) !== resolve(dataDir)) || args.at(-1) !== "mount-" + target
      || !isObject(env) || Object.keys(env).length !== 1 || typeof env.KADA_MEMORY_TOKEN !== "string"
      || !/^[a-f0-9]{64}$/.test(env.KADA_MEMORY_TOKEN)) throw new Error(conflict);
  return { command, args, env: { KADA_MEMORY_TOKEN: env.KADA_MEMORY_TOKEN } };
}

function mountDocument(spec: typeof TARGETS[number], raw = "", dataDir?: string) {
  let doc: Record<string, unknown>;
  if (spec.format === "toml") {
    try { doc = parseToml(raw); }
    catch { throw new Error("配置文件 TOML 格式异常，已保留原文件"); }
  } else doc = settingsJson(raw);
  const bucket = spec.format === "toml" ? "mcp_servers" : spec.format === "opencode" ? "mcp" : "mcpServers";
  const servers = doc[bucket] === undefined ? {} : doc[bucket];
  if (!isObject(servers)) throw new Error(bucket + " 不是对象，已保留原配置");
  const previous = SERVER_KEY in servers ? ownedLaunch(servers[SERVER_KEY], spec.target, dataDir) : undefined;
  if (spec.format === "toml") {
    const blocks = raw.match(/^# kada:mcp:start\r?\n[\s\S]*?^# kada:mcp:end(?:\r?\n|$)/gm) ?? [];
    if (blocks.length !== Number(!!previous) || raw.split(TOML_START).length !== blocks.length + 1
        || raw.split(TOML_END).length !== blocks.length + 1
        || (previous && blocks[0]!.replaceAll("\r\n", "\n").trimEnd() !== renderTomlBlock(previous))) throw new Error(conflict);
    return { previous, render(launch?: McpLaunch) {
      const block = launch ? renderTomlBlock(launch) + "\n" : "";
      const next = blocks.length ? raw.replace(blocks[0]!, () => block) : raw + (raw && !raw.endsWith("\n") ? "\n" : "") + block;
      try { parseToml(next); }
      catch { throw new Error("写入后 TOML 将冲突，已保留原配置"); }
      return next;
    } };
  }
  return { previous, render(launch?: McpLaunch) {
    if (launch) {
      servers[SERVER_KEY] = spec.format === "opencode"
        ? { type: "local", command: [launch.command, ...launch.args], environment: launch.env, enabled: true }
        : launch;
    } else delete servers[SERVER_KEY];
    doc[bucket] = servers;
    return JSON.stringify(doc, null, 2) + "\n";
  } };
}

export async function inspectMcpMounts(home: string, dataDir?: string): Promise<McpMountStatus[]> {
  const items = await Promise.all(TARGETS.map(async spec => {
    const file = join(home, spec.rel);
    const detected = (await detectAny(home, spec.detectRels)) || Boolean(await stat(file).catch(() => undefined));
    const common = { target: spec.target, name: spec.name, file, detected };
    try {
      return { ...common, mounted: !!mountDocument(spec, await readExternal(file), dataDir).previous };
    } catch (error) {
      return { ...common, mounted: false, warning: errorText(error) };
    }
  }));
  return items.sort((a, b) => Number(b.mounted) - Number(a.mounted) || Number(b.detected) - Number(a.detected));
}

export async function installMcpMount(options: {
  target: McpMountTarget;
  home: string;
  dataDir: string;
  configPath: string;
  workspace?: string;
  write?: boolean;
}): Promise<McpMountStatus> {
  return mounts.run(async () => {
    const spec = targetSpec(options.target);
    const file = join(options.home, spec.rel);
    const raw = await readExternal(file);
    const { previous, render } = mountDocument(spec, raw, options.dataDir);
    const workspace = options.workspace?.trim();
    let written: string | undefined;
    try {
      await connect(options.dataDir, "mount-" + spec.target, workspace || "*", options.configPath,
        { write: Boolean(workspace && options.write), life: false, handoff: Boolean(workspace) },
        options.home, { previous, async save(launch) {
          const next = render(launch);
          await writeExternal(options.home, file, raw, next);
          written = next;
        } });
    } catch (error) {
      if (written !== undefined) await writeExternal(options.home, file, written, raw);
      throw error;
    }
    return { target: spec.target, name: spec.name, file, detected: true, mounted: true };
  });
}

export async function uninstallMcpMount(options: {
  target: McpMountTarget;
  home: string;
  dataDir: string;
}): Promise<McpMountStatus> {
  return mounts.run(async () => {
    const spec = targetSpec(options.target);
    const file = join(options.home, spec.rel);
    // Revoke even when external configuration is broken or read-only.
    await revoke(options.dataDir, "mount-" + spec.target).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    const detected = await detectAny(options.home, spec.detectRels);
    const status = { target: spec.target, name: spec.name, file, detected, mounted: false };
    try {
      const raw = await readExternal(file);
      const { previous, render } = mountDocument(spec, raw, options.dataDir);
      if (previous) await writeExternal(options.home, file, raw, render());
      return status;
    } catch (error) {
      return { ...status, warning: "MCP 授权已撤销，请检查未清理的配置。" + errorText(error) };
    }
  });
}
