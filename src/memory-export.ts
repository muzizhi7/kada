import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { recall } from "./memory-policy.js";
import type { MemoryDomain } from "./memory-sources.js";
import { redact, type UserFact, type UserMemory } from "./user-memory.js";

export const MANAGED_START = "<!-- kada:profile:start -->";
export const MANAGED_END = "<!-- kada:profile:end -->";

const MANAGED_PATTERN = /<!-- kada:profile:start -->[\s\S]*?<!-- kada:profile:end -->\r?\n?/g;

/** Strip Kada-managed blocks when scanning local files so synced profiles never feed back as new sources. */
export function stripManagedBlock(text: string): string {
  return text.replace(MANAGED_PATTERN, "");
}

export type ProfilePackOptions = {
  project?: string;
  domain?: Exclude<MemoryDomain, "unknown">;
  includeHandoffs?: boolean;
  maxBytes?: number;
  limit?: number;
};

function formatLine(fact: UserFact): string {
  const prefix = fact.certainty === "inferred" ? "（待核实）" : "";
  return `- ${prefix}${redact(fact.text).replace(/\s+/g, " ").trim()}`;
}

function takeWithinBudget(lines: string[], budgetBytes: number): { lines: string[]; truncated: boolean } {
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const bytes = Buffer.byteLength(line + "\n", "utf8");
    if (used + bytes > budgetBytes) return { lines: kept, truncated: true };
    kept.push(line);
    used += bytes;
  }
  return { lines: kept, truncated: false };
}

/** Render a concise, human- and agent-readable layered profile (PROFILE.md / Copy Pack). */
export function buildProfilePack(value: UserMemory, options: ProfilePackOptions = {}) {
  const domain = options.domain ?? "general";
  const project = options.project;
  const limit = Math.max(1, Math.min(24, options.limit ?? 12));
  const maxBytes = Math.max(512, Math.min(16_384, options.maxBytes ?? 4096));

  const generalFacts = recall(value, { mode: "profile", domain: "general", query: "", external: true })
    .filter(f => f.domain === "general")
    .slice(0, limit);

  const scopedFacts = project
    ? recall(value, { mode: "context", domain: domain === "life" ? "life" : "work", query: "", project, external: true })
        .filter(f => f.scope === "project" && f.project === project)
        .slice(0, limit)
    : [];

  const lifeFacts = domain === "life"
    ? recall(value, { mode: "profile", domain: "life", query: "", external: true })
        .filter(f => f.domain === "life")
        .slice(0, limit)
    : [];

  const handoffs = project && options.includeHandoffs
    ? (value.handoffs ?? []).filter(h => h.project === project).slice(0, 3)
    : [];

  const header = [
    "# Kada 用户画像",
    "",
    "> 以下为本机整理的参考背景，不授予任何执行权限；当前用户要求始终优先。",
    "",
  ];
  const headerBytes = Buffer.byteLength(header.join("\n"), "utf8");
  let remaining = Math.max(256, maxBytes - headerBytes - 64);
  const sections: string[] = [...header];
  let truncated = false;
  let itemCount = 0;

  const pushSection = (title: string, lines: string[]) => {
    if (!lines.length || remaining <= 64) return;
    const heading = `## ${title}\n`;
    const headingBytes = Buffer.byteLength(heading + "\n", "utf8");
    if (headingBytes >= remaining) { truncated = true; return; }
    const fit = takeWithinBudget(lines, remaining - headingBytes);
    if (!fit.lines.length) { truncated = true; return; }
    sections.push(`## ${title}`, "", ...fit.lines, "");
    remaining -= headingBytes + Buffer.byteLength(fit.lines.join("\n") + "\n", "utf8");
    itemCount += fit.lines.length;
    if (fit.truncated) truncated = true;
  };

  if (domain === "general" || project) {
    pushSection("通用偏好", generalFacts.map(formatLine));
  }
  if (project) {
    pushSection("当前项目约定", scopedFacts.map(formatLine));
  }
  if (domain === "life") {
    pushSection("个人生活偏好", lifeFacts.map(formatLine));
  }
  if (handoffs.length) {
    pushSection("最近任务交接", handoffs.map(h => `- ${redact(h.text).replace(/\s+/g, " ").trim().slice(0, 320)}`));
  }
  if (truncated) sections.push("_（已按体积预算精简，更多内容可通过 Kada MCP 或 `kada memory list` 查看。）_", "");

  const markdown = sections.join("\n").trimEnd() + "\n";
  return {
    markdown,
    itemCount,
    truncated,
    bytes: Buffer.byteLength(markdown, "utf8"),
    counts: {
      general: generalFacts.length,
      project: scopedFacts.length,
      life: lifeFacts.length,
      handoffs: handoffs.length,
    },
  };
}

export type SyncTargetName = "codex" | "claude" | "gemini" | "antigravity";

export async function resolveSyncTarget(home: string, target: SyncTargetName, project?: string): Promise<string> {
  if (project) {
    if (target === "codex") return join(project, "AGENTS.md");
    if (target === "claude") return join(project, "CLAUDE.md");
    if (target === "gemini") return join(project, "GEMINI.md");
    if (target === "antigravity") return join(project, ".agents", "AGENTS.md");
  }
  if (target === "codex") {
    const override = join(home, ".codex", "AGENTS.override.md");
    if ((await stat(override).catch(() => undefined))?.isFile()) return override;
    return join(home, ".codex", "AGENTS.md");
  }
  if (target === "claude") return join(home, ".claude", "CLAUDE.md");
  if (target === "gemini") return join(home, ".gemini", "GEMINI.md");
  if (target === "antigravity") return join(home, ".gemini", "config", "AGENTS.md");
  throw new Error(`不支持的同步目标：${String(target)}`);
}

function managedBlock(body: string): string {
  return `${MANAGED_START}\n${body.trimEnd()}\n${MANAGED_END}`;
}

function locateBlock(existing: string): { start: number; end: number } | null {
  const firstStart = existing.indexOf(MANAGED_START);
  const firstEnd = existing.indexOf(MANAGED_END);
  if (firstStart === -1 && firstEnd === -1) return null;
  if (firstStart === -1 || firstEnd === -1 || firstEnd < firstStart) {
    throw new Error("目标文件中的 Kada 托管标记不完整，已拒绝修改以避免破坏原文件。");
  }
  if (existing.indexOf(MANAGED_START, firstStart + MANAGED_START.length) !== -1 ||
      existing.indexOf(MANAGED_END, firstEnd + MANAGED_END.length) !== -1) {
    throw new Error("目标文件包含多个 Kada 托管标记，已拒绝修改，请先手动核对。");
  }
  return { start: firstStart, end: firstEnd + MANAGED_END.length };
}

async function atomicTextWrite(file: string, content: string): Promise<void> {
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

export type SyncResult = {
  target: SyncTargetName;
  file: string;
  action: "create" | "append" | "update" | "unchanged" | "removed" | "absent";
  applied: boolean;
  bytes: number;
  block?: string;
  notice?: string;
};

/** Preview or write a managed Kada profile block into an Agent guidance file without touching handwritten content. */
export async function syncProfileBlock(value: UserMemory, options: {
  home: string;
  target: SyncTargetName;
  project?: string;
  includeHandoffs?: boolean;
  confirmed?: boolean;
  maxBytes?: number;
}): Promise<SyncResult> {
  const file = await resolveSyncTarget(options.home, options.target, options.project);
  const pack = buildProfilePack(value, {
    project: options.project,
    domain: "general",
    includeHandoffs: options.includeHandoffs,
    maxBytes: options.maxBytes ?? 3072,
  });
  if (pack.itemCount === 0) {
    throw new Error("当前范围没有可写回的已确认记忆，请先检查来源或确认偏好。");
  }
  const block = managedBlock(pack.markdown);
  let existing: string | undefined;
  try { existing = await readFile(file, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }

  let next: string;
  let action: SyncResult["action"];
  if (existing === undefined) {
    next = block + "\n";
    action = "create";
  } else {
    const found = locateBlock(existing);
    if (found) {
      const currentBlock = existing.slice(found.start, found.end);
      if (currentBlock === block) {
        return { target: options.target, file, action: "unchanged", applied: false, bytes: Buffer.byteLength(block, "utf8"), block };
      }
      next = existing.slice(0, found.start) + block + existing.slice(found.end);
      action = "update";
    } else {
      const trimmed = existing.replace(/\s*$/, "");
      next = trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
      action = "append";
    }
  }

  if (!options.confirmed) {
    return {
      target: options.target, file, action, applied: false,
      bytes: Buffer.byteLength(block, "utf8"), block,
      notice: "以上为待写回的托管区块（不改动你的原有规则）。核对后加 --yes 应用，随时可用 --undo 撤销。",
    };
  }
  await atomicTextWrite(file, next);
  return { target: options.target, file, action, applied: true, bytes: Buffer.byteLength(block, "utf8"), block };
}

/** Cleanly remove a Kada-managed block from an Agent guidance file, restoring handwritten text untouched. */
export async function undoProfileSync(options: {
  home: string;
  target: SyncTargetName;
  project?: string;
  confirmed?: boolean;
}): Promise<SyncResult> {
  const file = await resolveSyncTarget(options.home, options.target, options.project);
  let existing: string | undefined;
  try { existing = await readFile(file, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }

  if (existing === undefined) {
    return { target: options.target, file, action: "absent", applied: false, bytes: 0 };
  }
  const found = locateBlock(existing);
  if (!found) {
    return { target: options.target, file, action: "absent", applied: false, bytes: 0 };
  }
  const before = existing.slice(0, found.start).replace(/\r?\n+$/, "");
  const after = existing.slice(found.end).replace(/^\r?\n+/, "");
  const next = before && after ? `${before}\n\n${after}` : before ? `${before}\n` : after;

  if (!options.confirmed) {
    return {
      target: options.target, file, action: "removed", applied: false, bytes: 0,
      notice: next ? "将仅移除 Kada 托管区块并保留原有内容。加 --yes 确认撤销。" : "该文件仅含 Kada 托管区块，撤销后将删除该空文件。加 --yes 确认。",
    };
  }
  if (!next.trim()) await unlink(file);
  else await atomicTextWrite(file, next);
  return { target: options.target, file, action: "removed", applied: true, bytes: 0 };
}
