import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { gitKnowledgeEvidence } from "../src/knowledge-git.js";

test("selected Git history is bounded and tied to current file snapshots", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kada-git-")), run = promisify(execFile);
  try {
    await run("git", ["init", directory]);
    await writeFile(join(directory, "decision.md"), "Keep the local SQLite storage.");
    await run("git", ["-C", directory, "add", "decision.md"]);
    await run("git", ["-C", directory, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "Preserve local recovery"]);
    const evidence = await gitKnowledgeEvidence(directory, { paths: ["decision.md"], limit: 1 });
    assert.equal(evidence.commits.length, 1); assert.equal(evidence.commits[0]?.id, evidence.head);
    assert.equal(evidence.files.length, 1); assert.match(evidence.files[0]!.sha256, /^[a-f0-9]{64}$/);
    await assert.rejects(gitKnowledgeEvidence(directory, { paths: ["../outside.md"] }));
    await assert.rejects(gitKnowledgeEvidence(directory, { paths: ["--all"] }));
    await writeFile(join(directory, "large-a.txt"), Buffer.alloc(5 * 1024 * 1024, 65));
    await writeFile(join(directory, "large-b.txt"), Buffer.alloc(5 * 1024 * 1024, 66));
    await assert.rejects(gitKnowledgeEvidence(directory, { paths: ["large-a.txt", "large-b.txt"] }), /limit/i);
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 10 }); }
});
