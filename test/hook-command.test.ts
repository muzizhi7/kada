import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("a daemon-backed hook forwards the session without loading recall or Pi", async t => {
  const data = await mkdtemp(join(tmpdir(), "kada-hook-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  await writeFile(join(data, "token"), "test-only");
  await writeFile(join(data, "memory-consent.json"), JSON.stringify({
    decision: "allowed", selection: { guidance: false, memory: false, sessions: true },
  }));
  const input = { session_id: "client-session", cwd: data, prompt: "接着做" };
  const answer = { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "sample" } };
  const requests: unknown[] = [];
  let redirect = false;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push([req.url, req.headers.authorization, body ? JSON.parse(body) : undefined]);
    if (redirect && req.url === "/health") {
      res.writeHead(302, { Location: "/redirected" }).end();
      return;
    }
    res.end(JSON.stringify(req.url === "/health" ? { capabilities: ["work-memory-view"] } : answer));
  }).listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await writeFile(join(data, "daemon.json"), JSON.stringify({ pid: process.pid, port: address.port }));
  // Check the cold import graph instead of measuring elapsed time on a shared CI runner.
  const loaded = new Set<string>();
  const guard = registerHooks({ resolve(name, context, next) {
    loaded.add(name);
    return next(name, context);
  } });
  t.after(() => guard.deregister());
  const { runHookCommand } = await import("../src/memory-hook.js");
  assert.deepEqual(await runHookCommand("prompt", data, input), answer);
  assert.deepEqual(await runHookCommand("stop", data, input), {});
  redirect = true;
  assert.deepEqual(await runHookCommand("stop", data, input), {});
  assert.deepEqual(requests, [
    ["/health", undefined, undefined],
    ["/v1/environment/hook-inject", "Bearer test-only", { ...input, mode: "prompt" }],
    ["/health", undefined, undefined],
    ["/v1/environment/live-feed", "Bearer test-only", { action: "scan" }],
    ["/health", undefined, undefined],
  ]);
  assert.deepEqual([...loaded].filter(name => /memory-hook-injection|@earendil-works|^zod$/.test(name)), []);
});

test("remaining hooks after revocation neither contact a daemon nor cold-load offline recall", async t => {
  const data = await mkdtemp(join(tmpdir(), "kada-revoked-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  const file = join(data, "memory-consent.json");
  await writeFile(join(data, "token"), "test-only");
  let requests = 0;
  const server = createServer((_req, res) => {
    requests++;
    res.end(JSON.stringify({ capabilities: ["work-memory-view"] }));
  }).listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await writeFile(join(data, "daemon.json"), JSON.stringify({ pid: process.pid, port: address.port }));

  const loaded = new Set<string>();
  const guard = registerHooks({ resolve(name, context, next) {
    loaded.add(name);
    return next(name, context);
  } });
  t.after(() => guard.deregister());
  const { runHookCommand } = await import("../src/memory-hook.js");
  const selection = { guidance: true, memory: false, sessions: false };
  const input = { cwd: data, prompt: "接着做" };
  for (const value of [undefined, "{", JSON.stringify({ decision: "skipped", selection })]) {
    if (value !== undefined) await writeFile(file, value);
    for (const mode of ["session-start", "prompt", "stop"]) {
      assert.deepEqual(await runHookCommand(mode, data, input), {});
      assert.deepEqual(await runHookCommand(mode, data, input, { skipDaemon: true }), {});
    }
  }
  // Legacy files-only grants must not trigger a session scan.
  await writeFile(file, JSON.stringify({ decision: "allowed", selection: { guidance: true, memory: false } }));
  assert.deepEqual(await runHookCommand("stop", data, input), {});
  assert.equal(requests, 0);
  assert.deepEqual([...loaded].filter(name => /memory-hook-injection|@earendil-works|^zod$/.test(name)), []);
});
