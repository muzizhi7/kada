import { mkdir, readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { directoryMemoryFile, registrations } from "./memory-imports.js";
import { memoryProject } from "./memory-sources.js";
import { z } from "zod";
import { digest, memoryKey } from "./memory-policy.js";
import { redact, type UserFact, type UserMemory } from "./user-memory.js";
import { atomicJson } from "./util.js";
import { Workspace } from "./workspace.js";

const id = z.string().regex(/^[a-f0-9]{24}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const kind = z.enum(["fact", "decision", "constraint", "failure", "question"]);
const ref = z.strictObject({ id, digest: hash });
const candidate = z.strictObject({
  id, boundary: text(200), kind, text: text(640), key: hash,
  refs: z.array(ref).min(1).max(4), certainty: z.enum(["stated", "inferred"]),
  status: z.enum(["pending", "published", "rejected"]), at: z.number().finite(),
});
const entry = z.strictObject({
  id, candidateId: id, revision: hash, title: text(160), text: text(2000),
  condition: z.string().max(640), kind, certainty: z.enum(["stated", "inferred"]),
  refs: z.array(ref).min(1).max(4),
});
export const knowledgeObject = z.strictObject({ schema: z.literal(1), project: text(4096), base: hash, entries: z.array(entry).min(1).max(100) });
const object = knowledgeObject;
const pointer = z.strictObject({ id, object: hash, at: z.number().finite() });
const timestamp = z.number().int().nonnegative().max(8640000000000000);
const validity = z.strictObject({ id, validFrom: timestamp.optional(), validUntil: timestamp.optional(),
  reviewAfter: timestamp.optional(), reviewedAt: timestamp.optional(), disabled: z.boolean().optional(), reason: text(1000) });
const conflict = z.strictObject({ id, ids: z.array(id).min(2).max(12), reason: text(1000), at: timestamp,
  winner: id.optional(), resolvedAt: timestamp.optional(), resolutionReason: text(1000).optional() });
const captureInput = z.strictObject({ boundary: text(200), taskId: z.string().regex(/^[a-f0-9-]{36}$/),
  status: z.enum(["completed", "failed", "blocked", "waiting_user", "needs_attention"]),
  summary: text(640), at: z.number().finite() });
export type CaptureRecord = z.infer<typeof captureInput>;
const project = z.strictObject({
  project: text(4096), enabled: z.boolean(), revision: z.number().int().nonnegative(),
  candidates: z.array(candidate).max(2000), drafts: z.array(pointer).max(1000),
  versions: z.array(pointer.extend({ parent: id.optional() })).max(1000),
  current: id.optional(), suppressed: z.array(hash).max(2000),
  boundaries: z.array(captureInput.extend({ id })).max(2000).default([]),
  validity: z.array(validity).max(2000).default([]),
  conflicts: z.array(conflict).max(1000).default([]),
  imports: z.array(hash).max(100).default([]),
  replica: z.strictObject({ writer: hash, project: text(4096), revision: z.number().int().nonnegative(), baseline: hash }).optional(),
});
export const knowledgeState = z.strictObject({ schema: z.literal(1), projects: z.array(project).max(256) });
export type KnowledgeState = z.infer<typeof knowledgeState>;
type Project = z.infer<typeof project>;
type Candidate = z.infer<typeof candidate>;
type Entry = z.infer<typeof entry>;
type KnowledgeObject = z.infer<typeof object>;
export const projectRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("settings") }),
  z.strictObject({ action: z.literal("selection"), ids: z.array(id).min(1).max(100) }),
  z.strictObject({ action: z.literal("record"), ...captureInput.shape }),
  z.strictObject({ action: z.literal("capture"), enabled: z.boolean() }),
  z.strictObject({ action: z.literal("offer"), boundary: text(200), kind, text: text(640), refs: z.array(id).min(1).max(4) }),
  z.strictObject({ action: z.literal("reject"), id }),
  z.strictObject({ action: z.literal("draft"), items: z.array(z.strictObject({
    candidateId: id, title: text(160), text: text(2000).optional(), condition: z.string().max(640).optional(),
  })).min(1).max(100) }),
  z.strictObject({ action: z.literal("preview"), id }),
  z.strictObject({ action: z.literal("publish"), id }),
  z.strictObject({ action: z.literal("rollback"), id }),
  z.strictObject({ action: z.literal("forget"), id }),
  z.strictObject({ action: z.literal("history") }),
  z.strictObject({ action: z.literal("validity"), id, validFrom: timestamp.optional(), validUntil: timestamp.optional(), reviewAfter: timestamp.optional(), reason: text(1000) }),
  z.strictObject({ action: z.literal("reconfirm"), id, valid: z.boolean(), validUntil: timestamp.optional(), reviewAfter: timestamp.optional(), reason: text(1000) }),
  z.strictObject({ action: z.literal("conflict"), ids: z.array(id).min(2).max(12), reason: text(1000) }),
  z.strictObject({ action: z.literal("resolve"), id, winner: id, reason: text(1000) }),
  z.strictObject({ action: z.literal("diff"), from: id, to: id }),
  z.strictObject({ action: z.literal("read"), level: z.enum(["index", "detail", "evidence"]),
    expectedVersion: id.nullable().optional(),
    ids: z.array(id).max(12).optional(), query: z.string().max(500).optional(),
    after: id.optional(),
    limit: z.number().int().min(1).max(12).default(6), maxBytes: z.number().int().min(512).max(32768).default(8192) }),
]);
export type ProjectRequest = z.infer<typeof projectRequest>;
export type KnowledgeMatch = { id: string; revision: string; title: string; kind: string; condition: string;
  certainty: string; text?: string; evidence?: { factId: string; quote: string; observedAt: number }[] };
export type ProjectResult = { enabled: boolean; revision: number; id?: string; state?: string; ignored?: boolean; notice?: string;
  selected?: { id: string; kind: string; text: string; certainty: string; evidence: { factId: string; quote: string; version: string; kind: string }[] }[];
  selectionDigest?: string;
  boundaries?: Project["boundaries"];
  reviews?: { id: string; reason: string }[];
  validity?: Project["validity"];
  conflicts?: Project["conflicts"];
  diff?: { added: KnowledgeMatch[]; removed: KnowledgeMatch[]; changed: { before: KnowledgeMatch; after: KnowledgeMatch }[]; unchanged: number };
  unavailableCandidates?: { id: string; status: Candidate["status"]; reason: "source_unavailable" }[];
  candidates?: Candidate[]; entries?: Entry[]; matches?: KnowledgeMatch[]; current?: string;
  history?: Project["versions"]; partial?: boolean; bytes?: number; omittedIds?: string[]; cursor?: string };

export function objectHash(value: unknown) {
  return digest(JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item));
}

export function factRevision(fact: UserFact) {
  return digest(JSON.stringify([fact.id, fact.text, fact.state, fact.scope, fact.project, fact.domain,
    fact.certainty, fact.evidence.map(e => [e.sourceId, e.sha256, e.quote])]));
}
function safeText(value: unknown) {
  if (redact(JSON.stringify(value)) !== JSON.stringify(value)) throw new Error("Remove credentials / 凭据 before saving project knowledge");
}
function eligible(value: UserMemory, project: string, id: string, expected?: string) {
  const fact = value.facts.find(f => f.id === id);
  if (!fact || fact.state !== "active" || fact.scope !== "project" || fact.project !== project ||
      fact.domain !== "work" || fact.overview || value.blocked?.includes(memoryKey(fact)) ||
      (expected && factRevision(fact) !== expected)) throw new Error("项目来源已变化或不在当前范围 / project source changed");
  return fact;
}
async function sourcesCurrent(value: UserMemory, project: string, refs: z.infer<typeof ref>[], directory: string) {
  const facts = refs.map(r => eligible(value, project, r.id, r.digest));
  for (const fact of facts) for (const citation of fact.evidence) {
    const source = value.sources.find(s => s.id === citation.sourceId);
    if (!source || source.sha256 !== citation.sha256 || !source.text.includes(citation.quote)) throw new Error("项目来源已变化");
    if (source.kind !== "user") {
      let root = project;
      if (source.registered) {
        const entries = await registrations(directory);
        let allowed = false;
        for (const entry of entries) {
          if (entry.scope === "project" && entry.domain === "work" && entry.provider === source.provider &&
              await memoryProject(entry.project) === project && (entry.path === source.path ||
                (entry.directory && dirname(source.path) === entry.path && directoryMemoryFile(source.path.split(/[\\/]/).at(-1)!)))) {
            root = entry.directory ? entry.path : dirname(entry.path); allowed = true; break;
          }
        }
        if (!allowed) throw new Error("Project source registration revoked");
      }
      const workspace = await Workspace.open(root, { create: false });
      const snapshot = await workspace.inspect(source.path);
      if (snapshot.sha256 !== source.sha256) throw new Error("项目来源已变化 / source changed");
    }
  }
  return facts;
}
const folder = (directory: string) => join(directory, "project-knowledge");
async function loadObject(directory: string, address: string, project: string): Promise<KnowledgeObject> {
  hash.parse(address);
  try {
    const raw = await (await Workspace.open(folder(directory), { create: false })).read(address + ".json");
    if (Buffer.byteLength(raw) > 262144) throw new Error();
    const parsed = object.parse(JSON.parse(raw));
    if (parsed.project !== project || objectHash(parsed) !== address) throw new Error();
    for (const item of parsed.entries) {
      if (objectHash({ ...item, revision: undefined }) !== item.revision) throw new Error();
    }
    safeText(parsed);
    return parsed;
  } catch { throw new Error("项目知识对象缺失或损坏 / invalid knowledge object"); }
}
export async function saveKnowledgeObject(directory: string, value: KnowledgeObject) {
  const address = objectHash(value);
  const path = join(folder(directory), address + ".json");
  const bytes = Buffer.byteLength(JSON.stringify(value, null, 2) + "\n");
  if (bytes > 262144) throw new Error("Project knowledge object exceeds 256 KiB");
  await mkdir(folder(directory), { recursive: true, mode: 0o700 });
  if (await stat(path).catch(() => undefined)) { await loadObject(directory, address, value.project); return address; }
  let total = 0;
  for (const name of await readdir(folder(directory))) total += (await stat(join(folder(directory), name))).size;
  if (total + bytes > 32 * 1024 * 1024) throw new Error("Project knowledge storage quota reached; history was retained");
  await atomicJson(path, value);
  return address;
}
function base(state: Project, entries: { candidateId: string }[]) {
  return digest(JSON.stringify([state.current, state.suppressed, state.validity, state.conflicts,
    entries.map(e => state.candidates.find(c => c.id === e.candidateId))]));
}
function reviewReason(state: Project, candidateId: string, now = Date.now()) {
  const control = state.validity.find(v => v.id === candidateId);
  if (control?.disabled) return "invalidated";
  if (control?.validFrom !== undefined && now < control.validFrom) return "not_yet_valid";
  if (control?.validUntil !== undefined && now >= control.validUntil) return "expired";
  if (control?.reviewAfter !== undefined && now >= control.reviewAfter) return "review_due";
  for (const conflict of state.conflicts) if (conflict.ids.includes(candidateId)) {
    if (!conflict.winner) return "unresolved_conflict";
    if (conflict.winner !== candidateId) return "conflict_superseded";
  }
}
async function visible(value: UserMemory, state: Project, item: Entry, directory: string) {
  const source = state.candidates.find(c => c.id === item.candidateId);
  if (!source || source.status === "rejected" || state.suppressed.includes(source.key) ||
      reviewReason(state, source.id) || JSON.stringify(source.refs) !== JSON.stringify(item.refs)) return false;
  try { await sourcesCurrent(value, state.project, item.refs, directory); return true; } catch { return false; }
}

/** Called only inside UserMemoryStore's existing cross-process lock. */
export async function projectOperation(value: UserMemory, path: string, raw: unknown, directory: string): Promise<{ changed: boolean; result: ProjectResult }> {
  const request = projectRequest.parse(raw);
  const state: Project = value.knowledge?.projects.find(p => p.project === path) ??
    { project: path, enabled: false, revision: 0, candidates: [], drafts: [], versions: [], suppressed: [], boundaries: [], validity: [], conflicts: [], imports: [] };
  const result: ProjectResult = { enabled: state.enabled, revision: state.revision };
  let changed = false;
  const mutate = () => { changed = true; };
  switch (request.action) {
    case "settings": break;
    case "selection": {
      if (new Set(request.ids).size !== request.ids.length) throw new Error("Duplicate selected candidate");
      const selected: NonNullable<ProjectResult["selected"]> = [];
      for (const id of request.ids) {
        const c = state.candidates.find(c => c.id === id);
        if (!c || c.status === "rejected" || state.suppressed.includes(c.key) || reviewReason(state, c.id)) throw new Error("Selected source unavailable or requires review");
        const facts = await sourcesCurrent(value, path, c.refs, directory);
        selected.push({ id: c.id, kind: c.kind, text: c.text, certainty: c.certainty, evidence: facts.flatMap(f =>
          f.evidence.slice(0, 4).map(e => ({ factId: f.id, quote: e.quote.slice(0, 1000), version: e.sha256,
            kind: value.sources.find(s => s.id === e.sourceId)?.kind ?? "unknown" }))) });
      }
      if (Buffer.byteLength(JSON.stringify(selected)) > 65536) throw new Error("Selected evidence exceeds 64 KiB; select fewer candidates");
      result.selected = selected;
      // Publication alone keeps an authorized recurring input selection valid.
      result.selectionDigest = digest(JSON.stringify([selected, state.suppressed, state.validity, state.conflicts]));
      break;
    }
    case "record": {
      if (!state.enabled) { result.ignored = true; break; }
      safeText(request);
      const { action: _action, ...record } = request;
      const identity = digest(JSON.stringify([path, record.taskId, record.boundary])).slice(0, 24);
      if (!state.boundaries.some(b => b.id === identity)) { state.boundaries.push({ ...record, id: identity }); mutate(); }
      result.id = identity; break;
    }
    case "status": {
      const candidates: Candidate[] = [];
      result.unavailableCandidates = [];
      for (const c of state.candidates) {
        if (state.suppressed.includes(c.key)) continue;
        try { await sourcesCurrent(value, path, c.refs, directory); candidates.push(c); }
        catch { result.unavailableCandidates.push({ id: c.id, status: c.status, reason: "source_unavailable" }); }
      }
      result.candidates = candidates; result.current = state.current; result.boundaries = state.boundaries; break;
    }
    case "capture":
      if (state.enabled !== request.enabled) { state.enabled = request.enabled; mutate(); }
      break;
    case "validity":
    case "reconfirm": {
      safeText(request);
      const c = state.candidates.find(c => c.id === request.id);
      if (!c || c.status === "rejected" || state.suppressed.includes(c.key)) throw new Error("Project candidate unavailable");
      if (request.action === "validity" && request.validFrom !== undefined && request.validUntil !== undefined && request.validUntil <= request.validFrom) throw new Error("Validity end must follow its start");
      if (request.action === "reconfirm" && request.valid) await sourcesCurrent(value, path, c.refs, directory);
      const previous = state.validity.find(v => v.id === c.id);
      const record = request.action === "validity"
        ? { id: c.id, ...(previous?.disabled === undefined ? {} : { disabled: previous.disabled }),
          ...(previous?.reviewedAt === undefined ? {} : { reviewedAt: previous.reviewedAt }),
          validFrom: request.validFrom, validUntil: request.validUntil, reviewAfter: request.reviewAfter, reason: request.reason }
        : { id: c.id, disabled: !request.valid, validUntil: request.validUntil, reviewAfter: request.reviewAfter, reviewedAt: Date.now(), reason: request.reason };
      state.validity = state.validity.filter(v => v.id !== c.id);
      state.validity.push(validity.parse(record)); mutate(); break;
    }
    case "conflict": {
      safeText(request);
      const ids = [...new Set(request.ids)].sort();
      if (ids.length !== request.ids.length) throw new Error("Duplicate conflict candidate");
      for (const id of ids) if (!state.candidates.some(c => c.id === id && c.status !== "rejected" && !state.suppressed.includes(c.key))) throw new Error("Unknown conflict candidate");
      const identity = digest(JSON.stringify(ids)).slice(0, 24);
      if (!state.conflicts.some(c => c.id === identity)) { state.conflicts.push({ id: identity, ids, reason: request.reason, at: Date.now() }); mutate(); }
      result.id = identity; break;
    }
    case "resolve": {
      safeText(request);
      const c = state.conflicts.find(c => c.id === request.id);
      if (!c || !c.ids.includes(request.winner)) throw new Error("Winner must be a member of this conflict");
      const winner = state.candidates.find(c => c.id === request.winner);
      if (!winner || winner.status === "rejected" || state.suppressed.includes(winner.key)) throw new Error("Winning candidate unavailable");
      await sourcesCurrent(value, path, winner.refs, directory);
      c.winner = request.winner; c.resolvedAt = Date.now(); c.resolutionReason = request.reason; mutate(); break;
    }
    case "offer": {
      if (!state.enabled) { result.ignored = true; break; }
      safeText(request);
      const facts = request.refs.map(id => eligible(value, path, id));
      const refs = facts.map(f => ({ id: f.id, digest: factRevision(f) }));
      await sourcesCurrent(value, path, refs, directory);
      const key = memoryKey({ text: request.text, scope: "project", project: path, domain: "work" });
      if (state.suppressed.includes(key)) { result.state = "suppressed"; result.ignored = true; break; }
      const identity = digest(JSON.stringify([path, request.boundary, request.text, refs])).slice(0, 24);
      const previous = state.candidates.find(c => c.id === identity || (c.key === key && c.status === "rejected"));
      if (previous) { result.id = previous.id; result.state = previous.status; break; }
      const identical = state.candidates.find(c => c.key === key && c.kind === request.kind && JSON.stringify(c.refs) === JSON.stringify(refs));
      if (identical) { result.id = identical.id; result.state = identical.status; break; }
      if ((value.knowledge?.projects ?? []).reduce((n, p) => n + p.candidates.filter(c => c.status === "pending").length, 0) >= 100)
        throw new Error("Review pending project knowledge candidates first");
      const stated = facts.some(f => f.text === request.text && f.certainty === "stated");
      state.candidates.push({ id: identity, boundary: request.boundary, kind: request.kind, text: request.text, key, refs,
        certainty: stated ? "stated" : "inferred", status: "pending", at: Date.now() });
      result.id = identity; result.state = "pending"; mutate(); break;
    }
    case "reject": {
      const c = state.candidates.find(c => c.id === request.id);
      if (!c) throw new Error("Unknown project candidate");
      c.status = "rejected"; mutate(); break;
    }
    case "draft": {
      safeText(request);
      if (new Set(request.items.map(i => i.candidateId)).size !== request.items.length) throw new Error("Duplicate candidate");
      const entries: Entry[] = [];
      for (const input of request.items) {
        const c = state.candidates.find(c => c.id === input.candidateId);
        if (!c || c.status === "rejected" || state.suppressed.includes(c.key)) throw new Error("Candidate rejected or 来源 unavailable");
        await sourcesCurrent(value, path, c.refs, directory);
        const fields = { id: c.id, candidateId: c.id, title: input.title, text: input.text ?? c.text,
          condition: input.condition ?? "", kind: c.kind, certainty: input.text && input.text !== c.text ? "inferred" as const : c.certainty, refs: c.refs };
        entries.push({ ...fields, revision: objectHash(fields) });
      }
      // A draft is a replacement of the project's selected knowledge, made explicit in its preview.
      const data: KnowledgeObject = { schema: 1, project: path, base: base(state, entries), entries };
      const address = await saveKnowledgeObject(directory, data), identity = address.slice(0, 24);
      if (!state.drafts.some(d => d.id === identity)) { state.drafts.push({ id: identity, object: address, at: Date.now() }); mutate(); }
      result.id = identity; result.entries = entries; break;
    }
    case "preview":
    case "publish": {
      const draft = state.drafts.find(d => d.id === request.id);
      if (!draft) throw new Error("Unknown project draft");
      const data = await loadObject(directory, draft.object, path);
      if (request.action === "preview") { result.id = draft.id; result.entries = data.entries; break; }
      const previous = state.versions.find(v => v.id === draft.id);
      if (previous) { result.id = previous.id; break; }
      if (data.base !== base(state, data.entries)) throw new Error("Project preview changed; rebuild draft / 来源已变化");
      for (const item of data.entries) if (!await visible(value, state, item, directory)) throw new Error("项目来源已变化 / source changed");
      state.versions.push({ ...draft, ...(state.current ? { parent: state.current } : {}) });
      state.current = draft.id;
      for (const item of data.entries) state.candidates.find(c => c.id === item.candidateId)!.status = "published";
      result.id = draft.id; mutate(); break;
    }
    case "rollback": {
      const version = state.versions.find(v => v.id === request.id);
      if (!version) throw new Error("Unknown project version");
      await loadObject(directory, version.object, path);
      state.current = version.id; result.id = version.id; mutate(); break;
    }
    case "forget": {
      const c = state.candidates.find(c => c.id === request.id);
      if (!c) throw new Error("Unknown project knowledge entry");
      if (!state.suppressed.includes(c.key)) { state.suppressed.push(c.key); mutate(); }
      break;
    }
    case "history": result.history = state.versions; result.current = state.current; break;
    case "diff": {
      const versions = await Promise.all([request.from, request.to].map(async id => {
        const version = state.versions.find(v => v.id === id);
        if (!version) throw new Error("Unknown published project version");
        const data = await loadObject(directory, version.object, path), entries: KnowledgeMatch[] = [];
        for (const item of data.entries) if (await visible(value, state, item, directory)) entries.push({ id: item.id, revision: item.revision, title: item.title, kind: item.kind, certainty: item.certainty, condition: item.condition });
        return entries;
      }));
      const before = new Map(versions[0]!.map(e => [e.id, e])), after = new Map(versions[1]!.map(e => [e.id, e]));
      result.diff = { added: [], removed: [], changed: [], unchanged: 0 };
      for (const item of before.values()) {
        const next = after.get(item.id);
        if (!next) result.diff.removed.push(item);
        else if (next.revision !== item.revision) result.diff.changed.push({ before: item, after: next });
        else result.diff.unchanged++;
      }
      for (const item of after.values()) if (!before.has(item.id)) result.diff.added.push(item);
      break;
    }
    case "read": {
      if (request.expectedVersion !== undefined && request.expectedVersion !== (state.current ?? null)) throw new Error("Project knowledge version changed; refresh the index");
      result.current = state.current;
      const matches: KnowledgeMatch[] = [];
      const version = state.versions.find(v => v.id === state.current);
      if (state.current && !version) throw new Error("Project knowledge version is missing");
      const data = version ? await loadObject(directory, version.object, path) : undefined;
      const after = request.after ? data?.entries.findIndex(e => e.id === request.after) ?? -1 : -1;
      if (request.after && after === -1) throw new Error("Knowledge cursor changed; refresh the index");
      const terms = (request.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      let last: string | undefined;
      result.partial = false;
      for (const item of (data?.entries ?? []).slice(after + 1)) {
        if (request.ids && !request.ids.includes(item.id)) continue;
        if (terms.length && !terms.some(t => [item.title, item.text, item.condition].join(" ").toLowerCase().includes(t))) continue;
        if (!await visible(value, state, item, directory)) continue;
        const match: KnowledgeMatch = { id: item.id, revision: item.revision, title: item.title,
          kind: item.kind, condition: item.condition, certainty: item.certainty };
        if (request.level !== "index") match.text = item.text;
        if (request.level === "evidence") match.evidence = item.refs.map(r => eligible(value, path, r.id, r.digest)).flatMap(f =>
          f.evidence.slice(0, 4).map(e => ({ factId: f.id, quote: e.quote.slice(0, 1000), observedAt: e.observedAt })));
        const preview = { ...result, matches: [...matches, match], partial: true, bytes: 32768, cursor: item.id, omittedIds: [item.id] };
        if (matches.length >= request.limit || Buffer.byteLength(JSON.stringify(preview)) > request.maxBytes) {
          result.partial = true;
          if (last) result.cursor = last;
          else result.omittedIds = [item.id];
          break;
        }
        matches.push(match); last = item.id;
      }
      result.matches = matches;
      result.bytes = Buffer.byteLength(JSON.stringify(result));
      // Include the byte count field itself in the reported size.
      while (result.bytes !== Buffer.byteLength(JSON.stringify(result))) result.bytes = Buffer.byteLength(JSON.stringify(result));
      break;
    }
  }
  if (changed) {
    value.knowledge ??= { schema: 1, projects: [] };
    if (!value.knowledge.projects.includes(state)) value.knowledge.projects.push(state);
    state.revision++;
    value.knowledge = knowledgeState.parse(value.knowledge);
    value.schema = 2;
  }
  result.enabled = state.enabled; result.revision = state.revision;
  if (request.action === "status") {
    result.validity = state.validity;
    result.reviews = state.candidates.filter(c => c.status !== "rejected" && !state.suppressed.includes(c.key)).flatMap(c => {
      const reason = reviewReason(state, c.id); return reason ? [{ id: c.id, reason }] : [];
    });
    result.conflicts = state.conflicts;
  }
  return { changed, result };
}
