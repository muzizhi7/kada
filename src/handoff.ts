import { relative, sep } from "node:path";
import { z } from "zod";
import type { TaskStatus } from "./client.js";
import { digest } from "./memory-policy.js";
import { memoryProject } from "./memory-sources.js";
import { redact } from "./user-memory.js";
import { Workspace, type InspectionBudget, type PathSnapshot } from "./workspace.js";
import type { ProjectResult } from "./project-knowledge.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const text = (max: number) => z.string().max(max);
const path = z.string().min(1).max(2048).refine(p => !/[\\:\0]/.test(p) && !p.startsWith("/") &&
  (p === "." || p.split("/").every(part => part && part !== "." && part !== "..")), "Expected a project-relative path");
const snapshot = z.strictObject({ path, bytes: z.number().int().nonnegative(), sha256: hash,
  kind: z.enum(["file", "directory"]), entries: z.number().int().nonnegative().optional() });
const body = z.strictObject({
  schema: z.literal(1), project: hash, taskId: text(80), at: z.number().finite(), objective: text(600), status: text(40),
  confirmation: z.strictObject({ revision: z.number().int().nonnegative(), digest: hash }).optional(),
  criteria: z.array(z.strictObject({ id: z.number().int().positive(), text: text(1000), method: z.enum(["check", "inspect"]) })).max(16),
  constraints: z.array(text(500)).max(24), summary: text(2000), blocker: text(500), next: text(500),
  artifacts: z.array(snapshot).max(32),
  knowledge: z.strictObject({ version: z.string().regex(/^[a-f0-9]{24}$/), entries: z.array(z.strictObject({ id: z.string().regex(/^[a-f0-9]{24}$/), revision: hash })).max(12) }).optional(),
  proofs: z.array(z.strictObject({ id: text(120), command: text(16000).optional(), commandShared: z.boolean(),
    passed: z.boolean(), exitCode: z.number().int().nullable(), inputs: z.array(snapshot).max(32), outputs: z.array(snapshot).max(32) })).max(16),
  omittedProofs: z.number().int().nonnegative(),
});
export const handoffSchema = body.extend({ id: z.string().regex(/^[a-f0-9]{24}$/) }).superRefine((value, ctx) => {
  const { id, ...content } = value;
  if (digest(JSON.stringify(content)).slice(0, 24) !== id || Buffer.byteLength(JSON.stringify(value)) > 65536 ||
      redact(JSON.stringify(value)) !== JSON.stringify(value)) ctx.addIssue({ code: "custom", message: "Invalid or sensitive handoff packet" });
});
export type HandoffPacket = z.infer<typeof handoffSchema>;

/** File hashes and receipts describe historical work. They never satisfy a new task's criteria. */
export async function handoffPacket(task: TaskStatus, knowledge?: z.infer<typeof body>["knowledge"]): Promise<HandoffPacket> {
  const project = await memoryProject(task.workspace);
  if (!project) throw new Error("Handoff project unavailable");
  const workspace = await Workspace.open(project, { create: false });
  const shared = (value: string | undefined, max: number) => redact(value ?? "")
    .replaceAll(task.workspace, "[project]").replaceAll(project, "[project]")
    .replace(/[a-zA-Z]:[\\/][^\s"'<>]+|(?<![\w:/])\/(?!\/)[^\s"'<>]+/g, "[absolute path omitted]")
    .slice(0, max);
  const portable = async (file: PathSnapshot) => {
    const absolute = await workspace.path(file.path);
    return snapshot.parse({ ...file, path: relative(project, absolute).split(sep).join("/") || ".", kind: "kind" in file ? file.kind : "file" });
  };
  const budget: InspectionBudget = { remainingFiles: 256, remainingBytes: 64 * 1024 * 1024, remainingNodes: 1024, deadlineAt: Date.now() + 5000 };
  const artifacts: z.infer<typeof snapshot>[] = [];
  for (const artifact of task.goal?.candidate?.artifacts ?? []) artifacts.push(await portable(await workspace.inspectPath(artifact, task.workspace, budget)));
  const allProofs = Object.values(task.goal?.proofs ?? {});
  const proofs: z.infer<typeof body>["proofs"] = [];
  for (const proof of allProofs.slice(0, 16)) {
    const commandShared = shared(proof.command, 16000) === proof.command;
    proofs.push({ id: proof.id, ...(commandShared ? { command: proof.command } : {}), commandShared,
      passed: proof.passed, exitCode: proof.exitCode,
      inputs: await Promise.all(proof.inputs.map(portable)), outputs: await Promise.all(proof.outputs.map(portable)) });
  }
  const data = body.parse({ schema: 1, project: digest(project), taskId: task.id, at: Date.now(),
    objective: shared(task.goal?.brief?.outcome ?? task.objective, 600), status: task.status,
    ...(task.goal?.confirmation ? { confirmation: { revision: task.goal.confirmation.revision, digest: task.goal.confirmation.digest } } : {}),
    criteria: (task.goal?.brief?.criteria ?? []).map((c, i) => ({ id: i + 1, text: shared(c.text, 1000), method: c.method })),
    constraints: (task.goal?.brief?.scope ?? []).map(s => shared(s, 500)), summary: shared(task.goal?.candidate?.summary, 2000),
    blocker: shared(task.goal?.question ?? task.goal?.reason ?? undefined, 500),
    next: shared(task.goal?.plan.find(s => s.status !== "done")?.title ?? "核查当前文件并确认本次接续范围。", 500),
    artifacts, proofs, omittedProofs: Math.max(0, allProofs.length - proofs.length), ...(knowledge ? { knowledge } : {}) });
  return handoffSchema.parse({ ...data, id: digest(JSON.stringify(data)).slice(0, 24) });
}

export async function inspectHandoff(raw: unknown, workspacePath: string,
  limits: { maxFiles?: number; maxBytes?: number; maxDurationMs?: number } = {}, currentKnowledge?: ProjectResult) {
  const packet = handoffSchema.safeParse(raw);
  if (!packet.success) throw new Error("Invalid handoff packet / 交接包损坏或变化");
  const project = await memoryProject(workspacePath);
  if (!project || digest(project) !== packet.data.project) throw new Error("Handoff belongs to a different project / 项目不匹配");
  const parsed = z.strictObject({ maxFiles: z.number().int().min(1).max(256).default(256),
    maxBytes: z.number().int().min(1).max(64 * 1024 * 1024).default(64 * 1024 * 1024),
    maxDurationMs: z.number().int().min(1).max(5000).default(5000) }).parse(limits);
  const workspace = await Workspace.open(project, { create: false });
  const budget: InspectionBudget = { remainingFiles: parsed.maxFiles, remainingBytes: parsed.maxBytes,
    remainingNodes: 1024, deadlineAt: Date.now() + parsed.maxDurationMs };
  const expected = [...packet.data.artifacts, ...packet.data.proofs.flatMap(p => [...p.inputs, ...p.outputs])];
  const paths = [...new Set(expected.map(f => f.path))];
  const actual = new Map<string, PathSnapshot | "missing" | "unverified">();
  for (const [index, path] of paths.entries()) {
    if (index >= 32) { actual.set(path, "unverified"); continue; }
    try { actual.set(path, await workspace.inspectPath(path, undefined, budget)); }
    catch (error) { actual.set(path, (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unverified"); }
  }
  const files = expected.map(file => {
    const found = actual.get(file.path);
    return { path: file.path, expected: file.sha256, status: !found || typeof found === "string" ? found ?? "unverified" :
      found.sha256 === file.sha256 && found.bytes === file.bytes && ("kind" in found ? found.kind : "file") === file.kind ? "matching" : "changed" };
  });
  const knowledge = packet.data.knowledge ? {
    expectedVersion: packet.data.knowledge.version, currentVersion: currentKnowledge?.current ?? null,
    versionMatching: currentKnowledge ? currentKnowledge.current === packet.data.knowledge.version : null,
    entries: packet.data.knowledge.entries.map(entry => {
      const found = currentKnowledge?.matches?.find(e => e.id === entry.id);
      return { id: entry.id, expected: entry.revision, status: !currentKnowledge ? "unverified" :
        found ? found.revision === entry.revision ? "matching" : "changed" : currentKnowledge.partial ? "unverified" : "unavailable" };
    }),
  } : undefined;
  return { packetId: packet.data.id, checkedAt: Date.now(), executionVerified: false,
    partial: packet.data.omittedProofs > 0 || files.some(f => f.status === "unverified") || !!knowledge?.entries.some(e => e.status === "unverified"), files,
    ...(knowledge ? { knowledge } : {}),
    notice: "文件一致仅表示本次观察的字节相同。历史命令未执行，当前任务验收仍需独立完成。" };
}
