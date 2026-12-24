import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { connect, revoke } from "./memory-access.js";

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
};

const SERVER_KEY = "kada-memory";
const TOML_START = "# kada:mcp:start";
const TOML_END = "# kada:mcp:end";
const TOML_BLOCK_RE = /# kada:mcp:start[\s\S]*?# kada:mcp:end\r?\n?/g;

type ConfigFormat = "toml" | "json" | "opencode";

const TARGETS: ReadonlyArray<{ target: McpMountTarget; name: string; format: ConfigFormat; rel: string; detectRels: readonly string[] }> = [
  { target: "codex", name: "Codex", format: "toml", rel: ".codex/config.toml", detectRels: [".codex"] },
  { target: "claude", name: "Claude Code", format: "json", rel: ".claude.json", detectRels: [".claude", ".claude.json"] },
  { target: "pi", name: "Pi", format: "json", rel: ".pi/agent/mcp.json", detectRels: [".pi/agent", ".pi"] },
  { target: "qwen", name: "Qwen Code", format: "json", rel: ".qwen/settings.json", detectRels: [".qwen", ".qwenworkcn"] },
  { target: "qoder", name: "Qoder", format: "json", rel: ".qoder.json", detectRels: [".qoder", ".qoder-cn", ".qoder.json"] },
  { target: "gemini", name: "Gemini CLI", format: "json", rel: ".gemini/settings.json", detectRels: [".gemini"] },
  { target: "antigravity", name: "Antigravity", format: "json", rel: ".gemini/antigravity/mcp_config.json", detectRels: [".gemini/antigravity", ".antigravity_tools"] },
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

async function atomicWrite(file: string, content: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, content, "utf8");
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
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

async function isMounted(file: string, format: ConfigFormat): Promise<boolean> {
  let raw: string;
  try { raw = await readFile(file, "utf8"); } catch { return false; }
  if (format === "toml") {
    return raw.includes(TOML_START) && raw.includes(TOML_END);
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const servers = format === "opencode" ? parsed.mcp : parsed.mcpServers;
    return Boolean(servers && typeof servers === "object" && !Array.isArray(servers) && SERVER_KEY in servers);
  } catch {
    return false;
  }
}

export async function inspectMcpMounts(home: string): Promise<McpMountStatus[]> {
  const items = await Promise.all(TARGETS.map(async spec => {
    const file = join(home, spec.rel);
    const detected = (await detectAny(home, spec.detectRels)) || Boolean(await stat(file).catch(() => undefined));
    const mounted = await isMounted(file, spec.format);
    return { target: spec.target, name: spec.name, file, detected, mounted };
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
  const spec = targetSpec(options.target);
  const file = join(options.home, spec.rel);
  const agent = `mount-${spec.target}`;
  const scopedWorkspace = options.workspace?.trim() || undefined;
  // Least privilege: global user-level MCP mounts are strictly read-only;
  // write access requires an explicit verified workspace path.
  const allowWrite = Boolean(scopedWorkspace && options.write === true);
  const launch = await connect(
    options.dataDir,
    agent,
    scopedWorkspace ?? "*",
    options.configPath,
    { write: allowWrite, life: false, handoff: Boolean(scopedWorkspace) },
    options.home,
  );

  if (spec.format === "toml") {
    let existing = "";
    try { existing = await readFile(file, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const cleaned = existing.replace(TOML_BLOCK_RE, "").replace(/\s*$/, "");
    const block = renderTomlBlock(launch);
    const next = cleaned ? `${cleaned}\n\n${block}\n` : `${block}\n`;
    await atomicWrite(file, next);
  } else {
    let parsed: Record<string, unknown> = {};
    try {
      const raw = await readFile(file, "utf8");
      if (raw.trim()) {
        const obj = JSON.parse(raw);
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
          throw new Error(`${spec.name} 配置文件不是有效的 JSON 对象，已停止修改`);
        }
        parsed = obj as Record<string, unknown>;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error instanceof SyntaxError ? new Error(`${spec.name} 配置文件 JSON 格式有误，已停止修改以保护原文件`) : error;
      }
    }
    if (spec.format === "opencode") {
      const existingMcp = parsed.mcp && typeof parsed.mcp === "object" && !Array.isArray(parsed.mcp)
        ? { ...(parsed.mcp as Record<string, unknown>) }
        : {};
      existingMcp[SERVER_KEY] = {
        type: "local",
        command: [launch.command, ...launch.args],
        environment: launch.env,
        enabled: true,
      };
      parsed.mcp = existingMcp;
    } else {
      const existingServers = parsed.mcpServers && typeof parsed.mcpServers === "object" && !Array.isArray(parsed.mcpServers)
        ? { ...(parsed.mcpServers as Record<string, unknown>) }
        : {};
      existingServers[SERVER_KEY] = launch;
      parsed.mcpServers = existingServers;
    }
    await atomicWrite(file, JSON.stringify(parsed, null, 2) + "\n");
  }

  return { target: spec.target, name: spec.name, file, detected: true, mounted: true };
}

export async function uninstallMcpMount(options: {
  target: McpMountTarget;
  home: string;
  dataDir: string;
}): Promise<McpMountStatus> {
  const spec = targetSpec(options.target);
  const file = join(options.home, spec.rel);
  const agent = `mount-${spec.target}`;

  if (spec.format === "toml") {
    let existing: string | undefined;
    try { existing = await readFile(file, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (existing !== undefined && existing.includes(TOML_START)) {
      const next = existing.replace(TOML_BLOCK_RE, "").replace(/\s*$/, "");
      await atomicWrite(file, next ? next + "\n" : "");
    }
  } else {
    let raw: string | undefined;
    try { raw = await readFile(file, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (raw !== undefined && raw.trim()) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const doc = parsed as Record<string, unknown>;
          const bucketKey = spec.format === "opencode" ? "mcp" : "mcpServers";
          if (doc[bucketKey] && typeof doc[bucketKey] === "object" && !Array.isArray(doc[bucketKey])) {
            const servers = { ...(doc[bucketKey] as Record<string, unknown>) };
            if (SERVER_KEY in servers) {
              delete servers[SERVER_KEY];
              doc[bucketKey] = servers;
              await atomicWrite(file, JSON.stringify(doc, null, 2) + "\n");
            }
          }
        }
      } catch {
        // Malformed third-party JSON config: leave user file untouched and still revoke Kada's grant below.
      }
    }
  }

  await revoke(options.dataDir, agent).catch(() => {});
  const detected = await detectAny(options.home, spec.detectRels);
  return { target: spec.target, name: spec.name, file, detected, mounted: false };
}
