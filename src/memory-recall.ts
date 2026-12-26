import { sameProjectPath } from "./project-key.js";
import type { ContinuityEntry } from "./memory-continuity.js";
import type { DeepDocChunk, SkillIndexEntry } from "./deep-index.js";
import { detectPlaybookTopics, type PlaybookItem } from "./memory-playbooks.js";
import { explicit } from "./memory-policy.js";
import { buildEntityGraph, extractEntities, type AtomKind, type MemoryAtom } from "./memory-wiki.js";
import { redact } from "./redact.js";
import type { UserMemory } from "./user-memory.js";

/**
 * Bilingual concept clusters for zero-latency local semantic expansion.
 * Complements Okapi BM25 and the Entity Association Graph with Chinese-English conceptual bridges.
 */
const CONCEPT_GROUPS: ReadonlyArray<{ name: string; terms: readonly string[] }> = [
  { name: "启动与部署", terms: ["部署", "启动", "运行", "端口", "报错", "崩溃", "杀掉", "内存", "服务", "健康检查", "health", "startup", "deploy", "port", "xmx", "oom", "nacos", "dev", "server", "run"] },
  { name: "环境与编码", terms: ["windows", "powershell", "编码", "乱码", "gbk", "utf-8", "utf8", "file.encoding", "路径", "环境变量", "本机", "jdk", "maven", "node", "vpn", "代理", "内网", "跳板机", "路由"] },
  { name: "架构与设计", terms: ["架构", "设计", "重构", "模块", "解耦", "抽象", "分层", "原则", "第一性", "方案", "接口", "系统", "architecture", "design", "refactor", "module", "schema"] },
  { name: "验证与测试", terms: ["测试", "验证", "核验", "复测", "实测", "单测", "qa", "ci", "check", "test", "verify", "import", "盲测", "回归", "汇报", "收尾"] },
  { name: "代码与空值风格", terms: ["风格", "规范", "兜底", "空值", "防御", "惯用法", "optional", "none", "null", "strip", "复用", "重复", "范围", "改动", "点名", "模式", "clean", "fallback", "idiom"] },
  { name: "数据与模型算法", terms: ["算法", "模型", "训练", "调参", "数据", "负荷", "光伏", "基线", "预测", "实验", "catboost", "lightgbm", "nhits", "n-hits", "benchmark", "dataset"] },
  { name: "容器与集群", terms: ["k8s", "kubernetes", "pod", "docker", "容器", "集群", "nodeport", "ke", "控制台", "镜像", "cluster"] },
  { name: "数据库与中间件", terms: ["数据库", "postgres", "postgresql", "redis", "derby", "sql", "yaml", "nexus", "maven", "aliyun", "仓库", "缓存", "db"] },
  { name: "前端与交互UI", terms: ["前端", "界面", "ui", "ux", "页面", "样式", "组件", "弹窗", "卡片", "布局", "react", "next", "nextjs", "vite", "css", "webview", "无边框", "冗余", "交互"] },
  { name: "产品与体验", terms: ["产品", "需求", "体验", "价值", "不可替代", "核心", "痛点", "场景", "用户", "定位", "简洁", "克制", "product", "ux"] },
  { name: "记忆与跨Agent", terms: ["记忆", "画像", "知识库", "消化", "同步", "mcp", "hook", "接力", "codex", "claude", "cursor", "antigravity", "gemini", "agent", "memory", "profile", "handoff", "wiki", "bm25"] },
  { name: "Git与提交", terms: ["git", "commit", "push", "pr", "分支", "冲突", "工作树", "worktree", "并发", "status", "diff"] },
];

/** Tokenize bilingual text into lowercase ASCII tokens and CJK 2-grams/words (deduplicated). */
export function extractTokens(text: string): string[] {
  const result = new Set<string>();
  for (const part of text.toLowerCase().match(/[a-z0-9_./:-]{2,}|[\p{Script=Han}]{2,}/gu) ?? []) {
    if (/^[\p{Script=Han}]+$/u.test(part)) {
      result.add(part);
      for (let i = 0; i < part.length - 1; i++) result.add(part.slice(i, i + 2));
    } else {
      result.add(part);
      for (const sub of part.split(/[./:-]+/)) {
        if (sub.length >= 2) result.add(sub);
      }
    }
  }
  return [...result].slice(0, 140);
}

/** Tokenize with term frequencies preserved for Okapi BM25 scoring. */
function tokenizeWithFreq(text: string): { tf: Map<string, number>; dl: number } {
  const tf = new Map<string, number>();
  let dl = 0;
  const bump = (tok: string) => {
    tf.set(tok, (tf.get(tok) ?? 0) + 1);
    dl++;
  };
  for (const part of text.toLowerCase().match(/[a-z0-9_./:-]{2,}|[\p{Script=Han}]{2,}/gu) ?? []) {
    if (/^[\p{Script=Han}]+$/u.test(part)) {
      if (part.length <= 6) bump(part);
      for (let i = 0; i < part.length - 1; i++) bump(part.slice(i, i + 2));
    } else {
      bump(part);
      const subs = part.split(/[./:-]+/).filter(s => s.length >= 2);
      if (subs.length > 1) {
        for (const sub of subs) bump(sub);
      }
    }
  }
  return { tf, dl: Math.max(1, dl) };
}

export function expandQueryConcepts(query: string): { exact: string[]; expanded: string[]; concepts: string[] } {
  const lower = query.toLowerCase();
  const exact = extractTokens(query);
  const exactSet = new Set(exact);
  const expanded = new Set<string>();
  const concepts: string[] = [];

  for (const group of CONCEPT_GROUPS) {
    const hit = group.terms.some(term => lower.includes(term) || exactSet.has(term));
    if (!hit) continue;
    concepts.push(group.name);
    for (const term of group.terms) {
      if (!exactSet.has(term)) expanded.add(term);
    }
  }

  return { exact, expanded: [...expanded], concepts };
}

export type HybridRecallHit = {
  id: string;
  kind: "global" | "project_card" | "project_fact" | "continuity" | "playbook" | "wiki_atom" | "doc_chunk";
  atomKind?: AtomKind;
  text: string;
  project?: string;
  file?: string;
  agent?: string;
  score: number;
  matchedConcepts: string[];
  matchedEntities?: string[];
  reinforcements?: number;
};

export type SkillMatch = {
  name: string;
  owner: string;
  path: string;
  description: string;
  score: number;
};

const SKILL_INTENT_BOOSTS: ReadonlyArray<{ queryRe: RegExp; skillRe: RegExp; boost: number }> = [
  { queryRe: /前端|界面|ui|ux|页面|布局|排版|弹窗|样式|图标|配色|组件/i, skillRe: /^oil-ui-pro$|^oil-ux$/i, boost: 4.1 },
  { queryRe: /前端|界面|ui|ux|页面|布局|排版|弹窗|样式|图标|配色|组件/i, skillRe: /frontend-design|ui-ux-pro|enterprise-design|frontend-review|frontend-coding-guidelines/i, boost: 3.1 },
  { queryRe: /官网|landing|落地页|海报|艺术|主视觉|首屏画|品牌页/i, skillRe: /oil-art-landing/i, boost: 4.2 },
  { queryRe: /动效|动画|转场|滚动|一镜到底|手感|motion|animation/i, skillRe: /oil-motion-effect/i, boost: 4.2 },
  { queryRe: /python|fastapi|pydantic|optional|pytest|负荷|预测|算法/i, skillRe: /python-coding-guidelines|avoid-overdefensive|empirical-engineering/i, boost: 3.2 },
  { queryRe: /java|spring|maven|nacos|mybatis|微服务/i, skillRe: /alibaba-java-coding-guidelines|code-review|code-audit/i, boost: 3.2 },
  { queryRe: /react|next\.?js|typescript|vite|组件/i, skillRe: /vercel-react-best-practices|frontend-coding-guidelines|typescript-best-practices/i, boost: 3.0 },
  { queryRe: /审查|review|验收|测试|盲测|实验|准确率|性能/i, skillRe: /review-agent|code-review|empirical-engineering|frontend-testing|benchmark/i, boost: 2.8 },
  { queryRe: /文章|润色|周报|文案|去ai味/i, skillRe: /humanizer-zh|humanizer|authentic-writing/i, boost: 3.4 },
];

/** Fast local Okapi-BM25 + intent + usage-frequency router over installed local SKILL.md entries. */
export function matchSkillsForPrompt(query: string, skills: SkillIndexEntry[], limit = 2): SkillMatch[] {
  const trimmed = query.trim();
  if (!trimmed || !skills.length) return [];
  const { exact } = expandQueryConcepts(trimmed);
  const queryLower = trimmed.toLowerCase();
  const scored: SkillMatch[] = [];

  for (const s of skills) {
    const searchable = `${s.name} ${s.entities.join(" ")} ${s.description}`.toLowerCase();
    let score = 0;
    if (queryLower.includes(s.name.toLowerCase()) && s.name.length >= 4) score += 4.5;
    for (const tok of exact) {
      if (tok.length >= 2 && searchable.includes(tok)) score += 0.9;
    }
    for (const rule of SKILL_INTENT_BOOSTS) {
      if (rule.queryRe.test(trimmed) && rule.skillRe.test(s.name)) {
        score += rule.boost;
      }
    }
    if (score < 2.2) continue;
    score += Math.min(1.6, Math.log2(1 + s.usageCount) * 0.7);
    scored.push({
      name: s.name,
      owner: s.owner,
      path: s.path,
      description: s.description.slice(0, 140),
      score: Number(score.toFixed(2)),
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

function labelOf(project?: string): string {
  if (!project) return "";
  if (project.startsWith("claude:")) {
    const raw = project.slice("claude:".length);
    return raw.split("--").filter(Boolean).at(-1) || raw;
  }
  return project.split(/[\\/]/).filter(Boolean).at(-1) || project;
}

function matchesProject(factProject: string | undefined, cwd: string | undefined, queryLower: string): boolean {
  if (!factProject) return false;
  if (cwd) return sameProjectPath(factProject, cwd);
  const factLabel = labelOf(factProject).toLowerCase();
  return Boolean(factLabel && factLabel.length >= 3 && queryLower.includes(factLabel));
}

/**
 * Local Zero-Embedding Hybrid Recall Engine:
 * 1. Okapi BM25 (k1=1.5, b=0.75) over bilingual tokens & CJK bigrams
 * 2. Deterministic Entity Association Graph (direct match + 1-hop linked projects/entities)
 * 3. Bilingual Concept Cluster Expansion
 * 4. Structured Wiki Atom Salience (reinforcement count, confidence, type priority, recency)
 */
export function hybridRecall(
  memory: UserMemory,
  query: string,
  options: {
    cwd?: string;
    requireWorkspace?: boolean;
    continuity?: ContinuityEntry[];
    playbooks?: PlaybookItem[];
    wikiAtoms?: MemoryAtom[];
    docChunks?: DeepDocChunk[];
    limit?: number;
    includeGlobal?: boolean;
    minScore?: number;
  } = {},
): { hits: HybridRecallHit[]; concepts: string[]; matchedEntities: string[] } {
  const trimmed = query.trim();
  const queryLower = trimmed.toLowerCase();
  const limit = Math.max(1, Math.min(20, options.limit ?? 6));
  const minScore = options.minScore ?? 1.2;
  const { exact, concepts } = expandQueryConcepts(trimmed);

  // Filter *before* building the entity graph, so a name or keyword cannot link across repos.
  const scoped = Boolean(options.cwd || options.requireWorkspace);
  const activeAtoms = (options.wikiAtoms ?? []).filter(a => a.state === "active" &&
    (!scoped || (a.project === "global" && !a.projectPath) || sameProjectPath(a.projectPath, options.cwd)));
  const entityGraph = buildEntityGraph(activeAtoms);

  // Resolve query entities from both deterministic extractor and existing graph vocabulary.
  const queryEntityMap = new Map<string, string>();
  for (const ent of extractEntities(trimmed)) {
    queryEntityMap.set(ent.toLowerCase(), ent);
  }
  for (const [key, node] of entityGraph) {
    if (key.length >= 2 && queryLower.includes(key) && !queryEntityMap.has(key)) {
      queryEntityMap.set(key, node.name);
    }
  }

  // 1-hop Entity Association Graph expansion:
  // matched entity -> linked projects + co-occurring neighbor entities across shared atoms.
  const atomById = new Map(activeAtoms.map(a => [a.id, a]));
  const oneHopProjects = new Set<string>();
  const oneHopEntities = new Set<string>();
  for (const key of queryEntityMap.keys()) {
    const node = entityGraph.get(key);
    if (!node) continue;
    for (const p of node.projects) {
      if (p && p !== "global") oneHopProjects.add(p.toLowerCase());
    }
    for (const aid of node.atomIds) {
      const atom = atomById.get(aid);
      if (!atom) continue;
      for (const co of atom.entities) {
        const coKey = co.toLowerCase();
        if (coKey !== key && !queryEntityMap.has(coKey)) oneHopEntities.add(coKey);
      }
    }
  }

  type Candidate = {
    id: string;
    kind: HybridRecallHit["kind"];
    atomKind?: AtomKind;
    text: string;
    searchable: string;
    tf: Map<string, number>;
    dl: number;
    project?: string;
    file?: string;
    agent?: string;
    entities: string[];
    baseBoost: number;
    reinforcements?: number;
    updatedAt: number;
  };

  const candidates: Candidate[] = [];
  const wikiProjectSet = new Set<string>();

  // 1. Structured Wiki Atoms (primary knowledge unit)
  for (const atom of activeAtoms) {
    if (atom.project === "global" && options.includeGlobal === false) continue;
    const cleanTitle = redact(atom.title);
    const cleanContent = redact(atom.content);
    if (!cleanContent || cleanContent.includes("[凭据内容已省略]")) continue;
    if (atom.project !== "global") wikiProjectSet.add(atom.project.toLowerCase());
    const isProjMatch = atom.project !== "global" && matchesProject(atom.projectPath ?? atom.project, options.cwd, queryLower);
    const text = `${cleanTitle}：${cleanContent}`;
    const entities = atom.entities.length ? atom.entities : extractEntities(`${cleanTitle} ${cleanContent}`, atom.project);
    const searchable = `${atom.project} ${entities.join(" ")} ${text}`.toLowerCase();
    const { tf, dl } = tokenizeWithFreq(searchable);

    let baseBoost = 1.6;
    if (isProjMatch) baseBoost += 1.9;
    if (atom.kind === "pitfall" || atom.kind === "decision") baseBoost += 0.35;
    if (atom.confidence === "high") baseBoost += 0.5;
    else if (atom.confidence === "medium") baseBoost += 0.2;
    baseBoost += Math.min(1.2, Math.log2(Math.max(1, atom.reinforcements)) * 0.65);

    candidates.push({
      id: `wiki:${atom.id}`,
      kind: "wiki_atom",
      atomKind: atom.kind,
      text,
      searchable,
      tf,
      dl,
      project: atom.project === "global" ? undefined : atom.project,
      agent: atom.sources.join(" / ") || undefined,
      entities,
      baseBoost,
      reinforcements: atom.reinforcements,
      updatedAt: atom.updatedAt,
    });
  }

  // 2. Legacy Facts (global preferences + fallback for projects without Wiki atoms)
  const activeFacts = memory.facts.filter(f => f.state === "active" && !f.overview && f.category !== "environment");
  for (const f of activeFacts) {
    if (f.scope === "global" && options.includeGlobal === false) continue;
    const isCard = f.scope === "project" && f.origin === "organized";
    const isProjMatch = f.scope === "project" && matchesProject(f.project, options.cwd, queryLower);
    if (f.scope === "project" && scoped && (!options.cwd || !isProjMatch)) continue;
    const kind: HybridRecallHit["kind"] = f.scope === "global" ? "global" : (isCard ? "project_card" : "project_fact");
    const clean = redact(f.text);
    if (!clean || clean.includes("[凭据内容已省略]")) continue;
    const projLabel = labelOf(f.project);
    const entities = extractEntities(clean, projLabel || undefined);
    const searchable = `${projLabel} ${entities.join(" ")} ${clean}`.toLowerCase();
    const { tf, dl } = tokenizeWithFreq(searchable);

    let baseBoost = 0;
    if (explicit(f)) baseBoost += 0.9;
    if (isCard) baseBoost += 1.25;
    if (isProjMatch) baseBoost += 1.5;
    if (f.category === "preferences") baseBoost += 0.45;
    // Slightly de-prioritize raw unorganized shards when structured Wiki atoms already cover that project.
    if (kind === "project_fact" && projLabel && wikiProjectSet.has(projLabel.toLowerCase())) {
      baseBoost -= 0.45;
    }

    candidates.push({
      id: f.id,
      kind,
      text: clean,
      searchable,
      tf,
      dl,
      project: projLabel || undefined,
      entities,
      baseBoost,
      updatedAt: f.updatedAt,
    });
  }

  // 3. Cross-Agent Continuity Entries
  for (const entry of options.continuity ?? []) {
    if (scoped && !sameProjectPath(entry.projectPath, options.cwd)) continue;
    const isProjMatch = matchesProject(entry.projectPath ?? entry.project, options.cwd, queryLower)
      || queryLower.includes(entry.project.toLowerCase());
    const text = `[${entry.project} · ${entry.lastAgent}] ${entry.summary}`
      + (entry.decisions.length ? `｜已定决策：${entry.decisions.join("；")}` : "")
      + (entry.nextSteps.length ? `｜下一步：${entry.nextSteps.join("；")}` : "");
    const clean = redact(text);
    const entities = extractEntities(clean, entry.project);
    const searchable = `${entry.project} ${entry.lastAgent} ${entities.join(" ")} ${clean}`.toLowerCase();
    const { tf, dl } = tokenizeWithFreq(searchable);
    candidates.push({
      id: `cont:${entry.id}`,
      kind: "continuity",
      text: clean,
      searchable,
      tf,
      dl,
      project: entry.project,
      agent: entry.lastAgent,
      entities,
      baseBoost: 1.4 + (isProjMatch ? 2.0 : 0),
      updatedAt: entry.updatedAt,
    });
  }

  // 4. Domain Playbooks
  const matchedTopics = new Set(detectPlaybookTopics(trimmed));
  for (const pb of options.playbooks ?? []) {
    const topicHit = matchedTopics.has(pb.topic);
    const practicesText = pb.practices.slice(0, 4).join("；");
    const avoidText = pb.avoid.slice(0, 2).join("；");
    const text = `[${pb.title}] ${pb.summary}`
      + (practicesText ? `｜做法：${practicesText}` : "")
      + (avoidText ? `｜避免：${avoidText}` : "");
    const clean = redact(text);
    const entities = extractEntities(clean);
    const searchable = `${pb.title} ${pb.topic} ${entities.join(" ")} ${clean}`.toLowerCase();
    const { tf, dl } = tokenizeWithFreq(searchable);
    candidates.push({
      id: `playbook:${pb.topic}`,
      kind: "playbook",
      text: clean,
      searchable,
      tf,
      dl,
      project: pb.title,
      agent: pb.sources.join(" / ") || undefined,
      entities,
      baseBoost: topicHit ? 3.2 : 0.8,
      updatedAt: pb.updatedAt,
    });
  }

  // 5. Lossless Deep Project Doc Chunks (CLAUDE.md / CODINGSTANDARD.md / README.md / docs)
  for (const ch of options.docChunks ?? []) {
    if (scoped && !sameProjectPath(ch.projectPath, options.cwd)) continue;
    const isProjMatch = matchesProject(ch.projectPath || ch.project, options.cwd, queryLower);
    const clean = redact(ch.content);
    if (!clean || clean.includes("[凭据内容已省略]")) continue;
    const text = `[${ch.fileName} · ${ch.heading}] ${clean}`;
    const entities = ch.entities.length ? ch.entities : extractEntities(`${ch.heading} ${clean}`, ch.project);
    const searchable = `${ch.project} ${ch.fileName} ${ch.heading} ${entities.join(" ")} ${clean}`.toLowerCase();
    const { tf, dl } = tokenizeWithFreq(searchable);
    candidates.push({
      id: `doc:${ch.id}`,
      kind: "doc_chunk",
      text,
      searchable,
      tf,
      dl,
      project: ch.project,
      file: ch.file,
      entities,
      baseBoost: 1.15 + (isProjMatch ? 2.1 : 0) + (/CLAUDE|AGENTS|CODINGSTANDARD/i.test(ch.fileName) ? 0.45 : 0),
      updatedAt: ch.updatedAt,
    });
  }

  // Compute Okapi BM25 corpus statistics.
  const N = Math.max(1, candidates.length);
  const avgdl = candidates.reduce((acc, c) => acc + c.dl, 0) / N;
  const k1 = 1.5;
  const b = 0.75;

  const df = new Map<string, number>();
  for (const term of exact) {
    let count = 0;
    for (const c of candidates) {
      if ((c.tf.get(term) ?? 0) > 0 || c.searchable.includes(term)) count++;
    }
    if (count > 0) df.set(term, count);
  }

  const now = Date.now();
  const scored: HybridRecallHit[] = [];

  for (const c of candidates) {
    // A. Okapi BM25 lexical score
    let bm25Score = 0;
    for (const term of exact) {
      const freq = c.tf.get(term) ?? (c.searchable.includes(term) ? 1 : 0);
      if (freq <= 0) continue;
      const docFreq = df.get(term) ?? 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const norm = freq + k1 * (1 - b + b * (c.dl / Math.max(1, avgdl)));
      bm25Score += idf * ((freq * (k1 + 1)) / norm);
    }

    // B. Entity Association Graph score (direct entity hit + 1-hop graph propagation)
    const candEntityKeys = new Set(c.entities.map(e => e.toLowerCase()));
    const hitEntities: string[] = [];
    let entityScore = 0;
    for (const [key, display] of queryEntityMap) {
      if (candEntityKeys.has(key) || (key.length >= 2 && c.searchable.includes(key))) {
        hitEntities.push(display);
        entityScore += 2.3;
      }
    }
    entityScore = Math.min(5.2, entityScore);

    // 1-hop association boost when query entity links to this candidate's project or neighbor entity
    let graphHopScore = 0;
    if (queryEntityMap.size > 0 && hitEntities.length === 0) {
      const projKey = c.project?.toLowerCase();
      if (projKey && oneHopProjects.has(projKey)) {
        graphHopScore += 1.25;
      }
      for (const ek of candEntityKeys) {
        if (oneHopEntities.has(ek)) {
          graphHopScore += 0.9;
          break;
        }
      }
      graphHopScore = Math.min(1.65, graphHopScore);
    }

    // C. Bilingual concept expansion score
    let conceptScore = 0;
    const matchedConcepts: string[] = [];
    for (const group of CONCEPT_GROUPS) {
      if (!concepts.includes(group.name)) continue;
      let groupHits = 0;
      for (const term of group.terms) {
        if (c.searchable.includes(term)) groupHits++;
      }
      if (groupHits > 0) {
        matchedConcepts.push(group.name);
        conceptScore += Math.min(2.0, 0.7 * groupHits);
      }
    }

    const relevance = bm25Score + entityScore + graphHopScore + conceptScore;
    if (trimmed && relevance <= 0) continue;
    const ageDays = Math.max(0, (now - c.updatedAt) / 86_400_000);
    const recency = ageDays < 2 ? 0.45 : ageDays < 14 ? 0.2 : 0;
    const total = Number((relevance + c.baseBoost + recency).toFixed(2));
    if (trimmed && relevance < 0.7 && total < minScore) continue;

    scored.push({
      id: c.id,
      kind: c.kind,
      ...(c.atomKind ? { atomKind: c.atomKind } : {}),
      text: c.text,
      ...(c.project ? { project: c.project } : {}),
      ...(c.file ? { file: c.file } : {}),
      ...(c.agent ? { agent: c.agent } : {}),
      score: total,
      matchedConcepts,
      ...(hitEntities.length ? { matchedEntities: hitEntities } : {}),
      ...(c.reinforcements ? { reinforcements: c.reinforcements } : {}),
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const out: HybridRecallHit[] = [];
  const seen = new Set<string>();
  for (const hit of scored) {
    const key = hit.text.slice(0, 60).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(hit);
    if (out.length >= limit) break;
  }
  return { hits: out, concepts, matchedEntities: [...new Set(out.flatMap(hit => hit.matchedEntities ?? []))] };
}
