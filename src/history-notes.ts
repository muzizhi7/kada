import { join } from "node:path";
import { readConsent, type HistoryRange } from "./memory-consent.js";
import { digest } from "./memory-policy.js";
import { extractEntities, type AtomKind, type MemoryAtom, type MemoryWikiData } from "./memory-wiki.js";
import { redact } from "./redact.js";
import { atomicJson, readJson } from "./util.js";
import type { RecordSession, Turn } from "./history-reader.js";

export function rangeKey(range?: HistoryRange) {
  return digest(JSON.stringify(range ?? null));
}

export async function currentHistory(dir: string) {
  const grant = await readConsent(dir);
  if (grant?.decision === "allowed" && grant.selection.sessions && grant.selection.history) {
    return rangeKey(grant.selection.historyRange);
  }
}

type Origin = { session: string; role: Turn["role"]; at: number; quote: string; provider: string };
export type HistoryNote = MemoryAtom & { origin: Origin; method: "local" | "model" };

export function note(s: RecordSession, turn: Turn, kind: AtomKind, title: string, content: string, quote: string, method: HistoryNote["method"]): HistoryNote {
  const marker = turn.role === "user" ? "用户原话" : turn.role === "worker" ? "子任务报告" : "Agent 报告";
  return {
    id: "h" + digest(JSON.stringify([s.project, kind, content.normalize("NFKC").toLowerCase(), method])).slice(0, 23),
    kind, title, content, project: s.projectLabel.slice(0, 120), projectPath: s.project,
    entities: extractEntities(content, s.projectLabel),
    sources: [s.provider, marker, new Date(turn.at).toISOString().slice(0, 10), method === "model" ? "模型整理" : "本机提取"],
    origin: { provider: s.provider, session: s.sessionId.slice(0, 24), role: turn.role, at: turn.at, quote },
    method, confidence: turn.role === "user" && method === "local" ? "medium" : "low",
    reinforcements: 1, state: "active", createdAt: turn.at, updatedAt: turn.at, lastSeenAt: turn.at,
  };
}

function classify(line: string, user: boolean): AtomKind | undefined {
  if (line.length < 8 || line.length > 300 || /[?？]|^(?:我会|我先|是否|建议|如果|可以考虑|可能|Would |Could )|https?:\/\/|<[\w/]+>|^(\{|\[.*\]\()/i.test(line)) return;
  // Spoken questions often end in a period, or have no punctuation at all.
  if (user && /是不是|能不能|可不可以|要不要|是否|为什么|怎么办|(?:吗|什么)[。！!]*$/.test(line)) return;
  if (user && /以后|我(?:希望|习惯|偏好|喜欢)|优先使用|尽量不要|一律|每次都|\b(?:prefer|always use|never use)\b/i.test(line)) return "preference";
  if (user && !/比如|假如|假设|可以考虑|有可能/.test(line) &&
    /别只|不能只|别动|务必|请保留|不要(?:删|发|写|上传|只)|(?:也要|需要|同时)(?:支持|兼容|开发|适配|保留|提供)/.test(line)) return "decision";
  if (user && /必须|禁止|不要(?:再|用|动|改|把|在|有|去|做|加|出现)|不允许|不再使用|不能(?:用|改|动|再)|只允许|保持.{1,24}不变|统一用|默认使用|采用|决定|改用|\b(?:must|do not|use .+ instead)\b/i.test(line)) return "decision";
  if (!user && /根因|已修复.{2,65}(?:错误|失败|无法|丢失|冲突|问题)|报错.{1,50}(?:因为|导致|修复)|(?:失败|出错|问题)的原因|解决办法|避免.{2,40}(?:错误|失败|冲突)|root cause|fixed by/i.test(line)) return "pitfall";
  if (!user && /(?:启动|运行|测试|验证|构建|部署|run|start|test|build|passed)/i.test(line)
    && /\b(?:(?:npm|pnpm|yarn|bun|cargo|go|mvn|gradle|dotnet) (?:run |exec )?[\w:-]+|pytest|python3? -m [\w.]+|docker compose [\w-]+)\b/i.test(line)) return "runbook";
  if (!user && /(?:前端|后端|服务端|客户端|数据库|存储层|入口|模块|架构|框架|运行时).{0,24}(?:基于|采用|使用|位于|由|负责|在 |用 |为 |依赖)|(?:基于|使用|采用).{0,24}(?:框架|数据库|架构|后端|前端|存储)|\b(?:backend|frontend|server|module) (?:uses|runs on|is built)\b/i.test(line)) return "architecture";
}

// Extract short, attributable statements. A request stays a request, and a reported
// outcome never becomes a verified fact solely because it was repeated in a log.
export function localNotes(sessions: RecordSession[]) {
  const found = new Map<string, HistoryNote>();
  for (const s of sessions) {
    if (!s.project) continue;
    for (const m of s.messages) {
      if (m.role === "worker") continue;
      for (const part of m.text.replace(/```[\s\S]*?```/g, " ").split(/\n+|(?<=[。！？!?；;])|(?<=\.)\s+/)) {
        // A single dictated sentence can contain a clear instruction followed
        // by a question. Cite just the instruction, never the proposed action.
        const quote = part.split(/[，,]\s*(?=能不能|可不可以|是不是|是否|要不要|为什么|怎么办)/, 1)[0]!.trim();
        const line = quote.replace(/^(?:[-*•#]|\d+[.)])+\s*/, "").replace(/\*\*/g, "").trim();
        const kind = classify(line, m.role === "user");
        if (!kind) continue;
        const value = note(s, m, kind, line.length > 32 ? line.slice(0, 31) + "…" : line, line, quote.slice(0, 320), "local");
        const old = found.get(value.id);
        if (!old || m.at > old.updatedAt) found.set(value.id, value);
      }
    }
  }
  return [...found.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export type NoteIndex = { scope: string; updatedAt: number; version: number; notes: HistoryNote[] };
export const noteFile = (dir: string) => join(dir, "local-context", "history-notes.json");
const hiddenFile = (dir: string) => join(dir, "local-context", "hidden-history.json");
async function hiddenIds(dir: string) {
  return new Set(await readJson<string[]>(hiddenFile(dir)).catch(e => {
    if (e.code !== "ENOENT") throw e;
    return [];
  }));
}
export async function hideNote(dir: string, id: string) {
  const ids = await hiddenIds(dir);
  ids.add(id);
  await atomicJson(hiddenFile(dir), [...ids]);
}

// Project the selected history at read time. Never evict hand-written notes,
// compile unconfirmed quotes into user files, or keep an old date range visible.
export async function withHistory(dir: string, wiki: MemoryWikiData): Promise<MemoryWikiData> {
  const scope = await currentHistory(dir);
  if (!scope) return wiki;
  const data = await readJson<NoteIndex>(noteFile(dir)).catch(() => undefined);
  if (data?.scope !== scope) return wiki;
  const hidden = await hiddenIds(dir);
  const notes = data.notes.filter(n => !hidden.has(n.id) && n.projectPath && !redact(n.content).includes("[凭据内容已省略]"));
  return { ...wiki, updatedAt: Math.max(wiki.updatedAt, data.updatedAt), atoms: [...wiki.atoms, ...notes] };
}
