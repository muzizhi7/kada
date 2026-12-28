import { spawn } from "node:child_process";
import { mkdir, open } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { setTimeout } from "node:timers/promises";
import type { Config } from "./config.js";
import { createClient } from "./client.js";
import { VERSION } from "./version.js";
import { BUILD_ID } from "./build-info.js";
import { privateDirectory } from "./private-files.js";

/** Start a separate daemon so exiting the terminal chat does not stop a long task. */
export async function ensureDaemon(config: Config, configFile?: string, skipEnv = false): Promise<{ started: boolean; pid?: number }> {
  const client = createClient(config);
  if (await client.healthy()) {
    // Validate the state directory/token too, rather than using an unrelated daemon on the port.
    await client.request("/v1/tasks");
    return { started: false };
  }
  try {
    const response = await fetch(`http://127.0.0.1:${config.port}/health`, { redirect: "error", signal: AbortSignal.timeout(1000) });
    const health = await response.json() as { status?: string; version?: string; buildId?: string; capabilities?: string[] };
    if (response.ok && health.status === "ok" && health.version && health.version !== VERSION) {
      throw new Error(`后台服务版本为 ${health.version}，当前客户端需要 ${VERSION}。请运行 kada stop --yes，再用 kada ui 或 kada chat 重启服务。`);
    }
    if (response.ok && health.status === "ok" && health.version === VERSION && !health.capabilities?.includes("ordinary-chat")) {
      throw new Error("后台服务尚未加载普通会话功能，请运行 kada stop --yes 后重启。已有会话和任务会保留。");
    }
    if (response.ok && health.status === "ok" && health.version === VERSION && (BUILD_ID === "unbuilt" || health.buildId !== BUILD_ID)) {
      throw new Error("后台服务与当前代码构建不一致，请运行 kada stop --yes 后重启。已有会话和任务会保留。");
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("后台服务")) throw error;
  }
  await privateDirectory(config.dataDir);
  const logfile = join(config.dataDir, "daemon.log");
  const log = await open(logfile, "a", 0o600);
  const source = import.meta.url.endsWith(".ts");
  const cli = fileURLToPath(new URL(source ? "./cli.ts" : "./cli.js", import.meta.url));
  const loader = source ? ["--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href] : [];
  let failure: string | undefined;
  let ended = false;
  const child = spawn(process.execPath, [...loader, cli, "serve", ...(skipEnv ? ["--no-env-file"] : []), ...(configFile ? ["--config", resolve(configFile)] : [])], {
    cwd: process.cwd(), env: process.env, detached: true, windowsHide: true,
    stdio: ["ignore", log.fd, log.fd],
  });
  child.once("error", error => { failure = error.message; });
  child.once("exit", () => { ended = true; });
  child.unref();
  await log.close();
  // A cold start competes with builds on the same machine. Return as soon as
  // the authenticated endpoint is ready, even when the startup ceiling is high.
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (failure) throw new Error(`无法启动后台服务：${failure}`);
    if (await client.healthy()) {
      await client.request("/v1/tasks");
      return { started: true, pid: child.pid };
    }
    if (ended) break;
    await setTimeout(150);
  }
  if (ended) throw new Error(`后台服务已退出。请查看 ${logfile}`);
  throw new Error(`已等待 30 秒，后台服务可能仍在启动。请稍后重试或查看 ${logfile}`);
}
