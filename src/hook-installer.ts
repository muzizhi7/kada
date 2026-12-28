import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isObject, readExternal, settingsJson, writeExternal } from "./external-config.js";
import { errorText } from "./util.js";
import { assertPersistentInstall } from "./install-path.js";

export type HookTarget = "claude" | "codex" | "qwen" | "qoder" | "gemini";

export const HOOK_TARGETS: readonly HookTarget[] = ["claude", "codex", "qwen", "qoder", "gemini"];

export type HookMountStatus = {
  target: HookTarget;
  name: string;
  file: string;
  detected: boolean;
  installed: boolean;
  warning?: string;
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

const events = ["SessionStart", "UserPromptSubmit", "BeforeAgent", "Stop"];

// Legacy installations already include both the exact marker and this command
// shape. Neither a basename nor a human-readable status by itself proves ownership.
function owned(entry: unknown, dataDir?: string): boolean {
  if (!isObject(entry) || entry.type !== "command" || entry.statusMessage !== KADA_MARKER || typeof entry.command !== "string") return false;
  const match = /^"(?:[^"\\]|\\.)+" (?:--import "(?:[^"\\]|\\.)+" )?("(?:[^"\\]|\\.)+") (?:session-start|prompt|stop) ("(?:[^"\\]|\\.)+")(?: (?:gemini|codex|claude|qwen|qoder))?$/.exec(entry.command);
  if (!match) return false;
  try {
    return /[/\\](?:dist[/\\]memory-hook\.js|src[/\\]memory-hook\.ts)$/.test(JSON.parse(match[1]!))
      && (!dataDir || resolve(JSON.parse(match[2]!)) === resolve(dataDir));
  } catch { return false; }
}

function removeOwned(doc: Record<string, unknown>, dataDir?: string) {
  if (doc.hooks === undefined) return false;
  if (!isObject(doc.hooks)) throw new Error("hooks 字段不是对象，已保留原配置");
  let changed = false;
  for (const event of events) {
    const groups = doc.hooks[event];
    if (groups === undefined) continue;
    if (!Array.isArray(groups)) throw new Error(event + " 不是 Hook 数组，已保留原配置");
    const next: unknown[] = [];
    for (const group of groups) {
      if (!isObject(group) || !Array.isArray(group.hooks)) throw new Error(event + " 分组格式异常，已保留原配置");
      const keep = group.hooks.filter(h => !owned(h, dataDir));
      if (keep.length === group.hooks.length) next.push(group);
      else {
        changed = true;
        if (keep.length || Object.keys(group).some(key => key !== "matcher" && key !== "hooks")) {
          next.push({ ...group, hooks: keep });
        }
      }
    }
    if (next.length || !groups.length) doc.hooks[event] = next;
    else delete doc.hooks[event];
  }
  if (changed && !Object.keys(doc.hooks).length) delete doc.hooks;
  return changed;
}

function buildHookCommand(mode: "session-start" | "prompt" | "stop", dataDir: string, target: HookTarget): string {
  const source = import.meta.url.endsWith(".ts");
  const entry = fileURLToPath(new URL(source ? "./memory-hook.ts" : "./memory-hook.js", import.meta.url));
  const node = JSON.stringify(process.execPath);
  const script = JSON.stringify(entry);
  const data = JSON.stringify(resolve(dataDir));
  const agentArg = " " + target;
  if (source) {
    const tsx = JSON.stringify(import.meta.resolve("tsx"));
    return `${node} --import ${tsx} ${script} ${mode} ${data}${agentArg}`;
  }
  return `${node} ${script} ${mode} ${data}${agentArg}`;
}

export async function inspectHooks(home: string, dataDir?: string): Promise<HookMountStatus[]> {
  const items = await Promise.all(TARGETS.map(async spec => {
    const file = join(home, spec.rel);
    const detected = await detectAny(home, spec.detectRels);
    const common = { target: spec.target, name: spec.name, file, detected };
    try {
      return { ...common, installed: removeOwned(settingsJson(await readExternal(file)), dataDir) };
    } catch (error) {
      return { ...common, installed: false, warning: errorText(error) };
    }
  }));
  return items.sort((a, b) => Number(b.installed) - Number(a.installed) || Number(b.detected) - Number(a.detected));
}

export async function installHooks(options: { target: HookTarget; home: string; dataDir: string }): Promise<HookMountStatus> {
  const spec = TARGETS.find(t => t.target === options.target);
  if (!spec) throw new Error(`不支持的 Hook 目标：${String(options.target)}`);
  const file = join(options.home, spec.rel);
  assertPersistentInstall();
  const raw = await readExternal(file);
  const doc = settingsJson(raw);
  const before = JSON.stringify(doc);
  removeOwned(doc, options.dataDir);
  const existingHooks = (doc.hooks ?? {}) as Record<string, unknown[]>;

  const upsertEvent = (event: string, matcher: string | undefined, mode: "session-start" | "prompt" | "stop", timeout: number) => {
    const prev = existingHooks[event] ?? [];
    const entry = {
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
  upsertEvent("SessionStart", "startup|resume", "session-start", 5);
  upsertEvent(promptEvent, undefined, "prompt", 3);
  upsertEvent("Stop", undefined, "stop", 3);

  doc.hooks = existingHooks;
  if (before !== JSON.stringify(doc)) await writeExternal(options.home, file, raw, JSON.stringify(doc, null, 2) + "\n");
  return { target: spec.target, name: spec.name, file, detected: true, installed: true };
}

export async function uninstallHooks(options: { target: HookTarget; home: string; dataDir?: string }): Promise<HookMountStatus> {
  const spec = TARGETS.find(t => t.target === options.target);
  if (!spec) throw new Error(`不支持的 Hook 目标：${String(options.target)}`);
  const file = join(options.home, spec.rel);
  const raw = await readExternal(file);
  const doc = settingsJson(raw);
  if (removeOwned(doc, options.dataDir)) {
    await writeExternal(options.home, file, raw, JSON.stringify(doc, null, 2) + "\n");
  }
  const detected = await detectAny(options.home, spec.detectRels);
  return { target: spec.target, name: spec.name, file, detected, installed: false };
}
