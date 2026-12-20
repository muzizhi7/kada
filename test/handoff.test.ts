import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as memory from "../src/memory-cli.js";
import { Workspace } from "../src/workspace.js";
import { handoffPacket, inspectHandoff } from "../src/handoff.js";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "kada-handoff-")));
  const a = join(root, "A"), b = join(root, "B");
  await mkdir(a); await mkdir(b);
  await writeFile(join(a, "result.txt"), "checked result");
  const workspace = await Workspace.open(a), output = await workspace.inspect("result.txt");
  const task = { id: "00000000-0000-0000-0000-000000000001", workspace: a, objective: "核查发布文件", status: "completed",
    messages: [{ text: "FULL_CONVERSATION_SHOULD_NOT_TRANSFER" }],
    goal: { revision: 1, confirmation: { revision: 1, digest: "a".repeat(64) },
      brief: { outcome: "核查发布文件", criteria: [{ text: "结果通过检查", method: "check" }], scope: ["项目内文件"] },
      plan: [], candidate: { summary: "已生成 result.txt", artifacts: [output.path] },
      proofs: { proof1: { id: "proof1", command: "node check.js", passed: true, exitCode: 0, inputs: [], outputs: [output] } } } };
  const build = async (value = task) => {
    assert.equal(typeof (memory as any).handoffPacket, "function", "structured handoff builder must exist");
    return (memory as any).handoffPacket(value);
  };
  const inspect = async (packet: unknown, path = a, limits?: unknown) => {
    assert.equal(typeof (memory as any).inspectHandoff, "function", "handoff inspection must exist");
    return (memory as any).inspectHandoff(packet, path, limits);
  };
  return { root, a, b, task, workspace, build, inspect, async close() { await rm(root, { recursive: true, force: true }); } };
}

test("structured handoff preserves historical evidence without transferring conversations or absolute paths", async () => {
  const f = await fixture();
  try {
    const packet = await f.build();
    assert.equal(packet.schema, 1);
    assert.equal(packet.artifacts[0].path, "result.txt");
    assert.equal(packet.proofs[0].id, "proof1");
    assert(!JSON.stringify(packet).includes(f.root));
    assert(!JSON.stringify(packet).includes("FULL_CONVERSATION"));
    const result = await f.inspect(packet);
    assert(result.files.every((r: any) => r.status === "matching"));
    assert.equal(result.executionVerified, false);
  } finally { await f.close(); }
});

test("changed and missing artifacts invalidate historical file comparisons", async () => {
  const f = await fixture();
  try {
    const packet = await f.build();
    await writeFile(join(f.a, "result.txt"), "changed result");
    const changed = await f.inspect(packet);
    assert(changed.files.some((r: any) => r.status === "changed"));
    await rm(join(f.a, "result.txt"));
    assert((await f.inspect(packet)).files.some((r: any) => r.status === "missing"));
  } finally { await f.close(); }
});

test("handoff rejects tampered packets, foreign projects and redirected paths", async () => {
  const f = await fixture();
  try {
    const packet = await f.build();
    await assert.rejects(f.inspect({ ...packet, objective: "tampered" }), /invalid|损坏|变化/i);
    await assert.rejects(f.inspect(packet, f.b), /project|项目/i);
    await rm(join(f.a, "result.txt"));
    await writeFile(join(f.b, "outside.txt"), "outside");
    await symlink(join(f.b, "outside.txt"), join(f.a, "result.txt"));
    const report = await f.inspect(packet);
    assert(report.files.every((r: any) => r.status === "unverified"));
  } finally { await f.close(); }
});

test("handoff omits credential-bearing commands and refuses artifacts outside the project", async () => {
  const f = await fixture();
  try {
    f.task.goal.proofs.proof1.command = "password=" + "fixture-sensitive-value";
    const packet = await f.build();
    assert(!JSON.stringify(packet).includes("fixture-sensitive-value"));
    assert.equal(packet.proofs[0].commandShared, false);
    await writeFile(join(f.b, "outside.txt"), "outside");
    f.task.goal.candidate.artifacts = [join(f.b, "outside.txt")];
    await assert.rejects(f.build(), /outside|范围|项目/i);
  } finally { await f.close(); }
});

test("bounded inspection stops the actual directory scan and leaves old Workspace calls unchanged", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.a, "second.txt"), "second");
    const old = await f.workspace.inspectPath(".");
    assert.equal(old.kind, "directory");
    await assert.rejects((f.workspace.inspectPath as any)(".", undefined,
      { remainingFiles: 1, remainingBytes: 1024, remainingNodes: 64, deadlineAt: Date.now() + 5000 }), /limit|上限/i);
    await assert.rejects((f.workspace.inspectPath as any)("result.txt", undefined,
      { remainingFiles: 10, remainingBytes: 1024, remainingNodes: 64, deadlineAt: 0 }), /limit|上限/i);
    assert.equal((await f.workspace.inspectPath(".")).sha256, old.sha256);
  } finally { await f.close(); }
});

test("commands with absolute project paths are omitted so displayed text preserves exact execution semantics", async () => {
  const f = await fixture();
  try {
    f.task.goal.proofs.proof1.command = 'node "' + join(f.a, "check.js") + '"';
    const packet = await f.build();
    assert.equal(packet.proofs[0].commandShared, false);
    assert.equal(packet.proofs[0].command, undefined);
  } finally { await f.close(); }
});

test("handoff free text does not disclose unrelated absolute home paths", async () => {
  const f = await fixture();
  try {
    f.task.objective = "参考 C:\\Users\\PRIVATE_OWNER\\secret\\note.md、/home/private-owner/notes.txt 和 /exports/PRIVATE_OWNER/notes.txt";
    f.task.goal.brief.outcome = f.task.objective;
    f.task.goal.candidate.summary = f.task.objective;
    f.task.goal.proofs.proof1.command = "node /home/private-owner/check.mjs";
    const packet = await f.build();
    assert(!JSON.stringify(packet).includes("PRIVATE_OWNER"));
    assert(!JSON.stringify(packet).includes("private-owner"));
    assert.equal(packet.proofs[0].commandShared, false);
  } finally { await f.close(); }
});

test("handoff knowledge references require current scoped evidence and expose later changes", async () => {
  const f = await fixture();
  try {
    const knowledge = { version: "a".repeat(24), entries: [{ id: "b".repeat(24), revision: "c".repeat(64) }] };
    const packet = await handoffPacket(f.task as any, knowledge);
    assert.deepEqual(packet.knowledge, knowledge);
    assert.equal((await inspectHandoff(packet, f.a)).knowledge?.entries[0]?.status, "unverified");
    const current = { enabled: true, revision: 1, current: knowledge.version,
      matches: [{ ...knowledge.entries[0]!, title: "Rule", kind: "decision", condition: "", certainty: "stated" }] };
    const checked = await inspectHandoff(packet, f.a, {}, current);
    assert.equal(checked.knowledge?.versionMatching, true);
    assert.equal(checked.knowledge?.entries[0]?.status, "matching");
    assert.equal(checked.executionVerified, false);
    assert.equal((await inspectHandoff(packet, f.a, {}, { ...current, matches: [] })).knowledge?.entries[0]?.status, "unavailable");
    assert.equal((await inspectHandoff(packet, f.a, {}, { ...current, current: "d".repeat(24), matches: [{ ...current.matches[0]!, revision: "e".repeat(64) }] })).knowledge?.entries[0]?.status, "changed");
  } finally { await f.close(); }
});
