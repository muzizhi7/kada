import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { recall } from "./memory-policy.js";
import { claudeProject, type MemoryDomain } from "./memory-sources.js";
import type { ContinuityEntry } from "./memory-continuity.js";
import { formatPlaybookMarkdown, type PlaybookItem, type PlaybookTopic } from "./memory-playbooks.js";
import { ATOM_KINDS, type MemoryAtom } from "./memory-wiki.js";
import type { HotCapsule } from "./hot-context.js";
import type { RepoAnatomy } from "./repo-anatomy.js";
import { redact } from "./redact.js";
import type { UserFact, UserMemory } from "./user-memory.js";

export const MANAGED_START = "<!-- kada:profile:start -->";
export const MANAGED_END = "<!-- kada:profile:end -->";

const MANAGED_PATTERN = /<!-- kada:profile:start -->[\s\S]*?<!-- kada:profile:end -->\r?\n?/g;

/** Strip Kada-managed blocks when scanning local files so synced profiles never feed back as new sources. */
export function stripManagedBlock(text: string): string {
  return text.replace(MANAGED_PATTERN, "");
}

export type PortfolioGroup = {
  domain: string;
  projects: string[];
  summary: string;
};

export type SkillGroup = {
  scenario: string;
  skills: string[];
  note: string;
};

export type ReferenceAnchor = {
  kind: string;
  target: string;
  note: string;
};

export type ToolkitProfile = {
  skills: SkillGroup[];
  references: ReferenceAnchor[];
  environment: string[];
};

export type ProfilePackOptions = {
  project?: string;
  domain?: Exclude<MemoryDomain, "unknown">;
  includeHandoffs?: boolean;
  includeClaudeProject?: boolean;
  includeUnderstanding?: boolean;
  includeProjectIndex?: boolean;
  includeFeedbackHint?: boolean;
  continuityEntries?: ContinuityEntry[];
  portfolio?: PortfolioGroup[];
  toolkit?: ToolkitProfile;
  wikiAtoms?: MemoryAtom[];
  maxBytes?: number;
  limit?: number;
};

function dimensionRank(text: string): number {
  const t = text.trim();
  if (t.startsWith("【背景") || t.startsWith("【身份")) return 0;
  if (t.startsWith("【审美") || t.startsWith("【思维") || t.startsWith("【产品")) return 1;
  if (t.startsWith("【协作") || t.startsWith("【红线")) return 2;
  if (t.startsWith("【工程") || t.startsWith("【验证") || t.startsWith("【编码")) return 3;
  return 4;
}

function sortGeneralFacts(facts: UserFact[]): UserFact[] {
  return [...facts].sort((a, b) => dimensionRank(a.text) - dimensionRank(b.text));
}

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

  const generalFacts = sortGeneralFacts(
    recall(value, { mode: "profile", domain: "general", query: "", external: true })
      .filter(f => f.domain === "general")
      .slice(0, limit),
  );

  const scopedFacts = project
    ? (options.includeClaudeProject
        ? (() => {
            const claudeKey = project.startsWith("claude:") ? project : claudeProject(project);
            const primary = recall(value, { mode: "context", domain: domain === "life" ? "life" : "work", query: "", project, external: true })
              .filter(f => f.scope === "project" && f.project === project);
            const claudeExtra = value.facts
              .filter(f => f.state === "active" && !f.overview && f.scope === "project" && (f.project === project || f.project === claudeKey) && f.category !== "environment")
              .sort((a, b) => Number(b.origin === "organized") - Number(a.origin === "organized") || Number(b.category === "preferences") - Number(a.category === "preferences") || b.updatedAt - a.updatedAt);
            const seen = new Set(primary.map(f => f.id));
            return [...primary, ...claudeExtra.filter(f => !seen.has(f.id))].slice(0, limit);
          })()
        : recall(value, { mode: "context", domain: domain === "life" ? "life" : "work", query: "", project, external: true })
            .filter(f => f.scope === "project" && f.project === project)
            .slice(0, limit))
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

  if (options.includeUnderstanding && value.understanding?.text?.trim()) {
    pushSection("个人背景摘要", [redact(value.understanding.text).replace(/\s+/g, " ").trim()]);
  }
  if (domain === "general" || project) {
    pushSection("通用偏好", generalFacts.map(formatLine));
  }
  if (!project && options.toolkit) {
    const tkLines: string[] = [];
    for (const s of options.toolkit.skills.slice(0, 4)) {
      tkLines.push(`- [${s.scenario}] ${s.skills.join(" / ")}：${redact(s.note).trim()}`);
    }
    for (const r of options.toolkit.references.slice(0, 4)) {
      tkLines.push(`- [${r.kind}] ${r.target}：${redact(r.note).trim()}`);
    }
    if (tkLines.length) pushSection("常用 Skills 与参考标杆", tkLines);
  }
  if (project) {
    const projName = project.startsWith("claude:")
      ? (project.slice("claude:".length).split("--").filter(Boolean).at(-1) || project)
      : (project.split(/[\\/]/).filter(Boolean).at(-1) || project);
    const kindLabel = new Map(ATOM_KINDS.map(k => [k.kind, k.label]));
    const matchedAtoms = (options.wikiAtoms ?? [])
      .filter(a => a.state === "active" && (a.projectPath === project || a.project.toLowerCase() === projName.toLowerCase()))
      .slice(0, limit);
    if (matchedAtoms.length) {
      pushSection(
        "当前项目知识（Wiki）",
        matchedAtoms.map(a => `- [${kindLabel.get(a.kind) ?? a.kind}] **${redact(a.title)}**：${redact(a.content).replace(/\s+/g, " ").trim()}`),
      );
    } else {
      pushSection("当前项目约定", scopedFacts.map(formatLine));
    }
  }
  if (domain === "life") {
    pushSection("个人生活偏好", lifeFacts.map(formatLine));
  }
  if (handoffs.length) {
    pushSection("最近任务交接", handoffs.map(h => `- ${redact(h.text).replace(/\s+/g, " ").trim().slice(0, 320)}`));
  }
  if (options.includeProjectIndex && !project) {
    const portfolioLines = (options.portfolio ?? []).slice(0, 5).map(g => {
      const proj = g.projects.slice(0, 6).join(" / ");
      return `- ${g.domain}（${proj}）：${redact(g.summary).replace(/\s+/g, " ").trim().slice(0, 120)}`;
    });
    if (portfolioLines.length) {
      pushSection("活跃项目版图", portfolioLines);
    } else {
      const seenProj = new Set<string>();
      const projectLines: string[] = [];
      for (const f of value.facts) {
        if (f.state !== "active" || f.overview || f.scope !== "project" || f.origin !== "organized" || !f.project) continue;
        if (seenProj.has(f.project)) continue;
        seenProj.add(f.project);
        const label = f.project.startsWith("claude:")
          ? (f.project.slice("claude:".length).split("--").filter(Boolean).at(-1) || f.project)
          : (f.project.split(/[\\/]/).filter(Boolean).at(-1) || f.project);
        const snippet = redact(f.text).replace(/\s+/g, " ").trim();
        projectLines.push(`- ${label}：${snippet.length > 120 ? snippet.slice(0, 119) + "…" : snippet}`);
        if (projectLines.length >= 6) break;
      }
      if (projectLines.length) pushSection("活跃项目地图", projectLines);
    }
  }
  if (options.continuityEntries?.length) {
    const matched = project
      ? options.continuityEntries.filter(e =>
          e.projectPath === project ||
          project.toLowerCase().endsWith(e.project.toLowerCase()) ||
          e.project.toLowerCase() === project.split(/[\\/]/).filter(Boolean).at(-1)?.toLowerCase(),
        )
      : options.continuityEntries;
    const rows = (matched.length ? matched : (project ? [] : options.continuityEntries)).slice(0, 3).map(e => {
      const next = e.nextSteps[0] ? `｜下一步：${e.nextSteps[0]}` : "";
      return `- [${e.project} · ${e.lastAgent}] ${redact(e.summary).replace(/\s+/g, " ").trim().slice(0, 140)}${next.slice(0, 80)}`;
    });
    if (rows.length) pushSection("最近跨工具进展（可直接接力）", rows);
  }
  if (truncated) sections.push("_（已按体积预算精简，更多内容可通过 Kada MCP 或 `kada memory list` 查看。）_", "");
  if (options.includeFeedbackHint && itemCount > 0 && remaining > 140) {
    sections.push("> 记忆回流：若本次对话中用户纠正了长期习惯或新增重要项目红线，可调用 Kada MCP（`memory_remember`）沉淀，或提醒用户记入 Kada。", "");
  }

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

/**
 * Render a ready-to-paste, self-contained prompt that can be pasted directly into ANY new Agent
 * (Codex, Claude, Cursor, ChatGPT, Antigravity, WorkBuddy) with zero configuration or confirmation.
 */
function trimCleanSentence(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const cut = Math.max(slice.lastIndexOf("。"), slice.lastIndexOf("；"), slice.lastIndexOf("，"), slice.lastIndexOf(";"), slice.lastIndexOf("."));
  if (cut >= Math.floor(maxChars * 0.55)) return slice.slice(0, cut + 1).replace(/[，,；;]$/, "…");
  return slice.trimEnd() + "…";
}

export function buildQuickCopyPrompt(value: UserMemory, options: {
  project?: string;
  topic?: PlaybookTopic;
  persona?: { headline: string; bio: string };
  agents?: string[];
  toolkit?: ToolkitProfile;
  continuityEntries?: ContinuityEntry[];
  portfolio?: PortfolioGroup[];
  playbooks?: PlaybookItem[];
  wikiAtoms?: MemoryAtom[];
  repoAnatomies?: RepoAnatomy[];
  hotCapsules?: HotCapsule[];
  maxBytes?: number;
} = {}) {
  const maxBytes = Math.max(1024, Math.min(16_384, options.maxBytes ?? 11_500));
  const project = options.project?.trim() || undefined;
  const topic = options.topic;
  const generalFacts = sortGeneralFacts(
    recall(value, { mode: "profile", domain: "general", query: "", external: true })
      .filter(f => f.domain === "general")
      .slice(0, 8),
  );

  const projectLabel = (p: string) => p.startsWith("claude:")
    ? (p.slice("claude:".length).split("--").filter(Boolean).at(-1) || p)
    : (p.split(/[\\/]/).filter(Boolean).at(-1) || p);

  const cleanText = (s: string) => redact(s).replace(/\s+/g, " ").trim();
  const normKey = (s: string) => s.replace(/^【[^】]+】\s*/, "").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
  const seenKeys: string[] = [];
  const isDup = (s: string) => {
    const k = normKey(s);
    if (k.length < 6) return false;
    return seenKeys.some(prev => {
      if (prev.includes(k.slice(0, 14)) || k.includes(prev.slice(0, 14))) return true;
      const a = new Set<string>(), b = new Set<string>();
      for (let i = 0; i < prev.length - 1; i++) a.add(prev.slice(i, i + 2));
      for (let i = 0; i < k.length - 1; i++) b.add(k.slice(i, i + 2));
      let inter = 0;
      for (const g of a) if (b.has(g)) inter++;
      return inter / Math.max(1, Math.min(a.size, b.size)) >= 0.48;
    });
  };
  const rememberLine = (s: string) => {
    const k = normKey(s);
    if (k.length >= 6) seenKeys.push(k);
  };

  const lines: string[] = [
    "你是第一次与我协作的新 Agent。以下是我的完整背景、常用 Skills/参考标杆、工程与沟通习惯、核心项目地图及近期进展——请直接按此熟悉我并配合，无需形式化确认：",
    "",
  ];
  let remaining = maxBytes - Buffer.byteLength(lines.join("\n"), "utf8");
  let itemCount = 0;

  const addBlock = (title: string, items: string[]) => {
    if (!items.length || remaining <= 80) return;
    const head = `## ${title}\n`;
    const headBytes = Buffer.byteLength(head + "\n", "utf8");
    if (headBytes >= remaining) return;
    const fit = takeWithinBudget(items, remaining - headBytes);
    if (!fit.lines.length) return;
    lines.push(`## ${title}`, ...fit.lines, "");
    remaining -= headBytes + Buffer.byteLength(fit.lines.join("\n") + "\n", "utf8");
    itemCount += fit.lines.length;
  };

  // 1. Identity & Local Environment (who I am + OS/IDE/toolchain)
  const idLines: string[] = [];
  if (options.persona?.headline || options.persona?.bio) {
    const head = options.persona.headline ? `**${cleanText(options.persona.headline)}**` : "";
    const bio = options.persona.bio ? cleanText(options.persona.bio) : "";
    const combined = head && bio ? `${head}：${bio}` : (head || bio);
    if (combined) { idLines.push(`- ${combined}`); rememberLine(combined); }
  } else if (value.understanding?.text?.trim()) {
    const u = cleanText(value.understanding.text);
    idLines.push(`- ${u}`);
    rememberLine(u);
  }
  const hasPlaybooks = (options.playbooks?.length ?? 0) > 0;
  for (const f of generalFacts) {
    const clean = cleanText(f.text);
    if (!clean) continue;
    if (hasPlaybooks && !/^【(?:背景|身份|领域)/.test(clean)) continue;
    if (!isDup(clean)) { idLines.push(`- ${clean}`); rememberLine(clean); }
  }
  for (const envItem of options.toolkit?.environment?.slice(0, 4) ?? []) {
    const clean = cleanText(envItem);
    if (clean && !isDup(clean)) { idLines.push(`- 开发环境：${clean}`); rememberLine(clean); }
  }
  if (options.agents?.length) {
    idLines.push(`- 本机常用 AI 工具：${options.agents.slice(0, 8).join(" / ")}`);
  }
  addBlock("关于我", idLines);

  if (topic) {
    const matched = (options.playbooks ?? []).find(p => p.topic === topic);
    if (matched) {
      const pbLines = formatPlaybookMarkdown(matched, false).split("\n").slice(1);
      addBlock(`专项做法 · ${matched.title}`, pbLines);
    }
  } else if (project) {
    const claudeKey = project.startsWith("claude:") ? project : claudeProject(project);
    const projName = projectLabel(project);
    const kindOrder: Record<string, number> = { architecture: 0, decision: 1, pitfall: 2, runbook: 3, preference: 4 };
    const kindLabel = new Map(ATOM_KINDS.map(k => [k.kind, k.label]));
    const matchedAtoms = (options.wikiAtoms ?? [])
      .filter(a => a.state === "active" && (a.projectPath === project || a.project.toLowerCase() === projName.toLowerCase()))
      .sort((a, b) => (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9) || b.reinforcements - a.reinforcements || b.updatedAt - a.updatedAt)
      .slice(0, 10);

    if (matchedAtoms.length) {
      const atomLines = matchedAtoms.map(a => {
        const tag = kindLabel.get(a.kind) ?? a.kind;
        return `- [${tag}] **${cleanText(a.title)}**：${cleanText(a.content)}`;
      });
      addBlock(`当前项目 · ${projName}`, atomLines);
    } else {
      const projFacts = value.facts
        .filter(f => f.state === "active" && !f.overview && f.scope === "project" && f.category !== "environment" && (
          f.project === project || f.project === claudeKey || (f.project && projectLabel(f.project).toLowerCase() === projName.toLowerCase())
        ))
        .sort((a, b) => Number(b.origin === "organized") - Number(a.origin === "organized") || b.updatedAt - a.updatedAt)
        .slice(0, 6);
      addBlock(`当前项目 · ${projName}`, projFacts.map(f => `- ${cleanText(f.text)}`));
    }

    const cont = (options.continuityEntries ?? []).find(e =>
      e.project.toLowerCase() === projName.toLowerCase() || e.projectPath === project,
    );
    if (cont) {
      const cLines = [`- 当前进展（${cont.lastAgent}）：${cleanText(cont.summary)}`];
      if (cont.decisions.length) cLines.push(`- 已定：${cont.decisions.join("；")}`);
      if (cont.nextSteps.length) cLines.push(`- 下一步：${cont.nextSteps.join("；")}`);
      addBlock("近期进展", cLines);
    }
  } else {
    // 2. Frequent Skills & Reference Anchors (what a stranger AI could NEVER guess!)
    if (options.toolkit) {
      const skillLines = options.toolkit.skills.slice(0, 5).map(g =>
        `- **${cleanText(g.scenario)}**（\`${g.skills.join("` / `")}\`）：${cleanText(g.note)}`,
      );
      addBlock("常用 Skills 与规范库", skillLines);

      const refLines = options.toolkit.references.slice(0, 6).map(r =>
        `- **${cleanText(r.kind)} · ${cleanText(r.target)}**：${cleanText(r.note)}`,
      );
      addBlock("对标参考与本地资源", refLines);
    }

    // 3. Concrete Working Playbooks (compact, deduplicated practices + red lines)
    if (hasPlaybooks) {
      for (const pb of options.playbooks ?? []) {
        const pbLines: string[] = [];
        for (const p of pb.practices.slice(0, 4)) {
          const c = cleanText(p);
          if (c && !isDup(c)) { pbLines.push(`- ${c}`); rememberLine(c); }
        }
        const avoids = pb.avoid.slice(0, 2).map(cleanText).filter(c => c && !isDup(c));
        if (avoids.length) {
          for (const a of avoids) rememberLine(a);
          pbLines.push(`- **避免**：${avoids.join("；")}`);
        }
        addBlock(pb.title, pbLines);
      }
    }

    // 4. Stranger-Friendly Project Map: ALWAYS explain WHAT the project IS (architecture) FIRST, then #1 durable rule!
    const activeAtoms = (options.wikiAtoms ?? []).filter(a => a.state === "active" && a.project !== "global");
    const byProject = new Map<string, MemoryAtom[]>();
    for (const a of activeAtoms) {
      const key = a.project.toLowerCase();
      const arr = byProject.get(key) ?? [];
      arr.push(a);
      byProject.set(key, arr);
    }
    const projLines: string[] = [];
    const anatomyMap = new Map<string, RepoAnatomy>();
    for (const r of options.repoAnatomies ?? []) anatomyMap.set(r.project.toLowerCase(), r);
    const capsuleMap = new Map<string, HotCapsule>();
    for (const c of options.hotCapsules ?? []) capsuleMap.set(c.project.toLowerCase(), c);

    const rankedProjects = [...byProject.entries()]
      .sort((a, b) => {
        const aHot = capsuleMap.has(a[0]) ? 2 : (options.continuityEntries ?? []).some(e => e.project.toLowerCase() === a[0]) ? 1 : 0;
        const bHot = capsuleMap.has(b[0]) ? 2 : (options.continuityEntries ?? []).some(e => e.project.toLowerCase() === b[0]) ? 1 : 0;
        return bHot - aHot || b[1].length - a[1].length;
      })
      .slice(0, 8);

    for (const [projKey, atoms] of rankedProjects) {
      const arch = atoms.find(a => a.kind === "architecture");
      const rule = atoms.find(a => a.kind === "pitfall" || a.kind === "decision") ?? atoms.find(a => a !== arch);
      const picked = [arch, rule && rule !== arch ? rule : undefined].filter((x): x is MemoryAtom => Boolean(x));
      if (!picked.length) picked.push(atoms[0]!);
      const name = picked[0]!.project;
      const ana = anatomyMap.get(projKey);
      const cap = capsuleMap.get(projKey);
      const parts = picked.map(a => {
        const prefix = a.kind === "architecture" ? "" : a.kind === "pitfall" ? "避坑：" : a.kind === "decision" ? "约定：" : "运行：";
        return `${prefix}${trimCleanSentence(cleanText(a.content), 110)}`;
      });
      if (ana?.commands.length) {
        parts.push(`命令：\`${ana.commands[0]!.cmd.split("  # ")[0]}\``);
      }
      if (cap?.branch) {
        parts.push(`热态：${cap.lastAgent}·\`${cap.branch}\`${cap.dirtyCount > 0 ? `(${cap.dirtyCount}未提交)` : ""}`);
      }
      projLines.push(`- **${name}**：${parts.join("｜")}`);
    }
    if (!projLines.length && options.portfolio?.length) {
      for (const g of options.portfolio.slice(0, 4)) {
        projLines.push(`- **${g.domain}**（${g.projects.slice(0, 5).join(" / ")}）：${cleanText(g.summary)}`);
      }
    }
    addBlock("核心项目与关键约束", projLines);

    // 5. Current Active Work (cross-agent continuity)
    const contLines = (options.continuityEntries ?? []).slice(0, 3).map(e => {
      const next = e.nextSteps[0] ? `｜下一步：${cleanText(e.nextSteps[0])}` : "";
      return `- **${e.project}**（最近用 ${e.lastAgent}）：${cleanText(e.summary)}${next}`;
    });
    addBlock("近期正在推进", contLines);
  }

  const text = lines.join("\n").trimEnd() + "\n";
  return {
    text,
    itemCount,
    bytes: Buffer.byteLength(text, "utf8"),
  };
}

export type SyncTargetName = "codex" | "claude" | "pi" | "qwen" | "qoder" | "gemini" | "antigravity" | "cursor" | "copilot" | "opencode";

export const SYNC_TARGET_LIST: readonly SyncTargetName[] = [
  "codex", "claude", "pi", "qwen", "qoder", "gemini", "antigravity", "cursor", "copilot", "opencode",
];

export async function resolveSyncTarget(home: string, target: SyncTargetName, project?: string): Promise<string> {
  if (project) {
    if (target === "codex" || target === "qoder" || target === "opencode") return join(project, "AGENTS.md");
    if (target === "claude") return join(project, "CLAUDE.md");
    if (target === "pi") return join(project, ".pi", "AGENTS.md");
    if (target === "qwen") return join(project, "QWEN.md");
    if (target === "gemini") return join(project, "GEMINI.md");
    if (target === "antigravity") return join(project, ".agents", "AGENTS.md");
    if (target === "cursor") return join(project, ".cursor", "rules", "kada-profile.mdc");
    if (target === "copilot") return join(project, ".github", "copilot-instructions.md");
  }
  if (target === "codex") {
    const override = join(home, ".codex", "AGENTS.override.md");
    if ((await stat(override).catch(() => undefined))?.isFile()) return override;
    return join(home, ".codex", "AGENTS.md");
  }
  if (target === "claude") return join(home, ".claude", "CLAUDE.md");
  if (target === "pi") return join(home, ".pi", "agent", "AGENTS.md");
  if (target === "qwen") return join(home, ".qwen", "QWEN.md");
  if (target === "qoder") return join(home, ".qoder", "AGENTS.md");
  if (target === "gemini") return join(home, ".gemini", "GEMINI.md");
  if (target === "antigravity") return join(home, ".gemini", "config", "AGENTS.md");
  if (target === "cursor") return join(home, ".cursor", "rules", "kada-profile.mdc");
  if (target === "copilot") return join(home, ".copilot", "copilot-instructions.md");
  if (target === "opencode") return join(home, ".config", "opencode", "AGENTS.md");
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
  includeClaudeProject?: boolean;
  continuityEntries?: ContinuityEntry[];
  portfolio?: PortfolioGroup[];
  toolkit?: ToolkitProfile;
  confirmed?: boolean;
  maxBytes?: number;
}): Promise<SyncResult> {
  const file = await resolveSyncTarget(options.home, options.target, options.project);
  const pack = buildProfilePack(value, {
    project: options.project,
    domain: "general",
    includeHandoffs: options.includeHandoffs,
    includeClaudeProject: options.includeClaudeProject,
    includeProjectIndex: !options.project,
    includeFeedbackHint: true,
    continuityEntries: options.continuityEntries,
    portfolio: options.portfolio,
    toolkit: options.toolkit,
    maxBytes: options.maxBytes ?? 3584,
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
    next = options.target === "cursor"
      ? `---\ndescription: Kada Personal Profile\nalwaysApply: true\n---\n\n${block}\n`
      : block + "\n";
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
