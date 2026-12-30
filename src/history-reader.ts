import { basename, isAbsolute } from "node:path";
import type { HistoryRange } from "./memory-consent.js";
import { digest } from "./memory-policy.js";
import { memoryProject } from "./memory-sources.js";
import { normalizePathKey } from "./project-key.js";
import { redact } from "./redact.js";
import { stripWrappers, extractTextFromContent, historyLines, isNoisePath, labelFromPath, spansProjects,
  type SessionFile, type HarvestedSession } from "./session-harvester.js";

export type Turn = { role: "user" | "assistant" | "worker"; at: number; text: string; estimated?: true };
export type RecordSession = HarvestedSession & { messages: Turn[]; parent?: string };
export type ParsedLog = { session?: RecordSession; reason?: "outside" | "ambiguous" | "empty"; oversized: number };

function included(at: number, range: HistoryRange) {
  return (at >= range.from && at < (range.until ?? Infinity)) || at >= (range.resumeAt ?? Infinity);
}

// An existing full index can be narrowed without decoding attachments again.
// Never use a partial index to expand a selection.
export function narrowLog(log: ParsedLog, range: HistoryRange): ParsedLog {
  const { session: s, oversized } = log;
  if (!s) return log;
  const messages = s.messages.filter(m => included(m.at, range));
  const userTurns = messages.filter(m => m.role === "user").map(m => m.text);
  const last = messages.at(-1);
  if (!last || (!s.parent && !userTurns.length)) return { reason: "outside", oversized };
  return { oversized, session: { ...s, messages, userTurns, updatedAt: last.at,
    lastOutcome: last.role === "assistant" ? last.text : undefined } };
}

function instant(value: unknown) {
  const ms = typeof value === "string" ? Date.parse(value) :
    typeof value === "number" && value > 0 ? value < 1e11 ? value * 1000 : value : NaN;
  return Number.isFinite(ms) && ms > 0 && ms < 8640000000000000 ? Math.round(ms) : undefined;
}

function textOf(content: unknown) {
  // Never index tool bodies, images, thinking blocks, or a screenshot's accessibility dump.
  const parts = Array.isArray(content) ? content.filter(p => typeof p === "string" ||
    (p && (!p.type || ["text", "input_text", "output_text"].includes(p.type)))) : content;
  const raw = extractTextFromContent(parts);
  const marker = /^## My request:\s*/m.exec(raw);
  const text = (marker ? raw.slice(marker.index + marker[0].length) : raw)
    .replace(/<appshot\b[^>]*>[\s\S]*?<\/appshot>/gi, "")
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, "")
    .trim();
  if (/^(?:<subagent_notification>|<turn_aborted>|<local-command-|<command-name>|This session is being continued from a previous conversation)/i.test(text)) return;
  const cleaned = redact(stripWrappers(text, true));
  if (cleaned.includes("[凭据内容已省略]") || !/[\p{L}\p{N}]/u.test(cleaned)
    || /^(?:# AGENTS\.md instructions for |\[User attached one or more files|\[Historical user;)/i.test(cleaned)) return;
  return cleaned;
}

export async function readHistoryLog(file: SessionFile, home: string, range?: HistoryRange): Promise<ParsedLog> {
  const paths = new Set<string>();
  const messages: Turn[] = [];
  let id = file.provider === "antigravity" ? file.path.split(/[\\/]brain[\\/]/).at(-1)!.split(/[\\/]/)[0]!
    : basename(file.path, ".jsonl");
  let parent: string | undefined;
  let lastWorkerReply: { content: unknown; at: number; estimated?: true } | undefined;
  let hasIdentity = false, worker = false, outside = false, oversized = 0;
  const workspace = (value: unknown) => { if (typeof value === "string" && value) paths.add(value); };
  for await (const line of historyLines(file.path, 16 * 1024 * 1024, () => oversized++)) {
    if (!line) continue;
    if (file.provider === "codex" && /^\s*\{(?:\s*"timestamp"\s*:\s*"[^"]*",)?\s*"type"\s*:\s*"(?:compacted|event_msg)"/.test(line)) continue;
    // Skip large non-message payloads before parsing (tool output, reasoning, screenshots).
    if (file.provider === "codex" && /^\s*\{(?:\s*"timestamp"\s*:\s*"[^"]*",)?\s*"type"\s*:\s*"response_item",\s*"payload":\s*\{\s*"type":\s*"(?!message")/.test(line)) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || typeof row !== "object") continue;
    let role, content;
    if (file.provider === "codex") {
      const p = row.payload;
      if (row.type === "session_meta" && p) {
        workspace(p.cwd);
        // Forks replay their parent's session_meta after their own. It may add
        // a workspace for safety checks, but must never overwrite the fork identity.
        if (!hasIdentity) {
          hasIdentity = true;
          id = p.id || p.session_id || id;
          worker = !!p.source?.subagent;
          if (worker) {
            parent = p.session_id && p.session_id !== id ? p.session_id
              : p.source.subagent?.thread_spawn?.parent_thread_id || p.forked_from_id;
          }
        }
      }
      if (row.type === "turn_context") workspace(p?.cwd);
      if (row.type !== "response_item" || p?.type !== "message" || p.phase === "commentary") continue;
      role = p.role;
      content = p.content;
    } else if (file.provider === "antigravity") {
      workspace(row.cwd);
      role = row.type === "USER_INPUT" ? "user" : row.type === "PLANNER_RESPONSE" ? "assistant" : undefined;
      content = row.content;
    } else {
      workspace(row.cwd);
      if (row.type === "session" && row.id) id = row.id;
      if (row.sessionId) id = row.sessionId;
      if (row.isSidechain || row.isMeta || row.isCompactSummary) continue;
      role = row.message?.role;
      content = row.message?.content;
    }
    if (role !== "user" && role !== "assistant") continue;
    const ts = instant(row.timestamp) ?? instant(row.message?.timestamp) ?? instant(row.createdAt);
    const at = ts ?? Math.round(file.mtimeMs);
    if (range && !included(at, range)) {
      if (worker) lastWorkerReply = undefined;
      outside = true;
      continue;
    }
    if (worker) {
      if (role === "assistant") lastWorkerReply = { at, content, ...(!ts ? { estimated: true as const } : {}) };
      else lastWorkerReply = undefined;
      continue;
    }
    const text = textOf(content);
    if (text) messages.push({ role, at, text, ...(!ts ? { estimated: true as const } : {}) });
  }
  // Workers can inherit an entire transcript. Only their final answer is new evidence.
  if (worker) {
    const text = lastWorkerReply && textOf(lastWorkerReply.content);
    if (!parent || !text || !lastWorkerReply) return { reason: outside ? "outside" : "empty", oversized };
    messages.push({ role: "worker", text, at: lastWorkerReply.at, estimated: lastWorkerReply.estimated });
  } else if (!messages.some(m => m.role === "user")) return { reason: outside ? "outside" : "empty", oversized };
  if (await spansProjects(paths)) return { reason: "ambiguous", oversized };
  const cwd = [...paths][0];
  const project = cwd && isAbsolute(cwd) && cwd.length <= 4096 && !isNoisePath(cwd, home)
    ? await memoryProject(cwd) ?? cwd : undefined;
  const key = (raw: string) => digest(JSON.stringify([file.provider, raw, project && normalizePathKey(project)]));
  const lastUser = messages.findLastIndex(m => m.role === "user");
  const last = messages.at(-1)!;
  return { oversized, session: {
    provider: file.provider, sessionId: key(id), ...(worker && parent ? { parent: key(parent) } : {}),
    project, projectLabel: project ? labelFromPath(project) : "未归属", messages, updatedAt: last.at,
    userTurns: messages.filter(m => m.role === "user").map(m => m.text),
    // A pending follow-up must not be paired with the answer to a previous question.
    lastOutcome: lastUser < messages.length - 1 && !worker ? last.text : undefined,
  } };
}

export function groupHistory(logs: ParsedLog[]) {
  const rows = new Map<string, RecordSession>();
  for (const { session: s } of logs) {
    if (!s) continue;
    const old = rows.get(s.sessionId);
    if (!old || s.updatedAt > old.updatedAt || (s.updatedAt === old.updatedAt && s.messages.length > old.messages.length))
      rows.set(s.sessionId, s);
  }
  const main = new Map([...rows].filter(([, s]) => !s.parent).map(([id, s]) => [id, { ...s, messages: [...s.messages] }]));
  let linked = 0;
  for (const child of rows.values()) {
    if (!child.parent) continue;
    const owner = main.get(child.parent);
    const reply = child.messages.at(-1)!;
    if (!owner?.project || owner.messages.some(m => m.text === reply.text)) continue;
    owner.messages.push(reply);
    linked++;
  }
  for (const s of main.values()) s.messages.sort((a, b) => a.at - b.at);
  return { sessions: [...main.values()].sort((a, b) => b.updatedAt - a.updatedAt), linked };
}
