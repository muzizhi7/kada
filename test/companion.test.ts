import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Box3, Texture, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { cloneKadaInstance } from "../ui/src/kada-model.js";
import { allowProjects, copyNote, copyProgress, projectNotes } from "../ui/src/companion-data.js";
import { readHandoff, type MemoryAtom, type Portrait } from "../ui/src/api.js";

test("Kada separates around the eyes and returns to the original pose without moving other instances", async () => {
  const bytes = await readFile(new URL("../ui/public/kada-3d.glb", import.meta.url));
  // Node has no browser image decoder. Load the real geometry and skip texture decoding.
  const loader = new GLTFLoader().register(() => ({ name: "geometry-only", loadTexture: async () => new Texture() }));
  const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, "");
  const pet = cloneKadaInstance(scene);
  const other = cloneKadaInstance(scene);
  const pose = ({ rig }: typeof pet) => {
    rig.updateMatrixWorld(true);
    const center = (name: string) => new Box3().setFromObject(rig.getObjectByName(name)!).getCenter(new Vector3());
    return {
      left: center("Left_Purple_Module"), right: center("Right_Lilac_Module"),
      eyes: [center("Eye_Left_Idle"), center("Eye_Right_Idle")],
    };
  };
  const rest = pose(pet);
  const opened = pet.assemble(0.5);
  const split = pose(pet);
  assert.ok(split.left.x < rest.left.x && split.right.x > rest.right.x);
  assert.deepEqual(split.eyes, rest.eyes);
  assert.ok(opened.eyeY > 1);
  assert.deepEqual(pose(other), rest);
  assert.deepEqual(pet.assemble(1), { open: 0, lift: 0, scale: 1, eyeX: 1, eyeY: 1 });
  assert.deepEqual(pose(pet), rest);
});

const sessions = { guidance: false, memory: false, sessions: true, modelSessions: false };
const source = { id: "project-a", project: "app", lastAgent: "Codex", updatedAt: 1,
  dirtyCount: 0, dirtyFiles: [], recentCommits: [], recentFixes: [], recentRequests: [], projectPath: "C:\\code\\app" };
const saved: MemoryAtom = {
  id: "fix", project: "app", projectPath: source.projectPath, kind: "pitfall", title: "Menu",
  content: "Remove the menu overlay on close.", sources: ["Codex", "报错修法"], state: "active",
  confidence: "high", entities: [], reinforcements: 1, createdAt: 1, updatedAt: 1, lastSeenAt: 1,
};

test("desktop shows active conversation memories for this exact repository, newest first", () => {
  const atoms: MemoryAtom[] = [
    saved,
    { ...saved, id: "other", projectPath: "D:\\other\\app" },
    { ...saved, id: "unknown", projectPath: undefined },
    { ...saved, id: "old", state: "superseded" },
    { ...saved, id: "blank", content: " " },
    { ...saved, id: "structure", kind: "architecture", sources: ["README.md"], updatedAt: 8 },
    { ...saved, id: "decision", sources: ["Pi", "实时捕获"], updatedAt: 2 },
    { ...saved, id: "finding", sources: ["Claude Code", "会话结论"], updatedAt: 3 },
  ];
  assert.deepEqual(projectNotes(atoms, "c:/Code/App/").map(a => a.id), ["finding", "decision", "fix"]);
  assert.deepEqual(projectNotes(atoms), []);
});

test("desktop rechecks permission, path, contents and removal before copying a memory", async t => {
  let allowed = true;
  let notes = [saved];
  const written: string[] = [];
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true,
    value: { writeText: async (text: string) => { written.push(text); } } });
  t.after(() => {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === "/v1/portrait") return Response.json({ decision: "allowed", selection: { sessions: allowed } });
    assert.equal(url, "/v1/environment/wiki");
    assert.ok(allowed);
    return Response.json({ atoms: notes });
  });
  assert.equal((await copyNote(saved)).state, "copied");
  notes = [{ ...saved, content: "Revised" }];
  assert.equal((await copyNote(saved)).state, "changed");
  notes = [{ ...saved, projectPath: "D:\\other\\app" }];
  await assert.rejects(copyNote(saved), /已移除/);
  notes = [];
  await assert.rejects(copyNote(saved), /已移除/);
  allowed = false;
  await assert.rejects(copyNote(saved), /读取权限已变更/);
  assert.deepEqual(written, [saved.content]);
});

test("desktop opt-in ignores unapproved defaults and preserves existing grants", async t => {
  let current: Portrait = { decision: "pending", models: [],
    selection: { guidance: true, memory: true, sessions: false, modelSessions: false } };
  const grants: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "/v1/portrait");
    if (options.body) {
      const body = JSON.parse(String(options.body));
      grants.push(body);
      return Response.json({ ...current, decision: "allowed", selection: body.selection });
    }
    return Response.json(current);
  });
  await allowProjects();
  assert.deepEqual(grants[0], { action: "allow", selection: { ...sessions, history: true } });
  current = { ...current, decision: "allowed", selection: { ...current.selection, memory: false } };
  const historyRange = { from: 100, until: 200 };
  await allowProjects(historyRange);
  assert.deepEqual(grants[1], { action: "allow", selection: { ...sessions, guidance: true, history: true, historyRange } });
  current.selection = { ...sessions, modelSessions: true };
  assert.deepEqual((await allowProjects()).selection, current.selection);
  current.decision = "disabled";
  await assert.rejects(allowProjects(), /关闭资料扫描/);
  assert.equal(grants.length, 2);
});

test("copy checks project identity, access and freshness before writing, even on Windows paths", async t => {
  let data = { capsule: source, markdown: "checked" };
  const written: string[] = [];
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true,
    value: { writeText: async (text: string) => { written.push(text); } } });
  t.after(() => {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(data));
  const pack = await readHandoff(source);
  assert.equal((await copyProgress(pack)).state, "copied");
  data = { capsule: source, markdown: "new instructions" };
  assert.equal((await copyProgress(pack)).state, "changed");
  data.capsule = { ...source, projectPath: "D:\\other\\app" };
  await assert.rejects(copyProgress(pack), /无法核对/);
  fetch.mock.mockImplementation(async () => Response.json({ error: "access revoked" }, { status: 403 }));
  await assert.rejects(copyProgress(pack), /access revoked/);
  assert.deepEqual(written, [pack.markdown]);
  Reflect.deleteProperty(navigator, "clipboard");
  fetch.mock.mockImplementation(async () => Response.json(pack));
  assert.equal((await copyProgress(pack)).state, "manual");
});
