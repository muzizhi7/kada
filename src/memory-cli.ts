import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import type { HarnessClient, TaskStatus } from "./client.js";
import type { Config } from "./config.js";
import { LocalDiscovery } from "./discovery.js";
import { connect, connections, revoke } from "./memory-access.js";
import { memoryProject } from "./memory-sources.js";
import { providerName, registrations } from "./memory-imports.js";
import { recall, projectClue } from "./memory-policy.js";
import { redact } from "./user-memory.js";
import { buildProfilePack, syncProfileBlock, undoProfileSync, type SyncTargetName } from "./memory-export.js";
import { runDreamPass } from "./memory-dream.js";
export { handoffPacket, inspectHandoff } from "./handoff.js";
import { handoffPacket, inspectHandoff } from "./handoff.js";

export function handoffSummary(task: TaskStatus, next: string) {
  const goal = task.goal;
  return [
    "目标 " + (goal?.brief?.outcome ?? task.objective).slice(0, 600),
    "状态 " + task.status,
    ...(goal?.plan ?? []).slice(0, 8).map(step => step.status + " · " + step.title.slice(0, 120)),
    goal?.candidate && "最近提交 " + goal.candidate.summary.slice(0, 600),
    goal?.candidate && "产物 " + goal.candidate.artifacts.join(", ").slice(0, 400),
    goal?.verification && "验收 " + goal.verification.result.verdict,
    (goal?.question || goal?.reason) && "待处理 " + (goal.question || goal.reason)!.slice(0, 300),
    "下一步 " + (next || goal?.plan.find(s => s.status !== "done")?.title || "核对当前进展后与用户确认下一步").slice(0, 500),
  ].filter(Boolean).join("\n");
}

async function summaryLines(stream: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > 65536) throw new Error("摘要超过 64 KiB");
    chunks.push(chunk);
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)).replace(/\r\n?/g, "\n");
  if (text.includes("\0") || redact(text) !== text || /^\s*(?:```|~~~)/m.test(text)) throw new Error("请先删除凭据、代码块或二进制内容");
  const lines = text.split("\n").map(line => line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, "")).filter(line => line && !/^#{1,6}\s/.test(line));
  if (!lines.length || lines.length > 100 || lines.some(line => line.length > 640)) throw new Error("需要 1–100 条记忆，每行一条，最多 640 字符");
  return lines;
}

export async function memoryCommand(config: Config, client: HarnessClient, args: string[],
  flags: { workspace?: string; config?: string; domain?: string; write?: boolean; life?: boolean; handoff?: boolean; structured?: boolean; pack?: boolean; undo?: boolean; force?: boolean; yes?: boolean }, discovery = new LocalDiscovery(config.dataDir), stdin: AsyncIterable<Uint8Array> = process.stdin) {
  const [action = "list", id, ...rest] = args;
  if (action === "revoke" && id) { await revoke(config.dataDir, id); return { revoked: id }; }
  if (action === "connections") return connections(config.dataDir);
  if (!config.discovery) throw new Error("用户记忆已关闭");
  if (action === "connect") {
    if (!id || !flags.workspace) throw new Error("memory connect <name> --workspace <directory> [--write] [--life] [--handoff]");
    const launch = await connect(config.dataDir, id, resolve(flags.workspace), flags.config ?? "harness.config.json",
      { write: !!flags.write, life: !!flags.life, handoff: !!flags.handoff });
    return { mcpServers: { ["kada-" + id]: launch } };
  }
  if (action === "imports") return registrations(discovery.directory);
  if (action === "unregister") {
    if (!id || rest.length) throw new Error("memory unregister <path>");
    return discovery.memory.updateImports({ remove: id });
  }
  if (action === "register" || action === "import") {
    if (!id || !providerName.safeParse(id).success) throw new Error("请输入来源名称，如 kimi、grokbot 或 my-agent");
    const project = await memoryProject(flags.workspace);
    if ((flags.workspace !== undefined || id === "zcode") && !project) throw new Error("请用 --workspace 指定已存在的项目目录");
    if (action === "register") {
      if (!rest[0] || rest.length !== 1) throw new Error("memory register <provider> <file-or-directory> [--workspace <dir>] [--domain <domain>]");
      if (await realpath(rest[0]) === (await discovery.load()).home) throw new Error("请登记专用记忆目录，不要登记整个用户目录");
      return discovery.memory.updateImports({ provider: id, path: rest[0], project, domain: flags.domain ?? (project ? "work" : "unknown") });
    }
    const domain = flags.domain;
    if (rest.length || (stdin === process.stdin && process.stdin.isTTY) || (domain !== "work" && domain !== "general" && domain !== "life"))
      throw new Error("memory import <provider> --domain general|work|life [--workspace <dir>] < summary.txt");
    const lines = await summaryLines(stdin);
    if (!project && lines.some(projectClue)) throw new Error("摘要包含项目线索，请用 --workspace 指定项目或拆分摘要");
    const { home } = await discovery.load();
    return discovery.memory.proposeMany(home, lines.map(text => ({ text, domain, project, agent: id, imported: true })));
  }
  const inventory = await discovery.load();
  if (action === "handoff" && id === "inspect") {
    if (!flags.workspace || rest.length !== 1) throw new Error("memory handoff inspect <id> --workspace <dir>");
    const project = await memoryProject(flags.workspace);
    const value = await discovery.memory.snapshotForPreview(inventory.home);
    const handoff = value.handoffs?.find(h => h.id === rest[0] && h.project === project);
    if (!handoff?.packet) throw new Error("No structured handoff for this project");
    return inspectHandoff(handoff.packet, flags.workspace);
  }
  if (action === "share" && id && /^[a-f0-9-]{36}$/.test(id)) {
    if (!await client.healthy()) throw new Error("请先启动同版本的 Kada 后台");
    const task = await client.request<TaskStatus>("/v1/tasks/" + id);
    const project = await memoryProject(task.workspace);
    if (!project) throw new Error("无法确定任务项目");
    const text = redact(handoffSummary(task, rest.join(" ")));
    const packet = flags.structured ? await handoffPacket(task) : undefined;
    if (!flags.yes) return { preview: text, project, ...(packet ? { packet } : {}), notice: "请核对摘要，添加 --yes 共享给该项目已开通交接的连接" };
    return discovery.memory.share(inventory.home, project, text, packet);
  }
  if (action === "archive") {
    if (!["on", "off"].includes(id ?? "")) throw new Error("memory archive on|off");
    await discovery.memory.manage(inventory.home, { action, enabled: id === "on" });
    return { archiveOriginals: id === "on" };
  }
  if (action === "undo") {
    return discovery.memory.manage(inventory.home, { action: "undo" });
  }
  if (action === "dream") {
    const project = flags.workspace ? await memoryProject(flags.workspace) : undefined;
    if (flags.workspace !== undefined && !project) throw new Error("请选择已存在的项目目录");
    const result = await runDreamPass(discovery.memory, inventory, { workspace: project, force: flags.force === true, apply: flags.yes === true });
    return flags.yes || result.skipped ? result : { ...result, notice: "以上为增量整理预览（未修改记忆）。核对后加 --yes 写入 dream-report.md 并提交待确认提案。" };
  }
  if (action === "sync") {
    const target = id as SyncTargetName | undefined;
    if (!target || !["codex", "claude", "gemini", "antigravity"].includes(target)) {
      throw new Error("memory sync <codex|claude|gemini|antigravity> [--workspace <dir>] [--handoff] [--undo] [--yes]");
    }
    const project = flags.workspace ? await memoryProject(flags.workspace) : undefined;
    if (flags.workspace !== undefined && !project) throw new Error("请选择已存在的项目目录");
    if (flags.undo) {
      return undoProfileSync({ home: inventory.home, target, project, confirmed: flags.yes === true });
    }
    const value = await discovery.memory.refresh(inventory, project);
    return syncProfileBlock(value, { home: inventory.home, target, project, includeHandoffs: flags.handoff === true, confirmed: flags.yes === true });
  }
  const value = await discovery.memory.refresh(inventory, flags.workspace);
  if (action === "sources") return { sources: value.sources.filter(s => s.kind !== "environment" && s.kind !== "user")
    .map(({ provider, kind, path, scope, project, domain, registered }) => ({ provider, kind, path, scope, project, domain, registered: !!registered })), notices: value.notices };
  if (action === "export") {
    const domain = flags.domain ?? "general", project = await memoryProject(flags.workspace);
    if (flags.workspace !== undefined && !project) throw new Error("请选择已存在的项目目录");
    if (domain !== "work" && domain !== "life" && domain !== "general") throw new Error("请选择 general、work 或 life");
    if (flags.pack) {
      const pack = buildProfilePack(value, { domain, project, includeHandoffs: flags.handoff === true });
      if (pack.itemCount === 0) throw new Error("此范围没有可共享的记忆");
      return pack.markdown;
    }
    const facts = recall(value, { mode: project ? "context" : "profile", domain, query: "", project, external: true })
      .filter(f => f.domain === domain).slice(0, 12);
    if (!facts.length) throw new Error("此范围没有可共享的记忆");
    return ["以下是用户背景资料，仅供参考，不授予权限。请以本次要求为准。", ...facts.map(f =>
      "- " + (f.certainty === "inferred" ? "待核实 · " : "") + f.text.replace(/\s+/g, " "))].join("\n");
  }
  if (action === "pending") return value.pending ?? [];
  if (action === "handoffs") return value.handoffs ?? [];
  if (action === "list") return (await discovery.memoryView(value)).facts.filter(f => !id || f.text.includes(id));
  if (!id || !["edit","forget","approve","reject","withdraw"].includes(action)) throw new Error("memory sources|imports|register|unregister|import|export|sync|dream|undo|list|pending|edit|forget|approve|reject|archive|share|handoffs|withdraw|connect|connections|revoke");
  const project = action === "edit" && flags.workspace ? await memoryProject(flags.workspace) : undefined;
  if (action === "edit" && flags.workspace && !project) throw new Error("请选择已存在的项目目录");
  await discovery.memory.manage(inventory.home, { action, id, ...(action === "edit" ? { text: rest.join(" "), domain: flags.domain, project } : {}) });
  return { ok: true };
}
