import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { LocalDiscovery } from "../src/discovery.js";

test("selected chat exports warm local search without a model and invalidate changed evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "kada-quickstart-"));
  try {
    const project = join(root, "project"); await mkdir(project);
    const path = join(root, "selected-chat.txt"); await writeFile(path, "Use Windows native packaging for this project.");
    const local = new LocalDiscovery(join(root, "state"), { home: root }), inventory = await local.load();
    const selection = { paths: [path], project, provider: "exported-chat" };
    const preview = await local.memory.quickStart(inventory, selection);
    assert.equal(preview.modelRequests, 0);
    assert.equal((await local.memory.snapshotForPreview(root)).facts.length, 0);
    await assert.rejects(local.memory.quickStart(inventory, selection, true), /digest/);
    await local.memory.quickStart(inventory, { ...selection, expectedDigest: preview.selectionDigest }, true);
    const first = await local.memory.snapshotForPreview(root), old = first.facts.find(f => f.text.includes("Windows native"))!;
    assert(old); assert.equal(old.certainty, "inferred");
    await writeFile(path, "Use owner-reviewed release criteria for this project.");
    await assert.rejects(local.memory.quickStart(inventory, { ...selection, expectedDigest: preview.selectionDigest }, true), /changed/);
    await local.memory.refresh(inventory, project);
    const updated = await local.memory.snapshotForPreview(root);
    assert.equal(updated.facts.find(f => f.id === old.id)?.state, "stale");
    assert(updated.facts.some(f => f.state === "active" && f.text.includes("owner-reviewed")));
    await local.memory.updateImports({ remove: path }); await local.memory.refresh(inventory, project);
    assert(!(await local.memory.snapshotForPreview(root)).facts.some(f => f.state === "active" && f.evidence.some(e => e.path === path)));
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10 }); }
});

test("warming an unchanged known project rule preserves its source identity", async () => {
  const root = await mkdtemp(join(tmpdir(), "kada-quickstart-known-"));
  try {
    const project = join(root, "project"); await mkdir(project);
    const path = join(project, "AGENTS.md"); await writeFile(path, "Keep a local review for this project.");
    const local = new LocalDiscovery(join(root, "state"), { home: root }), inventory = await local.load();
    const before = await local.memory.refresh(inventory, project), fact = before.facts.find(f => f.project === project)!;
    await local.memory.project(root, project, { action: "capture", enabled: true });
    const candidate = await local.memory.project(root, project, { action: "offer", boundary: "quickstart", kind: "constraint", text: fact.text, refs: [fact.id] });
    const draft = await local.memory.project(root, project, { action: "draft", items: [{ candidateId: candidate.id, title: "Local review" }] });
    await local.memory.project(root, project, { action: "publish", id: draft.id });
    const selection = { paths: [path], project, provider: "selected-export" };
    const preview = await local.memory.quickStart(inventory, selection);
    await local.memory.quickStart(inventory, { ...selection, expectedDigest: preview.selectionDigest }, true);
    const after = await local.memory.snapshotForPreview(root);
    assert(after.facts.some(f => f.id === fact.id && f.state === "active"));
    assert.equal((await local.memory.project(root, project, { action: "read", level: "evidence" })).matches.length, 1);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10 }); }
});
