import { execFile } from "node:child_process";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { LocalInventory } from "./discovery.js";
import { directoryMemoryFile, registrations } from "./memory-imports.js";

export type MemoryDomain = "general" | "work" | "life" | "unknown";
/** Third-party labels are validated by providerName at registration/import time. */
export type MemoryProvider = string;
export type SourceSpec = { path: string; kind: "guidance" | "memory"; scope: "global" | "project"; provider: MemoryProvider; domain?: MemoryDomain; project?: string; explicit?: boolean; alwaysOn?: boolean };

const inside = (root: string, path: string) => { const rel = relative(root, path); return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep); };
export const claudeProject = (workspace: string) => `claude:${workspace.replace(/[^a-zA-Z0-9]/g, "-")}`;

const git = promisify(execFile);

/** A .git placeholder must never widen a workspace grant to its siblings. */
async function isWorktreeRoot(dir: string): Promise<boolean> {
  // Ignore the calling client's GIT_DIR, GIT_WORK_TREE and config overrides.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  try {
    const { stdout } = await git("git", ["rev-parse", "--show-toplevel"], {
      cwd: dir, env, timeout: 1500, windowsHide: true, maxBuffer: 32_768,
    });
    return await realpath(stdout.replace(/\r?\n$/, "")) === dir;
  } catch {
    return false;
  }
}

/** The nearest repository root is a stable identity for both project instructions and recall. */
export async function memoryProject(workspace?: string): Promise<string | undefined> {
  if (!workspace) return;
  const actual = await realpath(workspace).catch(() => undefined);
  if (!actual || !(await stat(actual).catch(() => undefined))?.isDirectory()) return;
  let dir = actual;
  while (true) {
    const marker = await lstat(join(dir, ".git")).catch(e => e.code === "ENOENT" ? undefined : null);
    if (marker !== undefined) {
      // Stop at a broken nested repository too. Falling through to an outer
      // repository would merge data from a workspace whose identity is unknown.
      if (dir === actual || !marker || (!marker.isDirectory() && !marker.isFile())) return actual;
      return await isWorktreeRoot(dir) ? dir : actual;
    }
    const parent = dirname(dir); if (parent === dir) return actual;
    dir = parent;
  }
}

/** Only known text memory locations and explicitly registered text exports, never chat/log databases. */
export async function memorySources(inventory: LocalInventory, directory: string, workspace?: string): Promise<{ specs: SourceSpec[]; project?: string; notices: string[] }> {
  const home = inventory.home, project = await memoryProject(workspace), specs = new Map<string, SourceSpec>(), notices: string[] = [];
  const add = (path: string, provider: MemoryProvider, kind: SourceSpec["kind"], scope: SourceSpec["scope"] = "global", extra: Partial<SourceSpec> = {}) => {
    specs.set(resolve(path), { path: resolve(path), provider, kind, scope, ...extra });
  };
  const addFiles = async (folder: string, provider: MemoryProvider, kind: SourceSpec["kind"], scope: SourceSpec["scope"], extra: Partial<SourceSpec>, extensions: RegExp) => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => {
      if (extra.explicit) notices.push("Unreadable registered memory directory: " + folder);
      return [];
    });
    const files = entries.filter(e => e.isFile() && extensions.test(e.name) && (!extra.explicit || directoryMemoryFile(e.name))).sort((a, b) => a.name.localeCompare(b.name));
    if (files.length > 128) notices.push(`Memory directory partially scanned (128 files): ${folder}`);
    for (const entry of files.slice(0, 128)) add(join(folder, entry.name), provider, kind, scope, extra);
  };
  for (const name of ["AGENTS.md", "CLAUDE.md", "GEMINI.md", "USER.md"]) add(join(home, name), "shared", "guidance");
  for (const name of ["MEMORY.md", "memory.md"]) add(join(home, name), "shared", "memory");
  for (const a of inventory.agents) {
    const provider: MemoryProvider = ["pi", "codex", "claude", "cursor", "gemini", "copilot", "opencode"].includes(a.id) ? a.id : "other";
    for (const name of ["AGENTS.md", "CLAUDE.md", "GEMINI.md", "USER.md"]) add(join(a.root, name), provider, "guidance");
    for (const name of ["MEMORY.md", "memory.md"]) add(join(a.root, name), provider, "memory");
  }
  for (const g of inventory.guidance) add(g.path, ["pi", "codex", "claude", "cursor", "gemini", "copilot", "opencode"].includes(g.owner) ? g.owner : "other", "guidance");
  add(join(home, ".copilot/copilot-instructions.md"), "copilot", "guidance");
  add(join(home, ".gemini/GEMINI.md"), "gemini", "guidance");
  add(join(home, ".gemini/AGENTS.md"), "gemini", "guidance");
  for (const name of ["AGENTS.md", "GEMINI.md"]) add(join(home, ".gemini/config", name), "antigravity", "guidance");
  await addFiles(join(home, ".gemini/config/rules"), "antigravity", "guidance", "global", { alwaysOn: true }, /\.md$/i);
  add(join(home, ".zcode/AGENTS.md"), "zcode", "guidance");
  add(join(home, ".kimi-code/AGENTS.md"), "kimi-code", "guidance");
  add(join(home, ".agents/AGENTS.md"), "shared", "guidance");
  for (const name of ["USER.md", "MEMORY.md"]) add(join(home, ".hermes/memories", name), "hermes", "memory");
  for (const name of ["USER.md", "memory/MEMORY.md"]) add(join(home, ".nanobot/workspace", name), "nanobot", "memory");

  // WorkBuddy AI desktop keeps separate account files. Never combine profiles.
  const buddy = join(home, ".workbuddy-ai");
  const ids = new Set<string>();
  const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
  for (const [folder, pattern] of [[buddy, new RegExp("^user-(" + uuid + ")-personal$", "i")],
    [join(buddy, "memory"), new RegExp("^(" + uuid + ")_memory[.]md$", "i")]] as const) {
    for (const name of await readdir(folder).catch(() => [])) {
      const id = pattern.exec(name)?.[1]; if (id) ids.add(id);
    }
  }
  if (ids.size > 1) notices.push("Multiple WorkBuddy AI accounts found. Register only your own memory files.");
  else for (const id of ids) {
    const profile = join(buddy, "user-" + id + "-personal/USER.md"), memory = join(buddy, "memory", id + "_memory.md");
    if ((await stat(profile).catch(() => undefined))?.isFile() && (await stat(memory).catch(() => undefined))?.isFile()) {
      add(profile, "workbuddy", "memory");
      add(memory, "workbuddy", "memory");
    } else notices.push("Incomplete WorkBuddy AI account pair. Register your memory file explicitly.");
  }
  add(join(home, ".config/opencode/AGENTS.md"), "opencode", "guidance");
  add(join(home, ".pi/agent/AGENTS.md"), "pi", "guidance");
  // Prefer Codex's active global override, rather than merging a disabled base instruction.
  const override = join(home, ".codex/AGENTS.override.md");
  if ((await stat(override).catch(() => undefined))?.isFile()) { specs.delete(join(home, ".codex/AGENTS.md")); add(override, "codex", "guidance"); }
  for (const name of ["MEMORY.md", "memory_summary.md", "raw_memories.md"]) add(join(home, ".codex/memories", name), "codex", "memory");
  add(join(home, ".codebuddy/CODEBUDDY.md"), "codebuddy", "guidance");
  await addFiles(join(home, ".codebuddy/rules"), "codebuddy", "guidance", "global", {}, /\.md$/i);
  // CodeBuddy documents this as the cross-project Auto Memory directory. The
  // sibling project-id directories have no documented path-to-project mapping;
  // do not guess and accidentally recall another project's memory.
  await addFiles(join(home, ".codebuddy/memories/global"), "codebuddy", "memory", "global", {}, /\.md$/i);
  const codebuddyProjects = (await readdir(join(home, ".codebuddy/memories"), { withFileTypes: true }).catch(() => []))
    .filter(e => e.isDirectory() && e.name !== "global");
  if (codebuddyProjects.length) notices.push("CodeBuddy project Auto Memory requires explicit registration with its project path.");
  for (const name of ["USER.md", "MEMORY.md", "memory.md"]) add(join(home, ".openclaw/workspace", name), "openclaw", name === "USER.md" ? "guidance" : "memory");
  const claude = join(home, ".claude/projects");
  const projects = (await readdir(claude, { withFileTypes: true }).catch(() => [])).filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
  if (projects.length > 256) notices.push("Claude project memory scan was partial (256 directories).");
  for (const entry of projects.slice(0, 256)) await addFiles(join(claude, entry.name, "memory"), "claude", "memory", "project", { project: `claude:${entry.name}` }, /\.md$/i);
  if (project) {
    // Read only the active workspace and its repository root, not unrelated local projects.
    const actual = await realpath(workspace!).catch(() => project);
    const dirs: string[] = []; let dir = actual;
    while (inside(project, dir)) { dirs.push(dir); if (dir === project) break; dir = dirname(dir); }
    for (const root of dirs.reverse()) {
      const codexFile = (await stat(join(root, "AGENTS.override.md")).catch(() => undefined))?.isFile() ? "AGENTS.override.md" : "AGENTS.md";
      for (const [file, provider] of [[codexFile, "codex"], ["GEMINI.md", "gemini"], [".github/copilot-instructions.md", "copilot"], [".pi/AGENTS.md", "pi"], ["CLAUDE.md", "claude"], ["CLAUDE.local.md", "claude"], [".claude/CLAUDE.md", "claude"], ["CODEBUDDY.md", "codebuddy"], ["CODEBUDDY.local.md", "codebuddy"], [".codebuddy/CODEBUDDY.md", "codebuddy"], [".cursorrules", "cursor"]] as const)
        add(join(root, file), provider, "guidance", "project", { project });
      for (const file of ["AGENTS.md", "GEMINI.md"]) add(join(root, ".agents", file), "antigravity", "guidance", "project", { project });
      for (const dir of [".agents/rules", ".agent/rules"])
        await addFiles(join(root, dir), "antigravity", "guidance", "project", { project, alwaysOn: true }, /\.md$/i);
      await addFiles(join(root, ".cursor/rules"), "cursor", "guidance", "project", { project }, /\.(?:md|mdc)$/i);
      await addFiles(join(root, ".codebuddy/rules"), "codebuddy", "guidance", "project", { project }, /\.md$/i);
      await addFiles(join(root, ".claude/rules"), "claude", "guidance", "project", { project }, /\.md$/i);
    }
  }
  // Registration is a user-maintained file: no guessed vendor-internal databases or exports.
  try {
    for (const [index, item] of (await registrations(directory, notices)).entries()) {
      const target = await memoryProject(item.project);
      if (item.scope === "project" && !target) { notices.push("Unavailable project for memory import #" + (index + 1)); continue; }
      if (item.path === home || item.path === dirname(item.path) || inside(directory, item.path)) {
        notices.push("Skipped unsafe memory import #" + (index + 1)); continue;
      }
      const extra = { domain: item.domain, project: target, explicit: true };
      if (item.directory) {
        if (await realpath(item.path).catch(() => undefined) !== item.path) {
          notices.push("Unavailable or redirected memory directory #" + (index + 1)); continue;
        }
        await addFiles(item.path, item.provider, "memory", item.scope, extra, /\.(?:md|mdc|txt)$/i);
      } else add(item.path, item.provider, "memory", item.scope, extra);
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") notices.push(`Cannot read memory-imports.json: ${error instanceof Error ? error.message : String(error)}`); }
  return { specs: [...specs.values()], project, notices };
}

export function allowedMemoryPath(spec: SourceSpec, actual: string, home: string, project?: string): boolean {
  if (spec.explicit || spec.provider === "workbuddy") return spec.path === actual;
  if (spec.scope === "project" && !spec.project?.startsWith("claude:")) return !!project && inside(project, actual);
  return inside(home, actual);
}
