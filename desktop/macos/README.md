# macOS 下载包

Kada.app 通过自带的 Node.js 运行现有 `kada ui`，在默认浏览器打开本机控制台。支持 Apple Silicon 和 Intel 两个包，最低系统由各自的 Node 可执行文件决定。本版要求 macOS 13.5 或更高版本。独立的 Swift 桌面伴侣仍由源码命令 `npm run pet` 启动。

请从 DMG 拖入应用程序目录，再打开应用。只读卷与临时转移路径不适合写入工具的长期连接配置。关闭浏览器后，已有的本地后台继续运行。数据默认在 `~/.kada`。升级或删除前请保存任务，并按[使用说明](../../docs/USAGE.md)处理工具连接和后台。应用内提供 CLI，例如安装到标准位置后可用以下命令。

```sh
/Applications/Kada.app/Contents/Resources/kada/bin/kada stop --yes --no-env-file
```

## 从同一个 npm 包构建

在仓库根目录使用 macOS、Xcode 命令行工具及项目支持的 Node.js。以下命令将产物放到新建临时目录。

```sh
out=$(mktemp -d)
npm ci --ignore-scripts
npm run build
npm pack --ignore-scripts --pack-destination "$out"
node scripts/package-desktop.mjs --files "$out" --targets mac-arm64,mac-x64
```

`build.sh` 接收目标架构、只含生产代码和依赖的预组装目录、未占用的输出路径。预组装目录需要包含 `runtime/node` 和同版本的 `dist`、`node_modules`、`package.json`、授权文件及说明。脚本通过临时签名验证本机包的完整性。**未做 Developer ID 签名或 Apple 公证**，来自网络的应用可能被 macOS 阻止。公开分发前需要相应的签名、公证及联网下载验收。

## 隔离验证

```sh
bash desktop/macos/smoke.sh "$out"/Kada-*-mac-arm64.dmg
bash desktop/macos/smoke.sh "$out"/Kada-*-mac-x64.dmg
```

分别在可运行对应架构的环境中执行。脚本临时挂载 DMG 并复制应用，验证签名，使用独立 HOME、随机端口和替代浏览器打开命令，确认实际一次性登录、UI 资源和后台关闭。不会操作现有客户端、请求模型或打开用户浏览器。Apple Silicon 上借助已安装的 Rosetta 运行 Intel 包无法覆盖 Intel 实机的所有差异。
