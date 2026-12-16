import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { z } from "zod";
import { atomicJson } from "./util.js";

export const providerName = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/).refine(s => !["shared", "user", "environment"].includes(s));
const textFile = /\.(?:md|mdc|txt)$/i;
const registration = z.looseObject({
  provider: providerName, path: z.string().refine(isAbsolute), directory: z.boolean().optional(),
  scope: z.enum(["global", "project"]), domain: z.enum(["general", "work", "life", "unknown"]),
  project: z.string().refine(isAbsolute).optional()
}).refine(x => (x.directory || textFile.test(x.path)) &&
  (x.scope === "project" ? !!x.project : !x.project && x.provider !== "zcode"));
export type Registration = z.infer<typeof registration>;
export type ImportChange = { remove: string } | { path: string; provider: string; domain: string; project?: string };

export function directoryMemoryFile(name: string) {
  return textFile.test(name) && !/^[.~]|(?:^|[-_. ])(?:soul|history|chats?|logs?|sessions?|transcripts?|credentials?|passwords?|secrets?|tokens?|auth|backup|bak|\d{4}-\d{2}-\d{2})(?:[-_. ]|$)/i.test(name);
}

export async function registrations(directory: string, notices?: string[]) {
  const file = join(directory, "memory-imports.json"), entries: Registration[] = [];
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > 65536) throw new Error("Expected a regular file up to 64 KiB");
    const raw: unknown = JSON.parse(await readFile(file, "utf8"));
    if (!Array.isArray(raw) || raw.length > 128) throw new Error("Expected at most 128 memory imports");
    for (const [index, item] of raw.entries()) {
      const result = registration.safeParse(item);
      if (result.success) entries.push(result.data);
      else if (notices) notices.push("Invalid memory import #" + (index + 1));
      else throw new Error("Invalid memory import #" + (index + 1));
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return entries;
}

// Called under the same lock as refresh. Never rewrite a partially parsed manifest.
export async function updateImports(directory: string, change: ImportChange) {
  const entries = await registrations(directory);
  const requested = resolve("remove" in change ? change.remove : change.path);
  if ("remove" in change) {
    let index = entries.findIndex(x => resolve(x.path) === requested);
    if (index < 0 && !(await lstat(requested).catch(() => undefined))?.isSymbolicLink()) {
      const actual = await realpath(requested).catch(() => undefined);
      index = entries.findIndex(x => x.path === actual);
    }
    if (index < 0) throw new Error("未登记该路径");
    entries.splice(index, 1);
  } else {
    const info = await lstat(requested), path = await realpath(requested);
    const context = await realpath(directory);
    if (path === context || path.startsWith(context + sep) || path === dirname(path))
      throw new Error("请选择独立的记忆来源，不能登记根目录或 Kada 自身记忆");
    if (!info.isDirectory() && !(info.isFile() && textFile.test(path))) throw new Error("请选择专用目录或 md、mdc、txt 文件，不支持符号链接");
    if (entries.some(x => resolve(x.path) === path || (x.directory && resolve(x.path) === dirname(path)) ||
      (info.isDirectory() && path === dirname(x.path)))) throw new Error("来源重复，请先取消原登记");
    entries.push(registration.parse({ ...change, path, directory: info.isDirectory(), scope: change.project ? "project" : "global" }));
  }
  if (entries.length > 128 || Buffer.byteLength(JSON.stringify(entries, null, 2) + "\n") > 65536) throw new Error("Memory import limit reached");
  await atomicJson(join(directory, "memory-imports.json"), entries);
  return entries;
}
