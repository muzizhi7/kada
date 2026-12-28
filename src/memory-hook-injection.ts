import type { HookInput, HookOutput } from "./memory-hook.js";
import { readConsent } from "./memory-consent.js";
import { readHookContext } from "./memory-hook-context.js";
import { sameProjectPath } from "./project-key.js";
import { isAbsolute, join } from "node:path";
import { type DeepIndexData } from "./deep-index.js";
import { formatHotCapsuleForHook, matchHotCapsule, type HotCapsule } from "./hot-context.js";
import { type ContinuityEntry } from "./memory-continuity.js";
import { buildProfilePack } from "./memory-export.js";
import { detectPlaybookTopics, formatPlaybookMarkdown, type PlaybookItem } from "./memory-playbooks.js";
import { hybridRecall, matchSkillsForPrompt } from "./memory-recall.js";
import { memoryProject } from "./memory-sources.js";
import { ATOM_KINDS, type MemoryAtom } from "./memory-wiki.js";
import { type RepoAnatomy } from "./repo-anatomy.js";
import type { UserMemory } from "./user-memory.js";
import { readJson } from "./util.js";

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
    omitStartContext?: boolean;
    now?: number;
  },
): HookInjectionResult {
  const now = ctx.now ?? Date.now();
  // Only a verified workspace can select local project data. A prompt is never a scope.
  const matchedCapsule = matchHotCapsule(ctx.hotCapsules, ctx.project);
  const matchedAnatomy = ctx.repoAnatomies?.find(repo => sameProjectPath(repo.path, ctx.project));
  const capsuleFresh = matchedCapsule && (now - matchedCapsule.updatedAt < 48 * 3_600_000 || matchedCapsule.dirtyCount > 0);

  if (mode === "session-start") {
    const pack = buildProfilePack(ctx.memory, {
      project: ctx.project,
      domain: "general",
      includeProjectIndex: false,
      includeFeedbackHint: true,
      continuityEntries: ctx.project ? ctx.continuity : [],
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
    const contextCount = parts.length;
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
        injectedCount: pack.itemCount + contextCount,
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
      cwd: ctx.project,
      requireWorkspace: true,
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
    // Already-delivered context still suppresses duplicate recall hits.
    const includeCapsule = shouldInjectCapsule && !ctx.omitStartContext;
    if (shouldInjectCapsule && matchedCapsule) {
      const capBlock = formatHotCapsuleForHook(matchedCapsule, now);
      if (includeCapsule) sections.push(capBlock);
      rememberNorm(capBlock);
    }
    if (
      matchedAnatomy
      && !mentionsOtherProject
      && (isContinuation || /命令|运行|测试|启动|构建|端口|结构|入口|环境|报错|docker|pytest|npm|mvn/i.test(prompt))
      && (matchedAnatomy.commands.length || matchedAnatomy.hotspots.length)
    ) {
      const anaBlock = formatRepoAnatomyForHook(matchedAnatomy);
      if (!ctx.omitStartContext) sections.push(anaBlock);
      rememberNorm(anaBlock);
    }
    const contextCount = sections.length;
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
    if (!sections.length) {
      return { output: {}, meta: { injectedSkills: [], injectedCount: 0, preview: "" } };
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
        ...(includeCapsule && matchedCapsule ? { injectedCapsule: `${matchedCapsule.project} (${matchedCapsule.lastAgent})` } : {}),
        injectedSkills: matchedSkills.map(s => s.name),
        injectedCount: uniqueHits.length + matchedPlaybooks.length + matchedSkills.length + contextCount,
        preview: out.slice(0, 220),
      },
    };
  }

  return { output: {}, meta: { injectedSkills: [], injectedCount: 0, preview: "" } };
}

export async function runOfflineHook(mode: string, dataDir: string, input: HookInput): Promise<HookOutput> {
  // Offline fallback: read local JSON stores directly when daemon is not running
  if ((await readConsent(dataDir))?.decision !== "allowed") return {};
  let memory: UserMemory;
  try {
    memory = await readJson<UserMemory>(join(dataDir, "local-context", "user-memory.json"));
    if (!Array.isArray(memory.facts)) return {};
  } catch {
    return {};
  }
  const { continuity, playbooks, wiki, deepIndex, capsules, repoAnatomy } = await readHookContext(dataDir);
  const cwd = typeof input.cwd === "string" && input.cwd.trim() ? input.cwd : undefined;
  const project = cwd && isAbsolute(cwd) ? await memoryProject(cwd).catch(() => undefined) : undefined;
  const result = buildHookInjection(mode, input, {
    memory,
    project,
    continuity: continuity.entries,
    playbooks: playbooks.playbooks,
    wikiAtoms: wiki.atoms,
    deepIndex,
    hotCapsules: capsules.capsules,
    repoAnatomies: repoAnatomy.repos,
  });
  return result.output;
}
