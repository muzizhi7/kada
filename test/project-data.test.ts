import assert from "node:assert/strict";
import { test } from "node:test";
import { projectIndex } from "../ui/src/project-data.js";
import type { HotCapsule, MemoryAtom, RepoAnatomy } from "../ui/src/api.js";

const repo = (path: string) => ({ project: "Ada", path } as RepoAnatomy);
const note = (projectPath?: string) => ({
  project: "Ada", projectPath, state: "active", kind: "architecture", title: "架构",
} as MemoryAtom);

test("project counts include repositories beyond recent progress, without double-counting paths", () => {
  const repos = Array.from({ length: 9 }, (_, i) => repo("/repo" + i + "/Ada"));
  const capsules = repos.slice(0, 6).map((r, i) => ({
    id: String(i), project: "Ada", projectPath: r.path + "/", updatedAt: i,
  } as HotCapsule));
  const projects = projectIndex({ repos, capsules, atoms: [note("/repo0/Ada"), note("/repo8/Ada")] });
  assert.equal(projects.length, 9);
  assert.equal(projects[0]?.capsule?.id, "5");
  assert.equal(projects.find(p => p.capsule?.id === "0")?.atoms.length, 1);
  assert.equal(projects.find(p => p.anatomy?.path === "/repo8/Ada")?.atoms.length, 1);
  assert.equal(projects.filter(p => p.capsule && p.anatomy).length, 6);
});

test("keep legacy notes and same-named checkouts apart, ignoring old and global knowledge", () => {
  const projects = projectIndex({
    repos: [repo("C:\\Work\\Ada"), repo("D:\\Archive\\Ada")],
    atoms: [note("c:/work/ADA/"), note(), { ...note(), project: "global" }, { ...note("D:\\Archive\\Ada"), state: "superseded" }],
  });
  assert.deepEqual(projects.map(p => [p.id, p.atoms.length]).sort(), [
    ["label:ada", 1], ["path:c:/work/ada", 1], ["path:d:/archive/ada", 0],
  ]);
  assert.equal(projectIndex({}).length, 0);
});
