import { splitSessionProgress } from "./session-progress.js";
export { splitSessionProgress };
import { memoryProject } from "./memory-sources.js";
import { normalizePathKey } from "./project-key.js";
import { lstat, open, readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join, isAbsolute } from "node:path";
import { parse as parseToml } from "smol-toml";
import { digest } from "./memory-policy.js";
import { redact } from "./redact.js";

export type ErrorFixTrace = {
  symptom: string;
  fix: string;
};

export type HarvestedSession = {
  provider: "codex" | "claude" | "antigravity" | "pi" | "qoder" | "qwenwork";
  sessionId: string;
  project?: string;
  projectLabel: string;
  updatedAt: number;
  userTurns: string[];
  lastOutcome?: string;
  priorProgress?: string;
  errorFixes?: ErrorFixTrace[];
  findings?: string[];
  verifiedCommands?: string[];
};

export type ProjectSummary = {
  name: string;
  path: string;
  stack: string[];
  description?: string;
  scripts?: string[];
  docExcerpt?: string;
  sessions: number;
  lastActiveAt?: number;
};

export type TasteSignal = {
  agent: string;
  project: string;
  text: string;
  score: number;
};

export type SkillUsageSignal = {
  name: string;
  count: number;
  samples: string[];
};

export type ReferenceSignal = {
  source: string;
  text: string;
};

export type HarvestResult = {
  sessions: HarvestedSession[];
  projects: ProjectSummary[];
  tasteSignals: TasteSignal[];
  skillUsage: SkillUsageSignal[];
  references: ReferenceSignal[];
  fingerprint: string;
  scannedFiles: number;
  providers: Record<string, number>;
};

const RECENT_AGE_MS = 90 * 86_400_000;
const HEAD_BYTES = 48 * 1024;
const TAIL_BYTES = 320 * 1024;
const MAX_LINE_CHARS = 32_000;

const TASTE_SIGNAL_RE = /不要|别|没必要|太|乱|丑|冗余|第一性|我觉得|应该|不如|直接|简单|实测|验证|风格|架构|原则|偏好|习惯|不对|差|更好|统一|优先|核心|价值|痛点|讨厌|反感|精简|克制|跳过|不主动|先问|汇报|复测|真机|盲测|前端|ui|ux|页面|配色|排版|布局|弹窗|按钮|图标|桌面|浏览器感|demo感|产品感|react|vue|electron|next|vite|python|java|docker|fastapi|spring|模型|拉取|oil-ui|生图|skill|工作流|delegate|codex|claude|\b(?:prefer|avoid|never|don't|instead|too complex|redundant|first principles|verify|minimal|clean|design|layout|stack|architecture)\b/i;
const META_NOISE_RE = /以我现在为例子|几个很一般|深度重塑|rebuild_profile|有点味道了但是感觉还有优化空间|目前你最终得到的|这个能有效吗\s*感觉还是差点|感觉还是不够细节|没有不可替代的感觉|你这些东西codex.*也能做|桌面端已经开着了，去「连接」|你的直觉是对的/i;

function isNoisePath(p: string, home?: string): boolean {
  const norm = p.replaceAll("\\", "/").toLowerCase();
  const homeNorm = home ? home.replaceAll("\\", "/").toLowerCase() : "";
  const homeInTemp = homeNorm.includes("/appdata/local/temp/") || homeNorm.startsWith("/tmp/") || homeNorm.startsWith("/private/tmp/") || homeNorm.startsWith("/var/folders/");
  if (!homeInTemp && norm.includes("/appdata/local/temp/")) return true;
  if (norm.includes("/windows/system32")) return true;
  if (norm.includes("/.codex/.tmp/")) return true;
  if (norm.includes("/documents/codex/")) return true;
  if (norm.includes("/.qwenworkcn/") || norm.includes("/task-workspaces/")) return true;
  if (/^[a-z]:\/?$/.test(norm) || norm === "/") return true;
  if (/^(?:[a-z]:)?\/users\/[^/]+(?:\/desktop)?\/?$/.test(norm)) return true;
  if (/^\/home\/[^/]+(?:\/desktop)?\/?$/.test(norm)) return true;
  return false;
}

function stripWrappers(raw: string, preserveLines = false): string {
  return raw
    .replace(/<t3_code_instructions>[\s\S]*?<\/t3_code_instructions>/gi, "")
    .replace(/<t3_context[^>]*>[\s\S]*?<\/t3_context>/gi, "")
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, "")
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, "")
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, "")
    .replace(/<INSTRUCTIONS>[\s\S]*?<\/INSTRUCTIONS>/gi, "")
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
    .replace(/<USER_REQUEST>/gi, "")
    .replace(/<\/USER_REQUEST>/gi, "")
    .replace(/\[Attached image [^\]]+\]/gi, "")
    .replace(/\[Image:[^\]]+\]/gi, "")
    .replace(/Delegated task node:[^\n]+[\s\S]*$/i, "")
    .replace(/&#x20;|&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(preserveLines ? /[^\S\n]+/g : /\s+/g, " ")
    .trim();
}

function cleanTurn(raw: string, maxLen = 280): string | undefined {
  const cleaned = redact(stripWrappers(raw));
  if (!cleaned || cleaned.length < 4) return undefined;
  if (cleaned.includes("[凭据内容已省略]")) return undefined;
  if (META_NOISE_RE.test(cleaned)) return undefined;
  if (/^(?:ok|yes|no|1|2|继续|好的|可以|可以可以|是的|shi的|嗯|嗯嗯|行|好|认可|比较认可|修一下|提交代码|git push.*)$/i.test(cleaned)) return undefined;
  if (/^\[User attached one or more files/i.test(cleaned)) return undefined;
  if (/^\[Historical user;/i.test(cleaned)) return undefined;
  if (/^# AGENTS\.md instructions for /i.test(cleaned)) return undefined;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen - 1) + "…" : cleaned;
}

const FILE_DUMP_RE = /^(?:Created At:[\s\S]{0,160})?Showing lines \d+-\d+ of \d+|^\s*\d+:\s+(?:import|export|from|def|class|const|let|var|package)\b/m;
const ERROR_LINE_RE = /(?:error TS\d+:|(?:ModuleNotFoundError|ImportError|AttributeError|KeyError|ValueError|RuntimeError|SyntaxError|TypeError|ReferenceError|AssertionError|FileNotFoundError|PermissionError|TimeoutError|OSError|ZeroDivisionError|IndexError|UnicodeDecodeError|JSONDecodeError|NullPointerException|IllegalStateException|IllegalArgumentException|SQLException):|FAILED\s+\S+::\S+|Cannot find module|ENOENT|EADDRINUSE|EACCES|ETIMEDOUT|ERR_[A-Z0-9_]+|BUILD FAILURE|COMPILATION ERROR|Compilation failed|Quality Gate failed|401 Unauthorized|403 Forbidden|502 Bad Gateway|not recognized as the name|failed to push|exec_command failed|Script error:|Command exited with code [1-9]\d*|Process exited with code [1-9]\d*|Exit code:?\s*[1-9]\d*)/i;
const STRONG_ERROR_DETAIL_RE = /(?:error TS\d+:|(?:ModuleNotFoundError|ImportError|AttributeError|KeyError|ValueError|RuntimeError|SyntaxError|TypeError|ReferenceError|AssertionError|FileNotFoundError|PermissionError|TimeoutError|OSError|UnicodeDecodeError|JSONDecodeError|NullPointerException|IllegalStateException|SQLException):|FAILED\s+\S+::\S+|Cannot find module|ENOENT|EADDRINUSE|EACCES|ETIMEDOUT|ERR_[A-Z0-9_]+|BUILD FAILURE|COMPILATION ERROR|Compilation failed|Quality Gate failed|401 Unauthorized|403 Forbidden|502 Bad Gateway|not recognized as the name|failed to push|exec_command failed)/i;
const FIX_RESOLUTION_RE = /(?:已修复|修复了|根因|原因是|解决办法|改为|换成|去掉|补上|加上|重编|解决|已通过|全绿|fixed|resolved|root cause|switched to|replaced with|passing|passed)/i;
const VERIFIED_FINDING_RE = /(?:暂不使用|暂未加入|没有复现|未复现|不可靠|已证实|已确认|已定位|根因是|排除了|已排除|保持不变|不是.{1,18}而是|实际在|问题在于|实测发现|盲测(?:未|没有|结果)|回测(?:发现|显示)|已验证|根本原因|结论是|不要再|切勿)/i;

function extractToolOutputText(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    const parts: string[] = [];
    for (const item of raw) {
      if (typeof item === "string") parts.push(item);
      else if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        if (typeof rec.text === "string") parts.push(rec.text);
        else if (typeof rec.content === "string") parts.push(rec.content);
      }
    }
    return parts.join("\n");
  }
  return "";
}

function extractErrorSnippet(raw: string, options: { explicitError?: boolean } = {}): string | undefined {
  if (!raw || raw.length < 8) return undefined;
  if (FILE_DUMP_RE.test(raw.slice(0, 420))) return undefined;
  const cleaned = redact(raw).replace(/\r/g, "");
  if (!cleaned || cleaned.includes("[凭据内容已省略]")) return undefined;
  const hasTrace = /Traceback \(most recent call last\)|={4,}\s*FAILURES\s*={4,}|Script failed/i.test(cleaned);
  if (!options.explicitError && !hasTrace && !ERROR_LINE_RE.test(cleaned)) return undefined;

  const lines = cleaned
    .split("\n")
    .map(l => l.trim())
    .filter(l =>
      l.length >= 10
      && !/^Script (?:completed|failed)|^Script error:?$|^Wall time |^Output:$|^Warning: truncated|^Total output lines:|^Created At:|^Completed At:|^Command output:|^={4,}$|^\.{4,}|^-{4,}$|^Name\s+LastWriteTime|apply_patch verification failed/i.test(l)
      && !/^[a-z0-9_./\\-]+\.(?:ts|tsx|js|jsx|py|java|vue|css|html|json|md)$/i.test(l),
    );

  // Prefer the most specific exception / failure line (scan from bottom for Python tracebacks, top for TS/build errors)
  const strong = [...lines].reverse().find(l => STRONG_ERROR_DETAIL_RE.test(l));
  if (strong) return strong.replace(/\s+/g, " ").slice(0, 140);

  // Fallback: pytest E   lines or generic Error/Exit code lines when explicitly marked error
  const pytestLine = lines.find(l => /^E\s{2,}\S+/.test(l));
  if (pytestLine) return pytestLine.replace(/\s+/g, " ").slice(0, 140);

  const generic = lines.find(l => ERROR_LINE_RE.test(l));
  if (generic && !/^Exit code:?\s*\d+$/i.test(generic)) {
    return generic.replace(/\s+/g, " ").slice(0, 140);
  }
  if (options.explicitError) {
    const firstUseful = lines.find(l => !/^Exit code:?\s*\d+$/i.test(l) && !l.startsWith("{") && l.length >= 14);
    if (firstUseful && /(?:error|fail|cannot|denied|invalid|missing|not found|exception|timeout|refused|拒绝|失败|报错|不存在|超时|无效)/i.test(firstUseful)) {
      return firstUseful.replace(/\s+/g, " ").slice(0, 140);
    }
  }
  return undefined;
}

function extractFixSnippet(raw: string): string | undefined {
  const cleaned = cleanTurn(raw, 260);
  if (!cleaned || cleaned.length < 16 || !FIX_RESOLUTION_RE.test(cleaned)) return undefined;
  const clause = cleaned
    .split(/(?<=[。！？.!?\n])/)
    .map(s => s.trim())
    .find(s => s.length >= 14 && FIX_RESOLUTION_RE.test(s));
  return (clause ?? cleaned).slice(0, 180);
}

const REUSABLE_CMD_RE = /^(?:(?:npm|pnpm|yarn|npx|tsx|pytest|py(?:\s+-\d+(?:\.\d+)?)?|python(?:\d+(?:\.\d+)?)?|uvicorn|fastapi|mvn|gradle|docker(?:\s+compose)?|cargo|go|dotnet|vite|next)\b)/i;

function extractReusableCommand(rawCmd: unknown): string | undefined {
  if (typeof rawCmd !== "string") return undefined;
  const firstLine = rawCmd.trim().split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine || firstLine.length < 4 || firstLine.length > 140) return undefined;
  // Strip harmless leading `cd ... && ` or `cd ... ; `
  const normalized = firstLine
    .replace(/^cd\s+(?:"[^"]+"|'[^']+'|\S+)\s*(?:&&|;)\s*/i, "")
    .trim();
  if (!REUSABLE_CMD_RE.test(normalized)) return undefined;
  if (/[|<>]|\$\(|@'|\bnode\s+-e\b|\bpython\s+-c\b/i.test(normalized)) return undefined;
  const safe = redact(normalized).replace(/\s+/g, " ").trim();
  if (safe.includes("[凭据内容已省略]")) return undefined;
  return safe.slice(0, 140);
}

function extractVerifiedFindings(raw: string): string[] {
  const cleaned = redact(stripWrappers(raw.replace(/```[\s\S]*?```/g, " ")));
  if (!cleaned || cleaned.includes("[凭据内容已省略]") || META_NOISE_RE.test(cleaned)) return [];
  if (!VERIFIED_FINDING_RE.test(cleaned)) return [];
  const clauses = splitSessionProgress(cleaned).progress
    .split(/(?<=[。！？\n])/)
    .map(s => s.replace(/^[-*•\d.)\s#]+/, "").replace(/\*\*/g, "").trim())
    .filter(s =>
      (s.length >= 18 || /^(?:已验证|已证实|已确认|已排除).{7}/.test(s))
      && s.length <= 210
      && VERIFIED_FINDING_RE.test(s)
      && !/^\[[^\]]+\]\((?:http|file|[A-Za-z]:)/.test(s)
      && !/^(?:好嘞|好的|可以|明白|收到|没问题|我会|我将|接下来我|我先|先帮你|你觉得|请问|要不要|优先修复根因)/.test(s)
      && !/[？?]$/.test(s),
    );
  return clauses.slice(0, 2);
}

function dedupeStrings(items: string[], maxCount = 4): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    const key = it.toLowerCase().slice(0, 42);
    if (seen.has(key)) continue;
    seen.add(key);
    out.unshift(it);
    if (out.length >= maxCount) break;
  }
  return out;
}

function dedupeErrorFixes(items: ErrorFixTrace[], maxCount = 4): ErrorFixTrace[] {
  const seen = new Set<string>();
  const out: ErrorFixTrace[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    const key = it.symptom.toLowerCase().slice(0, 48);
    if (seen.has(key)) continue;
    seen.add(key);
    out.unshift(it);
    if (out.length >= maxCount) break;
  }
  return out;
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      if (typeof part === "string") parts.push(part);
      else if (part && typeof part === "object") {
        const rec = part as Record<string, unknown>;
        if (rec.type === "tool_result" || rec.type === "tool_use" || rec.type === "image") continue;
        if (typeof rec.text === "string") parts.push(rec.text);
        else if (typeof rec.content === "string") parts.push(rec.content);
      }
    }
    return parts.join("\n");
  }
  return "";
}

function labelFromPath(p?: string): string {
  if (!p) return "通用会话";
  if (p.startsWith("claude:")) {
    const raw = p.slice("claude:".length);
    return raw.split("--").filter(Boolean).at(-1) || raw;
  }
  return p.split(/[\\/]/).filter(Boolean).at(-1) || p;
}

async function readHeadAndTailLines(filePath: string): Promise<{ head: string[]; tail: string[] }> {
  const handle = await open(filePath, "r");
  try {
    const info = await handle.stat();
    const size = info.size;
    if (size === 0) return { head: [], tail: [] };
    const headLen = Math.min(size, HEAD_BYTES);
    const headBuf = Buffer.alloc(headLen);
    await handle.read(headBuf, 0, headLen, 0);
    const headText = new TextDecoder("utf-8", { fatal: false }).decode(headBuf);
    const headLines = headText.split(/\r?\n/);
    if (size <= HEAD_BYTES) return { head: headLines, tail: headLines };

    const tailLen = Math.min(size, TAIL_BYTES);
    const tailOffset = Math.max(0, size - tailLen);
    const tailBuf = Buffer.alloc(tailLen);
    await handle.read(tailBuf, 0, tailLen, tailOffset);
    const tailText = new TextDecoder("utf-8", { fatal: false }).decode(tailBuf);
    const tailLines = tailText.split(/\r?\n/);
    if (tailOffset > 0 && tailLines.length > 1) tailLines.shift();
    return { head: headLines, tail: tailLines };
  } finally {
    await handle.close();
  }
}

async function collectRecentFiles(
  root: string,
  filter: (name: string) => boolean,
  maxDepth: number,
  maxFiles = 40,
  now = Date.now(),
  warn?: () => void,
  visit?: (dir: string, depth: number) => void,
): Promise<Array<{ path: string; mtimeMs: number; size: number }>> {
  const found: Array<{ path: string; mtimeMs: number; size: number }> = [];
  const walk = async (dir: string, depth: number) => {
    if (depth > maxDepth || found.length >= maxFiles * 5) return;
    visit?.(dir, depth);
    const entries = await readdir(dir, { withFileTypes: true }).catch(e => {
      if (e.code !== "ENOENT") warn?.();
      return [];
    });
    for (const entry of entries) {
      if (found.length >= maxFiles * 5) break;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (["node_modules", ".git", "cache", "caches", "scratch", "attachments"].includes(entry.name)) continue;
        if (entry.name.toLowerCase().includes("appdata-local-temp")) continue;
        await walk(full, depth + 1);
      } else if (entry.isFile() && filter(entry.name)) {
        const st = await lstat(full).catch(() => { warn?.(); return undefined; });
        if (!st?.isFile() || !st.size || (Number.isFinite(maxFiles) && now - st.mtimeMs > RECENT_AGE_MS)) continue;
        found.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
      }
    }
  };
  await walk(root, 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, maxFiles);
}

// A terminal session can change workspaces. Never assign its combined turns to the last cwd.
async function spansProjects(paths: Set<string>): Promise<boolean> {
  if (paths.size < 2) return false;
  const roots = new Set<string>();
  for (const path of paths) {
    const root = isAbsolute(path) ? await memoryProject(path) : undefined;
    if (!root) return true;
    roots.add(normalizePathKey(root));
    if (roots.size > 1) return true;
  }
  return false;
}

// Stream large logs without buffering attachments or overlooking workspace changes in the middle.
async function* historyLines(path: string, limit = MAX_LINE_CHARS, onLong?: () => void) {
  const handle = await open(path, "r");
  try {
    let parts: string[] = [], length = 0;
    for await (const chunk of handle.createReadStream({ encoding: "utf8", autoClose: false })) {
      let start = 0;
      while (start < chunk.length) {
        const end = chunk.indexOf("\n", start);
        const part = chunk.slice(start, end < 0 ? undefined : end);
        length += part.length;
        if (length <= limit) parts.push(part);
        if (end < 0) break;
        if (length <= limit) yield parts.join("");
        else onLong?.();
        start = end + 1;
        parts = [];
        length = 0;
      }
    }
    if (length > limit) onLong?.();
    else if (length) yield parts.join("");
  } finally { await handle.close(); }
}

async function parseCodexSession(file: SessionFile, home?: string): Promise<HarvestedSession | undefined> {
  const { head, tail } = await readHeadAndTailLines(file.path);
  const workspaces = new Set<string>();
  let cwd: string | undefined;
  let sessionId = basename(file.path, ".jsonl");
  for (const line of head) {
    if (!line || line.length > MAX_LINE_CHARS) continue;
    try {
      const obj = JSON.parse(line) as Record<string, any>;
      if (obj.type === "session_meta" && obj.payload) {
        if (typeof obj.payload.cwd === "string") {
          cwd = obj.payload.cwd;
          workspaces.add(obj.payload.cwd);
        }
        if (typeof obj.payload.session_id === "string") sessionId = obj.payload.session_id;
        else if (typeof obj.payload.id === "string") sessionId = obj.payload.id;
        break;
      }
      if (obj.type === "turn_context" && typeof obj.payload?.cwd === "string") {
        cwd = obj.payload.cwd;
        workspaces.add(obj.payload.cwd);
      }
    } catch { /* skip */ }
  }
  const turns: string[] = [];
  const errorFixes: ErrorFixTrace[] = [];
  const findings: string[] = [];
  const verifiedCommands: string[] = [];
  const pendingCalls = new Map<string, string>();
  let pendingError: string | undefined;
  let lastOutcome: string | undefined;
  for await (const line of file.full ? historyLines(file.path) : tail) {
    if (!line || line.length > MAX_LINE_CHARS) continue;
    try {
      const obj = JSON.parse(line) as Record<string, any>;
      if (obj.type === "turn_context" && typeof obj.payload?.cwd === "string") {
        cwd = obj.payload.cwd;
        workspaces.add(obj.payload.cwd);
      }
      if (
        obj.type === "response_item"
        && (obj.payload?.type === "function_call" || obj.payload?.type === "custom_tool_call")
        && typeof obj.payload?.call_id === "string"
      ) {
        const argRaw = obj.payload.arguments ?? obj.payload.input;
        let cmdStr: string | undefined;
        if (typeof argRaw === "string") {
          try {
            const parsed = JSON.parse(argRaw) as Record<string, unknown>;
            cmdStr = extractReusableCommand(parsed.cmd ?? parsed.command ?? parsed.CommandLine);
          } catch {
            cmdStr = extractReusableCommand(argRaw);
          }
        } else if (argRaw && typeof argRaw === "object") {
          cmdStr = extractReusableCommand((argRaw as Record<string, unknown>).cmd ?? (argRaw as Record<string, unknown>).command);
        }
        if (cmdStr) pendingCalls.set(obj.payload.call_id, cmdStr);
      }
      if (
        obj.type === "response_item"
        && (obj.payload?.type === "function_call_output" || obj.payload?.type === "custom_tool_call_output")
      ) {
        const outStr = extractToolOutputText(obj.payload.output);
        const err = extractErrorSnippet(outStr, { explicitError: /^Script failed/i.test(outStr.trim()) });
        if (err) {
          pendingError = err;
        } else if (typeof obj.payload?.call_id === "string" && pendingCalls.has(obj.payload.call_id)) {
          verifiedCommands.push(pendingCalls.get(obj.payload.call_id)!);
        }
        if (typeof obj.payload?.call_id === "string") pendingCalls.delete(obj.payload.call_id);
      }
      if (obj.type === "response_item" && obj.payload?.type === "message") {
        const text = extractTextFromContent(obj.payload.content);
        if (obj.payload.role === "user") {
          const cleaned = cleanTurn(text);
          if (cleaned) turns.push(cleaned);
        } else if (obj.payload.role === "assistant") {
          if (pendingError) {
            const fix = extractFixSnippet(text);
            if (fix) {
              errorFixes.push({ symptom: pendingError, fix });
              pendingError = undefined;
            }
          }
          findings.push(...extractVerifiedFindings(text));
          const cleaned = cleanTurn(text, 300);
          if (cleaned) lastOutcome = cleaned;
        }
      }
    } catch { /* skip */ }
  }
  if (!turns.length || await spansProjects(workspaces)) return undefined;
  if (cwd && isNoisePath(cwd, home)) return undefined;
  const dedupedFixes = dedupeErrorFixes(errorFixes);
  const dedupedFindings = dedupeStrings(findings, 3);
  const dedupedCmds = dedupeStrings(verifiedCommands, 5);
  return {
    provider: "codex",
    sessionId,
    ...(cwd ? { project: cwd } : {}),
    projectLabel: labelFromPath(cwd),
    updatedAt: Math.round(file.mtimeMs),
    userTurns: dedupeTail(turns, 12),
    ...(lastOutcome ? { lastOutcome } : {}),
    ...(dedupedFixes.length ? { errorFixes: dedupedFixes } : {}),
    ...(dedupedFindings.length ? { findings: dedupedFindings } : {}),
    ...(dedupedCmds.length ? { verifiedCommands: dedupedCmds } : {}),
  };
}

async function parseClaudeLikeSession(
  file: SessionFile,
  provider: "claude" | "qoder" | "qwenwork",
  home?: string,
): Promise<HarvestedSession | undefined> {
  const { head, tail } = await readHeadAndTailLines(file.path);
  const workspaces = new Set<string>();
  let cwd: string | undefined;
  let sessionId = basename(file.path, ".jsonl");
  for (const line of head) {
    if (!line || line.length > MAX_LINE_CHARS) continue;
    try {
      const obj = JSON.parse(line) as Record<string, any>;
      if (typeof obj.cwd === "string") {
        cwd = obj.cwd;
        workspaces.add(obj.cwd);
      }
      if (typeof obj.sessionId === "string") sessionId = obj.sessionId;
      if (cwd) break;
    } catch { /* skip */ }
  }
  const turns: string[] = [];
  const errorFixes: ErrorFixTrace[] = [];
  const findings: string[] = [];
  const verifiedCommands: string[] = [];
  const pendingTools = new Map<string, string>();
  let pendingError: string | undefined;
  let lastOutcome: string | undefined;
  for await (const line of file.full ? historyLines(file.path) : tail) {
    if (!line || line.length > MAX_LINE_CHARS) continue;
    try {
      const obj = JSON.parse(line) as Record<string, any>;
      if (typeof obj.cwd === "string") {
        cwd = obj.cwd;
        workspaces.add(obj.cwd);
      }
      if (obj.type === "user" && obj.message?.role === "user") {
        // Capture tool_result error snippets & verified commands inside Claude/Qoder/QwenWork user tool return blocks
        if (Array.isArray(obj.message.content)) {
          for (const part of obj.message.content) {
            if (part && typeof part === "object" && part.type === "tool_result") {
              const rawOut = extractToolOutputText(part.content);
              const err = extractErrorSnippet(rawOut, { explicitError: part.is_error === true });
              if (err) {
                pendingError = err;
              } else if (part.is_error !== true && typeof part.tool_use_id === "string" && pendingTools.has(part.tool_use_id)) {
                verifiedCommands.push(pendingTools.get(part.tool_use_id)!);
              }
              if (typeof part.tool_use_id === "string") pendingTools.delete(part.tool_use_id);
            }
          }
        }
        const text = extractTextFromContent(obj.message.content);
        const cleaned = cleanTurn(text);
        if (cleaned) turns.push(cleaned);
      } else if (obj.type === "assistant" && obj.message?.role === "assistant") {
        if (Array.isArray(obj.message.content)) {
          for (const part of obj.message.content) {
            if (part && typeof part === "object" && part.type === "tool_use" && typeof part.id === "string") {
              const cmd = extractReusableCommand(part.input?.command ?? part.input?.cmd);
              if (cmd) pendingTools.set(part.id, cmd);
            }
          }
        }
        const text = extractTextFromContent(obj.message.content);
        if (pendingError) {
          const fix = extractFixSnippet(text);
          if (fix) {
            errorFixes.push({ symptom: pendingError, fix });
            pendingError = undefined;
          }
        }
        findings.push(...extractVerifiedFindings(text));
        const cleaned = cleanTurn(text, 300);
        if (cleaned) lastOutcome = cleaned;
      }
    } catch { /* skip */ }
  }
  if (!turns.length || await spansProjects(workspaces)) return undefined;
  if (cwd && isNoisePath(cwd, home)) return undefined;
  const dedupedFixes = dedupeErrorFixes(errorFixes);
  const dedupedFindings = dedupeStrings(findings, 3);
  const dedupedCmds = dedupeStrings(verifiedCommands, 5);
  return {
    provider,
    sessionId,
    ...(cwd ? { project: cwd } : {}),
    projectLabel: labelFromPath(cwd ?? basename(dirname(file.path))),
    updatedAt: Math.round(file.mtimeMs),
    userTurns: dedupeTail(turns, 12),
    ...(lastOutcome ? { lastOutcome } : {}),
    ...(dedupedFixes.length ? { errorFixes: dedupedFixes } : {}),
    ...(dedupedFindings.length ? { findings: dedupedFindings } : {}),
    ...(dedupedCmds.length ? { verifiedCommands: dedupedCmds } : {}),
  };
}

async function parsePiSession(file: SessionFile, home?: string): Promise<HarvestedSession | undefined> {
  const { head, tail } = await readHeadAndTailLines(file.path);
  let cwd: string | undefined;
  let sessionId = basename(file.path, ".jsonl");
  for (const line of head) {
    if (!line || line.length > MAX_LINE_CHARS) continue;
    try {
      const obj = JSON.parse(line) as Record<string, any>;
      if (obj.type === "session") {
        if (typeof obj.cwd === "string") cwd = obj.cwd;
        if (typeof obj.id === "string") sessionId = obj.id;
        break;
      }
    } catch { /* skip */ }
  }
  const turns: string[] = [];
  const errorFixes: ErrorFixTrace[] = [];
  const findings: string[] = [];
  let pendingError: string | undefined;
  let lastOutcome: string | undefined;
  for await (const line of file.full ? historyLines(file.path) : tail) {
    if (!line || line.length > MAX_LINE_CHARS) continue;
    try {
      const obj = JSON.parse(line) as Record<string, any>;
      if (obj.type === "message" && obj.message) {
        const role = obj.message.role;
        if (role === "toolResult") {
          const rawOut = extractToolOutputText(obj.message.content);
          const err = extractErrorSnippet(rawOut, { explicitError: obj.message.isError === true });
          if (err) pendingError = err;
          continue;
        }
        const text = extractTextFromContent(obj.message.content);
        if (role === "user") {
          const cleaned = cleanTurn(text);
          if (cleaned) turns.push(cleaned);
        } else if (role === "assistant") {
          if (pendingError) {
            const fix = extractFixSnippet(text);
            if (fix) {
              errorFixes.push({ symptom: pendingError, fix });
              pendingError = undefined;
            }
          }
          findings.push(...extractVerifiedFindings(text));
          const cleaned = cleanTurn(text, 300);
          if (cleaned) lastOutcome = cleaned;
        }
      }
    } catch { /* skip */ }
  }
  if (!turns.length) return undefined;
  if (cwd && isNoisePath(cwd, home)) return undefined;
  const dedupedFixes = dedupeErrorFixes(errorFixes);
  const dedupedFindings = dedupeStrings(findings, 3);
  return {
    provider: "pi",
    sessionId,
    ...(cwd ? { project: cwd } : {}),
    projectLabel: labelFromPath(cwd),
    updatedAt: Math.round(file.mtimeMs),
    userTurns: dedupeTail(turns, 12),
    ...(lastOutcome ? { lastOutcome } : {}),
    ...(dedupedFixes.length ? { errorFixes: dedupedFixes } : {}),
    ...(dedupedFindings.length ? { findings: dedupedFindings } : {}),
  };
}

async function parseAntigravitySession(file: SessionFile): Promise<HarvestedSession | undefined> {
  const { tail } = await readHeadAndTailLines(file.path);
  const parts = file.path.split(/[\\/]/);
  const brainIdx = parts.lastIndexOf("brain");
  const sessionId = brainIdx >= 0 && parts[brainIdx + 1] ? parts[brainIdx + 1]! : basename(file.path, ".jsonl");
  const turns: string[] = [];
  const errorFixes: ErrorFixTrace[] = [];
  const findings: string[] = [];
  let pendingError: string | undefined;
  let lastOutcome: string | undefined;
  const workspaces = new Set<string>();
  let projectHint: string | undefined;
  for await (const line of file.full ? historyLines(file.path) : tail) {
    if (!line || line.length > MAX_LINE_CHARS) continue;
    try {
      const obj = JSON.parse(line) as Record<string, any>;
      // Planner text can mention arbitrary repositories. Only use explicit workspace metadata.
      if (typeof obj.cwd === "string") {
        projectHint = obj.cwd;
        workspaces.add(obj.cwd);
      }
      if (obj.type === "GENERIC" || obj.type === "ERROR_MESSAGE" || obj.type === "TOOL_RESULT" || obj.type === "RUN_COMMAND") {
        const rawOut = extractToolOutputText(obj.content ?? obj.output);
        const err = extractErrorSnippet(rawOut, { explicitError: obj.type === "ERROR_MESSAGE" || obj.status === "ERROR" });
        if (err) pendingError = err;
      } else if (obj.type === "USER_INPUT") {
        const text = extractTextFromContent(obj.content);
        const cleaned = cleanTurn(text);
        if (cleaned) turns.push(cleaned);
      } else if (obj.type === "PLANNER_RESPONSE") {
        const text = extractTextFromContent(obj.content);
        if (pendingError) {
          const fix = extractFixSnippet(text);
          if (fix) {
            errorFixes.push({ symptom: pendingError, fix });
            pendingError = undefined;
          }
        }
        findings.push(...extractVerifiedFindings(text));
        const cleaned = cleanTurn(text, 300);
        if (cleaned) lastOutcome = cleaned;
      }
    } catch { /* skip */ }
  }
  if (!turns.length || await spansProjects(workspaces)) return undefined;
  const dedupedFixes = dedupeErrorFixes(errorFixes);
  const dedupedFindings = dedupeStrings(findings, 3);
  return {
    provider: "antigravity",
    sessionId,
    ...(projectHint ? { project: projectHint } : {}),
    projectLabel: labelFromPath(projectHint),
    updatedAt: Math.round(file.mtimeMs),
    userTurns: dedupeTail(turns, 12),
    ...(lastOutcome ? { lastOutcome } : {}),
    ...(dedupedFixes.length ? { errorFixes: dedupedFixes } : {}),
    ...(dedupedFindings.length ? { findings: dedupedFindings } : {}),
  };
}

function dedupeTail(turns: string[], maxCount: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]!;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.unshift(t);
    if (out.length >= maxCount) break;
  }
  return out;
}

async function inspectProjectDir(dirPath: string, home?: string): Promise<{ stack: string[]; description?: string; scripts?: string[]; docExcerpt?: string } | undefined> {
  if (isNoisePath(dirPath, home)) return undefined;
  const st = await stat(dirPath).catch(() => undefined);
  if (!st?.isDirectory()) return undefined;
  const stack = new Set<string>();
  let description: string | undefined;
  let scripts: string[] | undefined;

  const pkgRaw = await readFile(join(dirPath, "package.json"), "utf8").catch(() => undefined);
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw) as Record<string, any>;
      if (typeof pkg.description === "string" && pkg.description.trim()) description = redact(pkg.description.trim()).slice(0, 140);
      if (pkg.scripts && typeof pkg.scripts === "object") {
        scripts = Object.entries(pkg.scripts as Record<string, unknown>)
          .filter(([k, v]) => typeof v === "string" && /^(?:dev|start|build|test|typecheck|check|lint|serve|preview)$/i.test(k))
          .slice(0, 5)
          .map(([k, v]) => `${k}: ${String(v).slice(0, 60)}`);
      }
      const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      if ("next" in deps) stack.add("Next.js");
      if ("react" in deps) stack.add("React");
      if ("vue" in deps) stack.add("Vue");
      if ("typescript" in deps) stack.add("TypeScript");
      if ("vite" in deps) stack.add("Vite");
      if ("electron" in deps) stack.add("Electron");
      if ("@modelcontextprotocol/sdk" in deps) stack.add("MCP");
      if (!stack.size) stack.add("Node.js");
    } catch { stack.add("Node.js"); }
  }
  const pyRaw = await readFile(join(dirPath, "pyproject.toml"), "utf8").catch(() => undefined);
  if (pyRaw) {
    stack.add("Python");
    if (/fastapi/i.test(pyRaw)) stack.add("FastAPI");
    if (/torch|pytorch/i.test(pyRaw)) stack.add("PyTorch");
    if (/lightgbm|catboost|xgboost|sklearn/i.test(pyRaw)) stack.add("ML/TimeSeries");
    const descMatch = /description\s*=\s*"([^"]{4,140})"/i.exec(pyRaw);
    if (!description && descMatch?.[1]) description = redact(descMatch[1].trim());
  } else if (await stat(join(dirPath, "requirements.txt")).catch(() => undefined)) {
    stack.add("Python");
  }
  const pomRaw = await readFile(join(dirPath, "pom.xml"), "utf8").catch(() => undefined);
  if (pomRaw) {
    stack.add("Java/Maven");
    if (/spring-boot/i.test(pomRaw)) stack.add("Spring Boot");
    if (/nacos/i.test(pomRaw)) stack.add("Nacos");
  }
  if (await stat(join(dirPath, "Cargo.toml")).catch(() => undefined)) stack.add("Rust");
  if (await stat(join(dirPath, "go.mod")).catch(() => undefined)) stack.add("Go");
  if (await stat(join(dirPath, "Dockerfile")).catch(() => undefined) || await stat(join(dirPath, "docker-compose.yml")).catch(() => undefined)) stack.add("Docker");

  let docExcerpt: string | undefined;
  for (const docName of ["CLAUDE.md", "AGENTS.md", "README.md"]) {
    const raw = await readFile(join(dirPath, docName), "utf8").catch(() => undefined);
    if (!raw) continue;
    const stripped = raw
      .replace(/<!-- kada:profile:start -->[\s\S]*?<!-- kada:profile:end -->/g, "")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/<[^>]+>/g, " ")
      .split(/\r?\n/)
      .map(l => l.replace(/\s+/g, " ").trim())
      .filter(l => l.length >= 6 && !l.startsWith("<!--") && !l.startsWith("![") && !l.startsWith("---") && /[\p{L}\p{N}]/u.test(l));
    if (!description) {
      const line = stripped.find(l => (l.length >= 12 || /\p{Script=Han}/u.test(l)) && !l.startsWith("#") && !/^\[!\[/.test(l));
      if (line) {
        const clean = redact(line.replace(/\*\*|`/g, "")).slice(0, 140);
        if (!clean.includes("[凭据内容已省略]")) description = clean;
      }
    }
    if (!docExcerpt && stripped.length) {
      const joined = redact(stripped.slice(0, 14).map(l => l.replace(/^#{1,6}\s+|\*\*|`/g, "")).join(" | ")).slice(0, 420);
      if (joined.length >= 20 && !joined.includes("[凭据内容已省略]")) docExcerpt = joined;
    }
    if (description && docExcerpt) break;
  }
  if (!stack.size && !description) {
    // Skip empty container directories (e.g. parent workspace folders with no code or docs).
    const hasGit = Boolean(await stat(join(dirPath, ".git")).catch(() => undefined));
    if (!hasGit) return undefined;
  }
  return {
    stack: [...stack].slice(0, 5),
    ...(description ? { description } : {}),
    ...(scripts?.length ? { scripts } : {}),
    ...(docExcerpt ? { docExcerpt } : {}),
  };
}

async function resolveClaudeEncodedDir(encoded: string): Promise<string | undefined> {
  const winDrive = /^([A-Za-z])--(.*)$/.exec(encoded);
  if (winDrive) {
    const drive = `${winDrive[1]}:\\`;
    const rest = winDrive[2] ?? "";
    if (!rest) return undefined;
    const direct = drive + rest.replaceAll("-", "\\");
    if ((await stat(direct).catch(() => undefined))?.isDirectory()) return direct;
    const shallow = drive + rest;
    if ((await stat(shallow).catch(() => undefined))?.isDirectory()) return shallow;
    const parts = rest.split("-");
    // Try single-level & two-level directory splits (e.g. E--dataops-dataops-agent-pi -> E:\dataops\dataops-agent-pi)
    for (let i = 1; i < parts.length; i++) {
      const candidate = `${drive}${parts.slice(0, i).join("\\")}\\${parts.slice(i).join("-")}`;
      if ((await stat(candidate).catch(() => undefined))?.isDirectory()) return candidate;
      const candidate2 = `${drive}${parts.slice(0, i).join("-")}\\${parts.slice(i).join("-")}`;
      if ((await stat(candidate2).catch(() => undefined))?.isDirectory()) return candidate2;
    }
    return undefined;
  }
  if (encoded.startsWith("-")) {
    const posix = "/" + encoded.slice(1).replaceAll("-", "/");
    if ((await stat(posix).catch(() => undefined))?.isDirectory()) return posix;
  }
  return undefined;
}

async function discoverRegisteredProjectPaths(home: string): Promise<string[]> {
  const paths = new Set<string>();
  const tomlRaw = await readFile(join(home, ".codex", "config.toml"), "utf8").catch(() => undefined);
  if (tomlRaw) {
    try {
      const parsed = parseToml(tomlRaw) as Record<string, any>;
      if (parsed.projects && typeof parsed.projects === "object") {
        for (const key of Object.keys(parsed.projects)) {
          if (!isNoisePath(key, home)) paths.add(key);
        }
      }
    } catch { /* ignore */ }
  }
  const claudeDirs = await readdir(join(home, ".claude", "projects"), { withFileTypes: true }).catch(() => []);
  for (const entry of claudeDirs) {
    if (!entry.isDirectory()) continue;
    const resolved = await resolveClaudeEncodedDir(entry.name);
    if (resolved && !isNoisePath(resolved, home)) paths.add(resolved);
  }
  return [...paths];
}

function extractBalancedTasteSignals(sessions: HarvestedSession[], maxTotal = 48): TasteSignal[] {
  const scored: TasteSignal[] = [];
  for (const s of sessions) {
    const agent = s.provider === "codex" ? "Codex" : s.provider === "claude" ? "Claude Code" : "Antigravity";
    for (const turn of s.userTurns) {
      if (turn.length < 10) continue;
      const matches = turn.match(new RegExp(TASTE_SIGNAL_RE.source, "gi"));
      const signalHits = matches?.length ?? 0;
      if (signalHits === 0) continue;
      const score = signalHits * 2 + (turn.length >= 25 && turn.length <= 180 ? 1.5 : 0.5);
      scored.push({ agent, project: s.projectLabel, text: turn, score });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const perProject = new Map<string, number>();
  const seen = new Set<string>();
  const out: TasteSignal[] = [];
  for (const item of scored) {
    const pKey = item.project.toLowerCase();
    const count = perProject.get(pKey) ?? 0;
    if (count >= 6) continue; // Keep multi-project balance while capturing deep UI/stack/workflow craft.
    const dedupeKey = item.text.slice(0, 32).toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    perProject.set(pKey, count + 1);
    out.push(item);
    if (out.length >= maxTotal) break;
  }
  return out;
}

const REFERENCE_SIGNAL_RE = /参考|类似|对标|仿照|像.{1,16}(?:那样|一样|这种)|共享参考|上游|standalone mirror|fastctx|skill|技能|遵循|规范|guidelines|codingstandard|oil-ui|oil-ux|ui-ux-pro|pstack|superpowers|t3\s*code|linear|obsidian/i;

function extractSkillUsage(
  sessions: HarvestedSession[],
  projects: ProjectSummary[],
  knownSkills: string[],
): SkillUsageSignal[] {
  const counts = new Map<string, { name: string; count: number; samples: string[] }>();
  const bump = (name: string, sample: string) => {
    const key = name.toLowerCase();
    const cleanSample = redact(sample).replace(/\s+/g, " ").trim().slice(0, 140);
    const existing = counts.get(key);
    if (existing) {
      existing.count++;
      if (cleanSample && existing.samples.length < 2 && !existing.samples.includes(cleanSample)) {
        existing.samples.push(cleanSample);
      }
    } else {
      counts.set(key, { name, count: 1, samples: cleanSample ? [cleanSample] : [] });
    }
  };

  // Match installed skill names (length >= 4, skip generic single English words that cause false positives)
  const genericWords = new Set(["test", "plan", "docs", "code", "how", "why", "bro", "pdf", "docx", "edit", "init", "build", "check", "debug", "audit", "teach", "swarm", "arena", "sites", "pages"]);
  const matchers: Array<{ name: string; re: RegExp }> = [];
  for (const raw of knownSkills) {
    const name = raw.trim();
    if (name.length < 4 || genericWords.has(name.toLowerCase())) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    matchers.push({ name, re: new RegExp(`(?<![a-z0-9_-])${escaped}(?![a-z0-9_-])`, "i") });
  }

  const scanText = (text: string, source: string) => {
    if (!text) return;
    // Explicit /skill-name or $skill-name invocations
    for (const m of text.matchAll(/(?:^|\s)[/$]([a-z][a-z0-9-]{3,36})\b/gi)) {
      const token = m[1]!;
      if (!genericWords.has(token.toLowerCase()) && !/^(?:v1|api|src|dist|app|home|users|tmp|etc|var|usr|bin|health)$/.test(token)) {
        bump(token, `${source}: ${text.slice(0, 120)}`);
      }
    }
    for (const { name, re } of matchers) {
      if (re.test(text)) bump(name, `${source}: ${text.slice(0, 120)}`);
    }
  };

  for (const s of sessions) {
    for (const turn of s.userTurns) scanText(turn, s.projectLabel);
  }
  for (const p of projects) {
    if (p.docExcerpt) scanText(p.docExcerpt, p.name);
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 24);
}

function extractReferenceSignals(
  sessions: HarvestedSession[],
  projects: ProjectSummary[],
): ReferenceSignal[] {
  const out: ReferenceSignal[] = [];
  const seen = new Set<string>();
  const add = (source: string, text: string) => {
    const clean = redact(text).replace(/\s+/g, " ").trim().slice(0, 180);
    if (clean.length < 10 || clean.includes("[凭据内容已省略]") || META_NOISE_RE.test(clean)) return;
    const key = clean.slice(0, 40).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ source, text: clean });
  };
  for (const p of projects) {
    if (p.docExcerpt && REFERENCE_SIGNAL_RE.test(p.docExcerpt)) {
      for (const seg of p.docExcerpt.split(" | ")) {
        if (REFERENCE_SIGNAL_RE.test(seg)) add(p.name, seg);
        if (out.length >= 20) break;
      }
    }
  }
  for (const s of sessions) {
    for (const turn of s.userTurns) {
      if (REFERENCE_SIGNAL_RE.test(turn)) add(s.projectLabel, turn);
      if (out.length >= 20) break;
    }
    if (out.length >= 20) break;
  }
  return out.slice(0, 18);
}

export type SessionFile = { provider: HarvestedSession["provider"]; path: string; mtimeMs: number; size: number; full: boolean };

// A history inventory only stats files. A normal live scan keeps the original per-source limits.
export async function sessionFiles(home: string, now: number, options?: { history: true; warn: () => void; visit?: (dir: string, depth: number) => void }): Promise<SessionFile[]> {
  const full = options?.history === true;
  const warn = options?.warn;
  const sources: [SessionFile["provider"], string, number, number][] = [
    ["codex", ".codex/sessions", 4, 20],
    ["claude", ".claude/projects", 2, 16],
    ["antigravity", ".t3/userdata/providers/antigravity", 6, 16],
    ["pi", ".pi/agent/sessions", 3, 12],
    ["qoder", ".qoder/projects", 2, 12],
    ["qoder", ".qoder-cn/projects", 2, 8],
    ["qwenwork", ".qwenworkcn/projects", 2, 8],
  ];
  if (full) sources.push(["codex", ".codex/archived_sessions", 4, 0]);
  return (await Promise.all(sources.map(async ([provider, dir, depth, limit]) => {
    const root = join(home, dir);
    if (full) {
      let current = home;
      for (const part of dir.split("/")) {
        current = join(current, part);
        const info = await lstat(current).catch(e => { if (e.code !== "ENOENT") warn?.(); return undefined; });
        if (!info) return [];
        if (!info.isDirectory()) { warn?.(); return []; }
      }
    }
    const files = await collectRecentFiles(root, name => provider === "antigravity" ?
      name === "transcript.jsonl" : name.endsWith(".jsonl"), depth, full ? Infinity : limit, now, warn, options?.visit);
    return files.map(file => ({ ...file, provider, full }));
  }))).flat();
}

export function parseSessionFile(file: SessionFile, home: string) {
  switch (file.provider) {
    case "codex": return parseCodexSession(file, home);
    case "antigravity": return parseAntigravitySession(file);
    case "pi": return parsePiSession(file, home);
    default: return parseClaudeLikeSession(file, file.provider, home);
  }
}

/**
 * Wide, local-only, redacted harvester across Codex, Claude Code and Antigravity.
 * - Discovers the user's complete real project portfolio (from Codex config + active 90-day sessions)
 * - Samples up to 45 sessions with bounded head/tail reads (never loads huge multi-MB logs into memory)
 * - Extracts balanced cross-project taste/decision signals, skill usage frequency, and reference anchors
 */
export async function harvestLocalSessions(home: string, options: { maxSessions?: number; now?: number; knownSkills?: string[]; selected?: HarvestedSession[] } = {}): Promise<HarvestResult> {
  const maxRecentSessions = Math.max(1, Math.min(36, options.maxSessions ?? 12));
  const now = options.now ?? Date.now();
  const [files, registeredPaths] = options.selected ? [[], []] :
    await Promise.all([sessionFiles(home, now), discoverRegisteredProjectPaths(home)]);
  const allParsed: HarvestedSession[] = options.selected?.map(s => ({ ...s })) ?? [];
  for (const file of files) {
    const session = await parseSessionFile(file, home).catch(() => undefined);
    if (session) allParsed.push(session);
  }
  allParsed.sort((a, b) => b.updatedAt - a.updatedAt);

  // Resolve each distinct session directory once, including symlinks and nested Git worktrees.
  // Keep foreign absolute paths for imported records; never resolve relative hints against Kada's cwd.
  const roots = new Map<string, string>();
  for (const raw of new Set([...registeredPaths, ...allParsed.map(s => s.project)])) {
    if (!raw) continue;
    if (isAbsolute(raw)) roots.set(raw, await memoryProject(raw) ?? raw);
    else if (/^[a-z]:[\\/]/i.test(raw)) roots.set(raw, raw);
  }
  for (const session of allParsed) {
    if (!session.project) continue;
    session.project = roots.get(session.project);
    session.projectLabel = labelFromPath(session.project);
  }

  // Build real project portfolio combining registered repos + session frequency & recency.
  const projectMap = new Map<string, { path: string; name: string; sessions: number; lastActiveAt?: number }>();
  const registerPath = (rawPath: string, activeAt?: number) => {
    if (!rawPath || isNoisePath(rawPath, home)) return;
    const key = normalizePathKey(rawPath);
    const existing = projectMap.get(key);
    if (existing) {
      if (activeAt) {
        existing.sessions++;
        existing.lastActiveAt = Math.max(existing.lastActiveAt ?? 0, activeAt);
      }
    } else {
      projectMap.set(key, {
        path: rawPath,
        name: labelFromPath(rawPath),
        sessions: activeAt ? 1 : 0,
        ...(activeAt ? { lastActiveAt: activeAt } : {}),
      });
    }
  };
  for (const p of registeredPaths) if (roots.has(p)) registerPath(roots.get(p)!);
  for (const s of allParsed) if (s.project) registerPath(s.project, s.updatedAt);

  const projects: ProjectSummary[] = [];
  const sortedProjectEntries = [...projectMap.values()]
    .sort((a, b) => b.sessions - a.sessions || (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0))
    .slice(0, 32);
  for (const entry of sortedProjectEntries) {
    const meta = await inspectProjectDir(entry.path, home);
    if (!meta) continue;
    projects.push({
      name: entry.name,
      path: entry.path,
      stack: meta.stack,
      ...(meta.description ? { description: meta.description } : {}),
      ...(meta.scripts ? { scripts: meta.scripts } : {}),
      ...(meta.docExcerpt ? { docExcerpt: meta.docExcerpt } : {}),
      sessions: entry.sessions,
      ...(entry.lastActiveAt ? { lastActiveAt: entry.lastActiveAt } : {}),
    });
  }

  const tasteSignals = extractBalancedTasteSignals(allParsed, 48);
  const skillUsage = extractSkillUsage(allParsed, projects, options.knownSkills ?? []);
  const references = extractReferenceSignals(allParsed, projects);
  const sessions = allParsed.slice(0, maxRecentSessions);
  const providers: Record<string, number> = {};
  for (const s of allParsed) providers[s.provider] = (providers[s.provider] ?? 0) + 1;

  const fp = digest(JSON.stringify([
    sessions.map(s => [s.provider, s.sessionId, s.project, s.userTurns.slice(-4), s.lastOutcome?.slice(0, 120)]),
    projects.map(p => [p.path, p.sessions]),
  ]));
  return {
    sessions,
    projects,
    tasteSignals,
    skillUsage,
    references,
    fingerprint: fp,
    scannedFiles: options.selected?.length ?? files.length,
    providers,
  };
}


// Shared decoding and redaction rules for the streaming history reader.
export { stripWrappers, extractTextFromContent, historyLines, isNoisePath, spansProjects, labelFromPath };
