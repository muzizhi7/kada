import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sourceBuildId } from "../src/build-info.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const stamp = resolve(root, "dist/build-id");
const before = sourceBuildId(root);
// An interrupted or failed build must never retain a valid-looking stamp.
await rm(stamp, { force: true });
const require = createRequire(import.meta.url);
const typescriptRoot = dirname(require.resolve("typescript/package.json"));
execFileSync(process.execPath, [resolve(typescriptRoot, "bin/tsc"), "-p", "tsconfig.json"], { cwd: root, stdio: "inherit" });
const uiConfig = resolve(root, "ui/vite.config.ts");
if (existsSync(uiConfig)) {
  const viteRoot = dirname(require.resolve("vite/package.json"));
  execFileSync(process.execPath, [resolve(viteRoot, "bin/vite.js"), "build", "--config", uiConfig], { cwd: root, stdio: "inherit" });
}
if (sourceBuildId(root) !== before) throw new Error("Source changed during the build; rebuild before starting the daemon.");
await writeFile(stamp, before + "\n");
