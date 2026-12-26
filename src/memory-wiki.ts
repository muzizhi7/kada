import { projectKey, recordKey } from "./project-key.js";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { ContinuityEntry } from "./memory-continuity.js";
import type { PlaybookItem } from "./memory-playbooks.js";
import { redact } from "./redact.js";
import { atomicJson, readJson } from "./util.js";

export type AtomKind = "decision" | "pitfall" | "architecture" | "runbook" | "preference";
export type AtomConfidence = "high" | "medium" | "low";

export const ATOM_KINDS: Array<{ kind: AtomKind; label: string; heading: string }> = [
  { kind: "decision", label: "关键决策", heading: "关键决策" },
  { kind: "pitfall", label: "踩坑避雷", heading: "踩坑与避雷" },
  { kind: "architecture", label: "架构环境", heading: "架构与环境" },
  { kind: "runbook", label: "运行命令", heading: "启动与验证" },
  { kind: "preference", label: "个人偏好", heading: "个人偏好" },
];

export type MemoryAtom = {
  id: string;
  kind: AtomKind;
  project: string; // canonical project name, or "global"
  projectPath?: string;
  legacyProjectPath?: string;
  title: string;   // crisp 6–28 char headline
  content: string; // concise, directly actionable knowledge (18–260 chars)
  entities: string[];
  sources: string[];
  confidence: AtomConfidence;
  reinforcements: number;
  state: "active" | "superseded";
  supersedes?: string; // previous superseded content when evolved
  createdAt: number;
  updatedAt: number;
  lastSeenAt: number;
};

export type WikiPageMeta = {
  slug: string;
  project: string;
  projectPath?: string;
  legacyProjectPath?: string;
  stack: string[];
  summary?: string;
  file: string;
  atomCount: number;
  entities: string[];
  updatedAt: number;
};

export type EntityNode = {
  name: string;
  key: string;
  projects: string[];
  atomIds: string[];
  mentions: number;
};

export type MemoryWikiData = {
  version: 1;
  scopedByPath?: true;
  updatedAt: number;
  wikiDir: string;
  atoms: MemoryAtom[];
  pages: WikiPageMeta[];
};

const atomSchema = z.strictObject({
  id: z.string().min(4).max(32),
  kind: z.enum(["decision", "pitfall", "architecture", "runbook", "preference"]),
  project: z.string().min(1).max(120),
  projectPath: z.string().max(4096).optional(),
  legacyProjectPath: z.string().max(4096).optional(),
  title: z.string().min(2).max(80),
  content: z.string().min(6).max(360),
  entities: z.array(z.string().min(1).max(48)).max(12),
  sources: z.array(z.string().min(1).max(40)).max(8),
  confidence: z.enum(["high", "medium", "low"]),
  reinforcements: z.number().int().min(1).max(999),
  state: z.enum(["active", "superseded"]),
  supersedes: z.string().max(360).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  lastSeenAt: z.number(),
});

const pageSchema = z.strictObject({
  slug: z.string().min(1).max(120),
  project: z.string().min(1).max(120),
  projectPath: z.string().max(4096).optional(),
  legacyProjectPath: z.string().max(4096).optional(),
  stack: z.array(z.string().max(40)).max(10),
  summary: z.string().max(240).optional(),
  file: z.string().min(1).max(4096),
  atomCount: z.number().int().nonnegative(),
  entities: z.array(z.string().max(48)).max(24),
  updatedAt: z.number(),
});

const wikiDataSchema = z.strictObject({
  version: z.literal(1),
  scopedByPath: z.literal(true).optional(),
  updatedAt: z.number(),
  wikiDir: z.string().min(1),
  atoms: z.array(atomSchema).max(400),
  pages: z.array(pageSchema).max(64),
});

const KNOWN_TECH_ENTITIES: ReadonlyArray<[RegExp, string]> = [
  [/\bn-?hits\b/i, "N-HiTS"],
  [/\bcatboost\b/i, "CatBoost"],
  [/\blightgbm\b/i, "LightGBM"],
  [/\bxgboost\b/i, "XGBoost"],
  [/\bpytorch\b|\btorch\b/i, "PyTorch"],
  [/\bfastapi\b/i, "FastAPI"],
  [/\bspring\s*boot\b/i, "Spring Boot"],
  [/\bspring\s*cloud\b/i, "Spring Cloud"],
  [/\bnacos\b/i, "Nacos"],
  [/\bmaven\b|pom\.xml/i, "Maven"],
  [/\bmybatis\b/i, "MyBatis"],
  [/\bflink\b/i, "Flink"],
  [/\bjdk\s*8\b|\bjava\s*8\b/i, "JDK 8"],
  [/\bqiankun\b/i, "Qiankun"],
  [/\bcommon[- ]?admin\b/i, "CommonAdmin"],
  [/\bnext\.?js\b|\bnext\s+dev\b|\bnext\s+build\b/i, "Next.js"],
  [/\breact\b/i, "React"],
  [/\bvue\b/i, "Vue"],
  [/\bvite\b/i, "Vite"],
  [/\btypescript\b/i, "TypeScript"],
  [/\belectron\b/i, "Electron"],
  [/\bwebview2?\b/i, "WebView2"],
  [/\bthree\.?js\b/i, "Three.js"],
  [/\bdocker\b/i, "Docker"],
  [/\bk8s\b|\bkubernetes\b/i, "Kubernetes"],
  [/\bpostgres(?:ql)?\b/i, "PostgreSQL"],
  [/\bredis\b/i, "Redis"],
  [/\bpython\b/i, "Python"],
  [/\bjava\b/i, "Java"],
  [/\bnode\.?js\b/i, "Node.js"],
  [/\bmcp\b/i, "MCP"],
  [/\bhooks?\b/i, "Hooks"],
  [/\bcodex\b/i, "Codex"],
  [/\bclaude(?:\s+code)?\b/i, "Claude Code"],
  [/\bantigravity\b/i, "Antigravity"],
  [/\bcursor\b/i, "Cursor"],
  [/\bgemini\b/i, "Gemini"],
  [/\bdeepseek\b/i, "DeepSeek"],
  [/\bpowershell\b/i, "PowerShell"],
  [/\butf-?8\b|\bgbk\b/i, "UTF-8"],
  [/\boptional\[str\]\b/i, "Optional[str]"],
  [/\bdataops_build_id\b/i, "DATAOPS_BUILD_ID"],
];

const KNOWN_DOMAIN_ENTITIES: readonly string[] = [
  "微电网", "微网", "虚拟电厂", "源网荷储", "负荷预测", "光伏预测",
  "可信数据空间", "本体语义层", "知识图谱", "能源智数", "DataOps",
  "无边框", "动态拉取", "盲测", "真机实测", "兜底默认值", "跨工具接力",
];

/** Deterministic zero-API entity extractor for tech stack, domain concepts and project identifiers. */
export function extractEntities(text: string, extraProject?: string): string[] {
  const found = new Map<string, string>();
  const add = (label: string) => {
    const clean = label.trim().slice(0, 48);
    if (clean.length < 2) return;
    const key = clean.toLowerCase();
    if (!found.has(key)) found.set(key, clean);
  };
  if (extraProject && extraProject !== "global") add(extraProject);
  for (const [re, canonical] of KNOWN_TECH_ENTITIES) {
    if (re.test(text)) add(canonical);
  }
  for (const term of KNOWN_DOMAIN_ENTITIES) {
    if (text.includes(term)) add(term === "微网" ? "微电网" : term);
  }
  // Extract explicit port numbers (e.g. :3301, :14317, :8848) or env var identifiers (UPPER_SNAKE).
  for (const m of text.matchAll(/(?:127\.0\.0\.1|localhost):(\d{4,5})/g)) {
    if (m[1]) add(`:${m[1]}`);
  }
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9_]{3,28})\b/g)) {
    const token = m[1]!;
    if (!/^(?:HTTP|HTTPS|JSON|HTML|YAML|TOML|UTF|CPU|GPU|API|SDK|CLI|PID|URL|URI|UUID|SHA|MD5|TRUE|FALSE|NULL|NONE|TEST|INFO|WARN|ERROR)$/.test(token)) {
      add(token);
    }
  }
  return [...found.values()].slice(0, 10);
}

function normalizeForMatch(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function bigramOverlap(a: string, b: string): number {
  const na = normalizeForMatch(a), nb = normalizeForMatch(b);
  if (!na || !nb) return 0;
  if (na === nb || na.includes(nb) || nb.includes(na)) return 1;
  if (na.length < 4 || nb.length < 4) return 0;
  const sa = new Set<string>();
  const sb = new Set<string>();
  for (let i = 0; i < na.length - 1; i++) sa.add(na.slice(i, i + 2));
  for (let i = 0; i < nb.length - 1; i++) sb.add(nb.slice(i, i + 2));
  let inter = 0;
  for (const g of sa) if (sb.has(g)) inter++;
  const union = sa.size + sb.size - inter;
  return union > 0 ? inter / union : 0;
}

export function slugifyProject(name: string): string {
  const clean = name.trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-").replace(/^-+|-+$/g, "");
  return clean || "project";
}

function atomId(project: string, kind: AtomKind, title: string, content: string): string {
  return createHash("sha256").update(`${project}|${kind}|${title}|${content.slice(0, 80)}`).digest("hex").slice(0, 16);
}

/** Build an in-memory Entity Association Graph from all active Wiki atoms. */
export function buildEntityGraph(atoms: MemoryAtom[]): Map<string, EntityNode> {
  const graph = new Map<string, EntityNode>();
  for (const atom of atoms) {
    if (atom.state !== "active") continue;
    const entities = atom.entities.length ? atom.entities : extractEntities(`${atom.title} ${atom.content}`, atom.project);
    for (const raw of entities) {
      const key = raw.toLowerCase();
      const existing = graph.get(key);
      if (existing) {
        if (!existing.projects.includes(atom.project)) existing.projects.push(atom.project);
        if (!existing.atomIds.includes(atom.id)) existing.atomIds.push(atom.id);
        existing.mentions += atom.reinforcements;
      } else {
        graph.set(key, {
          name: raw,
          key,
          projects: [atom.project],
          atomIds: [atom.id],
          mentions: atom.reinforcements,
        });
      }
    }
  }
  return graph;
}

export type UpsertAtomInput = {
  kind: AtomKind;
  project: string;
  projectPath?: string;
  title: string;
  content: string;
  entities?: string[];
  sources?: string[];
  confidence?: AtomConfidence;
  supersedes?: string;
};

/**
 * Structured Local Memory Wiki & Entity Graph Store.
 * - Stores typed MemoryAtoms (decision / pitfall / architecture / runbook / preference)
 * - Tracks reinforcement count, source provenance, and conflict superseding (old -> new)
 * - Compiles clean, Obsidian-compatible Markdown Wiki pages with [[wikilinks]] under local-context/wiki/
 */
export class MemoryWikiStore {
  readonly file: string;
  readonly wikiDir: string;

  constructor(private readonly dataDir: string) {
    this.file = join(dataDir, "local-context", "memory-wiki.json");
    this.wikiDir = join(dataDir, "local-context", "wiki");
  }

  async read(): Promise<MemoryWikiData> {
    try {
      const data = wikiDataSchema.parse(await readJson(this.file));
      if (!data.scopedByPath) {
        // Older versions merged same-name projects before constructing pages and
        // atoms. Keep the records and original paths for local history only.
        for (const record of [...data.atoms, ...data.pages]) {
          if (!record.projectPath) continue;
          record.legacyProjectPath = record.projectPath;
          delete record.projectPath;
        }
        data.scopedByPath = true;
      }
      return data;
    } catch {
      return { version: 1, updatedAt: 0, wikiDir: this.wikiDir, atoms: [], pages: [] };
    }
  }

  /**
   * Upsert typed atoms with automatic reinforcement (corroboration across sessions)
   * and explicit conflict superseding (old decision -> new decision).
   */
  async upsertAtoms(
    inputs: UpsertAtomInput[],
    options: { now?: number; replaceProjects?: boolean } = {},
  ): Promise<{ added: number; reinforced: number; superseded: number; data: MemoryWikiData }> {
    const now = options.now ?? Date.now();
    const current = await this.read();
    const atoms: MemoryAtom[] = options.replaceProjects
      ? current.atoms.filter(a => a.sources.includes("手动补充") && a.state === "active")
      : current.atoms.map(a => ({ ...a, entities: [...a.entities], sources: [...a.sources] }));

    let added = 0;
    let reinforced = 0;
    let superseded = 0;

    for (const raw of inputs) {
      const project = redact(raw.project).trim().slice(0, 120);
      const title = redact(raw.title).replace(/\s+/g, " ").trim().slice(0, 72);
      const content = redact(raw.content).replace(/\s+/g, " ").trim().slice(0, 340);
      if (!project || title.length < 2 || content.length < 8 || content.includes("[凭据内容已省略]")) continue;

      const key = projectKey(project, raw.projectPath);
      const mergedEntities = [...new Set([
        ...(raw.entities ?? []).map(e => e.trim()).filter(e => e.length >= 2 && e.length <= 48),
        ...extractEntities(`${title} ${content}`, project),
      ])].slice(0, 10);
      const sources = [...new Set((raw.sources ?? []).map(s => s.trim()).filter(Boolean))].slice(0, 6);

      // 1. Check explicit supersedes or conflicting same-project/kind/title atom whose content changed.
      let supersededText = raw.supersedes ? redact(raw.supersedes).trim().slice(0, 300) : undefined;
      const conflict = atoms.find(a =>
        a.state === "active" &&
        recordKey(a) === key &&
        a.kind === raw.kind &&
        (
          (supersededText && bigramOverlap(a.content, supersededText) >= 0.45) ||
          (bigramOverlap(a.title, title) >= 0.72 && bigramOverlap(a.content, content) < 0.65)
        ),
      );
      if (conflict) {
        conflict.state = "superseded";
        conflict.updatedAt = now;
        supersededText = conflict.content;
        superseded++;
      }

      // 2. Check corroborating duplicate -> reinforce salience & merge provenance!
      const duplicate = atoms.find(a =>
        a.state === "active" &&
        recordKey(a) === key &&
        a.kind === raw.kind &&
        bigramOverlap(a.content, content) >= 0.55,
      );
      if (duplicate) {
        duplicate.reinforcements = Math.min(999, duplicate.reinforcements + 1);
        duplicate.lastSeenAt = now;
        duplicate.updatedAt = now;
        for (const s of sources) if (!duplicate.sources.includes(s)) duplicate.sources.push(s);
        for (const e of mergedEntities) if (!duplicate.entities.includes(e) && duplicate.entities.length < 10) duplicate.entities.push(e);
        if (duplicate.reinforcements >= 2 || duplicate.sources.length >= 2) duplicate.confidence = "high";
        if (content.length > duplicate.content.length && content.length <= 320) duplicate.content = content;
        reinforced++;
        continue;
      }

      const confidence: AtomConfidence = raw.confidence ?? (sources.length >= 2 ? "high" : "medium");
      atoms.unshift({
        id: atomId(key, raw.kind, title, content),
        kind: raw.kind,
        project,
        ...(raw.projectPath ? { projectPath: raw.projectPath } : {}),
        title,
        content,
        entities: mergedEntities,
        sources: sources.length ? sources : ["本地记录"],
        confidence,
        reinforcements: Math.max(1, sources.length),
        state: "active",
        ...(supersededText ? { supersedes: supersededText } : {}),
        createdAt: now,
        updatedAt: now,
        lastSeenAt: now,
      });
      added++;
    }

    const trimmed = atoms.slice(0, 360);
    const next: MemoryWikiData = {
      version: 1,
      scopedByPath: true,
      updatedAt: now,
      wikiDir: this.wikiDir,
      atoms: trimmed,
      pages: current.pages,
    };
    await atomicJson(this.file, next);
    return { added, reinforced, superseded, data: next };
  }

  async removeAtom(id: string, now = Date.now()): Promise<MemoryWikiData> {
    const current = await this.read();
    const next: MemoryWikiData = {
      ...current,
      updatedAt: now,
      atoms: current.atoms.filter(a => a.id !== id),
    };
    await atomicJson(this.file, next);
    return next;
  }

  /**
   * Compile the entire Living Local Wiki into Obsidian-compatible Markdown files under local-context/wiki/:
   * - INDEX.md (master table of contents & entity hubs)
   * - me.md (persona & preferences)
   * - playbooks/<topic>.md (all 4 Playbooks)
   * - projects/<slug>.md (structured project pages with [[wikilinks]] & evolution trail)
   */
  async compileWiki(context: {
    persona?: { headline: string; bio: string };
    globalRules?: string[];
    playbooks?: PlaybookItem[];
    continuity?: ContinuityEntry[];
    repos?: Array<{ name: string; path: string; stack: string[]; description?: string }>;
    now?: number;
  } = {}): Promise<MemoryWikiData> {
    const now = context.now ?? Date.now();
    const current = await this.read();
    const activeAtoms = current.atoms.filter(a => a.state === "active");
    const projectsDir = join(this.wikiDir, "projects");
    const playbooksDir = join(this.wikiDir, "playbooks");
    await mkdir(projectsDir, { recursive: true, mode: 0o700 });
    await mkdir(playbooksDir, { recursive: true, mode: 0o700 });

    const repoMap = new Map<string, { name: string; path: string; stack: string[]; description?: string }>();
    for (const r of context.repos ?? []) repoMap.set(projectKey(r.name, r.path), r);
    const contMap = new Map<string, ContinuityEntry>();
    for (const c of context.continuity ?? []) contMap.set(recordKey(c), c);

    // Preserve unscoped notes as separate pages. Path-qualified pages must never
    // share a file, even if another repository appears or disappears on a later scan.
    const projectSet = new Map<string, { project: string; projectPath?: string }>();
    for (const a of current.atoms) {
      if (a.project !== "global" || a.projectPath) projectSet.set(recordKey(a), a);
    }
    for (const [key, repo] of repoMap) projectSet.set(key, { project: repo.name, projectPath: repo.path });
    for (const [key, c] of contMap) if (!projectSet.has(key)) projectSet.set(key, c);

    const pages: WikiPageMeta[] = [];
    for (const [key, { project: projName, projectPath }] of projectSet) {
      const projAtoms = activeAtoms.filter(a => recordKey(a) === key);
      const supersededAtoms = current.atoms.filter(a => a.state === "superseded" && recordKey(a) === key);
      const repo = repoMap.get(key);
      const cont = contMap.get(key);
      if (!projAtoms.length && !cont && !repo?.description && !repo?.stack.length) continue;

      const base = slugifyProject(projName);
      const slug = projectPath || pages.some(p => p.slug === base)
        ? base.slice(0, 48) + "-" + createHash("sha256").update(key).digest("hex").slice(0, 12)
        : base;
      const file = join(projectsDir, `${slug}.md`);
      const entities = [...new Set([
        ...(repo?.stack ?? []),
        ...projAtoms.flatMap(a => a.entities),
      ])].filter(e => e.toLowerCase() !== projName.toLowerCase()).slice(0, 18);

      const lines: string[] = [
        `# ${projName}`,
        "",
        `> 自动编译于 ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} · 关联实体：${entities.length ? entities.map(e => `[[${e}]]`).join(" ") : "暂无"}`,
        "",
      ];
      if (repo?.description || repo?.stack.length || repo?.path) {
        lines.push("## 概览", "");
        if (repo.description) lines.push(repo.description);
        if (repo.stack.length) lines.push(`- 技术栈：${repo.stack.join(" / ")}`);
        if (repo.path) lines.push(`- 路径：\`${repo.path}\``);
        lines.push("");
      }
      if (cont) {
        lines.push("## 近期进展", "");
        lines.push(`- 来源工具：${cont.lastAgent}`);
        lines.push(`- 摘要：${cont.summary}`);
        if (cont.decisions.length) lines.push(`- 已确定：${cont.decisions.join("；")}`);
        if (cont.nextSteps.length) lines.push(`- 下一步：${cont.nextSteps.join("；")}`);
        lines.push("");
      }
      for (const { kind, heading } of ATOM_KINDS) {
        if (kind === "preference") continue;
        const subset = projAtoms.filter(a => a.kind === kind);
        if (!subset.length) continue;
        lines.push(`## ${heading}`, "");
        for (const atom of subset) {
          const meta = [atom.sources.join("/"), atom.reinforcements > 1 ? `×${atom.reinforcements}` : ""].filter(Boolean).join(" · ");
          lines.push(`- **${atom.title}**：${atom.content}${meta ? ` _(${meta})_` : ""}`);
          if (atom.supersedes) lines.push(`  - _已替代旧记录：${atom.supersedes}_`);
        }
        lines.push("");
      }
      if (supersededAtoms.length) {
        lines.push("## 演进历史（已替代）", "");
        for (const old of supersededAtoms.slice(0, 6)) {
          lines.push(`- ~~${old.title}：{old}~~`.replace("{old}", old.content));
        }
        lines.push("");
      }

      await writeFile(file, lines.join("\n").trimEnd() + "\n", "utf8");
      pages.push({
        slug,
        project: projName,
        ...(projectPath ? { projectPath } : {}),
        stack: repo?.stack ?? [],
        ...(repo?.description ? { summary: repo.description } : cont ? { summary: cont.summary } : {}),
        file,
        atomCount: projAtoms.length,
        entities,
        updatedAt: now,
      });
    }

    pages.sort((a, b) => b.atomCount - a.atomCount || a.project.localeCompare(b.project));

    // Write me.md
    const meLines: string[] = [
      `# ${context.persona?.headline || "个人画像"}`,
      "",
      ...(context.persona?.bio ? [context.persona.bio, ""] : []),
      "## 核心偏好与协作边界",
      "",
      ...(context.globalRules ?? []).map(r => `- ${redact(r)}`),
      "",
    ];
    await writeFile(join(this.wikiDir, "me.md"), meLines.join("\n").trimEnd() + "\n", "utf8");

    // Write playbooks/<topic>.md
    for (const pb of context.playbooks ?? []) {
      const pbLines: string[] = [
        `# ${pb.title}`,
        "",
        `> 来源：${pb.sources.join(" / ") || "多工具汇总"}`,
        "",
        pb.summary,
        "",
        "## 平时做法",
        "",
        ...pb.practices.map(p => `- ${redact(p)}`),
        "",
        "## 明确避免",
        "",
        ...pb.avoid.map(a => `- ${redact(a)}`),
        "",
      ];
      await writeFile(join(playbooksDir, `${pb.topic}.md`), pbLines.join("\n").trimEnd() + "\n", "utf8");
    }

    // Write master INDEX.md with entity hubs
    const graph = buildEntityGraph(activeAtoms);
    const topHubs = [...graph.values()].sort((a, b) => b.mentions - a.mentions || b.projects.length - a.projects.length).slice(0, 24);
    const indexLines: string[] = [
      "# Kada 个人知识 Wiki",
      "",
      `> 更新于 ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} · ${activeAtoms.length} 条结构化记忆 · ${pages.length} 个项目页 · ${graph.size} 个实体节点`,
      "",
      "## 核心入口",
      "",
      "- [[me|个人画像]]",
      ...(context.playbooks ?? []).map(p => `- [[playbooks/${p.topic}|方法论 · ${p.title}]]`),
      "",
      "## 高频实体图谱",
      "",
      topHubs.map(h => `- **[[${h.name}]]**（${h.projects.slice(0, 4).join(" / ")} · ${h.atomIds.length} 条）`).join("\n") || "- 暂无实体",
      "",
      "## 项目知识页",
      "",
      ...pages.map(p => `- [[projects/${p.slug}|${p.project}]]（${p.atomCount} 条记忆${p.stack.length ? ` · ${p.stack.slice(0, 3).join("/")}` : ""}）${p.summary ? ` — ${p.summary.slice(0, 80)}` : ""}`),
      "",
    ];
    await writeFile(join(this.wikiDir, "INDEX.md"), indexLines.join("\n").trimEnd() + "\n", "utf8");

    const next: MemoryWikiData = {
      version: 1,
      scopedByPath: true,
      updatedAt: now,
      wikiDir: this.wikiDir,
      atoms: current.atoms,
      pages,
    };
    await atomicJson(this.file, next);
    return next;
  }
}
