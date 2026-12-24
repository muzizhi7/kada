import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { until } from "./helpers.js";

function worker(mode: string, kind: string, directory: string) {
  const child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./fixtures/continuity-crash-worker.ts", import.meta.url)), mode, kind, directory], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.on("data", data => { stdout += String(data); });
  child.stderr.on("data", data => { stderr += String(data); });
  const exit = new Promise<number | null>((resolve, reject) => { child.once("error", reject); child.once("exit", resolve); });
  return { child, exit, stdout: () => stdout, stderr: () => stderr };
}

for (const kind of ["wait", "reminder"]) test(`SIGKILL preserves one ${kind} across restart without duplicate delivery`, { timeout: 30000 }, async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "kada-continuity-crash-")));
  let active: ChildProcess | undefined;
  try {
    const first = worker("create", kind, directory); active = first.child;
    await until(async () => first.stdout(), text => text.includes('"type":"ready"'));
    const before = JSON.parse(first.stdout().trim().split("\n").at(-1)!);
    first.child.kill("SIGKILL"); await first.exit;
    const second = worker("recover", kind, directory); active = second.child;
    assert.equal(await second.exit, 0, second.stderr());
    const after = JSON.parse(second.stdout().trim().split("\n").at(-1)!);
    assert.equal(after.id, before.id); assert.equal(after.objective, before.objective);
    assert.equal(after.costLimit, before.costLimit); assert.equal(after.tokenLimit, before.tokenLimit);
    assert(after.tokens >= before.tokens);
    assert.equal(kind === "wait" ? after.waitEvents : after.reminded, 1);
    if (kind === "reminder") {
      assert.equal(after.tokens, 0); assert.equal(after.notifications, 1); assert.equal(after.repeatedNotifications, 0);
      const third = worker("recover", kind, directory); active = third.child;
      assert.equal(await third.exit, 0, third.stderr());
      const repeated = JSON.parse(third.stdout().trim().split("\n").at(-1)!);
      assert.equal(repeated.reminded, 1); assert.equal(repeated.notifications, 0);
    }
  } finally { active?.kill("SIGKILL"); await rm(directory, { recursive: true, force: true, maxRetries: 10 }); }
});
