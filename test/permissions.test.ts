import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atomicJson } from "../src/util.js";
import { assertPrivate } from "./permissions.js";

test("atomic application state has platform-native owner access before and after replacement", async () => {
  const root = await mkdtemp(join(tmpdir(), "kada-permissions-"));
  try {
    const path = join(root, "private-state", "settings.json");
    await atomicJson(path, { revision: 1 });
    await assertPrivate(join(root, "private-state"), 0o700);
    await assertPrivate(path, 0o600);
    await atomicJson(path, { revision: 2 });
    await assertPrivate(path, 0o600);
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { revision: 2 });
  } finally { await rm(root, { recursive: true, force: true }); }
});
