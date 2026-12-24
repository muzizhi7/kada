import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

export type HookTarget = "claude" | "codex" | "qwen" | "qoder" | "gemini";

export const HOOK_TARGETS: readonly HookTarget[] = ["claude", "codex", "qwen", "qoder", "gemini"];

export type HookMountStatus = {
  target: HookTarget;
  name: string;
  file: string;
  detected: boolean;
  installed: boolean;
};

const KADA_MARKER = "Kada Shared Brain";

const TARGETS: ReadonlyArray<{ target: HookTarget; name: string; rel: string; detectRels: readonly string[] }> = [
  { target: "claude", name: "Claude Code", rel: ".claude/settings.json", detectRels: [".claude", ".claude.json"] },
  { target: "codex", name: "Codex", rel: ".codex/hooks.json", detectRels: [".codex"] },
  { target: "qwen", name: "Qwen Code", rel: ".qwen/settings.json", detectRels: [".qwen", ".qwenworkcn"] },
  { target: "qoder", name: "Qoder", rel: ".qoder/settings.json", detectRels: [".qoder", ".qoder-cn"] },
  { target: "gemini", name: "Gemini CLI", rel: ".gemini/settings.json", detectRels: [".gemini"] },
];

async function detectAny(home: string, rels: readonly string[]): Promise<boolean> {
  for (const r of rels) {
    if (await stat(join(home, r)).catch(() => undefined)) return true;
  }
  return false;
}

type HookCommandEntry = { type: string; command: string; timeout?: number; statusMessage?: string };
type HookGroupEntry = { matcher?: string; hooks?: HookCommandEntry[] };

function isKadaGroup(group: unknown): boolean {
  if (!group || typeof group !== "object") return false;
  const hooks = (group as HookGroupEntry).hooks;
  if (!Array.isArray(hooks)) return false;
  return hooks.some(h =>
    h && typeof h === "object" && (
      h.statusMessage?.includes(KADA_MARKER) ||
      (typeof h.command === "string" && /memory-hook\.(?:js|ts)\b/.test(h.command))
    ),
  );
}

function buildHookCommand(mode: "session-start" | "prompt" | "stop", dataDir: string, target: HookTarget): string {
  const source = import.meta.url.endsWith(".ts");
  const entry = fileURLToPath(new URL(source ? "./memory-hook.ts" : "./memory-hook.js", import.meta.url));
  const node = JSON.stringify(process.execPath);
  const script = JSON.stringify(entry);
  const data = JSON.stringify(resolve(dataDir));
  const agentArg = target === "gemini" ? " gemini" : "";
  if (source) {
    const tsx = JSON.stringify(import.meta.resolve("tsx"));
    return `${node} --import ${tsx} ${script} ${mode} ${data}${agentArg}`;
  }
  return `${node} ${script} ${mode} ${data}${agentArg}`;
}

async function atomicWrite(file: string, content: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, content, "utf8");
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

async function readSettingsJson(file: string): Promise<Record<string, unknown>> {
  try {
    const raw = await readFile(file, "utf8");
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("目标配置文件不是合法的 JSON 对象，已停止修改以保护原文件");
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error instanceof SyntaxError ? new Error("目标配置文件 JSON 格式有误，已停止修改") : error;
  }
}

function hasKadaHooks(doc: Record<string, unknown>): boolean {
  const hooks = doc.hooks;
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return false;
  const h = hooks as Record<string, unknown>;
  return ["SessionStart", "UserPromptSubmit", "BeforeAgent", "Stop"].some(event =>
    Array.isArray(h[event]) && (h[event] as unknown[]).some(isKadaGroup),
  );
}

export async function inspectHooks(home: string): Promise<HookMountStatus[]> {
  const items = await Promise.all(TARGETS.map(async spec => {
    const file = join(home, spec.rel);
    const detected = await detectAny(home, spec.detectRels);
    let installed = false;
    try {
      installed = hasKadaHooks(await readSettingsJson(file));
    } catch { /* ignore */ }
    return { target: spec.target, name: spec.name, file, detected, installed };
  }));
  return items.sort((a, b) => Number(b.installed) - Number(a.installed) || Number(b.detected) - Number(a.detected));
}

export async function installHooks(options: { target: HookTarget; home: string; dataDir: string }): Promise<HookMountStatus> {
  const spec = TARGETS.find(t => t.target === options.target);
  if (!spec) throw new Error(`不支持的 Hook 目标：${String(options.target)}`);
  const file = join(options.home, spec.rel);
  const doc = await readSettingsJson(file);
  const existingHooks = doc.hooks && typeof doc.hooks === "object" && !Array.isArray(doc.hooks)
    ? { ...(doc.hooks as Record<string, unknown>) }
    : {};

  const upsertEvent = (event: string, matcher: string | undefined, mode: "session-start" | "prompt" | "stop", timeout: number) => {
    const prev = Array.isArray(existingHooks[event]) ? (existingHooks[event] as unknown[]).filter(g => !isKadaGroup(g)) : [];
    const entry: HookGroupEntry = {
      ...(matcher ? { matcher } : {}),
      hooks: [{
        type: "command",
        command: buildHookCommand(mode, options.dataDir, options.target),
        timeout,
        statusMessage: KADA_MARKER,
      }],
    };
    existingHooks[event] = [...prev, entry];
  };

  // Gemini CLI uses BeforeAgent for prompt-time injection instead of UserPromptSubmit.
  const promptEvent = options.target === "gemini" ? "BeforeAgent" : "UserPromptSubmit";
  if (options.target === "gemini" && Array.isArray(existingHooks.UserPromptSubmit)) {
    const cleaned = (existingHooks.UserPromptSubmit as unknown[]).filter(g => !isKadaGroup(g));
    if (cleaned.length) existingHooks.UserPromptSubmit = cleaned;
    else delete existingHooks.UserPromptSubmit;
  }
  upsertEvent("SessionStart", "startup|resume", "session-start", 5);
  upsertEvent(promptEvent, undefined, "prompt", 3);
  upsertEvent("Stop", undefined, "stop", 3);

  doc.hooks = existingHooks;
  await atomicWrite(file, JSON.stringify(doc, null, 2) + "\n");
  return { target: spec.target, name: spec.name, file, detected: true, installed: true };
}

export async function uninstallHooks(options: { target: HookTarget; home: string }): Promise<HookMountStatus> {
  const spec = TARGETS.find(t => t.target === options.target);
  if (!spec) throw new Error(`不支持的 Hook 目标：${String(options.target)}`);
  const file = join(options.home, spec.rel);
  let doc: Record<string, unknown>;
  try {
    doc = await readSettingsJson(file);
  } catch {
    const detected = await detectAny(options.home, spec.detectRels);
    return { target: spec.target, name: spec.name, file, detected, installed: false };
  }

  if (doc.hooks && typeof doc.hooks === "object" && !Array.isArray(doc.hooks)) {
    const nextHooks = { ...(doc.hooks as Record<string, unknown>) };
    let changed = false;
    for (const event of ["SessionStart", "UserPromptSubmit", "BeforeAgent", "Stop"]) {
      if (!Array.isArray(nextHooks[event])) continue;
      const filtered = (nextHooks[event] as unknown[]).filter(g => !isKadaGroup(g));
      if (filtered.length !== (nextHooks[event] as unknown[]).length) {
        changed = true;
        if (filtered.length) nextHooks[event] = filtered;
        else delete nextHooks[event];
      }
    }
    if (changed) {
      if (Object.keys(nextHooks).length) doc.hooks = nextHooks;
      else delete doc.hooks;
      await atomicWrite(file, JSON.stringify(doc, null, 2) + "\n");
    }
  }

  const detected = await detectAny(options.home, spec.detectRels);
  return { target: spec.target, name: spec.name, file, detected, installed: false };
}
