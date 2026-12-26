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

## 使用发行签名

1. 在受控 Windows 主机上按 [Windows 发行签名](../desktop/windows/README.md) 编译并对 `KadaPet.exe` 签名。将签名后的程序和同一次检出的 `windows-host.mjs` 放入上文的 Windows 构建目录。
2. 在 Mac 钥匙串配置好 [Developer ID 和公证凭据](../desktop/macos/README.md)。按上文准备 npm 包，在执行 `package-desktop.mjs` 时同时设置 `KADA_MAC_SIGN_IDENTITY` 与 `KADA_NOTARY_PROFILE`。该步骤会将签名后的 DMG 交给 Apple 公证。公证和装订均成功后保留原始输出。
3. 将最终两个 Windows ZIP 分别交给对应架构的可信 Windows 测试机，在同一提交的仓库根目录用 PowerShell 7.2+ 执行以下命令。ARM64 机器上把 `x64` 换成 `arm64`。设置 `KADA_WINDOWS_CERT_THUMBPRINT` 可以进一步限定发行证书。

```powershell
$file = Get-Item release-files/*-win-x64.zip
./desktop/windows/verify-archive.ps1 -Archive $file.FullName -Architecture x64 -RequireSignature -ReportPath reports/win-x64.json
```

4. 通过可信通道把 `win-x64.json` 和 `win-arm64.json` 放入 Mac 的 `reports/`，只使用本次验收过程生成的报告。报告本身没有数字签名。使用 `node scripts/package-site.mjs --signed-reports reports` 生成发行站点。脚本重新核对两个 ZIP 和内含程序的 SHA-256，验证两份 DMG 的 Developer ID 签名、公证票据和 Gatekeeper 结果。任一步不匹配都会停止。签名后重新打包会改变摘要，需要再次验收。

不带 `--signed-reports` 的构建保留预览提示。单独测试 Developer ID 签名时可以选择 [仅签名模式](../desktop/macos/README.md)，不调用公证服务，这些测试包也不能用于 `--signed-reports` 模式。不要向仓库或构件上传凭据、证书私钥或钥匙串文件。

## 验收和部署

- macOS 按 [隔离验证](../desktop/macos/README.md) 挂载 DMG 并运行对应架构的应用。默认构建只有临时签名，未做 Developer ID 签名和公证。
- Windows 先解压，再按 [隔离验证](../desktop/windows/README.md) 运行 `verify.ps1` 检查后台和原生窗口。默认构建没有发行签名。公开分发前需检查两个架构的实际安装、系统提示和桌面交互。
- Linux 在对应架构的 glibc 系统运行 `sh scripts/smoke-linux.sh release-site/downloads/*-linux-x64.tar.gz` 或替换为 `arm64`。测试用替代命令接收登录地址，另需在桌面环境检查浏览器唤起。
- [GitHub Actions](../.github/workflows/downloads.yml) 支持手动触发，推送到 `fix/release-readiness` 时也会运行。Windows 和 Linux 分别在 x64、ARM64 运行机解压检查。两种触发方式均在 Apple 芯片和 Intel Mac 上分别构建、挂载并启动对应的 DMG。六个平台在原生启动检查后复用包内 Node 和系统 Git 验证模拟会话交接、同名仓库隔离、撤权和断开连接。对外发布前需在对应芯片上验收实际下载文件。各项检查通过后生成 `kada-website` 预览构件。工作流不使用签名凭据，不发布网站或 GitHub Release。
- 通过验收后，静态站点根目录应包含 `index.html`、`assets/`、`downloads.json` 和 `downloads/`。托管服务需要允许最大的单个 DMG 及全部文件的总大小。部署后逐项检查下载，核对 `downloads/SHA256SUMS.txt`，避免缓存将页面和包指向不同版本。

## 使用 GitHub Releases 托管二进制包

在与待发布标签相同的干净提交上，运行 `node scripts/package-site.mjs --github-release --files release-files --out release-pages`。该模式仍会生成本地下载目录和所有校验值。页面和下载清单指向本仓库内同版本标签的资产，GitHub 构建指南也固定到该标签。命令本身不联网或发布。

先用校验清单核对全部最终资产，上传 `release-pages/downloads/` 内的文件到对应的 GitHub 预发布，再核对线上文件大小和 SHA-256。部署到 gh-pages 时只提交 `.nojekyll`、`assets/`、`index.html` 和 `downloads.json`，无需将二进制包放进 Git。没有发行签名时保留预览提示。

## 外部模型验收

推送到修复分支时，仅在最后一条提交说明含 `[model-check]` 时运行 GitHub Models 验证。使用任务自带的临时令牌和两个固定的合成交接样例，核对文件路径、待办代号和测试执行状态。构建后可先运行 `node scripts/check-model-handoff.mjs --offline` 检查两条 Hook 内容与隔离。该命令不请求模型。
