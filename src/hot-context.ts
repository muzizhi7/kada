import { currentHistory, rangeKey } from "./history-notes.js";
import { splitSessionProgress } from "./session-progress.js";
import { normalizePathKey, sameProjectPath } from "./project-key.js";
export { normalizePathKey } from "./project-key.js";
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { digest } from "./memory-policy.js";
import { redact } from "./redact.js";
import type { HarvestedSession } from "./session-harvester.js";
import { atomicJson, readJson } from "./util.js";

const execFileAsync = promisify(execFile);

export const hotCapsuleSchema = z.strictObject({
  id: z.string().regex(/^[a-f0-9]{16}$/),
  project: z.string().min(1).max(120),
  projectPath: z.string().max(4096).optional(),
  sessionCount: z.number().int().positive().optional(),
  lastAgent: z.string().min(1).max(40),
  updatedAt: z.number(),
  branch: z.string().max(80).optional(),
  dirtyCount: z.number().int().nonnegative(),
  dirtyFiles: z.array(z.string().max(180)).max(12),
  editedSymbols: z.array(z.string().max(100)).max(8).default([]),
  recentCommits: z.array(z.string().max(160)).max(3),
  recentRequests: z.array(z.string().max(220)).max(3),
  lastOutcome: z.string().max(320).optional(),
  priorProgress: z.string().max(320).optional(),
  recentFixes: z.array(z.string().max(260)).max(3),
  verifiedFindings: z.array(z.string().max(240)).max(3).default([]),
});

export type HotCapsule = z.infer<typeof hotCapsuleSchema>;

const hotStoreSchema = z.strictObject({
  version: z.literal(1),
  updatedAt: z.number(),
  full: z.boolean().optional(),
  scope: z.string().optional(),
  capsules: z.array(hotCapsuleSchema),
});

export type HotCapsuleStoreData = z.infer<typeof hotStoreSchema>;

const PROVIDER_NAMES: Record<HarvestedSession["provider"], string> = {
  codex: "Codex",
  claude: "Claude Code",
  antigravity: "Antigravity",
  pi: "Pi",
  qoder: "Qoder",
  qwenwork: "QwenWork",
};

const RESERVED_SYMBOL_WORDS = new Set([
  "export", "default", "public", "private", "protected", "static", "final", "abstract",
  "async", "override", "readonly", "class", "interface", "type", "enum", "struct",
  "function", "const", "let", "var", "void", "return", "import", "from", "new",
]);

function extractEditedSymbols(diffOut: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of diffOut.split(/\r?\n/)) {
    const m = /^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@\s+(.+)$/.exec(line);
    if (!m?.[1]) continue;
    const raw = m[1].trim();
    const stripped = raw.replace(/^(?:(?:export|default|public|private|protected|static|final|abstract|async|override|readonly)\s+)+/i, "");
    const symMatch = /^(?:(?:function|class|interface|type|def|struct|enum|record)\s+([A-Za-z_][A-Za-z0-9_.:-]{1,64})|(?:const|let)\s+([A-Za-z_][A-Za-z0-9_]{1,48})\s*=|([A-Za-z_][A-Za-z0-9_]{2,48})\s*\(|(#{1,3}\s+.{3,48}))/.exec(stripped);
    const label = (symMatch?.[1] || symMatch?.[2] || symMatch?.[3] || symMatch?.[4] || "").trim();
    if (!label || label.length < 3 || RESERVED_SYMBOL_WORDS.has(label.toLowerCase())) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label.slice(0, 80));
    if (out.length >= 6) break;
  }
  return out;
}

async function gitInspect(dirPath: string): Promise<{
  branch?: string;
  dirtyCount: number;
  dirtyFiles: string[];
  editedSymbols: string[];
  recentCommits: string[];
}> {
  try {
    const st = await stat(join(dirPath, ".git")).catch(() => undefined);
    if (!st) return { dirtyCount: 0, dirtyFiles: [], editedSymbols: [], recentCommits: [] };
    const opts = { cwd: dirPath, timeout: 1500, windowsHide: true, maxBuffer: 256 * 1024 };
    const [branchRes, statusRes, numstatRes, diffRes, logRes] = await Promise.all([
      execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], opts).catch(() => ({ stdout: "" })),
      execFileAsync("git", ["status", "--short", "--untracked-files=normal"], opts).catch(() => ({ stdout: "" })),
      execFileAsync("git", ["diff", "--numstat"], opts).catch(() => ({ stdout: "" })),
      execFileAsync("git", ["diff", "-U0", "--no-color"], { ...opts, maxBuffer: 512 * 1024 }).catch(() => ({ stdout: "" })),
      execFileAsync("git", ["log", "-n", "3", "--format=%h %s"], opts).catch(() => ({ stdout: "" })),
    ]);
    const branch = branchRes.stdout.trim().slice(0, 80) || undefined;
    const numstat = new Map<string, string>();
    for (const l of numstatRes.stdout.split(/\r?\n/)) {
      const parts = l.split("\t");
      if (parts.length >= 3 && /^\d+$/.test(parts[0]!) && /^\d+$/.test(parts[1]!)) {
        numstat.set(parts[2]!.trim().replace(/^"(.*)"$/, "$1"), `+${parts[0]}/-${parts[1]}`);
      }
    }

    const parsedEntries = statusRes.stdout
      .split(/\r?\n/)
      .map(l => l.trimEnd())
      .filter(l => l.length >= 4)
      .map(l => {
        const file = l.slice(3).trim().replace(/^"(.*)"$/, "$1");
        const code = l.slice(0, 2).trim() || "M";
        return { code, file };
      })
      .filter(({ file }) => !/^(?:\.idea\/|NUL$|nul$|node_modules\/|dist\/|target\/|__pycache__\/)/i.test(file));

    // Sort dirty files by real disk mtime descending so the most recently touched files appear first!
    const withMtime = await Promise.all(
      parsedEntries.slice(0, 60).map(async entry => {
        const fStat = await stat(join(dirPath, entry.file)).catch(() => undefined);
        const isTracked = entry.code !== "??";
        const delta = numstat.get(entry.file);
        return {
          ...entry,
          delta,
          mtimeMs: fStat?.mtimeMs ?? 0,
          rank: (isTracked ? 1 : 0) * 1e13 + (fStat?.mtimeMs ?? 0),
        };
      }),
    );
    withMtime.sort((a, b) => b.mtimeMs - a.mtimeMs || b.rank - a.rank);

    const dirtyFiles = withMtime
      .slice(0, 10)
      .map(e => `${e.code} ${e.file}${e.delta ? ` (${e.delta})` : ""}`.slice(0, 160));

    const editedSymbols = extractEditedSymbols(diffRes.stdout);
    const recentCommits = logRes.stdout
      .split(/\r?\n/)
      .map(l => redact(l).trim().slice(0, 140))
      .filter(l => l.length >= 4 && !l.includes("[凭据内容已省略]"))
      .slice(0, 3);
    return { branch, dirtyCount: parsedEntries.length, dirtyFiles, editedSymbols, recentCommits };
  } catch {
    return { dirtyCount: 0, dirtyFiles: [], editedSymbols: [], recentCommits: [] };
  }
}

/**
 * Live Cross-Agent Working Context Capsules.
 * Combines each active repository's real-time git dirty state with the latest session across
 * all 6 local AI tools (Codex, Claude Code, Antigravity, Pi, Qoder, QwenWork) so switching tools
 * mid-task requires zero re-explanation.
 */
export class HotCapsuleStore {
  readonly file: string;

  constructor(private readonly dataDir: string) {
    this.file = join(dataDir, "local-context", "hot-capsules.json");
  }

  async read(): Promise<HotCapsuleStoreData> {
    try {
      const raw = await readJson<unknown>(this.file);
      const parsed = hotStoreSchema.safeParse(raw);
      // Old label-based cache entries could contain sessions from multiple repos.
      const scope = await currentHistory(this.dataDir);
      if (parsed.success && (parsed.data.full ? (parsed.data.scope ?? rangeKey()) === scope : !scope)) return {
        ...parsed.data,
        capsules: parsed.data.capsules.filter(c => c.projectPath && c.id === digest(normalizePathKey(c.projectPath)).slice(0, 16)),
      };
    } catch { /* fresh */ }
    return { version: 1, updatedAt: 0, capsules: [] };
  }

  async refreshFromSessions(
    sessions: HarvestedSession[],
    options: { now?: number; maxCapsules?: number; full?: boolean; scope?: string } = {},
  ): Promise<HotCapsuleStoreData> {
    const now = options.now ?? Date.now();
    const maxCapsules = options.maxCapsules ?? 6;
    const byProject = new Map<string, HarvestedSession[]>();

    for (const s of sessions) {
      if (!s.projectLabel || s.projectLabel === "通用会话") continue;
      // Skip random-hash demo/scratch folders (e.g. QwenWork templates or Qoder hex temp dirs)
      if (!options.full && (/^[a-f0-9]{8,}$/i.test(s.projectLabel) || /^[a-z0-9]{12,}$/i.test(s.projectLabel))) continue;
      if (s.project && /\/\.qwenworkcn\/|\/task-workspaces\//i.test(normalizePathKey(s.project) + "/")) continue;
      if (!s.project || s.project.length > 4096) continue;
      const key = normalizePathKey(s.project);
      const list = byProject.get(key) ?? [];
      list.push(s);
      byProject.set(key, list);
    }

    const sortedGroups = [...byProject.values()]
      .map(sessions => sessions.sort((a, b) => b.updatedAt - a.updatedAt))
      .sort((a, b) => (b[0]?.updatedAt ?? 0) - (a[0]?.updatedAt ?? 0))
      .slice(0, maxCapsules);

    const capsules: HotCapsule[] = [];
    for (const group of sortedGroups) {
      const latest = group[0]!;
      const projectPath = latest.project!;
      const git = capsules.length < 6 ? await gitInspect(projectPath) :
        { branch: undefined, dirtyCount: 0, dirtyFiles: [], editedSymbols: [], recentCommits: [] };

      const recentRequests = latest.userTurns
        .map(t => redact(t).replace(/\s+/g, " ").trim())
        .filter(t => t.length >= (options.full ? 1 : 8) && !t.includes("[凭据内容已省略]"))
        .slice(-3)
        .map(t => (t.length > 200 ? t.slice(0, 199) + "…" : t));

      const recentFixes = group
        .flatMap(g => g.errorFixes ?? [])
        .map(ef => redact(`${ef.symptom} → ${ef.fix}`).replace(/\s+/g, " ").trim())
        .filter(s => s.length >= 16 && !s.includes("[凭据内容已省略]"))
        .slice(0, 3)
        .map(s => (s.length > 250 ? s.slice(0, 249) + "…" : s));

      const verifiedFindings = group
        .flatMap(g => g.findings ?? [])
        .map(f => redact(f).replace(/\s+/g, " ").trim())
        .filter(s => s.length > 0 && !s.includes("[凭据内容已省略]"))
        .slice(0, 3)
        .map(s => (s.length > 230 ? s.slice(0, 229) + "…" : s));

      const lastOutcome = latest.lastOutcome
        ? redact(latest.lastOutcome).replace(/\s+/g, " ").trim().slice(0, 320)
        : undefined;

      capsules.push(hotCapsuleSchema.parse({
        id: digest(normalizePathKey(projectPath)).slice(0, 16),
        project: latest.projectLabel.slice(0, 120),
        projectPath,
        ...(options.full ? { sessionCount: group.length, priorProgress: latest.priorProgress } : {}),
        lastAgent: PROVIDER_NAMES[latest.provider] ?? latest.provider,
        updatedAt: latest.updatedAt || now,
        ...(git.branch ? { branch: git.branch } : {}),
        dirtyCount: git.dirtyCount,
        dirtyFiles: git.dirtyFiles,
        editedSymbols: git.editedSymbols,
        recentCommits: git.recentCommits,
        recentRequests,
        ...(lastOutcome && !lastOutcome.includes("[凭据内容已省略]") ? { lastOutcome } : {}),
        recentFixes,
        verifiedFindings,
      }));
    }

    const data: HotCapsuleStoreData = { version: 1, updatedAt: now, capsules };
    if (options.full) {
      data.scope = options.scope ?? rangeKey();
      if (data.scope !== await currentHistory(this.dataDir)) throw new Error("已停止整理历史");
      data.full = true;
    }
    await atomicJson(this.file, data);
    return data;
  }
}

export function matchHotCapsule(capsules: HotCapsule[], cwd?: string, _query?: string): HotCapsule | undefined {
  return capsules.find(c => sameProjectPath(c.projectPath, cwd));
}

export function formatHotCapsuleForHook(c: HotCapsule, now = Date.now()): string {
  const ageMin = Math.max(0, Math.round((now - c.updatedAt) / 60_000));
  const ageLabel = ageMin < 60 ? `${Math.max(1, ageMin)} 分钟前`
    : ageMin < 1440 ? `${Math.round(ageMin / 60)} 小时前`
    : `${Math.round(ageMin / 1440)} 天前`;
  const lines = [
    `[Kada 跨工具热现场 · ${c.project}（最近在 ${c.lastAgent} · ${ageLabel}）]`,
  ];
  if (c.branch || c.dirtyCount > 0) {
    const filesPreview = c.dirtyFiles.slice(0, 4).join(", ");
    lines.push(
      `- 仓库现场：${c.branch ? `${c.branch} · ` : ""}${c.dirtyCount > 0 ? `未提交 ${c.dirtyCount} 项（最近修改：${filesPreview}${c.dirtyCount > 4 ? " 等" : ""}）` : "工作区干净"}`,
    );
  }
  if (c.editedSymbols.length) {
    lines.push(`- 正在改动符号：${c.editedSymbols.slice(0, 5).join(" / ")}`);
  }
  if (c.recentRequests.length) {
    lines.push(`- 刚在做：${c.recentRequests[c.recentRequests.length - 1]!.slice(0, 110)}`);
  }
  if (c.sessionCount && !c.lastOutcome) {
    if (c.priorProgress) lines.push("- 更早的回复（与最新请求分开）：" + c.priorProgress.slice(0, 180));
    lines.push("- 最新请求尚无对应回复，请先核对完成情况。");
  }
  if (c.lastOutcome) {
    const { progress, nextStep } = splitSessionProgress(c.lastOutcome);
    if (progress) lines.push("- 上一工具进展：" + progress.slice(0, 180));
    if (nextStep) lines.push("- 待继续（请核实）：" + nextStep.slice(0, 130));
  }
  if (c.verifiedFindings.length) {
    const f0 = c.verifiedFindings[0]!;
    const outNorm = (c.lastOutcome ?? "").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
    const f0Norm = f0.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
    if (!outNorm || !f0Norm.slice(0, 16) || !outNorm.includes(f0Norm.slice(0, 16))) {
      lines.push(`- 会话结论：${f0.slice(0, 140)}`);
    }
  }
  if (c.recentFixes.length) {
    lines.push(`- 刚修好的坑：${c.recentFixes[0]!.slice(0, 150)}`);
  }
  return lines.join("\n");
}

export function formatHotCapsuleCopyPack(c: HotCapsule): string {
  const lines = [
    `# 跨工具热现场接力 · ${c.project}`,
    "",
    `> 上一个工作的工具：**${c.lastAgent}**${c.projectPath ? ` · 路径：\`${c.projectPath}\`` : ""}${c.branch ? ` · 分支：\`${c.branch}\`` : ""}`,
    "",
  ];
  if (c.dirtyCount > 0) {
    lines.push(`## 当前未提交改动（${c.dirtyCount} 项，按最近修改排序）`, ...c.dirtyFiles.map(f => `- \`${f}\``), "");
  }
  if (c.editedSymbols.length) {
    lines.push("## 正在改动的具体函数/模块", ...c.editedSymbols.map(s => `- \`${s}\``), "");
  }
  if (c.recentCommits.length) {
    lines.push("## 最近提交", ...c.recentCommits.map(cm => `- \`${cm}\``), "");
  }
  if (c.recentRequests.length) {
    lines.push("## 刚刚在做的需求", ...c.recentRequests.map(r => `- ${r}`), "");
  }
  if (c.lastOutcome) {
    lines.push("## 上一工具最新结果", c.lastOutcome, "");
  } else if (c.sessionCount) {
    lines.push("最新请求尚无对应回复，请先核对完成情况。", "");
    if (c.priorProgress) lines.push("## 更早的回复", c.priorProgress, "");
  }
  if (c.verifiedFindings.length) {
    lines.push("## 会话结论与排除项（请核实）", ...c.verifiedFindings.map(f => `- ${f}`), "");
  }
  if (c.recentFixes.length) {
    lines.push("## 刚刚踩过并修好的具体报错（请沿用，不要重复踩）", ...c.recentFixes.map(f => `- ${f}`), "");
  }
  lines.push("请直接基于上述现场继续推进，不用重新向我确认已知背景。");
  return lines.join("\n");
}
