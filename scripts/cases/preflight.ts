import { spawnSync } from "node:child_process";

const result = spawnSync(process.env.CASE_PYTHON ?? (process.platform === "win32" ? "python" : "python3"), ["scripts/cases/preflight.py", ...process.argv.slice(2)], {
  stdio: "inherit", windowsHide: true, env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
