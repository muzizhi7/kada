import { readFile } from "node:fs/promises";
import http from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_PORT, positiveInt } from "./config.js";
import type { Consent } from "./memory-consent.js";
import { readJson } from "./util.js";

export type HookInput = {
  cwd?: string;
  session_id?: string;
  prompt?: string;
  user_prompt?: string;
  hook_event_name?: string;
  source_agent?: string;
};

export type HookOutput = {
  hookSpecificOutput?: {
    hookEventName: "SessionStart" | "UserPromptSubmit" | "BeforeAgent";
    additionalContext: string;
  };
};

// Use the active data directory, including for Windows and custom --config ports.
// Older installations lack daemon.json. Probe health without sending a token or
// prompt before using a legacy endpoint. No redirects outside loopback.
export async function hookPort(dataDir: string): Promise<number> {
  const state = await readJson<{ port: number; pid: number }>(join(dataDir, "daemon.json")).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (state) {
    if (!state.pid || !state.port) throw new Error("Invalid Kada endpoint");
    process.kill(positiveInt(state.pid, "pid", 0), 0);
    return positiveInt(state.port, "port", DEFAULT_PORT, 65535);
  }
  const legacy = await readJson<{ port?: number }>(join(dataDir, "windows.config.json")).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  return positiveInt(legacy?.port, "port", DEFAULT_PORT, 65535);
}

// Every event starts a fresh process. Use Node's loopback HTTP client to avoid
// initializing fetch on each invocation. Never follow redirects or use a proxy.
function localJson<T>(url: string, signal: AbortSignal, post?: { token: string; body: unknown }): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, {
      signal, agent: false,
      method: post ? "POST" : "GET",
      headers: post ? { "Content-Type": "application/json", Authorization: "Bearer " + post.token } : {},
    }, res => {
      res.on("error", reject);
      if (res.statusCode !== 200) {
        res.destroy();
        reject(new Error("Kada HTTP " + res.statusCode));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) res.destroy(new Error("Oversized Kada response"));
        else chunks.push(chunk);
      });
      res.on("end", () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
        catch (error) { reject(error); }
      });
    });
    req.on("error", reject);
    req.end(post ? JSON.stringify(post.body) : undefined);
  });
}

async function postHook<T>(dataDir: string, path: string, body: unknown, timeout: number) {
  const port = await hookPort(dataDir);
  const base = "http://127.0.0.1:" + port;
  const token = (await readFile(join(dataDir, "token"), "utf8")).trim();
  if (!token) return;
  const signal = AbortSignal.timeout(timeout);
  const health = await localJson<{ capabilities?: string[] }>(base + "/health", signal);
  if (!Array.isArray(health.capabilities) || !health.capabilities.includes("work-memory-view")) return;
  return localJson<T>(base + "/v1/environment/" + path, signal, { token, body });
}

async function tryDaemonFastPath(mode: string, dataDir: string, input: HookInput): Promise<HookOutput | undefined> {
  try {
    return await postHook<HookOutput>(dataDir, "hook-inject", { ...input, mode }, 1200);
  } catch {
    return undefined;
  }
}

export async function runHookCommand(
  mode: string,
  dataDir: string,
  input: HookInput,
  options: { skipDaemon?: boolean } = {},
): Promise<HookOutput> {
  // Installed hooks can outlive a grant. Drop their events before probing a
  // daemon or loading the offline recall engine on the client's short deadline.
  // This cheap veto never grants access. Both readers still validate consent.
  const grant = await readJson<Consent>(join(dataDir, "memory-consent.json")).catch(() => undefined);
  if (grant?.decision !== "allowed") return {};
  if (mode === "stop") {
    if (grant.selection?.sessions !== true) return {};
    await postHook(dataDir, "live-feed", { action: "scan" }, 1500).catch(() => {});
    return {};
  }

  // The client starts a fresh process per event. Load the recall engine only for offline reads.
  if (!options.skipDaemon && (mode === "session-start" || mode === "prompt")) {
    const fast = await tryDaemonFastPath(mode, dataDir, input);
    if (fast !== undefined) return fast;
  }

  const { runOfflineHook } = await import("./memory-hook-injection.js");
  return runOfflineHook(mode, dataDir, input);
}

async function readStdin(timeoutMs = 400): Promise<string> {
  if (process.stdin.isTTY) return "";
  return new Promise<string>(resolve => {
    const chunks: Buffer[] = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // Some clients leave the input pipe open while waiting for our process to exit.
      process.stdin.pause();
      resolve(Buffer.concat(chunks).toString("utf8"));
    };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.on("data", chunk => chunks.push(Buffer.from(chunk)));
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
  });
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const [, , mode = "", dataDir = "", agentHint = ""] = process.argv;
  let input: HookInput = {};
  try {
    const raw = (await readStdin()).trim();
    if (raw) input = JSON.parse(raw) as HookInput;
  } catch { /* ignore malformed stdin */ }
  const clients: Record<string, string> = { codex: "Codex", claude: "Claude Code", qoder: "Qoder", qwen: "Qwen Code", gemini: "Gemini" };
  if (Object.hasOwn(clients, agentHint)) input.source_agent = clients[agentHint];
  const result = await runHookCommand(mode, dataDir, input).catch(() => ({}));
  process.stdout.write(JSON.stringify(result) + "\n");
}
