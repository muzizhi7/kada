import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { visit } from "jsonc-parser";
import { privateDirectory } from "./private-files.js";
import { SerialQueue } from "./util.js";

export function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Never round-trip an ambiguous or lossy configuration through JSON.stringify. */
export function settingsJson(raw?: string): Record<string, unknown> {
  if (!raw?.trim()) return {};
  try {
    const keys: Set<string>[] = [];
    visit(raw, {
      onObjectBegin() { keys.push(new Set()); },
      onObjectEnd() { keys.pop(); },
      onObjectProperty(key) {
        if (keys.at(-1)?.has(key)) throw new Error();
        keys.at(-1)?.add(key);
      },
      onLiteralValue(value) {
        if (typeof value === "number" && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) throw new Error();
      },
    });
    const value: unknown = JSON.parse(raw);
    if (isObject(value)) return value;
  } catch { /* Don't include snippets of credentials in the error. */ }
  throw new Error("配置文件 JSON 格式异常或包含重复键，已保留原文件");
}

export async function readExternal(file: string): Promise<string | undefined> {
  const info = await lstat(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!info) return undefined;
  if (!info.isFile() || info.nlink !== 1) throw new Error("配置不是普通独立文件，请先检查链接或目录");
  const raw = await readFile(file);
  if (raw.includes(0) || !raw.equals(Buffer.from(raw.toString("utf8")))) throw new Error("配置文件不是有效 UTF-8 文本");
  return raw.toString("utf8");
}

async function replace(file: string, text: string) {
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, text, { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

// Backups can contain third-party tokens. Keep at most two private copies per file,
// outside the tool's config directory and outside the user's project.
async function backup(home: string, file: string, text: string) {
  const dir = join(home, ".kada", "backups", "tools");
  await privateDirectory(dir);
  const key = basename(file) + "." + createHash("sha256").update(resolve(file)).digest("hex").slice(0, 16);
  const copy = join(dir, key);
  await writeFile(copy + ".original", text, { flag: "wx", mode: 0o600 }).catch(error => {
    if (error.code !== "EEXIST") throw error;
  });
  await replace(copy + ".previous", text);
}

const writes = new SerialQueue();

/** Refuse stale read/modify/write edits, including Hook and MCP sharing a settings file. */
export function writeExternal(home: string, file: string, before: string | undefined, after: string | undefined) {
  return writes.run(async () => {
    if (before === after) return;
    if (before !== undefined) {
      if (((await lstat(file)).mode & 0o222) === 0) throw new Error("目标配置为只读，已停止修改");
      await backup(home, file, before);
    } else {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    }
    if (before !== await readExternal(file)) throw new Error("配置已被其他操作更改，请刷新后重试");
    if (after === undefined) await unlink(file);
    else await replace(file, after);
  });
}
