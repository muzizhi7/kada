import { recordKey, projectKey } from "./project-key.js";
import { join } from "node:path";
import { z } from "zod";
import { digest } from "./memory-policy.js";
import { redact } from "./redact.js";
import { atomicJson, readJson, SerialQueue } from "./util.js";

export const continuityEntrySchema = z.strictObject({
  id: z.string().regex(/^[a-f0-9]{16}$/),
  project: z.string().trim().min(1).max(120),
  projectPath: z.string().min(1).max(4096).optional(),
  legacyProjectPath: z.string().min(1).max(4096).optional(),
  lastAgent: z.string().trim().min(1).max(48),
  updatedAt: z.number(),
  summary: z.string().trim().min(4).max(320),
  decisions: z.array(z.string().trim().min(2).max(200)).max(5),
  nextSteps: z.array(z.string().trim().min(2).max(200)).max(5),
});

export type ContinuityEntry = z.infer<typeof continuityEntrySchema>;

const storeSchema = z.strictObject({
  version: z.literal(1),
  updatedAt: z.number(),
  entries: z.array(continuityEntrySchema).max(12),
});

export type ContinuityStoreData = z.infer<typeof storeSchema>;

export class ContinuityStore {
  private readonly file: string;
  private readonly queue = new SerialQueue();

  constructor(dataDir: string) {
    this.file = join(dataDir, "local-context", "memory-continuity.json");
  }

  async read(): Promise<ContinuityStoreData> {
    try {
      const data = storeSchema.parse(await readJson(this.file));
      for (const entry of data.entries) {
        // A name-keyed summary could have inherited another repository's path.
        if (entry.projectPath && entry.id === digest(entry.project.toLowerCase()).slice(0, 16)) {
          entry.legacyProjectPath = entry.projectPath;
          delete entry.projectPath;
        }
      }
      return data;
    } catch {
      return { version: 1, updatedAt: 0, entries: [] };
    }
  }

  async upsertMany(
    items: Array<Omit<ContinuityEntry, "id" | "updatedAt"> & { updatedAt?: number }>,
    now = Date.now(),
  ): Promise<ContinuityStoreData> {
    return this.queue.run(async () => {
      const current = await this.read();
      const byProject = new Map<string, ContinuityEntry>();
      for (const e of current.entries) byProject.set(recordKey(e), e);
      for (const raw of items) {
        const project = redact(raw.project).trim().slice(0, 120);
        const summary = redact(raw.summary).trim().slice(0, 320);
        if (!project || summary.length < 4 || summary.includes("[凭据内容已省略]")) continue;
        if (raw.projectPath && raw.projectPath.length > 4096) continue;
        const key = projectKey(project, raw.projectPath);
        const entry: ContinuityEntry = continuityEntrySchema.parse({
          id: digest(key).slice(0, 16),
          project,
          ...(raw.projectPath ? { projectPath: raw.projectPath } : {}),
          lastAgent: raw.lastAgent.trim().slice(0, 48) || "Agent",
          updatedAt: raw.updatedAt ?? now,
          summary,
          decisions: (raw.decisions ?? []).map(d => redact(d).trim().slice(0, 200)).filter(d => d.length >= 2 && !d.includes("[凭据内容已省略]")).slice(0, 5),
          nextSteps: (raw.nextSteps ?? []).map(d => redact(d).trim().slice(0, 200)).filter(d => d.length >= 2 && !d.includes("[凭据内容已省略]")).slice(0, 5),
        });
        byProject.set(key, entry);
      }
      const entries = [...byProject.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8);
      const next: ContinuityStoreData = { version: 1, updatedAt: now, entries };
      await atomicJson(this.file, next);
      return next;
    });
  }

  async remove(id: string): Promise<ContinuityStoreData> {
    return this.queue.run(async () => {
      const current = await this.read();
      const next: ContinuityStoreData = {
        version: 1,
        updatedAt: Date.now(),
        entries: current.entries.filter(e => e.id !== id),
      };
      await atomicJson(this.file, next);
      return next;
    });
  }

  async replace(entries: ContinuityEntry[]): Promise<ContinuityStoreData> {
    return this.queue.run(async () => {
      const next: ContinuityStoreData = { version: 1, updatedAt: Date.now(), entries: entries.slice(0, 8) };
      await atomicJson(this.file, next);
      return next;
    });
  }
}

export function formatContinuityPack(entry: ContinuityEntry): string {
  const lines = [
    `# 跨 Agent 接力上下文 · ${entry.project}`,
    "",
    `> 最近活跃工具：${entry.lastAgent}${entry.projectPath ? ` · 路径：${entry.projectPath}` : ""}`,
    "",
    `## 当前进展`,
    entry.summary,
    "",
  ];
  if (entry.decisions.length) {
    lines.push("## 已定决策与约束（请沿用，避免重复讨论）", ...entry.decisions.map(d => `- ${d}`), "");
  }
  if (entry.nextSteps.length) {
    lines.push("## 建议下一步", ...entry.nextSteps.map(s => `- ${s}`), "");
  }
  return lines.join("\n").trimEnd() + "\n";
}
