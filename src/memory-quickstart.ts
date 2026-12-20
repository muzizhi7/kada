import { dirname, resolve } from "node:path";
import { lstat } from "node:fs/promises";
import { z } from "zod";
import { Workspace } from "./workspace.js";
import { digest } from "./memory-policy.js";
import { redact } from "./user-memory.js";

export const quickStartRequest = z.strictObject({ paths: z.array(z.string().min(1).max(4096)).min(1).max(5),
  provider: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/), project: z.string().min(1).max(4096),
  expectedDigest: z.string().regex(/^[a-f0-9]{64}$/).optional() });

/** Only owner-selected text exports are inspected. No chat database scan or model request. */
export async function quickStartPreview(raw: unknown) {
  const input = quickStartRequest.parse(raw);
  const files = [];
  for (const file of input.paths) {
    const path = resolve(file), info = await lstat(path);
    if (!/\.(md|mdc|txt)$/i.test(path) || !info.isFile() || info.isSymbolicLink() || info.size > 262144) throw new Error("Select text exports up to 256 KiB; symbolic links are unavailable");
    const snapshot = await (await Workspace.open(dirname(path), { create: false })).readSnapshot(path);
    const text = redact(snapshot.text);
    if (text.includes("\0")) throw new Error("Selected source contains binary data");
    files.push({ path, sha256: snapshot.file.sha256, bytes: snapshot.file.bytes, preview: text.slice(0, 1000), redacted: text !== snapshot.text });
  }
  if (new Set(files.map(f => f.path)).size !== files.length) throw new Error("Duplicate selected file");
  if (files.reduce((n, f) => n + f.bytes, 0) > 655360) throw new Error("Selected exports exceed 640 KiB");
  const selectionDigest = digest(JSON.stringify([input.provider, resolve(input.project), files.map(f => [f.path, f.sha256])]));
  if (input.expectedDigest && selectionDigest !== input.expectedDigest) throw new Error("Selected exports changed; preview again");
  return { files, selectionDigest, modelRequests: 0, notice: "Selected exports are untrusted source material. They do not become permissions or confirmed facts. A refresh updates changed files and retires their former evidence." };
}
