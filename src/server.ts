import { createServer, type IncomingMessage } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import lockfile from "proper-lockfile";
import type { Config } from "./config.js";
import { ComputerBridge } from "./computer.js";
import { VERSION } from "./version.js";
import { BUILD_ID } from "./build-info.js";
import { LocalRuntime, type RuntimeOptions } from "./runtime.js";
import { Portrait } from "./portrait.js";
import { errorText } from "./util.js";
import { taskView } from "./task-view.js";
import { projectRequest } from "./project-knowledge.js";
import { privateDirectory } from "./private-files.js";
import { readPortableFile, writePortableDirectory, portableWriter } from "./memory-portable.js";
import { gitKnowledgeEvidence } from "./knowledge-git.js";

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 65_536) throw new Error("Request body exceeds 64 KiB");
    chunks.push(Buffer.from(chunk));
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected a JSON object");
  return parsed as Record<string, unknown>;
}

export async function serve(config: Config, options?: RuntimeOptions) {
  await privateDirectory(config.dataDir);
  const release = await lockfile.lock(config.dataDir, { stale: 5000, update: 1000, retries: { retries: 6, minTimeout: 1000, maxTimeout: 1000 } });
  config = { ...config };
  const portrait = new Portrait(config, options?.models);
  const computer = new ComputerBridge();
  let runtime: LocalRuntime | undefined;
  let token: string;
  const tokenFile = join(config.dataDir, "token");
  try { token = (await readFile(tokenFile, "utf8")).trim(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") { await release(); throw error; }
    token = randomBytes(32).toString("hex");
    await writeFile(tokenFile, token + "\n", { mode: 0o600 });
  }
  if (!/^[a-f0-9]{64}$/.test(token)) { await release(); throw new Error("Invalid daemon token file"); }
  let ready = false;
  const server = createServer(async (req, res) => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data));
    };
    try {
      if (!ready || !runtime) return send(503, { error: "Runtime is starting" });
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${config.port}`);
      if (url.pathname === "/health" && req.method === "GET") return send(200, { status: "ok", version: VERSION, buildId: BUILD_ID, capabilities: ["ordinary-chat", "work-memory-view", "memory-portrait"] });
      const supplied = Buffer.from(req.headers.authorization?.replace(/^Bearer /, "") ?? "");
      const expected = Buffer.from(token);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return send(401, { error: "Unauthorized" });
      if (req.headers.origin && req.headers.origin !== `http://127.0.0.1:${config.port}`) return send(403, { error: "Cross-origin requests are not allowed" });
      if (url.pathname === "/v1/shutdown" && req.method === "POST") {
        if ((await body(req)).confirmed !== true) throw new Error("Shutdown requires confirmed=true");
        res.once("finish", () => { void close().catch(error => console.error(errorText(error))); });
        return send(200, { closing: true });
      }
      if (url.pathname === "/v1/portrait" && req.method === "GET") return send(200, portrait.status());
      if (url.pathname === "/v1/portrait" && req.method === "POST") {
        try { return send(200, await portrait.action(runtime.discovery, await body(req))); }
        catch (e) {
          // Never echo a request body, provider response or validation details containing a key.
          return send(400, { error: e instanceof Error && /^[\u4e00-\u9fff]/.test(e.message) ? e.message : "操作未完成，请检查所选内容后重试" });
        }
      }
      if (url.pathname === "/v1/environment" && req.method === "GET") return send(200, await runtime.localSetup());
      if (url.pathname === "/v1/inbox" && req.method === "GET") return send(200, await runtime.inbox());
      if (url.pathname === "/v1/inbox" && req.method === "POST") return send(200, await runtime.inbox(await body(req)));
      if (url.pathname === "/v1/environment/memory" && req.method === "GET") return send(200, await runtime.localMemory(url.searchParams.get("workspace") ?? undefined));
      if (url.pathname === "/v1/environment/memory" && req.method === "POST") return send(200, await runtime.manageMemory(await body(req)));
      if (url.pathname === "/v1/environment/refresh" && req.method === "POST") return send(200, await runtime.localSetup(true));
      if (url.pathname === "/v1/project-knowledge/git" && req.method === "POST") {
        if (!config.discovery) throw new Error("用户记忆已关闭");
        const input = await body(req);
        if (typeof input.workspace !== "string") throw new Error("Expected an explicit project workspace");
        return send(200, await gitKnowledgeEvidence(input.workspace, input.selection));
      }
      if (url.pathname === "/v1/project-knowledge/quick-start" && req.method === "POST") {
        if (!config.discovery) throw new Error("用户记忆已关闭");
        const input = await body(req), inventory = await runtime.discovery.load();
        return send(200, await runtime.discovery.memory.quickStart(inventory, input.selection, input.confirmed === true));
      }
      if (url.pathname === "/v1/project-knowledge/portable" && req.method === "POST") {
        if (!config.discovery) throw new Error("用户记忆已关闭");
        const input = await body(req);
        if (typeof input.workspace !== "string" || typeof input.path !== "string" || !["import", "export"].includes(String(input.action))) throw new Error("Expected action, project workspace and package path");
        const inventory = await runtime.discovery.load();
        if (input.action === "export") {
          const packet = await runtime.discovery.memory.exportProject(inventory.home, input.workspace);
          return send(200, input.confirmed === true ? await writePortableDirectory(input.path, await portableWriter(runtime.discovery.memory.directory), packet) : { id: packet.id, facts: packet.facts.length, versions: packet.state.versions.length });
        }
        const packet = await readPortableFile(input.path);
        if (input.confirmed === true && input.expectedId !== packet.id) throw new Error("Portable preview changed; inspect the selected package again");
        return send(200, input.confirmed === true ? await runtime.discovery.memory.importProject(inventory.home, input.workspace, packet) : { id: packet.id, facts: packet.facts.length, versions: packet.state.versions.length, requiresEmptyProject: true });
      }
      if (url.pathname === "/v1/project-knowledge" && req.method === "POST") {
        if (!config.discovery) throw new Error("用户记忆已关闭");
        const input = await body(req);
        if (typeof input.workspace !== "string") throw new Error("Expected project workspace");
        const request = projectRequest.parse(input.request);
        if (request.action === "record") throw new Error("Task boundaries are recorded by the host");
        if (["publish", "rollback"].includes(request.action) && input.confirmed !== true) throw new Error("Publish and rollback require confirmed=true");
        const inventory = await runtime.discovery.load();
        await runtime.discovery.memory.refresh(inventory, input.workspace);
        const result = await runtime.discovery.memory.project(inventory.home, input.workspace, request);
        if (request.action === "publish" && result.id) await runtime.notifyKnowledge(input.workspace, result.id);
        return send(200, result);
      }
      if (url.pathname === "/v1/project-knowledge/organize" && req.method === "POST") {
        const input = await body(req);
        if (input.confirmed !== true) throw new Error("Model consolidation requires confirmed=true");
        if (typeof input.workspace !== "string" || !Array.isArray(input.ids) || typeof input.digest !== "string") throw new Error("Expected workspace, selected ids and preview digest");
        return send(201, await runtime.organizeKnowledge(input.workspace, input.ids as string[], input.digest, input.git as Parameters<LocalRuntime["organizeKnowledge"]>[3]));
      }
      if (url.pathname === "/v1/tasks" && req.method === "GET") return send(200, await runtime.list());
      if (url.pathname === "/v1/automations/makeup" && req.method === "POST") {
        const input = await body(req);
        if (input.confirmed !== true || typeof input.id !== "string" || typeof input.eventKey !== "string" || input.eventKey.length > 200) throw new Error("Expected automation id, retained event key and confirmed=true");
        return send(200, await runtime.makeupAutomation(input.id, input.eventKey));
      }
      if (url.pathname === "/v1/automations" && req.method === "POST") {
        const input = await body(req);
        if (input.confirmed !== true) throw new Error("Automation scope, model and budget require confirmed=true");
        if (input.workspace !== undefined && typeof input.workspace !== "string") throw new Error("Expected workspace string");
        return send(201, await runtime.createAutomation(input.spec, input.workspace as string | undefined, input.acceptance));
      }
      if (url.pathname === "/v1/tasks" && req.method === "POST") {
        const input = await body(req);
        if (typeof input.objective !== "string" || (input.workspace !== undefined && typeof input.workspace !== "string")) throw new Error("Expected objective and optional workspace strings");
        if (input.confirmed !== undefined && typeof input.confirmed !== "boolean") throw new Error("confirmed must be a boolean");
        if (input.mode !== undefined && input.mode !== "chat") throw new Error("mode must be chat when supplied");
        if (input.mode === "chat" && input.confirmed === true) throw new Error("An ordinary conversation cannot preconfirm a task");
        return send(201, await runtime.create(input.objective, input.workspace, input.acceptance, { prepare: input.confirmed !== true, chat: input.mode === "chat" }));
      }
      const match = /^\/v1\/tasks\/([a-f0-9-]{36})(?:\/(pause|resume|cancel|messages|confirm|approval|view))?$/.exec(url.pathname);
      if (!match) return send(404, { error: "Not found" });
      const id = match[1]!;
      if (match[2] === "view" && req.method === "GET") return send(200, taskView(await runtime.status(id)));
      if (!match[2] && req.method === "GET") return send(200, await runtime.status(id));
      if (req.method !== "POST") return send(405, { error: "Method not allowed" });
      const input = await body(req);
      switch (match[2]) {
        case "approval":
          if (typeof input.approvalId !== "string" || typeof input.approved !== "boolean" || (input.reason !== undefined && typeof input.reason !== "string")) throw new Error("Expected approvalId, approved and optional reason");
          await runtime.decideApproval(id, input.approvalId, input.approved, input.reason as string | undefined); break;
        case "pause": await runtime.pause(id); break;
        case "resume":
          if (input.refill !== undefined && typeof input.refill !== "boolean") throw new Error("refill must be a boolean");
          await runtime.resume(id, { refill: input.refill === true }); break;
        case "cancel": await runtime.cancel(id); break;
        case "confirm":
          if (!Number.isSafeInteger(input.revision) || typeof input.digest !== "string") throw new Error("Confirm requires the displayed brief revision and digest");
          await runtime.confirm(id, input.revision as number, input.digest); break;
        case "messages":
          if (typeof input.message !== "string" || (input.requestId !== undefined && typeof input.requestId !== "string")) throw new Error("Expected message and optional requestId strings");
          await runtime.followUp(id, input.message, input.requestId); break;
        default: return send(404, { error: "Not found" });
      }
      return send(200, { ok: true });
    } catch (error) { send((error as NodeJS.ErrnoException).code === "ENOENT" ? 404 : 400, { error: errorText(error) }); }
  });
  try {
    await portrait.initialize();
    const extensions = config.computer ? [await computer.connect(config.computer)] : [];
    runtime = new LocalRuntime(config, { ...options, models: portrait.models, extensions: [...extensions, ...(options?.extensions ?? [])], computer: config.computer ? computer : options?.computer });
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(config.port, "127.0.0.1", resolve); });
    await runtime.recover();
    await runtime.localSetup(true);
    ready = true;
  } catch (error) {
    server.close();
    await runtime?.close();
    await computer.close();
    await release();
    throw error;
  }
  let closePromise: Promise<void> | undefined;
  function close(): Promise<void> {
    return closePromise ??= (async () => {
      ready = false;
      portrait.close();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      try { await runtime!.close(); await computer.close(); } finally { await release(); }
    })();
  }
  return { runtime, close };
}
