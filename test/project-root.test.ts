import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { memoryProject } from "../src/memory-sources.js";

test("workspace grants stop at invalid Git markers and follow real linked worktrees", async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "kada-scope-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const repo = join(base, "repo"), nested = join(repo, "folder"), linked = join(base, "work tree");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  await mkdir(nested, { recursive: true });
  git("init", "-q");
  git("-c", "user.name=Kada", "-c", "user.email=test@example.org", "commit", "--allow-empty", "-m", "initial");
  assert.equal(await memoryProject(nested), repo);
  git("worktree", "add", "--detach", linked, "HEAD");
  await mkdir(join(linked, "src"));
  assert.equal(await memoryProject(join(linked, "src")), linked);
  const a = join(nested, "a"), b = join(nested, "b"), marker = join(nested, ".git");
  await Promise.all([a, b, marker].map(p => mkdir(p)));
  assert.equal(await memoryProject(a), a);
  assert.equal(await memoryProject(b), b);
  await rm(marker, { recursive: true });
  await writeFile(marker, "gitdir: missing\n");
  assert.equal(await memoryProject(a), a);
});
