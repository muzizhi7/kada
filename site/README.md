# 生成 Kada 官网下载区

`site/index.html` 是开发模板。单独打开时只显示 npm 和 GitHub 指南。带下载包的交付目录为 `release-site/`，包含首页、静态资源、下载清单和 `downloads/`。页面使用相对链接，可部署在子目录。

## 构建候选包

在同一次干净的 Git 检出中，按 [Windows 构建说明](../desktop/windows/README.md)生成 `KadaPet.exe` 和 `windows-host.mjs`，将两者放入同一目录。也可先在 Windows 构建，再将结果传给同一提交的 macOS 构建机。

在安装了 Xcode 命令行工具、Git 和 Node.js 24.7+ 的 macOS 上，从仓库根目录执行。每次使用新的输出目录，避免混入旧文件。

```sh
npm ci --ignore-scripts
npm run check
mkdir release-files
npm pack --ignore-scripts --pack-destination release-files
node scripts/package-desktop.mjs --windows desktop/windows/build
node scripts/package-site.mjs
(cd release-site/downloads && shasum -a 256 -c SHA256SUMS.txt)
```

桌面包使用同一个 npm tarball、锁文件中的生产依赖和内置 Node.js。构建时对照 `scripts/node-runtime.sha256` 验证 Node.js 官方归档。可传 `--cache <目录>` 复用归档。单平台排查可用 `--targets mac-arm64,mac-x64` 等参数。桌面包不预装 Git、模型凭据或用户配置。

官网构建需要六个桌面文件及一个 npm 包，支持 `--files <输入目录> --out <新目录>`。它还从当前 Git 提交生成两个源码压缩包，计算九个文件的 SHA-256，在 `downloads.json` 中记录提交、文件大小与摘要，并将相同清单写入页面。若进行发行签名或公证，请在生成官网前完成，随后重新验证最终文件。

## 验收和部署

- macOS 按 [隔离验证](../desktop/macos/README.md) 挂载 DMG 并运行对应架构的应用。默认构建只有临时签名，未做 Developer ID 签名和公证。
- Windows 先解压，再按 [隔离验证](../desktop/windows/README.md) 运行 `KadaPet.exe --self-test`。默认构建没有发行签名。公开分发前需检查两个架构的实际安装、系统提示和桌面交互。
- Linux 在对应架构的 glibc 系统运行 `sh scripts/smoke-linux.sh release-site/downloads/*-linux-x64.tar.gz` 或替换为 `arm64`。测试用替代命令接收登录地址，另需在桌面环境检查浏览器唤起。
- 手动触发的 [GitHub Actions](../.github/workflows/downloads.yml) 生成 `kada-website` 构件，并在构建机本机架构的 macOS、Windows x64 和两个 Linux 架构执行自检。工作流不发布网站或 GitHub Release。
- 通过验收后，静态站点根目录应包含 `index.html`、`assets/`、`downloads.json` 和 `downloads/`。托管服务需要允许最大的单个 DMG 及全部文件的总大小。部署后逐项检查下载，核对 `downloads/SHA256SUMS.txt`，避免缓存将页面和包指向不同版本。
