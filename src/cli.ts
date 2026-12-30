#!/usr/bin/env node
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { loadConfig } from "./config.js";
import { errorText } from "./util.js";
import { createClient, type TaskMeta, type TaskStatus } from "./client.js";
import { loadEnvFile } from "node:process";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { briefText, usageText, verificationText } from "./presentation.js";
import { VERSION } from "./version.js";

const args = parseArgs({ allowPositionals: true, options: {
  "desktop-session": { type: "boolean" },
  "no-env-file": { type: "boolean" }, write: { type: "boolean" }, life: { type: "boolean" }, handoff: { type: "boolean" }, structured: { type: "boolean" }, domain: { type: "string" },
  pack: { type: "boolean" }, undo: { type: "boolean" }, force: { type: "boolean" },
  config: { type: "string" }, workspace: { type: "string" }, acceptance: { type: "string" }, detach: { type: "boolean", default: false }, yes: { type: "boolean", default: false }, refresh: { type: "boolean", default: false }, help: { type: "boolean" }, version: { type: "boolean", short: "v" },
} });
const [command = "chat", id, ...rest] = args.positionals;
if (args.values.version) {
  console.log(VERSION);
  process.exit(0);
}
if (args.values["desktop-session"] && (command !== "ui" || process.stdout.isTTY)) {
  throw new Error("--desktop-session requires ui and a private output pipe");
}
if (args.values["no-env-file"] && !["memory", "serve", "discover", "ui", "stop", "disconnect"].includes(command)) throw new Error("--no-env-file is available for memory, discover, serve, ui, stop and disconnect");
if (!args.values["no-env-file"]) {
  try { loadEnvFile(".env"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}
const config = await loadConfig(args.values.config);
const client = createClient(config);
const { request } = client;

try {
  if (args.values.help || command === "help") {
    console.log(`Kada

  kada ui                              Open the local console (no model key needed)
  kada disconnect [--yes]              Preview or remove managed tool connections
  kada stop [--yes]                    Stop the daemon without deleting local data
  kada chat [task-id]                  Start chat or reconnect to a task
  kada serve                           Start only the local daemon
  kada demo                            Run the explicit offline simulation
  kada discover                        Inspect discovered local Agents/Skills/plugins
  kada discover --refresh              Refresh local discovery metadata
  kada memory list|pending|edit|forget|approve|reject|archive [--no-env-file]
  kada memory sources [--workspace <dir>] | imports | unregister <path>
  kada memory register <provider> <file-or-directory> [--workspace <dir>] [--domain <domain>]
  kada memory import <provider> --domain general|work|life [--workspace <dir>] < summary.txt
  kada memory export [--pack] [--domain general|work|life] [--workspace <dir>] [--handoff]
  kada memory sync <codex|claude|gemini|antigravity> [--workspace <dir>] [--handoff] [--undo] [--yes]
  kada memory dream [--workspace <dir>] [--force] [--yes]
  kada memory undo
  kada memory edit <id> "text" [--domain general|work|life|unknown] [--workspace <dir>]
  kada memory connect <name> --workspace <dir> [--write] [--life] [--handoff]
  kada memory connections|revoke|share|handoffs|withdraw
  kada memory share <task-id> [--structured] [--yes]
  kada memory handoff inspect <handoff-id> --workspace <dir>
  kada models [provider]               List the installed Pi model catalog
  kada run "goal" --detach             Create a background task
  kada run "goal" --workspace /absolute/path
  kada status [task-id]                Inspect tasks, workers and usage
  kada pause|resume|refill|cancel <task-id>
  kada follow-up <task-id> "message"
  kada automation create <spec.json> --workspace <dir> [--yes]
  kada automation makeup <task-id> <event-key> [--yes]
  kada inbox view|claim|read|undo [<item-id>] | settings <settings.json>

默认 run 先准备待确认说明；在 chat 中 /attach 后确认。已有明确授权时使用 run --yes。自动化确认后沿用累计预算，简单提醒无需模型。`);
  } else if (command === "stop") {
    if (!args.values.yes) {
      console.log("请确认任务已保存。运行 kada stop --yes 停止本地后台，保留数据和工具连接。");
    } else {
      // Support upgrading from a previous build. The daemon verifies the data directory token.
      const health = await fetch("http://127.0.0.1:" + config.port + "/health", {
        redirect: "error", signal: AbortSignal.timeout(1500),
      }).catch(() => undefined);
      if (!health?.ok || !(await health.json()).capabilities?.includes("work-memory-view")) {
        throw new Error("未找到对应的 Kada 后台，请检查端口与 --config 参数。");
      }
      await request("/v1/shutdown", "POST", { confirmed: true });
      console.log("已请求关闭 Kada 后台，保留本地数据。");
    }
  } else if (command === "disconnect") {
    const { ensureDaemon } = await import("./daemon.js");
    await ensureDaemon(config, args.values.config, args.values["no-env-file"]);
    if (args.values.yes) {
      const result = await request<{ changed: number }>("/v1/environment/tools", "POST", { action: "disconnect_all" });
      console.log("已断开 " + result.changed + " 个工具。单独创建的项目授权请通过 kada memory connections 和 revoke 管理。");
    } else {
      type Tool = {
        name: string;
        connected: boolean;
        warnings: string[];
        channels: Record<string, { enabled: boolean; file: string }>;
      };
      const { items } = await request<{ items: Tool[] }>("/v1/environment/tools");
      for (const tool of items) {
        if (!tool.connected && !tool.warnings.length) continue;
        console.log(tool.name);
        for (const [channel, state] of Object.entries(tool.channels)) {
          if (state.enabled) console.log(" ", channel, state.file);
        }
        for (const warning of tool.warnings) console.warn(" ", warning);
      }
      console.log("运行 kada disconnect --yes 移除上述工具的 Kada 托管配置，保留记忆与任务。");
    }
  } else if (command === "ui") {
    const { ensureDaemon } = await import("./daemon.js");
    await ensureDaemon(config, args.values.config, args.values["no-env-file"]);
    const session = await request<{ url: string }>("/v1/ui-session", "POST", {});
    if (args.values["desktop-session"]) {
      // Hand the single-use URL directly to the native shell, never to a browser or a log.
      const portrait = await request<{ decision: string }>("/v1/portrait");
      console.log(JSON.stringify({ url: session.url, firstRun: portrait.decision === "pending" }));
    } else {
      const opener = process.platform === "win32" ? ["cmd", ["/c", "start", "", session.url]]
        : process.platform === "darwin" ? ["open", [session.url]]
        : ["xdg-open", [session.url]];
      spawn(opener[0] as string, opener[1] as string[], { detached: true, stdio: "ignore" }).unref();
      console.log(`Kada 桌面界面已打开：http://127.0.0.1:${config.port}/`);
    }
  } else if (command === "memory") {
    const { memoryCommand } = await import("./memory-cli.js");
    const result = await memoryCommand(config, client, args.positionals.slice(1), args.values);
    console.log(typeof result === "string" ? result : JSON.stringify(result, null, 2));
  } else if (command === "chat") {
    const { ensureDaemon } = await import("./daemon.js");
    const { runChat } = await import("./chat.js");
    const daemon = await ensureDaemon(config, args.values.config);
    console.log(daemon.started ? `已启动后台服务（PID ${daemon.pid}），退出聊天后任务仍可继续。` : "已连接本地后台服务。");
    await runChat(createClient(config), { taskId: id, workspace: args.values.workspace ? resolve(args.values.workspace) : undefined });
  } else if (command === "serve") {
    const { serve } = await import("./server.js");
    const server = await serve(config);
    const activeModel = server.runtime.config.model;
    console.log(`Kada: http://127.0.0.1:${config.port}\nState: ${config.dataDir}\nCloud model: ${activeModel ? `${activeModel.provider}/${activeModel.modelId}` : "not configured"}`);
    const stop = () => { void server.close().then(() => process.exit(0), error => { console.error(errorText(error)); process.exit(1); }); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } else if (command === "models") {
    const { cloudModels } = await import("./models.js");
    const models = cloudModels().getModels(id);
    console.log(models.map(m => `${m.provider}/${m.id}`).join("\n"));
  } else if (command === "discover") {
    if (!config.discovery) console.log("本机环境发现已关闭（discovery: false）。");
    else {
      const { LocalDiscovery } = await import("./discovery.js");
      // Prefer the running daemon so its in-memory cache is refreshed too.
      let view = await client.healthy() ? await request<Awaited<ReturnType<InstanceType<typeof LocalDiscovery>["view"]>>>(args.values.refresh ? "/v1/environment/refresh" : "/v1/environment", args.values.refresh ? "POST" : "GET", args.values.refresh ? {} : undefined)
        : await new LocalDiscovery(config.dataDir).view(args.values.refresh);
      if (!view.enabled) view = await new LocalDiscovery(config.dataDir).view(args.values.refresh);
      console.log(`已发现 ${view.agents} 份 Agent/共享配置、${view.skills} 个 Skills、${view.plugins} 条插件/MCP 记录。\n本机概况：${view.overview}\nSkills 目录：${view.catalogue}\n用户记忆：${view.memory ?? "暂不可用"}（${view.memoryFacts ?? 0} 条来源线索）`);
      for (const notice of view.notices) console.log(notice);
    }
  } else if (command === "demo") {
    const { runDemo } = await import("./demo.js");
    await runDemo(resolve(config.dataDir, "demos", randomUUID()));
  } else if (command === "status") {
    if (!await client.healthy()) throw new Error("后台未就绪或构建不匹配，请先用 kada chat 连接当前构建。");
    console.log(JSON.stringify(await request(id ? `/v1/tasks/${id}` : "/v1/tasks"), null, 2));
  } else if (command === "automation") {
    if (id === "makeup") {
      if (rest.length !== 2) throw new Error("automation makeup <task-id> <event-key> [--yes]");
      if (!args.values.yes) console.log(JSON.stringify({ id: rest[0], eventKey: rest[1], notice: "补跑一次，沿用原范围、累计预算与每日限制。核对后添加 --yes。" }));
      else { const { ensureDaemon } = await import("./daemon.js"); await ensureDaemon(config, args.values.config, args.values["no-env-file"]);
        console.log(JSON.stringify(await request("/v1/automations/makeup", "POST", { id: rest[0], eventKey: rest[1], confirmed: true }))); }
    } else {
    if (id !== "create" || rest.length !== 1) throw new Error("automation create <spec.json> [--yes] [--workspace <dir>]");
    const { automationSpec } = await import("./automation.js");
    const spec = automationSpec.parse(JSON.parse(await readFile(resolve(rest[0]!), "utf8")));
    const zeroModel = spec.kind === "reminder" || spec.kind === "dream";
    const preview = { spec, workspace: args.values.workspace ? resolve(args.values.workspace) : null,
      model: zeroModel ? null : spec.model ?? config.model ?? null,
      budget: { maxEstimatedCostUsd: zeroModel ? 0 : config.maxEstimatedCostUsd ?? 1,
        maxTotalTokens: config.maxTotalTokens ?? null, perRunDurationMs: spec.runTimeoutMs, maxOccurrences: spec.maxOccurrences } };
    if (!args.values.yes) console.log(JSON.stringify({ ...preview, notice: "核对范围、累计预算和逐轮时限后添加 --yes 创建。" }, null, 2));
    else {
      const { ensureDaemon } = await import("./daemon.js");
      await ensureDaemon(config, args.values.config, args.values["no-env-file"]);
      console.log(JSON.stringify(await request("/v1/automations", "POST", { spec, confirmed: true, workspace: preview.workspace ?? undefined }), null, 2));
    }
    }
  } else if (command === "inbox") {
    const { ensureDaemon } = await import("./daemon.js");
    await ensureDaemon(config, args.values.config, args.values["no-env-file"]);
    let input: unknown;
    if (!id || id === "view") input = undefined;
    else if (["claim", "read", "undo"].includes(id)) input = id === "claim" ? { action: id } : { action: id, ids: rest };
    else if (id === "settings" && rest.length === 1) input = { ...JSON.parse(await readFile(resolve(rest[0]!), "utf8")), action: "settings" };
    else throw new Error("inbox [view|claim|read <id>|undo <id>|settings <settings.json>]");
    console.log(JSON.stringify(await request("/v1/inbox", input ? "POST" : "GET", input), null, 2));
  } else if (command === "run") {
    if (!await client.healthy()) throw new Error("后台未就绪或版本不匹配，请先用 kada chat 启动/连接当前版本的后台。");
    const objective = [id, ...rest].filter(Boolean).join(" ");
    const acceptance = args.values.acceptance ? JSON.parse(await readFile(args.values.acceptance, "utf8")) : undefined;
    const task = await request<TaskMeta>("/v1/tasks", "POST", { objective, workspace: args.values.workspace ? resolve(args.values.workspace) : undefined, acceptance, confirmed: args.values.yes });
    console.log(`Task: ${task.id}\nWorkspace: ${task.workspace}`);
    if (task.preparation) console.log(`先整理目标和预算；进入聊天 /attach ${task.id} 后确认。已有明确授权可使用 run --yes。`);
    if (!args.values.detach) {
      let previous = "";
      for (;;) {
        const status = await request<TaskStatus>(`/v1/tasks/${task.id}`);
        if (status.status !== previous) console.log(`Status: ${status.status}`);
        previous = status.status;
        if (!["running", "pending", "verifying"].includes(status.status)) {
          if (["clarifying", "awaiting_confirmation"].includes(status.status)) {
            console.log(`${briefText(status)}\n进入 kada chat，/attach ${task.id} 后补充信息或确认。`);
            break;
          }
          console.log(`${verificationText(status)}\n${usageText(status)}`);
          const answer = [...status.messages].reverse().find(m => m.role === "assistant");
          console.log(status.status === "completed" ? status.goal?.candidate?.summary : status.goal?.question ?? status.goal?.reason ?? answer?.content?.filter(b => b.type === "text").map(b => b.text).join("\n") ?? JSON.stringify(status.submission));
          if (status.status !== "completed") process.exitCode = 1;
          break;
        }
        await setTimeout(1000);
      }
    }
  } else if (["pause", "resume", "refill", "cancel"].includes(command)) {
    if (!id) throw new Error("Provide a task ID");
    if (!await client.healthy()) throw new Error("后台未就绪或构建不匹配，请先用 kada chat 连接当前构建。");
    if (command === "refill") {
      const status = await request<TaskStatus>(`/v1/tasks/${id}`);
      console.log(`Explicit budget refill: ${JSON.stringify(status.resumeBudget)}`);
    }
    await request(`/v1/tasks/${id}/${command === "refill" ? "resume" : command}`, "POST", command === "refill" ? { refill: true } : {});
    console.log(`${command}: ${id}`);
  } else if (command === "follow-up") {
    if (!id) throw new Error("Provide a task ID and a message");
    if (!await client.healthy()) throw new Error("后台未就绪或构建不匹配，请先用 kada chat 连接当前构建。");
    await request(`/v1/tasks/${id}/messages`, "POST", { message: rest.join(" "), requestId: randomUUID() });
    console.log(`Follow-up admitted: ${id}`);
  } else { throw new Error(`Unknown command: ${command}`); }
} catch (error) {
  console.error(errorText(error));
  process.exitCode = 1;
}
