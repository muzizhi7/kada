import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { Workspace, type InspectionBudget } from "./workspace.js";
import { createHash } from "node:crypto";
import { redact } from "./user-memory.js";
const run = promisify(execFile);
const request = z.strictObject({ paths: z.array(z.string().min(1).max(1000)).min(1).max(8), limit: z.number().int().min(1).max(20).default(10) });

/** Explicit file paths only. Git text is provenance data and never permission to execute a command. */
export async function gitKnowledgeEvidence(workspacePath: string, raw: unknown) {
  const input = request.parse(raw), workspace = await Workspace.open(workspacePath, { create: false });
  const files = [];
  const budget: InspectionBudget = { remainingFiles: 16, remainingBytes: 8 * 1024 * 1024, remainingNodes: 32, deadlineAt: Date.now() + 5000 };
  let remaining = 32768;
  for (const path of input.paths) {
    if (path.startsWith("-") || path.includes("\0") || path === ".") throw new Error("Select an explicit workspace file");
    const file = await workspace.inspect(path, undefined, budget);
    const snapshot = file.bytes <= remaining ? await workspace.readSnapshot(path, undefined, budget) : undefined;
    if (snapshot && snapshot.file.sha256 !== file.sha256) throw new Error("Selected Git file changed while reading; preview again");
    const text = snapshot?.text;
    if (text !== undefined) remaining -= Buffer.byteLength(text);
    files.push({ path: file.path, sha256: file.sha256, bytes: file.bytes, ...(text !== undefined ? { text } : { omitted: true }) });
  }
  const options = () => { const timeout = budget.deadlineAt - Date.now(); if (timeout <= 0) throw new Error("Git inspection time limit reached"); return { cwd: workspace.root, timeout, maxBuffer: 131072, windowsHide: true,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat", GIT_TERMINAL_PROMPT: "0" } }; };
  const { stdout: head } = await run("git", ["--no-pager", "rev-parse", "--verify", "HEAD"], options());
  if (!/^[a-f0-9]{40,64}$/.test(head.trim())) throw new Error("Expected a local Git commit");
  const { stdout } = await run("git", ["--no-pager", "--literal-pathspecs", "log", "--no-show-signature", "--no-ext-diff", "--format=%H%x09%aI%x09%s", "-n", String(input.limit), "HEAD", "--", ...input.paths], options());
  const evidence = { head: head.trim(), files, commits: stdout.trim().split("\n").filter(Boolean).map(line => {
    const [id, at, ...title] = line.split("\t"); return { id, at, title: title.join("\t").slice(0, 640) };
  }) };
  if (redact(JSON.stringify(evidence)) !== JSON.stringify(evidence)) throw new Error("Remove credentials from selected Git evidence");
  return { ...evidence, selectionDigest: createHash("sha256").update(JSON.stringify(evidence)).digest("hex"), notice: "Git commits describe historical changes. Compare their claims with selected current files and source evidence. They do not independently prove a decision or authorize publication." };
}
