import { createHash } from "node:crypto";
import { z } from "zod";
import type { UserFact, UserMemory } from "./user-memory.js";
import { claudeProject, type MemoryDomain } from "./memory-sources.js";
import { handoffSchema } from "./handoff.js";
import { expandQueryConcepts } from "./memory-recall.js";

const id = z.string().regex(/^[a-f0-9]{24}$/);
export const shortText = z.string().trim().min(1).max(640);
export const ownerAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("add"), text: shortText,
    scope: z.enum(["global", "project"]).default("global"),
    domain: z.enum(["general", "work", "life"]).default("general"),
    project: z.string().min(1).optional() }),
  z.strictObject({ action: z.literal("promote"), id, text: shortText.optional(),
    domain: z.enum(["general", "work", "life"]).default("general") }),
  z.strictObject({ action: z.literal("edit"), id, text: shortText,
    domain: z.enum(["general", "work", "life", "unknown"]).optional(), project: z.string().min(1).optional() }),
  z.strictObject({ action: z.literal("forget"), id }),
  z.strictObject({ action: z.literal("approve"), id }),
  z.strictObject({ action: z.literal("reject"), id }),
  z.strictObject({ action: z.literal("withdraw"), id }),
  z.strictObject({ action: z.literal("archive"), enabled: z.boolean() }),
  z.strictObject({ action: z.literal("undo") }),
]);
export const proposal = z.strictObject({
  agent: z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/), text: shortText,
  domain: z.enum(["general", "work", "life", "unknown"]), project: z.string().min(1).optional(),
  target: id.optional(), handoff: z.boolean().optional(), imported: z.literal(true).optional(),
  forget: z.literal(true).optional(), reason: z.string().trim().min(1).max(200).optional(),
}).refine(p => p.forget === true || p.domain !== "unknown", "Non-forget proposals require an explicit domain");
export type Proposal = z.infer<typeof proposal>;
const undoEntry = z.strictObject({
  action: z.enum(["edit", "forget", "approve", "add", "promote"]),
  at: z.number(),
  previousBlocked: z.array(z.string().regex(/^[a-f0-9]{64}$/)).optional(),
  previousStates: z.array(z.strictObject({ id, state: z.enum(["active", "stale", "superseded"]) })).max(200),
  addedFactIds: z.array(id).max(16).optional(),
  addedSourceIds: z.array(z.string().min(1).max(32)).max(16).optional(),
  restoredProposal: proposal.extend({ id, at: z.number() }).optional(),
  removedHandoffId: id.optional(),
});
export type UndoEntry = z.infer<typeof undoEntry>;
export const dreamState = z.strictObject({
  at: z.number(),
  inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  dismissedTargets: z.array(id).max(500).optional(),
  lastProposals: z.number().int().nonnegative().optional(),
});
export type DreamState = z.infer<typeof dreamState>;
export const controls = z.object({
  archiveOriginals: z.boolean().optional(),
  blocked: z.array(z.string().regex(/^[a-f0-9]{64}$/)).optional(),
  pending: z.array(proposal.extend({ id, at: z.number() })).max(100).optional(),
  undoStack: z.array(undoEntry).max(30).optional(),
  dream: dreamState.optional(),
  handoffs: z.array(z.strictObject({
    id, project: z.string().min(1), text: z.string().min(1).max(4000),
    agent: proposal.shape.agent, at: z.number(),
    packet: handoffSchema.optional(),
  })).max(100).optional(),
});
export type Controls = z.infer<typeof controls>;
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export function memoryKey(f: Pick<UserFact, "scope" | "project" | "domain" | "text">) {
  return digest(JSON.stringify([f.scope, f.project, f.domain, f.text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()]));
}
export function replaceGroup(value: UserMemory, old: UserFact) {
  const key = memoryKey(old);
  const blocked = value.blocked ??= [];
  if (!blocked.includes(key)) blocked.push(key);
  const removed = new Set<string>();
  for (const fact of value.facts) if (memoryKey(fact) === key) {
    fact.state = "superseded";
    removed.add(fact.id);
  }
  for (const fact of value.facts) {
    if (fact.overviewSources?.some(id => removed.has(id))) fact.state = "superseded";
  }
}
export function explicit(f: UserFact) {
  return f.evidence.some(e => /^(user:|pi-task:)/.test(e.path));
}
const LITERAL_PATH_RE = /(?:^|\s)(?:\/Users\/|\/home\/|[a-z]:[\\/])/i;
export function projectClue(text: string) {
  return /项目|仓库|代码库|\b(?:project|repository|repo|workspace|cwd)\b/i.test(text) || LITERAL_PATH_RE.test(text);
}
export function belongs(f: UserFact, project?: string) {
  if (f.scope === "global") {
    if (f.category === "projects") return false;
    return explicit(f) ? !LITERAL_PATH_RE.test(f.text) : !projectClue(f.text);
  }
  return !!project && (f.project === project || f.project === claudeProject(project));
}
export function distinct(facts: UserFact[]) {
  const found = new Map<string, UserFact>();
  for (const fact of facts) {
    const key = memoryKey(fact), previous = found.get(key);
    if (!previous) found.set(key, { ...fact, evidence: [...fact.evidence] });
    else for (const item of fact.evidence) {
      if (previous.evidence.length < 8 && !previous.evidence.some(e => e.sourceId === item.sourceId && e.sha256 === item.sha256)) previous.evidence.push(item);
    }
  }
  return [...found.values()];
}
function terms(query: string) {
  const result = new Set<string>();
  for (const part of query.toLowerCase().match(/[a-z0-9_./-]{2,}|[\p{Script=Han}]{2,}/gu) ?? []) {
    if (/^[\p{Script=Han}]+$/u.test(part)) for (let i = 0; i < part.length - 1; i++) result.add(part.slice(i, i + 2));
    else result.add(part);
  }
  return [...result].slice(0, 80);
}
// Resolve only unqualified reply preferences. Keep the evidence and conditional advice intact.
function replyPreference(f: UserFact) {
  if (f.category !== "preferences" || f.text.length > 80 ||
      !/回复|回答|答复|沟通|reply|responses?|answers?|respond/i.test(f.text) ||
      /如果|但是|除了|不要|不必|不喜欢|避免|时[，,]|除非|仅|\b(if|unless|except|when|but|avoid|not|never|only)\b/i.test(f.text)) return;
  const short = /简短|简洁|精简|简明|\b(brief|concise|short)\b/i.test(f.text);
  const long = /详细|详尽|\b(detailed|verbose)\b/i.test(f.text);
  const zh = /中文|汉语|\bChinese\b/i.test(f.text);
  const en = /英文|英语|\bEnglish\b/i.test(f.text);
  return { length: short === long ? undefined : short, chinese: zh === en ? undefined : zh };
}
export function recall(value: UserMemory, options: {
  query: string; project?: string; domain: MemoryDomain; mode: "search" | "context" | "profile"; external?: boolean;
}) {
  const { query, project, domain, mode, external } = options;
  const { exact: words, expanded } = expandQueryConcepts(query);
  const ranked = [];
  const eligible = value.facts.filter(f => {
    if (f.state !== "active" || !belongs(f, project) || (f.domain !== "general" && f.domain !== domain)) return false;
    if (mode === "profile" && f.scope !== "global") return false;
    // External clients never see ambiguous encoded paths, raw global work notes or environment details.
    if (external && (f.category === "environment" || (f.scope === "project" && f.project !== project) ||
        (f.scope === "global" && !explicit(f) && !(f.category === "preferences" && f.domain === "general")))) return false;
    return true;
  });
  const preferences = new Map<string, { at: number; choice: boolean }>();
  const key = (f: UserFact, topic: string) => JSON.stringify([f.scope, f.project, f.domain, topic]);
  for (const f of eligible) {
    if (!explicit(f) || f.certainty !== "stated") continue;
    for (const [topic, choice] of Object.entries(replyPreference(f) ?? {})) {
      const k = key(f, topic);
      if (choice !== undefined && (preferences.get(k)?.at ?? -1) <= f.updatedAt)
        preferences.set(k, { at: f.updatedAt, choice });
    }
  }
  for (const f of eligible) {
    if (preferences.size && Object.entries(replyPreference(f) ?? {}).some(([topic, choice]) => {
      const preferred = preferences.get(key(f, topic));
      return choice !== undefined && preferred && preferred.choice !== choice;
    })) continue;
    const text = f.text.toLowerCase();
    const exactScore = words.reduce((n, word) => n + Number(text.includes(word)), 0);
    const conceptScore = expanded.reduce((n, word) => n + Number(text.includes(word)), 0) * 0.45;
    const score = exactScore + Math.min(2, conceptScore);
    if (!score && (mode === "search" || (mode === "context" && query &&
        !(f.domain === "general" && f.category === "preferences") && !(external && f.scope === "project")))) continue;
    ranked.push({ f, score, priority: Number(explicit(f)) * 2 + Number(f.origin === "organized") });
  }
  ranked.sort((a,b) => b.priority - a.priority || b.score - a.score || b.f.updatedAt - a.f.updatedAt);
  return distinct(ranked.map(r => r.f));
}
