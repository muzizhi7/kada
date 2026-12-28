import assert from "node:assert/strict";
import test from "node:test";
import { assertPersistentInstall } from "../src/install-path.js";

test("temporary installs never redirect users to an older registry CLI", () => {
  for (const path of ["/tmp/_npx/abcd/node_modules/@kada-ai/kada", "C:\\npm\\_npx\\abc\\node_modules\\@kada-ai\\kada"]) {
    assert.throws(() => assertPersistentInstall(path), (error: Error) => {
      assert.match(error.message, /kada --version/);
      assert.doesNotMatch(error.message, /@kada-ai\/kada/);
      return true;
    });
  }
  assert.doesNotThrow(() => assertPersistentInstall("/usr/lib/node_modules/@kada-ai/kada"));
});
