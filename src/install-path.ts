import { fileURLToPath } from "node:url";

// npm exec stores the package in a disposable cache. Persisting this script path
// would leave the host client invoking a missing command after a cache clean.
export function assertPersistentInstall(entry = fileURLToPath(import.meta.url)): void {
  if (/(?:^|[\\/])_npx[\\/][^\\/]+[\\/]node_modules[\\/]/i.test(entry)) {
    throw new Error("当前运行在 npx 临时缓存。请用 npx @kada-ai/kada stop --yes 停止预览，再运行 npm install -g @kada-ai/kada 和 kada ui 后接入工具。");
  }
}
