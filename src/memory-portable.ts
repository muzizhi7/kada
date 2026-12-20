import { z } from "zod";
import { dirname, join } from "node:path";
import { lstat, open, readFile, rename, rm } from "node:fs/promises";
import lockfile from "proper-lockfile";
import { randomBytes, randomUUID } from "node:crypto";
import { atomicJson } from "./util.js";
import { Workspace } from "./workspace.js";
import { knowledgeState, knowledgeObject, objectHash, factRevision, saveKnowledgeObject } from "./project-knowledge.js";
import { digest, memoryKey } from "./memory-policy.js";
import { redact, type UserMemory, type UserFact } from "./user-memory.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const domain = z.enum(["general", "work", "life", "unknown"]);
const source = z.strictObject({ id: z.string().min(1).max(64), text: z.string().max(1048576), sha256: hash, observedAt: z.number().finite(), domain: domain.optional() });
const citation = z.strictObject({ sourceId: z.string().min(1).max(64), sha256: hash, quote: z.string().max(64000), observedAt: z.number().finite() });
const fact = z.strictObject({ id: z.string().min(1).max(64), text: z.string().max(640), category: z.enum(["preferences", "work", "projects", "environment", "life", "notes"]),
  domain: domain.optional(), certainty: z.enum(["stated", "inferred"]), origin: z.enum(["imported", "organized"]), state: z.enum(["active", "stale", "superseded"]), evidence: z.array(citation).min(1).max(32), updatedAt: z.number().finite(), blocked: z.boolean() });
const content = z.strictObject({ schema: z.literal(1), project: z.string().min(1).max(4096), state: knowledgeState.shape.projects.element,
  writer: hash.optional(), revision: z.number().int().nonnegative().optional(),
  facts: z.array(fact).max(16000), sources: z.array(source).max(512), objects: z.array(knowledgeObject).max(1000) });
export const portablePacket = content.extend({ id: hash }).superRefine((p, ctx) => {
  const { id, ...body } = p;
  if (objectHash(body) !== id || Buffer.byteLength(JSON.stringify(p)) > 8 * 1024 * 1024 || redact(JSON.stringify(p)) !== JSON.stringify(p))
    ctx.addIssue({ code: "custom", message: "Invalid or sensitive portable project package" });
});
export type PortablePacket = z.infer<typeof portablePacket>;

async function publishJson(file: string, value: unknown) {
  const temporary = file + "." + randomUUID() + ".tmp";
  try {
    const handle = await open(temporary, "wx", 0o600);
    try { await handle.writeFile(JSON.stringify(value, null, 2) + "\n"); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
}

/** Immutable project migration data. Credentials, source file access and sharing grants are never included. */
export async function exportProject(value: UserMemory, project: string, directory: string): Promise<PortablePacket> {
  const state = value.knowledge?.projects.find(p => p.project === project);
  if (!state) throw new Error("Enable project knowledge before exporting");
  const selected = value.facts.filter(f => f.scope === "project" && f.project === project && !f.overview);
  const sources: z.infer<typeof source>[] = [];
  for (const citation of selected.flatMap(f => f.evidence)) {
    if (sources.some(s => s.id === citation.sourceId && s.sha256 === citation.sha256)) continue;
    const current = value.sources.find(s => s.id === citation.sourceId && s.sha256 === citation.sha256);
    const original = current?.text ?? await (await Workspace.open(join(directory, "memory-snapshots"), { create: false }))
      .read(join(citation.sourceId, citation.sha256 + ".md"));
    const quotes = [...new Set(selected.flatMap(f => f.evidence).filter(e => e.sourceId === citation.sourceId && e.sha256 === citation.sha256).map(e => e.quote))];
    if (quotes.some(quote => !original.includes(quote))) throw new Error("Portable source quotation is missing");
    // The source hash identifies provenance. Only cited excerpts travel with the project.
    const text = quotes.join("\n\n");
    sources.push({ id: citation.sourceId, sha256: citation.sha256, text, observedAt: citation.observedAt, domain: current?.domain });
  }
  const objects = [];
  for (const address of new Set([...state.drafts, ...state.versions].map(v => v.object))) {
    const data = knowledgeObject.parse(JSON.parse(await (await Workspace.open(join(directory, "project-knowledge"), { create: false })).read(address + ".json")));
    if (objectHash(data) !== address || data.project !== project) throw new Error("Invalid project history object");
    objects.push(data);
  }
  let body = content.parse({ schema: 1, project, state, objects,
    facts: selected.map(f => ({ id: f.id, text: f.text, category: f.category, domain: f.domain, certainty: f.certainty, origin: f.origin, state: f.state,
      evidence: f.evidence.map(e => ({ sourceId: e.sourceId, sha256: e.sha256, quote: e.quote, observedAt: e.observedAt })), updatedAt: f.updatedAt, blocked: value.blocked?.includes(memoryKey(f)) ?? false })),
    sources });
  body = { ...body, ...await exportLineage(directory, objectHash(body)) };
  return portablePacket.parse({ ...body, id: objectHash(body) });
}

function replicaFingerprint(value: UserMemory, target: string) {
  const state = value.knowledge?.projects.find(p => p.project === target);
  return objectHash({ state: state ? { ...state, replica: undefined } : null,
    facts: value.facts.filter(f => f.project === target).map(f => [f.id, factRevision(f), f.portableStale ?? false]),
    sources: value.sources.filter(s => s.project === target).map(s => [s.id, s.sha256]),
    blocked: value.facts.filter(f => f.project === target && value.blocked?.includes(memoryKey(f))).map(memoryKey).sort() });
}

/** A replica can advance only when its owner state still matches the last accepted single-writer snapshot. */
export async function importProject(value: UserMemory, target: string, raw: unknown, directory: string) {
  const p = portablePacket.parse(raw);
  const existing = value.knowledge?.projects.find(s => s.project === target);
  if (existing?.imports.includes(p.id)) return { id: p.id, ignored: true };
  if (existing?.replica) {
    if (!p.writer || p.writer !== existing.replica.writer || p.project !== existing.replica.project || p.revision === undefined || p.revision <= existing.replica.revision)
      throw new Error("Portable update requires the same writer and a newer snapshot revision");
    if (replicaFingerprint(value, target) !== existing.replica.baseline) throw new Error("Local replica changed; local corrections and history were retained");
    const oldFacts = value.facts.filter(f => f.project === target), oldKeys = new Set(oldFacts.map(memoryKey));
    value.facts = value.facts.filter(f => f.project !== target);
    value.sources = value.sources.filter(s => s.project !== target);
    value.blocked = value.blocked?.filter(key => !oldKeys.has(key));
  } else if (existing && (existing.candidates.length || existing.versions.length || existing.suppressed.length || existing.conflicts.length || existing.validity.length) || value.facts.some(f => f.project === target))
    throw new Error("Import requires an empty target project; local corrections and history were retained");
  if (p.project !== p.state.project || new Set(p.facts.map(f => f.id)).size !== p.facts.length || new Set(p.sources.map(s => s.id + s.sha256)).size !== p.sources.length) throw new Error("Invalid portable lineage");
  if (value.facts.length + p.facts.length > 16000 || value.sources.length + p.sources.length > 512) throw new Error("Memory capacity reached");
  const sourceIds = new Map(p.sources.map(s => [s.id + s.sha256, digest(JSON.stringify(["portable", p.id, target, s.id, s.sha256])).slice(0, 16)]));
  const factIds = new Map(p.facts.map(f => [f.id, digest(JSON.stringify(["portable", p.id, target, f.id])).slice(0, 24)]));
  const sources: UserMemory["sources"] = p.sources.map(s => ({ ...s, id: sourceIds.get(s.id + s.sha256)!, path: "user:portable:" + sourceIds.get(s.id + s.sha256), kind: "user", scope: "project", project: target, provider: "portable" }));
  const facts: UserFact[] = p.facts.map(f => {
    const { blocked: _blocked, ...fields } = f;
    const evidence = f.evidence.map(e => {
      const s = sources.find(s => s.id === sourceIds.get(e.sourceId + e.sha256));
      if (!s || s.sha256 !== e.sha256 || !s.text.includes(e.quote)) throw new Error("Portable evidence is missing or mismatched");
      return { ...e, sourceId: s.id, path: s.path };
    });
    return { ...fields, ...(f.state === "stale" ? { portableStale: true as const } : {}), id: factIds.get(f.id)!, scope: "project", project: target, evidence };
  });
  if (new Set(p.objects.map(objectHash)).size !== p.objects.length) throw new Error("Duplicate portable history object");
  const state = structuredClone(p.state); state.project = target; state.enabled = false; delete state.replica;
  const keys = new Map<string, string>();
  const mappedRefs = (refs: { id: string; digest: string }[]) => refs.map(r => {
    const f = facts.find(f => f.id === factIds.get(r.id)), old = p.facts.find(f => f.id === r.id);
    if (!f || !old) throw new Error("Portable candidate evidence is missing");
    const oldFact: UserFact = { ...f, ...old, id: old.id, scope: "project", project: p.project, evidence: old.evidence.map(e => ({ ...e, path: "" })) };
    return { id: f.id, digest: factRevision(oldFact) === r.digest ? factRevision(f) : r.digest };
  });
  for (const c of state.candidates) {
    const oldKey = c.key;
    c.key = memoryKey({ text: c.text, scope: "project", project: target, domain: "work" }); keys.set(oldKey, c.key);
    c.refs = mappedRefs(c.refs);
  }
  // Reject suppression values that cannot be safely mapped to the new project.
  state.suppressed = state.suppressed.map(k => { const key = keys.get(k); if (!key) throw new Error("Portable suppression lineage is missing"); return key; });
  const addresses = new Map<string, string>();
  for (const original of p.objects) {
    if (original.project !== p.project || original.entries.some(e => objectHash({ ...e, revision: undefined }) !== e.revision)) throw new Error("Invalid portable entry revision");
    const data = structuredClone(original); data.project = target;
    for (const e of data.entries) {
      const candidate = state.candidates.find(c => c.id === e.candidateId);
      if (!candidate) throw new Error("Portable history candidate is missing");
      e.refs = mappedRefs(e.refs);
      e.revision = objectHash({ ...e, revision: undefined });
    }
    const address = objectHash(data); addresses.set(objectHash(original), address);
    await saveKnowledgeObject(directory, data);
  }
  for (const pointer of [...state.drafts, ...state.versions]) { const mapped = addresses.get(pointer.object); if (!mapped) throw new Error("Portable history object is missing"); pointer.object = mapped; }
  // Draft bases bind owner state on the original machine. They require a fresh preview after migration.
  state.drafts = [];
  if (state.current && !state.versions.some(v => v.id === state.current)) throw new Error("Portable current version is missing");
  state.imports = [...new Set([...(existing?.imports ?? []), ...state.imports, p.id])].slice(-100); state.revision++;
  value.knowledge ??= { schema: 1, projects: [] };
  if (existing) value.knowledge.projects.splice(value.knowledge.projects.indexOf(existing), 1);
  value.knowledge.projects.push(state); value.knowledge = knowledgeState.parse(value.knowledge); value.schema = 2;
  value.sources.push(...sources); value.facts.push(...facts);
  value.blocked = [...new Set([...(value.blocked ?? []), ...p.facts.filter(f => f.blocked).map(f => memoryKey(facts.find(x => x.id === factIds.get(f.id))!))])];
  if (p.writer && p.revision !== undefined) state.replica = { writer: p.writer, project: p.project, revision: p.revision, baseline: replicaFingerprint(value, target) };
  // knowledgeState.parse clones the state, so persist replica metadata on the authoritative parsed object.
  const stored = value.knowledge.projects.find(p => p.project === target)!;
  if (state.replica) stored.replica = state.replica;
  return { id: p.id, ignored: false, captureEnabled: false, notice: "Imported evidence snapshots do not grant access to original files or external clients. Preview before enabling capture." };
}

async function exportLineage(directory: string, fingerprint: string) {
  const file = join(directory, "portable-sequence.json");
  let revision = 0, previous: string | undefined;
  try { const state = z.strictObject({ revision: z.number().int().nonnegative(), fingerprint: hash.optional() }).parse(JSON.parse(await readFile(file, "utf8"))); revision = state.revision; previous = state.fingerprint; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  if (revision >= Number.MAX_SAFE_INTEGER) throw new Error("Portable snapshot revision exhausted");
  if (previous !== fingerprint) await atomicJson(file, { revision: ++revision, fingerprint });
  return { writer: await portableWriter(directory), revision };
}

export async function readPortableFile(file: string) {
  const workspace = await Workspace.open(dirname(file), { create: false });
  const path = await workspace.path(file), info = await lstat(path);
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw new Error("Expected a portable regular file up to 8 MiB");
  const raw = await readFile(path, "utf8");
  if (Buffer.byteLength(raw) > 8 * 1024 * 1024) throw new Error("Portable file exceeds 8 MiB");
  return portablePacket.parse(JSON.parse(raw));
}

/** The selected sync directory accepts immutable packages from one local writer. */
export async function writePortableDirectory(directory: string, writer: string, raw: unknown) {
  hash.parse(writer);
  const p = portablePacket.parse(raw), workspace = await Workspace.open(directory, { create: false });
  const release = await lockfile.lock(workspace.root, { retries: { retries: 10, minTimeout: 100, maxTimeout: 500 } });
  try {
    const owner = await workspace.path(".kada-writer.json");
    try { await lstat(owner); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await publishJson(owner, { schema: 1, writer });
    }
    const state = z.strictObject({ schema: z.literal(1), writer: hash }).parse(JSON.parse(await workspace.read(owner)));
    if (state.writer !== writer) throw new Error("Sync directory belongs to another writer; select a separate directory");
    const file = await workspace.path(p.id + ".kada-project.json");
    let write = false;
    try {
      if ((await readPortableFile(file)).id !== p.id) throw new Error("Existing immutable portable package changed");
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") write = true;
      else if (error instanceof SyntaxError || error instanceof z.ZodError) {
        // Retain an interrupted legacy write for inspection, then publish a complete snapshot.
        await rename(file, await workspace.path(p.id + ".invalid-" + randomUUID() + ".json"));
        write = true;
      } else throw error;
    }
    if (write) await publishJson(file, p);
    return { id: p.id, file, immutable: true };
  } finally { await release(); }
}

export async function portableWriter(directory: string) {
  const file = join(directory, "portable-writer.json");
  const release = await lockfile.lock(file, { realpath: false, retries: { retries: 20, minTimeout: 50, maxTimeout: 200 } });
  try {
    try { await lstat(file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await publishJson(file, { writer: randomBytes(32).toString("hex") });
    }
    return z.strictObject({ writer: hash }).parse(JSON.parse(await readFile(file, "utf8"))).writer;
  } finally { await release(); }
}
