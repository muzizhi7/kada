import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DeepIndexStore, type DeepIndexData } from "./deep-index.js";
import { formatHotCapsuleForHook, HotCapsuleStore, matchHotCapsule, normalizePathKey, type HotCapsule } from "./hot-context.js";
import { ContinuityStore, type ContinuityEntry } from "./memory-continuity.js";
import { buildProfilePack } from "./memory-export.js";
import { detectPlaybookTopics, formatPlaybookMarkdown, PlaybookStore, type PlaybookItem } from "./memory-playbooks.js";
import { hybridRecall, matchSkillsForPrompt } from "./memory-recall.js";
import { memoryProject } from "./memory-sources.js";
import { ATOM_KINDS, MemoryWikiStore, type MemoryAtom } from "./memory-wiki.js";
import { RepoAnatomyStore, type RepoAnatomy } from "./repo-anatomy.js";
import type { UserMemory } from "./user-memory.js";
import { readJson } from "./util.js";

export type HookInput = {
  cwd?: string;
  prompt?: string;
  user_prompt?: string;
  hook_event_name?: string;
  source_agent?: string;
};

export type HookOutput = {
  hookSpecificOutput?: {
    hookEventName: "SessionStart" | "UserPromptSubmit" | "BeforeAgent";
    additionalContext: string;
  };
};

export type HookInjectionResult = {
  output: HookOutput;
  meta: {
    project?: string;
    injectedCapsule?: string;
    injectedSkills: string[];
    injectedCount: number;
    preview: string;
  };
};

// Continuation phrases MUST NOT be skipped — they explicitly trigger Cross-Agent Hot Capsule handoff!
const CONTINUATION_RE = /(?:接着|继续|刚才|上面|下一步|上一步|续上|接力|刚才改|做到哪|resume|continue|where we left|pick up)/i;
const TRIVIAL_PROMPT = /^(?:ok|yes|no|1|2|好的|可以|是的|shi的|嗯|嗯嗯|行|好|谢谢|收到)$/i;

function matchRepoAnatomy(repos: RepoAnatomy[] | undefined, cwd?: string, query?: string): RepoAnatomy | undefined {
  if (!repos?.length) return undefined;
  const cwdNorm = cwd ? normalizePathKey(cwd) : undefined;
  const cwdLabel = cwdNorm?.split("/").filter(Boolean).at(-1)?.toLowerCase();
  const qLower = (query ?? "").toLowerCase();
  if (qLower.length >= 3) {
    const byQuery = repos.find(r => r.project.length >= 3 && qLower.includes(r.project.toLowerCase()));
    if (byQuery) return byQuery;
  }
  if (cwdNorm) {
    return repos.find(r =>
      normalizePathKey(r.path) === cwdNorm
      || (cwdLabel && r.project.toLowerCase() === cwdLabel),
    );
  }
  return undefined;
}

function formatRepoAnatomyForHook(r: RepoAnatomy): string {
  const lines = [`[Kada 仓库解剖 · ${r.project}]`];
  if (r.runtime.length) lines.push(`- 运行时：${r.runtime.slice(0, 5).join(" / ")}${r.ports.length ? ` · 端口 ${r.ports.slice(0, 3).join("/")}` : ""}`);
  if (r.commands.length) lines.push(`- 常用命令：${r.commands.slice(0, 3).map(c => c.cmd.split("  # ")[0]).join(" | ")}`);
  if (r.hotspots.length) lines.push(`- 近期热点文件：${r.hotspots.slice(0, 4).map(h => h.file).join(", ")}`);
  if (r.experimentNotes.length) lines.push(`- 本地实验台账：${r.experimentNotes[0]!.slice(0, 140)}`);
  return lines.join("\n");
}

function overlapsExisting(text: string, existingTexts: string[]): boolean {
  const norm = text
    .replace(/^(?:结论|排障|避坑|决策|报错)：/, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
  if (norm.length < 12) return false;
  // Check sliding 14-char anchors (immune to title prefixes) + bigram containment
  const anchors: string[] = [];
  for (let pos = 0; pos + 14 <= norm.length && anchors.length < 4; pos += Math.max(12, Math.floor(norm.length / 4))) {
    anchors.push(norm.slice(pos, pos + 14));
  }
  return existingTexts.some(ex => anchors.some(a => ex.includes(a)));
}

export function buildHookInjection(
  mode: string,
  input: HookInput,
  ctx: {
    memory: UserMemory;
    project?: string;
    continuity: ContinuityEntry[];
    playbooks: PlaybookItem[];
    wikiAtoms: MemoryAtom[];
    deepIndex: DeepIndexData;
    hotCapsules: HotCapsule[];
    repoAnatomies?: RepoAnatomy[];
    now?: number;
  },
): HookInjectionResult {
  const now = ctx.now ?? Date.now();
  const cwd = typeof input.cwd === "string" && input.cwd.trim() ? input.cwd.trim() : undefined;
  const matchedCapsule = matchHotCapsule(ctx.hotCapsules, ctx.project ?? cwd, input.prompt ?? input.user_prompt);
  const matchedAnatomy = matchRepoAnatomy(ctx.repoAnatomies, ctx.project ?? cwd, input.prompt ?? input.user_prompt);
  const capsuleFresh = matchedCapsule && (now - matchedCapsule.updatedAt < 48 * 3_600_000 || matchedCapsule.dirtyCount > 0);

  if (mode === "session-start") {
    const pack = buildProfilePack(ctx.memory, {
      project: ctx.project,
      domain: "general",
      includeClaudeProject: Boolean(ctx.project),
      includeProjectIndex: !ctx.project,
      includeFeedbackHint: true,
      continuityEntries: ctx.continuity,
      wikiAtoms: ctx.wikiAtoms,
      maxBytes: capsuleFresh ? 1800 : 2300,
    });
    const parts: string[] = [];
    if (capsuleFresh && matchedCapsule) {
      parts.push(formatHotCapsuleForHook(matchedCapsule, now));
    }
    if (matchedAnatomy && (matchedAnatomy.commands.length || matchedAnatomy.hotspots.length || matchedAnatomy.runtime.length)) {
      parts.push(formatRepoAnatomyForHook(matchedAnatomy));
    }
    if (pack.itemCount > 0) parts.push(pack.markdown.trim());
    if (!parts.length) {
      return { output: {}, meta: { injectedSkills: [], injectedCount: 0, preview: "" } };
    }
    const out = parts.join("\n\n");
    return {
      output: {
        hookSpecificOutput: {
          hookEventName: "SessionStart",
          additionalContext: out,
        },
      },
      meta: {
        project: matchedCapsule?.project ?? matchedAnatomy?.project ?? ctx.project,
        ...(capsuleFresh && matchedCapsule ? { injectedCapsule: `${matchedCapsule.project} (${matchedCapsule.lastAgent})` } : {}),
        injectedSkills: [],
        injectedCount: pack.itemCount + (capsuleFresh ? 1 : 0) + (matchedAnatomy ? 1 : 0),
        preview: out.slice(0, 220),
      },
    };
  }

  if (mode === "prompt") {
    const prompt = (input.prompt ?? input.user_prompt ?? "").trim();
    const isContinuation = CONTINUATION_RE.test(prompt);
    if (!isContinuation && (prompt.length < 4 || TRIVIAL_PROMPT.test(prompt))) {
      return { output: {}, meta: { injectedSkills: [], injectedCount: 0, preview: "" } };
    }

    const matchedTopics = detectPlaybookTopics(prompt);
    const matchedPlaybooks = ctx.playbooks.filter(p => matchedTopics.includes(p.topic)).slice(0, 1);
    const matchedSkills = matchSkillsForPrompt(prompt, ctx.deepIndex.skills, 2);
    const { hits, concepts, matchedEntities } = hybridRecall(ctx.memory, prompt, {
      cwd: ctx.project ?? cwd,
      continuity: ctx.continuity,
      wikiAtoms: ctx.wikiAtoms,
      docChunks: ctx.deepIndex.docChunks,
      limit: matchedPlaybooks.length ? 3 : 4,
      includeGlobal: false,
      minScore: 2.0,
    });

    // Inject Live Hot Capsule when explicitly continuing work OR when prompt does not target a different project
    const mentionsOtherProject = matchedEntities.some(
      e => matchedCapsule && e.length >= 4 && e.toLowerCase() !== matchedCapsule.project.toLowerCase()
        && hits.some(h => h.project && h.project.toLowerCase() === e.toLowerCase()),
    );
    const shouldInjectCapsule = Boolean(
      matchedCapsule && !mentionsOtherProject && (isContinuation || (capsuleFresh && (matchedCapsule.dirtyCount > 0 || now - matchedCapsule.updatedAt < 6 * 3_600_000))),
    );

    if (!hits.length && !matchedPlaybooks.length && !matchedSkills.length && !shouldInjectCapsule) {
      return { output: {}, meta: { injectedSkills: [], injectedCount: 0, preview: "" } };
    }

    const kindLabel = new Map(ATOM_KINDS.map(k => [k.kind, k.label.slice(0, 2)]));
    const sections: string[] = [];
    const seenNormalized: string[] = [];
    const rememberNorm = (s: string) => {
      const n = s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
      if (n.length >= 14) seenNormalized.push(n);
    };
    if (shouldInjectCapsule && matchedCapsule) {
      const capBlock = formatHotCapsuleForHook(matchedCapsule, now);
      sections.push(capBlock);
      rememberNorm(capBlock);
    }
    if (
      matchedAnatomy
      && !mentionsOtherProject
      && (isContinuation || /命令|运行|测试|启动|构建|端口|结构|入口|环境|报错|docker|pytest|npm|mvn/i.test(prompt))
      && (matchedAnatomy.commands.length || matchedAnatomy.hotspots.length)
    ) {
      const anaBlock = formatRepoAnatomyForHook(matchedAnatomy);
      sections.push(anaBlock);
      rememberNorm(anaBlock);
    }
    if (matchedSkills.length) {
      sections.push(
        `[Kada 命中本地 Skill（可按路径读取）]`,
        ...matchedSkills.map(s => `- ${s.name}（${s.path}）：${s.description.slice(0, 100)}`),
      );
    }
    if (matchedPlaybooks.length) {
      sections.push(`[Kada 专项方法论自动注入]`, formatPlaybookMarkdown(matchedPlaybooks[0]!, true));
    }
    // Deduplicate hits against already-injected Hot Capsule / Anatomy & against each other!
    const uniqueHits = hits.filter(h => {
      if (overlapsExisting(h.text, seenNormalized)) return false;
      rememberNorm(h.text);
      return true;
    });
    if (uniqueHits.length) {
      const headerTags = [
        ...(matchedEntities.length ? [`实体:${matchedEntities.slice(0, 3).join("/")}`] : []),
        ...(concepts.length ? [concepts.slice(0, 2).join("/")] : []),
      ];
      sections.push(
        `[Kada 深度记忆${headerTags.length ? ` · ${headerTags.join(" · ")}` : ""}]`,
        ...uniqueHits.map(h => {
          const tag = h.kind === "wiki_atom"
            ? `${kindLabel.get(h.atomKind ?? "decision") ?? "Wiki"}${h.project ? `·${h.project}` : ""}`
            : h.kind === "doc_chunk" ? `文档·${h.project ?? ""}`
            : h.kind === "continuity" ? "近期进展" : h.kind === "project_card" ? `项目·${h.project ?? ""}` : (h.project ?? "记忆");
          return `- (${tag}) ${h.text.slice(0, 260)}`;
        }),
      );
    }
    let out = sections.join("\n");
    if (Buffer.byteLength(out, "utf8") > 2800) out = out.slice(0, 1200) + "…";
    const promptEventName: "UserPromptSubmit" | "BeforeAgent" =
      input.hook_event_name === "BeforeAgent" || input.source_agent?.toLowerCase() === "gemini"
        ? "BeforeAgent"
        : "UserPromptSubmit";
    return {
      output: {
        hookSpecificOutput: {
          hookEventName: promptEventName,
          additionalContext: out,
        },
      },
      meta: {
        project: matchedCapsule?.project ?? matchedAnatomy?.project ?? ctx.project,
        ...(shouldInjectCapsule && matchedCapsule ? { injectedCapsule: `${matchedCapsule.project} (${matchedCapsule.lastAgent})` } : {}),
        injectedSkills: matchedSkills.map(s => s.name),
        injectedCount: uniqueHits.length + matchedPlaybooks.length + matchedSkills.length + (shouldInjectCapsule ? 1 : 0),
        preview: out.slice(0, 220),
      },
    };
  }

  return { output: {}, meta: { injectedSkills: [], injectedCount: 0, preview: "" } };
}

async function tryDaemonFastPath(mode: string, dataDir: string, input: HookInput): Promise<HookOutput | undefined> {
  try {
    const token = (await readFile(join(dataDir, "token"), "utf8")).trim();
    if (!token) return undefined;
    const cfg = await readJson<{ port?: number }>(join(dataDir, "windows.config.json")).catch(() => ({ port: 14317 }));
    const port = typeof cfg.port === "number" ? cfg.port : 14317;
    const res = await fetch(`http://127.0.0.1:${port}/v1/environment/hook-inject`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mode, ...input }),
      signal: AbortSignal.timeout(450),
    });
    if (!res.ok) return undefined;
    return (await res.json()) as HookOutput;
  } catch {
    return undefined;
  }
}

export async function runHookCommand(
  mode: string,
  dataDir: string,
  input: HookInput,
  options: { skipDaemon?: boolean } = {},
): Promise<HookOutput> {
  if (mode === "stop") {
    try {
      const token = (await readFile(join(dataDir, "token"), "utf8")).trim();
      const cfg = await readJson<{ port?: number }>(join(dataDir, "windows.config.json")).catch(() => ({ port: 14317 }));
      const port = typeof cfg.port === "number" ? cfg.port : 14317;
      await fetch(`http://127.0.0.1:${port}/v1/environment/live-feed`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: "scan" }),
        signal: AbortSignal.timeout(1500),
      }).catch(() => {});
    } catch { /* Daemon not running or token absent; exit silently. */ }
    return {};
  }

  // Fast path: query resident Kada daemon over loopback (<30ms in-memory + records Delivery Receipt)
  if (!options.skipDaemon && (mode === "session-start" || mode === "prompt")) {
    const fast = await tryDaemonFastPath(mode, dataDir, input);
    if (fast !== undefined) return fast;
  }

  // Offline fallback: read local JSON stores directly when daemon is not running
  let memory: UserMemory;
  try {
    memory = await readJson<UserMemory>(join(dataDir, "local-context", "user-memory.json"));
    if (!Array.isArray(memory.facts)) return {};
  } catch {
    return {};
  }
  const [continuity, playbooksData, wikiData, deepIndex, hotCapsulesData, repoAnatomyData] = await Promise.all([
    new ContinuityStore(dataDir).read().catch(() => ({ version: 1 as const, updatedAt: 0, entries: [] })),
    new PlaybookStore(dataDir).read().catch(() => ({ version: 1 as const, updatedAt: 0, playbooks: [] })),
    new MemoryWikiStore(dataDir).read().catch(() => ({ version: 1 as const, updatedAt: 0, wikiDir: "", atoms: [], pages: [] })),
    new DeepIndexStore(dataDir).read().catch(() => ({ version: 1 as const, updatedAt: 0, docChunks: [], skills: [] })),
    new HotCapsuleStore(dataDir).read().catch(() => ({ version: 1 as const, updatedAt: 0, capsules: [] })),
    new RepoAnatomyStore(dataDir).read().catch(() => ({ version: 1 as const, updatedAt: 0, repos: [] })),
  ]);
  const cwd = typeof input.cwd === "string" && input.cwd.trim() ? input.cwd.trim() : undefined;
  const project = cwd ? await memoryProject(cwd).catch(() => undefined) : undefined;
  const result = buildHookInjection(mode, input, {
    memory,
    project,
    continuity: continuity.entries,
    playbooks: playbooksData.playbooks,
    wikiAtoms: wikiData.atoms,
    deepIndex,
    hotCapsules: hotCapsulesData.capsules,
    repoAnatomies: repoAnatomyData.repos,
  });
  return result.output;
}

async function readStdin(timeoutMs = 400): Promise<string> {
  if (process.stdin.isTTY) return "";
  return new Promise<string>(resolve => {
    const chunks: Buffer[] = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString("utf8"));
    };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.on("data", chunk => chunks.push(Buffer.from(chunk)));
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
  });
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const [, , mode = "", dataDir = "", agentHint = ""] = process.argv;
  let input: HookInput = {};
  try {
    const raw = (await readStdin()).trim();
    if (raw) input = JSON.parse(raw) as HookInput;
  } catch { /* ignore malformed stdin */ }
  if (agentHint && !input.source_agent) input.source_agent = agentHint;
  const result = await runHookCommand(mode, dataDir, input).catch(() => ({}));
  process.stdout.write(JSON.stringify(result) + "\n");
}
