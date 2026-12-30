import type { HistoryRange } from "./history-range";
import { sameProjectPath } from "../../src/project-key";
import { ApiError, readHandoff, request, type MemoryAtom, type MemoryWikiStatus, type Portrait } from "./api";

export type Handoff = Awaited<ReturnType<typeof readHandoff>>;
export const canReadProjects = (p: Portrait) => p.decision === "allowed" && p.selection.sessions;

export async function allowProjects(historyRange?: HistoryRange) {
  // Another window may have changed these permissions while the prompt was open.
  const current = await request<Portrait>("portrait");
  if (canReadProjects(current)) return current;
  if (current.decision === "disabled") throw new ApiError(403, "本机服务已关闭资料扫描。");
  const existing = current.decision === "allowed" && current.selection;
  return request<Portrait>("portrait", { action: "allow", selection: {
    guidance: existing && existing.guidance,
    memory: existing && existing.memory,
    sessions: true, history: true, historyRange, modelSessions: false,
  } });
}

// MemoryBus also indexes repository structure. Only surface saved conversation insights here.
const conversationSources = new Set(["报错修法", "会话结论", "实时捕获"]);
export function projectNotes(atoms: MemoryAtom[], path?: string) {
  return atoms.filter(a => a.state === "active" && sameProjectPath(path, a.projectPath)
    && (a.method === "local" || a.method === "model" || a.sources.some(source => conversationSources.has(source))) && a.content.trim())
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function readNotes() {
  return (await request<MemoryWikiStatus>("environment/wiki")).atoms;
}

// WebKit needs the clipboard operation to start during the original click.
// Supply the text only after the server confirms access, identity and content.
async function checkedCopy<T extends { markdown: string }>(shown: T, check: Promise<T>) {
  let written = false;
  try {
    if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
      const text = check.then(latest => {
        if (latest.markdown !== shown.markdown) throw new Error("changed");
        return new Blob([latest.markdown], { type: "text/plain" });
      });
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]);
      written = true;
    } else if (navigator.clipboard?.writeText && (await check).markdown === shown.markdown) {
      await navigator.clipboard.writeText(shown.markdown);
      written = true;
    }
  } catch {
    // If the clipboard is unavailable, allow manual selection only after verification.
  }
  const latest = await check;
  if (latest.markdown !== shown.markdown) return { state: "changed", latest } as const;
  return { state: written ? "copied" : "manual", latest } as const;
}

export function copyProgress(shown: Handoff) {
  return checkedCopy(shown, readHandoff(shown.capsule));
}

export function copyNote(note: MemoryAtom) {
  const check = async () => {
    if (!canReadProjects(await request<Portrait>("portrait"))) throw new ApiError(403, "读取权限已变更，请重新打开桌宠。");
    const latest = projectNotes(await readNotes(), note.projectPath).find(a => a.id === note.id);
    if (!latest) throw new ApiError(409, "这条记忆已移除，请重新打开桌宠。");
    return { markdown: latest.content };
  };
  return checkedCopy({ markdown: note.content }, check());
}
