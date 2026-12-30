import { join } from "node:path";
import { readConsent } from "./memory-consent.js";
import { digest } from "./memory-policy.js";
import { currentHistory, localNotes, noteFile, rangeKey, type HistoryNote } from "./history-notes.js";
import { batches, deepen, type DeepCache } from "./history-depth.js";
import { narrowLog, readHistoryLog, groupHistory, type ParsedLog, type RecordSession } from "./history-reader.js";
import { normalizePathKey } from "./project-key.js";
import { sessionFiles, splitSessionProgress, type HarvestedSession } from "./session-harvester.js";
import { atomicJson, readJson } from "./util.js";

type Entry = ParsedLog & { stamp: string };
type Index = { version: 2; scope: string; entries: Record<string, Entry>; updatedAt: number };
type Source = { provider: string; count: number; first: number; last: number };

async function inventory(home: string, visit?: (dir: string, depth: number) => void) {
  let warnings = 0;
  const files = await sessionFiles(home, Date.now(), { history: true, warn: () => warnings++, visit });
  const groups = new Map<string, Source>();
  for (const { provider, mtimeMs } of files) {
    const source = groups.get(provider) ?? { provider, count: 0, first: mtimeMs, last: mtimeMs };
    source.count++;
    source.first = Math.min(source.first, mtimeMs);
    source.last = Math.max(source.last, mtimeMs);
    groups.set(provider, source);
  }
  return { files, summary: { total: files.length, sources: [...groups.values()], warnings } };
}

export async function previewHistory(home: string) {
  return (await inventory(home)).summary;
}

export async function historyAllowed(dir: string) {
  const grant = await readConsent(dir);
  return grant?.decision === "allowed" && grant.selection.sessions && grant.selection.history === true;
}

type HistoryStatus = Awaited<ReturnType<typeof previewHistory>> & {
  phase: "waiting" | "reading" | "saving" | "ready" | "failed";
  processed: number; imported: number; projects: number; added: number; changed: number;
  linked: number; unassigned: number; requests: number; messages: number; estimated: number;
  outside: number; ambiguous: number; oversized: number; notes: number; deep: number;
  first?: number; last?: number;
  removed: number; skipped: number; updatedAt: number;
};
const initial: HistoryStatus = { phase: "waiting", total: 0, sources: [], warnings: 0, processed: 0,
  requests: 0, messages: 0, unassigned: 0, linked: 0, estimated: 0, outside: 0, ambiguous: 0, oversized: 0, notes: 0, deep: 0,
  imported: 0, projects: 0, added: 0, changed: 0, removed: 0, skipped: 0, updatedAt: 0 };

export function compactProgress(value: string) {
  const { progress, nextStep } = splitSessionProgress(value);
  return nextStep ? progress.slice(0, 186) + " 下一步 " + nextStep.slice(0, 124) : progress.slice(0, 315);
}

function projectId(s: RecordSession) {
  return s.project ? digest(normalizePathKey(s.project)).slice(0, 16) : "unassigned";
}

function compact(s: RecordSession): HarvestedSession {
  const prior = !s.lastOutcome && s.messages.findLast(m => m.role === "assistant");
  return { provider: s.provider, sessionId: s.sessionId, projectLabel: s.projectLabel, project: s.project,
    updatedAt: s.updatedAt, userTurns: s.userTurns.map(t => t.slice(0, 400)),
    priorProgress: prior ? compactProgress(prior.text) : undefined,
    lastOutcome: s.lastOutcome ? compactProgress(s.lastOutcome) : undefined };
}

async function optional<T>(file: string) {
  return readJson<T>(file).catch(e => {
    if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) throw e;
  });
}

// One writer (LiveMemoryBus). Only cleaned messages and hashed source identities
// are indexed. Tool logs, credentials and raw transcript files stay at source.
export class HistoryImport {
  private readonly file: string;
  private readonly deepFile: string;
  private index?: Index;
  private scope?: string;
  private sessions: RecordSession[] = [];
  private notes: HistoryNote[] = [];
  private deep: DeepCache = {};
  private destination?: string;
  status = initial;
  constructor(private readonly dir: string) {
    this.file = join(dir, "local-context", "session-history.json");
    this.deepFile = join(dir, "local-context", "history-depth.json");
  }

  async check(scope?: string) {
    const current = await currentHistory(this.dir);
    if (!current || (scope && scope !== current)) throw new Error("历史范围或权限已变化，请重新整理");
    return current;
  }

  get range() { return this.scope; }

  async report() {
    return await this.check() === this.scope ? this.status : initial;
  }

  async selected() {
    if (!this.index || this.index.scope !== await this.check()) throw new Error("历史对话尚未就绪");
    return this.sessions.filter(s => s.project).map(compact);
  }

  async timeline(id: string, offset: number) {
    await this.check(this.index?.scope);
    const rows = this.sessions.filter(s => projectId(s) === id);
    return { total: rows.length, rows: rows.slice(offset, offset + 20).map(s => ({
      provider: s.provider, at: s.updatedAt, request: s.userTurns.at(-1), session: s.sessionId.slice(0, 24),
      ...splitSessionProgress(s.lastOutcome ?? ""),
    })) };
  }

  async search(query: string, offset: number, filter: { project?: string; session?: string; provider?: string } = {}) {
    await this.check(this.index?.scope);
    const terms = query.normalize("NFKC").toLowerCase().trim().split(/\s+/).filter(Boolean);
    const rows = this.sessions.flatMap(s => {
      const session = s.sessionId.slice(0, 24);
      if ((filter.project && projectId(s) !== filter.project) || (filter.session && session !== filter.session)
        || (filter.provider && s.provider !== filter.provider)) return [];
      return s.messages.flatMap((m, index) => {
        const text = m.text.normalize("NFKC").toLowerCase();
        if (!terms.every(t => text.includes(t))) return [];
        const start = Math.max(0, text.indexOf(terms[0] ?? "") - 90);
        return [{ provider: s.provider, project: s.projectLabel, session, index, at: m.at, role: m.role,
          estimated: m.estimated, text: filter.session ? m.text : (start ? "…" : "") + m.text.slice(start, start + 380)
            + (m.text.length > start + 380 ? "…" : "") }];
      });
    });
    if (!filter.session) rows.sort((a, b) => b.at - a.at);
    return { total: rows.length, rows: rows.slice(offset, offset + 20) };
  }

  private async publish() {
    const extra = Object.values(this.deep).flat();
    const notes = [...new Map([...extra, ...this.notes].map(n => [n.id, n])).values()];
    this.status.notes = this.notes.length;
    this.status.deep = notes.length - this.notes.length;
    await this.check(this.index!.scope);
    await atomicJson(noteFile(this.dir), { scope: this.index!.scope, version: this.index!.updatedAt, updatedAt: Date.now(), notes });
  }

  private async plan() {
    if (!this.index || this.status.phase !== "ready") throw new Error("请等待本机整理完成");
    await this.check(this.index.scope);
    const consent = await readConsent(this.dir);
    if (!consent?.selection.modelSessions || !consent.modelDestination) throw new Error("请先允许当前模型整理对话片段");
    const destination = consent.modelDestination;
    if (this.destination !== destination) throw new Error("模型已变更，请先检查更新");
    const tasks = batches(this.sessions, destination).filter(b => !this.deep[b.id]);
    return { destination, tasks, token: digest(JSON.stringify([destination, this.scope, tasks.map(b => b.id)])) };
  }

  async previewDepth() {
    const { tasks, token } = await this.plan();
    return { token, total: tasks.length, excerpts: tasks.reduce((n, b) => n + b.excerpts.length, 0) };
  }

  async runDepth(token: string, complete: (prompt: string) => Promise<string>) {
    const plan = await this.plan();
    if (plan.token !== token) throw new Error("模型或对话已变更，请重新预览");
    const verify = async () => {
      await this.check(this.index!.scope);
      const grant = await readConsent(this.dir);
      if (!grant?.selection.modelSessions || grant.modelDestination !== plan.destination) throw new Error("模型授权已变化");
    };
    let completed = 0;
    try {
      for (const b of plan.tasks) {
        await verify();
        const notes = await deepen(b, complete);
        await verify();
        this.deep[b.id] = notes;
        completed++;
        await atomicJson(this.deepFile, this.deep);
      }
    } finally {
      if (completed) {
        await verify();
        await this.publish();
      }
    }
    return { completed, notes: this.status.deep };
  }

  async update(home: string, visit?: (dir: string, depth: number) => void) {
    const scope = await this.check();
    const grant = await readConsent(this.dir);
    const range = grant?.selection.historyRange;
    if (rangeKey(range) !== scope) throw new Error("时间范围已变更");
    const previous = this.status;
    this.scope = scope;
    this.status = { ...initial, phase: "reading", updatedAt: previous.updatedAt };
    const { files, summary } = await inventory(home, visit);
    Object.assign(this.status, summary);
    const old = this.index ?? await optional<Index>(this.file);
    const valid = old?.version === 2 && old.scope === scope && old.entries && Number.isFinite(old.updatedAt);
    const before = valid ? old.entries : {};
    const entries: Record<string, Entry> = {};
    let dirty = !valid;
    for (const file of files) {
      const key = digest(file.path);
      const stamp = file.mtimeMs + "/" + file.size;
      const prior = before[key];
      const full = range && old?.version === 2 && old.scope === rangeKey() ? old.entries?.[key] : undefined;
      if (prior?.stamp === stamp) entries[key] = prior;
      else if (range && full?.stamp === stamp) entries[key] = { stamp, ...narrowLog(full, range) };
      else {
        await this.check(scope);
        dirty = true;
        try {
          entries[key] = { stamp, ...await readHistoryLog(file, home, range) };
        } catch {
          this.status.warnings++;
          if (prior) entries[key] = prior;
        }
      }
      this.status.processed++;
    }
    if (this.status.warnings) {
      for (const [key, entry] of Object.entries(before)) entries[key] ??= entry;
    }
    const logs = Object.values(entries);
    dirty ||= logs.length !== Object.keys(before).length;
    const { sessions, linked } = groupHistory(logs);
    if (dirty) {
      const original = new Map(groupHistory(Object.values(before)).sessions.map(s => [s.sessionId, s]));
      for (const s of sessions) {
        const prior = original.get(s.sessionId);
        if (!prior) this.status.added++;
        else if (JSON.stringify(prior.messages) !== JSON.stringify(s.messages)) this.status.changed++;
      }
      this.status.removed = original.size + this.status.added - sessions.length;
    }
    this.status.imported = sessions.length;
    this.status.linked = linked;
    this.status.outside = logs.filter(l => l.reason === "outside").length;
    this.status.ambiguous = logs.filter(l => l.reason === "ambiguous").length;
    this.status.oversized = logs.reduce((n, l) => n + l.oversized, 0);
    this.status.skipped = Math.max(0, files.length - sessions.length - linked);
    this.status.unassigned = sessions.filter(s => !s.project).length;
    this.status.projects = new Set(sessions.filter(s => s.project).map(projectId)).size;
    for (const s of sessions) for (const m of s.messages) {
      this.status.messages++;
      if (m.role === "user") this.status.requests++;
      if (m.estimated) this.status.estimated++;
      this.status.first = Math.min(this.status.first ?? Infinity, m.at);
      this.status.last = Math.max(this.status.last ?? 0, m.at);
    }
    this.status.phase = "saving";
    const updatedAt = dirty ? Date.now() : old!.updatedAt;
    const index: Index = { version: 2, scope, entries, updatedAt };
    await this.check(scope);
    if (dirty) await atomicJson(this.file, index);
    const refresh = dirty || !this.index || previous.phase === "failed" || this.destination !== grant?.modelDestination;
    this.index = index;
    this.sessions = sessions;
    if (refresh) {
      this.destination = grant?.modelDestination;
      this.notes = localNotes(sessions);
      const cached = await optional<DeepCache>(this.deepFile) ?? {};
      const keys = new Set(grant?.modelDestination ? batches(sessions, grant.modelDestination).map(b => b.id) : []);
      this.deep = Object.fromEntries(Object.entries(cached).filter(([key]) => keys.has(key)));
      if (dirty && Object.keys(cached).length !== Object.keys(this.deep).length) await atomicJson(this.deepFile, this.deep);
      await this.publish();
    } else {
      this.status.notes = previous.notes;
      this.status.deep = previous.deep;
    }
    this.status.updatedAt = updatedAt;
    return this.selected();
  }
}
