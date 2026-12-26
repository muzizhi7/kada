import { fileURLToPath } from "node:url";

// npm exec stores the package in a disposable cache. Persisting this script path
// would leave the host client invoking a missing command after a cache clean.
export function assertPersistentInstall(entry = fileURLToPath(import.meta.url)): void {
  if (/(?:^|[\\/])_npx[\\/][^\\/]+[\\/]node_modules[\\/]/i.test(entry)) {
    throw new Error("当前运行在 npx 临时缓存。请先按本版迁移说明停止预览，将同版本的发行包安装到固定目录，核对 kada --version 后运行 kada ui，再接入工具。");
  }
}
