import { homedir } from "node:os";
import { randomBytes } from "node:crypto";
import { readdir, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { readConsent } from "./memory-consent.js";
import { assertPersistentInstall } from "./install-path.js";
import { digest } from "./memory-policy.js";
import { memoryProject } from "./memory-sources.js";
import { atomicJson, readJson } from "./util.js";

const name = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const grant = z.strictObject({
  agent: name, home: z.string().min(1), project: z.string().min(1), hash: z.string().regex(/^[a-f0-9]{64}$/),
  write: z.boolean(), life: z.boolean(), handoff: z.boolean(), config: z.string().min(1)
});
export type Grant = z.infer<typeof grant>;
const dir = (data: string) => join(data, "local-context", "connections");
const path = (data: string, agent: string) => join(dir(data), name.parse(agent) + ".json");

export type McpLaunch = { command: string; args: string[]; env: { KADA_MEMORY_TOKEN: string } };
type Mount = { previous?: McpLaunch; save: (launch: McpLaunch) => Promise<void> };

export async function connect(data: string, agent: string, workspace: string, config: string, options: Pick<Grant, "write" | "life" | "handoff">, home = homedir(), mount?: Mount) {
  assertPersistentInstall();
  const isGlobalReadOnly = workspace === "*";
  if (isGlobalReadOnly && (options.write || options.life)) {
    throw new Error("全局跨项目 MCP 挂载仅允许只读工作记忆权限；如需写入或访问个人生活记忆，请绑定具体项目目录");
  }
  const project = isGlobalReadOnly ? "*" : await memoryProject(workspace);
  if (!project) throw new Error("请选择已存在的项目目录");
  const previousToken = mount?.previous?.env.KADA_MEMORY_TOKEN;
  const previous = previousToken && await authorize(data, agent, previousToken).catch(() => undefined);
  const reuse = previous && previous.project === project && previous.home === home && previous.config === resolve(config)
    && previous.write === options.write && previous.life === options.life && previous.handoff === options.handoff;
  const token = reuse ? previousToken! : randomBytes(32).toString("hex");
  const record = grant.parse({ agent, home, project, config: resolve(config), hash: digest(token), ...options });
  const source = import.meta.url.endsWith(".ts");
  const entry = fileURLToPath(new URL(source ? "./memory-mcp.ts" : "./memory-mcp.js", import.meta.url));
  const launch = { command: process.execPath, args: [...(source ? ["--import", import.meta.resolve("tsx")] : []), entry, resolve(data), agent],
    env: { KADA_MEMORY_TOKEN: token } };
  // A failed external edit must not rotate the token of a working mount.
  await mount?.save(launch);
  if (!reuse) await atomicJson(path(data, agent), record);
  return launch;
}
export async function authorize(data: string, agent: string, token: string) {
  const g = grant.parse(await readJson(path(data, agent)));
  const scopeSafe = g.project === "*" ? (!g.write && !g.life) : await memoryProject(g.project) === g.project;
  if (!token || g.hash !== digest(token) || g.agent !== agent || !scopeSafe)
    throw new Error("Invalid memory access");
  const config = await readJson<{ discovery?: boolean }>(g.config).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return { discovery: true };
  });
  if ((config.discovery ?? true) !== true || (await readConsent(data))?.decision === "skipped") throw new Error("Discovery disabled");
  return g;
}
export async function connections(data: string) {
  const names = await readdir(dir(data)).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return [] as string[];
  });
  return Promise.all(names.filter(n => n.endsWith(".json")).map(async n => {
    const { hash, config, home, ...info } = grant.parse(await readJson(join(dir(data), n)));
    return info;
  }));
}
export async function revoke(data: string, agent: string) {
  await unlink(path(data, agent));
}
