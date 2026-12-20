import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportProject, importProject } from "../src/memory-portable.js";
import { knowledgeState } from "../src/project-knowledge.js";
import type { UserMemory } from "../src/user-memory.js";

test("portable export retains only cited excerpts from shared global sources", async () => {
  const root = await mkdtemp(join(tmpdir(), "kada-portable-boundary-"));
  try {
    const project = join(root, "project"), sourceId = "a".repeat(16), sha256 = "b".repeat(64);
    const quote = "Project Alpha uses local reports.", at = Date.now();
    const value: UserMemory = { schema: 2, home: root, updatedAt: at, notices: [],
      knowledge: knowledgeState.parse({ schema: 1, projects: [{ project, enabled: false, revision: 0, candidates: [], drafts: [], versions: [], suppressed: [] }] }),
      sources: [{ id: sourceId, path: join(root, "USER.md"), kind: "guidance", scope: "global", sha256, text: quote + "\nPrivate life marker OTHER_PROJECT_CONTENT", observedAt: at }],
      facts: [{ id: "c".repeat(24), text: quote, scope: "project", project, domain: "work", category: "work", certainty: "stated", origin: "organized", state: "active",
        evidence: [{ sourceId, path: join(root, "USER.md"), sha256, quote, observedAt: at }], updatedAt: at }] };
    const packet = await exportProject(value, project, root);
    assert.equal(JSON.stringify(packet).includes("OTHER_PROJECT_CONTENT"), false);
    assert.equal(packet.sources[0]?.text, quote);
    assert.equal(packet.sources[0]?.sha256, sha256, "hash identifies original source provenance");
    const target: UserMemory = { schema: 1, home: root, updatedAt: at, notices: [], facts: [], sources: [] };
    await importProject(target, join(root, "target"), packet, root);
    assert.equal(target.facts[0]?.evidence[0]?.quote, quote);
    assert.equal(target.sources[0]?.text, quote);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10 }); }
});
