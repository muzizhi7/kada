import { realpath, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { HarnessClient, TaskStatus } from "./client.js";
import type { Config } from "./config.js";
import { LocalDiscovery } from "./discovery.js";
import { connect, connections, revoke } from "./memory-access.js";
import { memoryProject } from "./memory-sources.js";
import { providerName, registrations } from "./memory-imports.js";
import { recall, projectClue } from "./memory-policy.js";
import { redact } from "./user-memory.js";
import { knowledgeTask } from "./knowledge-consolidation.js";
import { readPortableFile, writePortableDirectory, portableWriter } from "./memory-portable.js";
import { gitKnowledgeEvidence } from "./knowledge-git.js";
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

async function jsonInput(stream: AsyncIterable<Uint8Array>): Promise<Record<string, unknown>> {
  const chunks: Uint8Array[] = []; let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > 65536) throw new Error("Project request exceeds 64 KiB");
    chunks.push(chunk);
  }
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  if (!value || Array.isArray(value) || typeof value !== "object") throw new Error("Expected a project JSON object");
  return value as Record<string, unknown>;
}

export async function memoryCommand(config: Config, client: HarnessClient, args: string[],
  flags: { workspace?: string; config?: string; domain?: string; write?: boolean; life?: boolean; handoff?: boolean; structured?: boolean; yes?: boolean }, discovery = new LocalDiscovery(config.dataDir), stdin: AsyncIterable<Uint8Array> = process.stdin) {
  const [action = "list", id, ...rest] = args;
  if (action === "revoke" && id) { await revoke(config.dataDir, id); return { revoked: id }; }
  if (action === "connections") return connections(config.dataDir);
  if (!config.discovery) throw new Error("用户记忆已关闭");
  if (action === "project") {
    if (!flags.workspace) throw new Error("memory project requires --workspace <项目目录>");
    const project = await memoryProject(flags.workspace);
    if (!project) throw new Error("请选择已存在的项目目录");
    const inventory = await discovery.load();
    if (id === "git") return gitKnowledgeEvidence(project, { paths: rest });
    if (id === "quick-start") {
      if (rest.length !== 1) throw new Error("memory project quick-start <selection.json> --workspace <dir> [--yes]");
      const selection = JSON.parse(await readFile(resolve(rest[0]!), "utf8"));
      return discovery.memory.quickStart(inventory, { ...selection, project }, flags.yes === true);
    }
    if (id === "export" || id === "import") {
      if (rest.length !== 1) throw new Error("memory project export <sync-directory> | import <package.json> --workspace <dir> [--yes]");
      if (id === "export") {
        const packet = await discovery.memory.exportProject(inventory.home, project);
        if (!flags.yes) return { id: packet.id, facts: packet.facts.length, versions: packet.state.versions.length, target: resolve(rest[0]!), notice: "核对导出范围后添加 --yes。来源路径、凭据和共享授权不会导出。" };
        return writePortableDirectory(resolve(rest[0]!), await portableWriter(discovery.memory.directory), packet);
      }
      const packet = await readPortableFile(resolve(rest[0]!));
      if (!flags.yes) return { id: packet.id, facts: packet.facts.length, versions: packet.state.versions.length, target: project, notice: "首次导入需空项目，同一写者可更新未改动副本。核对后添加 --yes，保留历史和遗忘控制，采集保持关闭。" };
      return discovery.memory.importProject(inventory.home, project, packet);
    }
    await discovery.memory.refresh(inventory, project);
    const [target] = rest;
    if (rest.length > 1) throw new Error("Unexpected project command arguments");
    if (id === "organize") {
      if (target || (stdin === process.stdin && process.stdin.isTTY)) throw new Error("Supply selected ids and preview digest on stdin");
      const input = await jsonInput(stdin), ids = knowledgeTask.shape.ids.parse(input.ids);
      const preview = await discovery.memory.project(inventory.home, project, { action: "selection", ids });
      if (!flags.yes) return { ...preview, model: config.model ?? null,
        budget: { costLimit: config.maxEstimatedCostUsd ?? 1, tokenLimit: Math.min(config.maxTotalTokens ?? 16000, 16000),
          maxDurationMs: Math.min(config.maxDurationMs, 120000), maxRequests: 4, maxOutputTokens: 2048 },
        notice: "核对所选材料、模型与预算。将 selectionDigest 作为 digest 随 ids 输入，并添加 --yes 开始。仅保存草稿，发布另行确认。" };
      const task = knowledgeTask.parse(input);
      if (task.digest !== preview.selectionDigest) throw new Error("预览 digest 已变化，请重新预览");
      if (!await client.healthy()) throw new Error("请先启动同版本的 Kada 后台");
      return client.request("/v1/project-knowledge/organize", "POST", { workspace: project, ...task, confirmed: true });
    }
    let request: Record<string, unknown>;
    if (["offer", "draft", "validity", "reconfirm", "conflict", "resolve", "diff"].includes(id ?? "")) {
      if (target || (stdin === process.stdin && process.stdin.isTTY)) throw new Error("Supply a project JSON request on stdin");
      request = { ...await jsonInput(stdin), action: id };
    } else if (id === "capture") {
      if (target !== "on" && target !== "off") throw new Error("memory project capture on|off --workspace <dir>");
      request = { action: "capture", enabled: target === "on" };
    } else if (["preview", "publish", "rollback", "forget", "reject"].includes(id ?? "")) {
      if (!target) throw new Error("Expected a project draft, version or entry ID");
      if (id === "rollback" && !flags.yes) return { preview: target, notice: "核对版本后添加 --yes 回滚", ...await discovery.memory.project(inventory.home, project, { action: "history" }) };
      request = { action: id === "publish" && !flags.yes ? "preview" : id, id: target };
    } else if (id === "read") request = { action: "read", level: target ?? "index" };
    else if (id === "status" || id === "candidates" || id === "history") {
      if (target) throw new Error("Unexpected project command arguments");
      request = { action: id === "candidates" ? "status" : id };
    } else throw new Error("memory project status|capture|candidates|offer|draft|organize|preview|publish|history|rollback|forget|reject|read|validity|reconfirm|conflict|resolve|diff|git|quick-start|export|import");
    if (request.action === "publish" && await client.healthy()) {
      return client.request("/v1/project-knowledge", "POST", { workspace: project, request, confirmed: true });
    }
    const result = await discovery.memory.project(inventory.home, project, request);
    return id === "publish" && !flags.yes ? { ...result, notice: "核对条目后添加 --yes 发布；本草稿将替换当前项目知识选择" } : result;
  }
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
    const current = await discovery.memory.project(inventory.home, project!, { action: "read", level: "index", limit: 12, maxBytes: 32768,
      ...(handoff.packet.knowledge ? { ids: handoff.packet.knowledge.entries.map(e => e.id) } : {}) });
    return inspectHandoff(handoff.packet, flags.workspace, {}, current);
  }
  if (action === "share" && id && /^[a-f0-9-]{36}$/.test(id)) {
    if (!await client.healthy()) throw new Error("请先启动同版本的 Kada 后台");
    const task = await client.request<TaskStatus>("/v1/tasks/" + id);
    const project = await memoryProject(task.workspace);
    if (!project) throw new Error("无法确定任务项目");
    const text = redact(handoffSummary(task, rest.join(" ")));
    const index = flags.structured ? await discovery.memory.project(inventory.home, project, { action: "read", level: "index", limit: 12 }) : undefined;
    const packet = flags.structured ? await handoffPacket(task, index?.current ? { version: index.current, entries: (index.matches ?? []).map(e => ({ id: e.id, revision: e.revision })) } : undefined) : undefined;
    if (!flags.yes) return { preview: text, project, ...(packet ? { packet } : {}), notice: "请核对摘要，添加 --yes 共享给该项目已开通交接的连接" };
    return discovery.memory.share(inventory.home, project, text, packet);
  }
  if (action === "archive") {
    if (!["on", "off"].includes(id ?? "")) throw new Error("memory archive on|off");
    await discovery.memory.manage(inventory.home, { action, enabled: id === "on" });
    return { archiveOriginals: id === "on" };
  }
  const value = await discovery.memory.refresh(inventory, flags.workspace);
  if (action === "sources") return { sources: value.sources.filter(s => s.kind !== "environment" && s.kind !== "user")
    .map(({ provider, kind, path, scope, project, domain, registered }) => ({ provider, kind, path, scope, project, domain, registered: !!registered })), notices: value.notices };
  if (action === "export") {
    const domain = flags.domain ?? "general", project = await memoryProject(flags.workspace);
    if (flags.workspace !== undefined && !project) throw new Error("请选择已存在的项目目录");
    if (domain !== "work" && domain !== "life" && domain !== "general") throw new Error("请选择 general、work 或 life");
    const facts = recall(value, { mode: project ? "context" : "profile", domain, query: "", project, external: true })
      .filter(f => f.domain === domain).slice(0, 12);
    if (!facts.length) throw new Error("此范围没有可共享的记忆");
    return ["以下是用户背景资料，仅供参考，不授予权限。请以本次要求为准。", ...facts.map(f =>
      "- " + (f.certainty === "inferred" ? "待核实 · " : "") + f.text.replace(/\s+/g, " "))].join("\n");
  }
  if (action === "pending") return value.pending ?? [];
  if (action === "handoffs") return value.handoffs ?? [];
  if (action === "list") return (await discovery.memoryView(value)).facts.filter(f => !id || f.text.includes(id));
  if (!id || !["edit","forget","approve","reject","withdraw"].includes(action)) throw new Error("memory sources|imports|register|unregister|import|export|list|pending|edit|forget|approve|reject|archive|share|handoffs|withdraw|connect|connections|revoke");
  const project = action === "edit" && flags.workspace ? await memoryProject(flags.workspace) : undefined;
  if (action === "edit" && flags.workspace && !project) throw new Error("请选择已存在的项目目录");
  await discovery.memory.manage(inventory.home, { action, id, ...(action === "edit" ? { text: rest.join(" "), domain: flags.domain, project } : {}) });
  return { ok: true };
}
