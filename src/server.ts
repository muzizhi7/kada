import { previewHistory } from "./history-import.js";
import { createServer, type IncomingMessage } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import lockfile from "proper-lockfile";
import type { Config } from "./config.js";
import { VERSION } from "./version.js";
import { BUILD_ID } from "./build-info.js";
import { LocalRuntime, type RuntimeOptions } from "./runtime.js";
import { Portrait } from "./portrait.js";
import { atomicJson, errorText } from "./util.js";
import { taskView } from "./task-view.js";
import { privateDirectory } from "./private-files.js";
import { runDemo } from "./demo.js";

const UI_ASSETS: Record<string, string> = {
  "/": "text/html; charset=utf-8",
  "/ui/styles.css": "text/css; charset=utf-8",
  "/ui/app.js": "application/javascript; charset=utf-8",
  "/ui/chunk-Kada3DAvatar.js": "application/javascript; charset=utf-8",
  "/ui/mascot.jpg": "image/jpeg",
  "/ui/kada-3d.glb": "model/gltf-binary",
  "/ui/kada-icon.svg": "image/svg+xml; charset=utf-8",
  "/ui/kada-companion.png": "image/png",
  "/ui/kada-cube-3d.png": "image/png",
};

function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
}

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
  let runtime: LocalRuntime | undefined;
  let token: string;
  const endpoint = join(config.dataDir, "daemon.json");
  const tokenFile = join(config.dataDir, "token");
  try { token = (await readFile(tokenFile, "utf8")).trim(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") { await release(); throw error; }
    token = randomBytes(32).toString("hex");
    await writeFile(tokenFile, token + "\n", { mode: 0o600 });
  }
  if (!/^[a-f0-9]{64}$/.test(token)) { await release(); throw new Error("Invalid daemon token file"); }
  const siblingUi = fileURLToPath(new URL("./ui", import.meta.url));
  const distUi = fileURLToPath(new URL("../dist/ui", import.meta.url));
  const uiRoot = existsSync(join(siblingUi, "index.html")) ? siblingUi : distUi;
  const uiNonces = new Map<string, number>();
  let demoInFlight: ReturnType<typeof runDemo> | undefined;
  const expectedToken = Buffer.from(token);
  const tokenMatches = (value: string) => {
    const supplied = Buffer.from(value);
    return supplied.length === expectedToken.length && timingSafeEqual(supplied, expectedToken);
  };
  const signSession = (sid: string) => `${sid}.${createHmac("sha256", token).update(`kada-ui:${sid}`).digest("hex")}`;
  const sessionValid = (cookie: string | undefined) => {
    if (!cookie) return false;
    const dot = cookie.indexOf(".");
    if (dot !== 32) return false;
    const sid = cookie.slice(0, dot);
    if (!/^[a-f0-9]{32}$/.test(sid)) return false;
    const expected = Buffer.from(signSession(sid));
    const supplied = Buffer.from(cookie);
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  };
  let ready = false;
  const uiHost = `127.0.0.1:${config.port}`;
  const uiOrigin = `http://${uiHost}`;
  const server = createServer(async (req, res) => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data));
    };
    try {
      if (!ready || !runtime) return send(503, { error: "Runtime is starting" });
      const url = new URL(req.url ?? "/", uiOrigin);
      if (url.pathname === "/health" && req.method === "GET") return send(200, { status: "ok", version: VERSION, buildId: BUILD_ID, capabilities: ["ordinary-chat", "work-memory-view", "memory-portrait", "web-ui"] });
      if (req.method === "GET" && url.pathname in UI_ASSETS) {
        if (url.pathname === "/" && url.searchParams.has("s")) {
          const nonce = url.searchParams.get("s") ?? "";
          const expiresAt = uiNonces.get(nonce);
          uiNonces.delete(nonce);
          if (expiresAt && expiresAt > Date.now()) {
            const cookie = signSession(randomBytes(16).toString("hex"));
            res.writeHead(302, {
              Location: "/",
              "Set-Cookie": `kada_ui=${cookie}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`,
              "Cache-Control": "no-store",
            });
            res.end();
            return;
          }
          res.writeHead(302, { Location: "/", "Cache-Control": "no-store" });
          res.end();
          return;
        }
        const file = url.pathname === "/" ? join(uiRoot, "index.html") : join(uiRoot, url.pathname.slice(4));
        const bytes = await readFile(file);
        res.writeHead(200, {
          "Content-Type": UI_ASSETS[url.pathname]!,
          "Cache-Control": /\.(?:jpg|png|svg|glb)$/.test(url.pathname) ? "private, max-age=3600" : "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(bytes);
        return;
      }
      const bearer = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
      const uiSession = sessionValid(parseCookie(req.headers.cookie, "kada_ui"));
      if (!tokenMatches(bearer) && !uiSession) return send(401, { error: "Unauthorized" });
      if (req.headers.origin && req.headers.origin !== uiOrigin) {
        // A browser may omit the loopback port from Origin. Require the exact
        // console URL and browser-supplied same-origin metadata in that case.
        const localUi = uiSession && req.headers.origin === "http://127.0.0.1" &&
          req.headers.host === uiHost && req.headers.referer === uiOrigin + "/" &&
          req.headers["sec-fetch-site"] === "same-origin" && req.headers["sec-fetch-mode"] === "same-origin";
        if (!localUi) return send(403, { error: "Cross-origin requests are not allowed" });
      }
      if (req.headers["sec-fetch-site"] === "cross-site") return send(403, { error: "Cross-site requests are not allowed" });
      if (url.pathname === "/v1/ui-session" && req.method === "POST") {
        if (!tokenMatches(bearer)) return send(401, { error: "UI session creation requires daemon token" });
        const now = Date.now();
        for (const [k, exp] of uiNonces) if (exp <= now) uiNonces.delete(k);
        const nonce = randomBytes(24).toString("hex");
        uiNonces.set(nonce, now + 60_000);
        if (uiNonces.size > 32) uiNonces.delete(uiNonces.keys().next().value!);
        return send(200, { url: `${uiOrigin}/?s=${nonce}` });
      }
      if (url.pathname === "/v1/ui-meta" && req.method === "GET") {
        const defaultWorkspace = join(config.dataDir, "workspace");
        await mkdir(defaultWorkspace, { recursive: true, mode: 0o700 });
        return send(200, { version: VERSION, dataDir: config.dataDir, defaultWorkspace, port: config.port, maxEstimatedCostUsd: config.maxEstimatedCostUsd ?? 1, maxDurationMs: config.maxDurationMs });
      }
      if (url.pathname === "/v1/demo" && req.method === "POST") {
        demoInFlight ??= runDemo(join(config.dataDir, "demos", randomUUID())).finally(() => { demoInFlight = undefined; });
        return send(200, await demoInFlight);
      }
      if (url.pathname === "/v1/shutdown" && req.method === "POST") {
        if ((await body(req)).confirmed !== true) throw new Error("Shutdown requires confirmed=true");
        res.once("finish", () => { void close().catch(error => console.error(errorText(error))); });
        return send(200, { closing: true });
      }
      if (url.pathname === "/v1/portrait" && req.method === "GET") return send(200, portrait.status());
      if (url.pathname === "/v1/portrait" && req.method === "POST") {
        try {
          const input = await body(req);
          const result = await portrait.action(runtime.discovery, input);
          if (["allow", "skip", "understand", "test"].includes(String(input.action))) await runtime.syncSessionAccess();
          return send(200, result);
        }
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
      if (url.pathname === "/v1/environment/profile" && req.method === "GET") {
        return send(200, await runtime.profilePack(
          url.searchParams.get("workspace") ?? undefined,
          url.searchParams.get("handoff") === "1",
          url.searchParams.get("summary") === "1",
        ));
      }
      if (url.pathname === "/v1/environment/quick-copy" && req.method === "GET") {
        return send(200, await runtime.quickCopyPrompt(
          url.searchParams.get("project") ?? undefined,
          url.searchParams.get("topic") ?? undefined,
        ));
      }
      if (url.pathname === "/v1/environment/playbooks" && req.method === "GET") return send(200, await runtime.playbooksStatus());
      if (url.pathname === "/v1/environment/playbooks" && req.method === "POST") return send(200, await runtime.playbooksAction(await body(req)));
      if (url.pathname === "/v1/environment/wiki" && req.method === "GET") return send(200, await runtime.wikiStatus());
      if (url.pathname === "/v1/environment/wiki" && req.method === "POST") return send(200, await runtime.wikiAction(await body(req)));
      if (url.pathname === "/v1/environment/imports" && req.method === "GET") return send(200, await runtime.listMemoryImports());
      if (url.pathname === "/v1/environment/imports" && req.method === "POST") return send(200, await runtime.manageMemoryImports(await body(req)));
      if (url.pathname === "/v1/environment/dream" && req.method === "POST") {
        const input = await body(req);
        return send(200, await runtime.dreamMemory({
          workspace: typeof input.workspace === "string" ? input.workspace : undefined,
          force: input.force === true,
          confirmed: input.confirmed === true,
        }));
      }
      if (url.pathname === "/v1/environment/digest" && req.method === "GET") return send(200, await runtime.digestStatus());
      if (url.pathname === "/v1/environment/digest" && req.method === "POST") return send(200, await runtime.digestAction(await body(req)));
      if (url.pathname === "/v1/environment/continuity" && req.method === "GET") return send(200, await runtime.continuityStatus());
      if (url.pathname === "/v1/environment/continuity" && req.method === "POST") return send(200, await runtime.continuityAction(await body(req)));
      if (url.pathname === "/v1/environment/mcp-status" && req.method === "GET") return send(200, await runtime.mcpMountStatus());
      if (url.pathname === "/v1/environment/mcp-install" && req.method === "POST") return send(200, await runtime.mcpMountAction(await body(req)));
      if (url.pathname === "/v1/environment/hooks-status" && req.method === "GET") return send(200, await runtime.hookStatus());
      if (url.pathname === "/v1/environment/hooks-install" && req.method === "POST") return send(200, await runtime.hookAction(await body(req)));
      if (url.pathname === "/v1/environment/tools" && req.method === "GET") return send(200, await runtime.toolsStatus());
      if (url.pathname === "/v1/environment/tools" && req.method === "POST") return send(200, await runtime.toolAction(await body(req)));
      if (url.pathname === "/v1/environment/history" && (req.method === "GET" || req.method === "POST")) {
        const input = req.method === "POST" ? await body(req) : {};
        if (portrait.status().decision === "disabled") return send(403, { error: "本机扫描已关闭" });
        if (input.action === "preview") return send(200, await previewHistory(runtime.discovery.home));
        const bus = runtime.digest.liveBus;
        await bus.history.check();
        if (req.method === "GET") return send(200, await bus.history.report());
        if (input.action === "depth-preview") {
          await bus.scanOnce(runtime.discovery.home);
          return send(200, await runtime.digest.historyDepth());
        }
        if (input.action === "depth" && typeof input.token === "string" && input.token && input.confirmed === true) {
          try { return send(200, await runtime.digest.historyDepth(input.token)); }
          catch { return send(400, { error: "深度整理中断，请检查模型与授权。已完成的批次会保留，可重新预览后继续。" }); }
        }
        const offset = typeof input.offset === "number" && Number.isSafeInteger(input.offset) && input.offset > 0 ? input.offset : 0;
        if (input.action === "search" && typeof input.query === "string" && input.query.length <= 300) {
          return send(200, await bus.history.search(input.query, offset, {
            project: typeof input.project === "string" ? input.project : undefined,
            session: typeof input.session === "string" ? input.session : undefined,
            provider: typeof input.provider === "string" ? input.provider : undefined,
          }));
        }
        if (input.action === "refresh") {
          void bus.scanOnce(runtime.discovery.home).catch(() => {});
          return send(200, { started: true });
        }
        if (input.action === "timeline" && typeof input.id === "string" && /^[a-f0-9]{16}$/.test(input.id))
          return send(200, await bus.history.timeline(input.id, offset));
        return send(400, { error: "未知的历史记录操作" });
      }
      if (url.pathname === "/v1/environment/live-feed" && req.method === "GET") return send(200, await runtime.liveFeedStatus());
      if (url.pathname === "/v1/environment/live-feed" && req.method === "POST") return send(200, await runtime.liveFeedAction(await body(req)));
      if (url.pathname === "/v1/environment/dossiers" && req.method === "GET") return send(200, await runtime.dossiersStatus());
      if (url.pathname === "/v1/environment/dossier-copy" && req.method === "POST") return send(200, await runtime.copyProjectDossier(await body(req)));
      if (url.pathname === "/v1/environment/hook-inject" && req.method === "POST") return send(200, await runtime.hookInject(await body(req)));
      if (url.pathname === "/v1/environment/recall" && req.method === "POST") return send(200, await runtime.recallMemory(await body(req)));
      if (url.pathname === "/v1/environment/ab-test" && req.method === "POST") return send(200, await runtime.abTestMemory(await body(req)));
      if (url.pathname === "/v1/environment/sync" && req.method === "POST") {
        const input = await body(req);
        if (typeof input.target !== "string") throw new Error("Expected sync target");
        return send(200, await runtime.syncProfile({
          target: input.target,
          workspace: typeof input.workspace === "string" && input.workspace.trim() ? input.workspace.trim() : undefined,
          includeHandoffs: input.includeHandoffs === true,
          undo: input.undo === true,
          confirmed: input.confirmed === true,
        }));
      }
      if (url.pathname === "/v1/environment/sync-status" && req.method === "GET") {
        return send(200, await runtime.syncOverview({
          workspace: url.searchParams.get("workspace") ?? undefined,
          global: url.searchParams.get("global") === "1",
        }));
      }
      if (url.pathname === "/v1/environment/mcp" && req.method === "POST") {
        const input = await body(req);
        if (typeof input.agent !== "string" || typeof input.workspace !== "string") throw new Error("Expected agent and workspace");
        return send(200, await runtime.mcpConnect({
          agent: input.agent,
          workspace: input.workspace,
          write: input.write === true,
          handoff: input.handoff !== false,
        }));
      }
      if (url.pathname === "/v1/environment/refresh" && req.method === "POST") return send(200, await runtime.localSetup(true));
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
        const handoff = input.mode === "handoff";
        const chat = input.mode === "chat" || handoff;
        if (input.mode !== undefined && !chat) throw new Error("mode must be chat or handoff when supplied");
        if (chat && input.confirmed === true) throw new Error("An ordinary conversation cannot preconfirm a task");
        if (handoff) {
          const access = portrait.status();
          if (access.decision !== "allowed" || !access.selection.sessions) {
            return send(403, { error: "本机会话授权已关闭，交接内容未发送。" });
          }
        }
        return send(201, await runtime.create(input.objective, input.workspace, input.acceptance, { prepare: input.confirmed !== true, chat, handoff }));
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
    runtime = new LocalRuntime(config, {
      ...options,
      models: portrait.models,
      digest: options?.digest ?? {
        aiAvailable: () => portrait.hasConfiguredModel(),
        complete: (prompt, signal) => portrait.completeText(prompt, signal),
      },
    });
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(config.port, "127.0.0.1", resolve); });
    await runtime.recover();
    await runtime.localSetup(true);
    await runtime.syncSessionAccess();
    // Publish only after listen succeeds. Hooks may run outside the daemon's cwd/env.
    await atomicJson(endpoint, { port: config.port, pid: process.pid });
    ready = true;
  } catch (error) {
    server.close();
    await runtime?.close();
    await release();
    throw error;
  }
  let closePromise: Promise<void> | undefined;
  function close(): Promise<void> {
    return closePromise ??= (async () => {
      ready = false;
      await rm(endpoint, { force: true }).catch(error => console.error(errorText(error)));
      portrait.close();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      try { await runtime!.close(); } finally { await release(); }
    })();
  }
  return { runtime, close };
}
