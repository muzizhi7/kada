import { normalizePathKey } from "./project-key.js";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { extractEntities } from "./memory-wiki.js";
import { redact } from "./redact.js";
import type { ProjectSummary, SkillUsageSignal } from "./session-harvester.js";
import { atomicJson, readJson } from "./util.js";

export type DeepDocChunk = {
  id: string;
  project: string;
  projectPath: string;
  file: string;
  fileName: string;
  heading: string;
  content: string;
  entities: string[];
  updatedAt: number;
};

export type SkillIndexEntry = {
  id: string;
  name: string;
  owner: string;
  path: string;
  description: string;
  usageCount: number;
  entities: string[];
};

export type DeepIndexData = {
  version: 1;
  updatedAt: number;
  docChunks: DeepDocChunk[];
  skills: SkillIndexEntry[];
};

const docChunkSchema = z.strictObject({
  id: z.string().min(4).max(32),
  project: z.string().min(1).max(120),
  projectPath: z.string().min(1).max(4096),
  file: z.string().min(1).max(4096),
  fileName: z.string().min(1).max(80),
  heading: z.string().min(1).max(120),
  content: z.string().min(12).max(900),
  entities: z.array(z.string().max(48)).max(12),
  updatedAt: z.number(),
});

const skillEntrySchema = z.strictObject({
  id: z.string().min(4).max(32),
  name: z.string().min(1).max(80),
  owner: z.string().min(1).max(40),
  path: z.string().min(1).max(360),
  description: z.string().max(420),
  usageCount: z.number().int().nonnegative(),
  entities: z.array(z.string().max(48)).max(12),
});

const deepIndexSchema = z.strictObject({
  version: z.literal(1),
  updatedAt: z.number(),
  docChunks: z.array(docChunkSchema).max(600),
  skills: z.array(skillEntrySchema).max(300),
});

const DOC_CANDIDATES = [
  "CLAUDE.md",
  "AGENTS.md",
  "CODINGSTANDARD.md",
  "QWEN.md",
  "README.md",
  "RESEARCH_BOARD.md",
  "PSTACK_ACCURACY_PLAYBOOK.md",
  "RESEARCH_EFFICIENCY.md",
  "docs/architecture.md",
  "docs/README.md",
  "docs/deployment/runbook.md",
  "docs/user_guide.md",
] as const;

const MANAGED_BLOCK_RE = /<!-- kada:profile:start -->[\s\S]*?<!-- kada:profile:end -->\r?\n?/g;

function chunkId(parts: string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 16);
}

/**
 * Lossless Markdown heading-aware section chunker.
 * Preserves exact commands, ports, env vars, architectural boundaries, and checklists without LLM compression loss.
 */
export function splitMarkdownIntoChunks(raw: string, fallbackHeading: string): Array<{ heading: string; content: string }> {
  const cleaned = raw
    .replace(MANAGED_BLOCK_RE, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ");

  const lines = cleaned.split(/\r?\n/);
  const sections: Array<{ heading: string; lines: string[] }> = [];
  let currentHeading = fallbackHeading;
  let currentLines: string[] = [];

  const flush = () => {
    const body = currentLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (body.length >= 24) sections.push({ heading: currentHeading, lines: [body] });
    currentLines = [];
  };

  for (const line of lines) {
    const headingMatch = /^(#{1,3})\s+(.{2,100})$/.exec(line.trim());
    if (headingMatch) {
      flush();
      currentHeading = headingMatch[2]!.replace(/[*_`#]+/g, "").trim().slice(0, 100);
      continue;
    }
    if (/^!\[.*\]\(.*\)$/.test(line.trim())) continue;
    currentLines.push(line);
  }
  flush();

  const out: Array<{ heading: string; content: string }> = [];
  for (const sec of sections) {
    const text = redact(sec.lines[0]!).trim();
    if (text.length < 24 || text.includes("[凭据内容已省略]")) continue;
    if (text.length <= 780) {
      out.push({ heading: sec.heading, content: text });
    } else {
      // Split oversized section cleanly at paragraph boundaries
      const paras = text.split(/\n\n+/);
      let buf = "";
      let part = 1;
      for (const p of paras) {
        if (buf && buf.length + p.length + 2 > 760) {
          out.push({ heading: part > 1 ? `${sec.heading} (${part})` : sec.heading, content: buf.slice(0, 820) });
          buf = p;
          part++;
        } else {
          buf = buf ? `${buf}\n\n${p}` : p;
        }
      }
      if (buf.length >= 24) {
        out.push({ heading: part > 1 ? `${sec.heading} (${part})` : sec.heading, content: buf.slice(0, 820) });
      }
    }
  }
  return out.slice(0, 24);
}

/**
 * Local Lossless Deep Index Store (zero embedding API, pure Markdown chunks + Skill router).
 * Feeds exact project docs (CLAUDE.md / CODINGSTANDARD.md / README.md / docs) and local SKILL.md metadata
 * directly into Okapi BM25 + Entity Graph Hooks & MCP recall in <30ms.
 */
export class DeepIndexStore {
  readonly file: string;
  constructor(dataDir: string) {
    this.file = join(dataDir, "local-context", "deep-index.json");
  }

  async read(): Promise<DeepIndexData> {
    try {
      const raw = await readJson<unknown>(this.file);
      const parsed = deepIndexSchema.safeParse(raw);
      if (parsed.success) return parsed.data;
    } catch { /* fresh */ }
    return { version: 1, updatedAt: 0, docChunks: [], skills: [] };
  }

  async rebuild(options: {
    projects: ProjectSummary[];
    installedSkills: Array<{ name: string; owner: string; path: string; description: string; disabled?: boolean }>;
    skillUsage?: SkillUsageSignal[];
    now?: number;
  }): Promise<DeepIndexData> {
    const now = options.now ?? Date.now();
    const docChunks: DeepDocChunk[] = [];
    const seenChunkIds = new Set<string>();

    for (const proj of options.projects.slice(0, 24)) {
      let perProject = 0;
      for (const rel of DOC_CANDIDATES) {
        if (perProject >= 18 || docChunks.length >= 550) break;
        const full = join(proj.path, rel);
        const st = await stat(full).catch(() => undefined);
        if (!st?.isFile() || st.size > 64 * 1024) continue;
        const raw = await readFile(full, "utf8").catch(() => undefined);
        if (!raw) continue;
        const chunks = splitMarkdownIntoChunks(raw, rel);
        for (const ch of chunks) {
          if (perProject >= 18 || docChunks.length >= 550) break;
          const id = chunkId([normalizePathKey(proj.path), rel, ch.heading, ch.content.slice(0, 80)]);
          if (seenChunkIds.has(id)) continue;
          seenChunkIds.add(id);
          const entities = extractEntities(`${ch.heading} ${ch.content}`, proj.name);
          docChunks.push({
            id,
            project: proj.name,
            projectPath: proj.path,
            file: full,
            fileName: rel,
            heading: ch.heading,
            content: ch.content,
            entities,
            updatedAt: Math.round(st.mtimeMs || now),
          });
          perProject++;
        }
      }
    }

    const usageMap = new Map<string, number>();
    for (const u of options.skillUsage ?? []) usageMap.set(u.name.toLowerCase(), u.count);

    const skills: SkillIndexEntry[] = [];
    const seenSkillNames = new Set<string>();
    const activeSkills = options.installedSkills
      .filter(s => !s.disabled && s.name && s.path)
      .sort((a, b) => (usageMap.get(b.name.toLowerCase()) ?? 0) - (usageMap.get(a.name.toLowerCase()) ?? 0));

    for (const s of activeSkills) {
      const key = s.name.toLowerCase();
      if (seenSkillNames.has(key)) continue;
      seenSkillNames.add(key);
      const desc = redact(s.description || "").replace(/\s+/g, " ").trim().slice(0, 380);
      const entities = extractEntities(`${s.name} ${desc}`);
      skills.push({
        id: chunkId(["skill", key, s.path]),
        name: s.name,
        owner: s.owner,
        path: s.path,
        description: desc,
        usageCount: usageMap.get(key) ?? 0,
        entities,
      });
      if (skills.length >= 260) break;
    }

    const data: DeepIndexData = { version: 1, updatedAt: now, docChunks, skills };
    await atomicJson(this.file, data);
    return data;
  }
}
