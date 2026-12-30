# macOS 下载包

Kada.app 在桌面显示可拖动的 3D 桌宠。首次启动时，桌宠展开读取权限提示。可先选择时间范围，默认全部历史。点「允许并自动更新」后，Kada 在本机整理对话和项目进度，收起窗口后仍会定期检查。点「暂不允许」不会读取历史。点桌宠查看最近进度，点项目名切换项目。只需连接接手的 Agent。首次配置后重启它，在同一项目目录新开对话。Antigravity 需要你说「用 Kada 查一下上次的进度，接着做」。支持自动获取的 Agent 在启用并信任钩子后可直接提出下一步要求。连接不负责同步代码文件。点菜单栏图标选择项目。按 Esc 或点小窗外部收起。右键打开菜单，可以隐藏桌宠、恢复桌宠、打开管理页或退出桌宠。屏幕位置、显隐和是否已展示引导保存在数据目录的 `desktop-pet.plist`。

小窗使用 macOS 自带的 WebKit 加载本机界面，与 Windows 共享引导和交接流程。每次展开时通过内嵌的 Node.js 请求一次性登录链接，使用非持久化网页会话。只有主动打开管理页、资料权限或连接设置时才打开默认浏览器。终端 `kada ui` 仍提供完整管理页。

支持 Apple Silicon 和 Intel 两个包，最低系统由各自的 Node 可执行文件决定。本版要求 macOS 13.5 或更高版本。请从 DMG 拖入应用程序目录，再打开应用。只读卷与临时转移路径不适合写入工具的长期连接配置。退出桌宠或关闭浏览器后，已有的本地后台继续运行。数据默认在 `~/.kada`。升级或删除前请保存任务，并按[使用说明](../../docs/USAGE.md)处理工具连接和后台。应用内提供 CLI，例如安装到标准位置后可用以下命令。

```sh
/Applications/Kada.app/Contents/Resources/kada/bin/kada stop --yes --no-env-file
```

## 构建预览包

在仓库根目录使用 macOS、Xcode 命令行工具及项目支持的 Node.js。以下命令将产物放到新建临时目录。

```sh
unset KADA_MAC_SIGN_IDENTITY KADA_NOTARY_PROFILE KADA_MAC_SIGN_ONLY
out=$(mktemp -d)
npm ci --ignore-scripts
npm run build
npm pack --ignore-scripts --pack-destination "$out"
node scripts/package-desktop.mjs --files "$out" --targets mac-arm64,mac-x64
```

`build.sh` 接收目标架构、只含生产代码和依赖的预组装目录、未占用的输出路径。预组装目录需要包含 `runtime/node` 和同版本的 `dist`、`node_modules`、`package.json`、授权文件及说明。三个环境变量都未设置时只作本机临时签名。预览镜像包含测试版提示，来自网络的应用可能被 macOS 阻止。

## 仅使用 Developer ID 签名

如要单独验证发行签名，在装有合格 Developer ID Application 证书与对应私钥的 Mac 上准备上节中的 npm 包，生成桌面包时改用以下命令。请用实际证书名替换示例值。

```sh
unset KADA_NOTARY_PROFILE
KADA_MAC_SIGN_ONLY=1 KADA_MAC_SIGN_IDENTITY='Developer ID Application: Example (TEAMID1234)' \
node scripts/package-desktop.mjs --files "$out" --targets mac-arm64,mac-x64
```

此模式签名应用、内嵌代码及 DMG，并验证签名和镜像。代码签名会请求 Apple 时间戳。不会调用公证服务或装订票据，系统仍可能阻止打开。不要将这类测试包标为已公证。

## Developer ID 发行签名与公证

在装有 Xcode 并开启 Gatekeeper 的 macOS 上构建。钥匙串需要包含有效的 **Developer ID Application** 证书与对应私钥，另需一个可用的 `notarytool` 钥匙串配置。Apple Development 和 Developer ID Installer 均不适用。参照 Apple 的[发行代码签名说明](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac)和[公证工作流](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow)准备。可通过 `security find-identity -v -p codesigning` 查找完整证书名称或 40 位 SHA-1 指纹，通过 `xcrun notarytool store-credentials` 在本机交互式保存公证凭据。请勿将私钥、密码或 App Store Connect 密钥存入仓库。

以下命令在新的输出目录构建两个架构，并将每个签名后的 DMG 提交给 Apple。请在已获授权的发行环境运行。将引号内的两个示例值替换成本机的身份与配置名。

```sh
unset KADA_MAC_SIGN_ONLY
out=$(mktemp -d)
npm ci --ignore-scripts
npm run build
npm pack --ignore-scripts --pack-destination "$out"
KADA_MAC_SIGN_IDENTITY='Developer ID Application: Example (TEAMID1234)' \
KADA_NOTARY_PROFILE='kada-notary' \
node scripts/package-desktop.mjs --files "$out" --targets mac-arm64,mac-x64
```

- 仅设置证书、给公证配置传入空值、同时指定仅签名和公证、证书不存在或名称有歧义时直接报错。可用指纹选择唯一证书。发行模式要求完整 DMG，禁止使用 `--app-only`。
- 脚本先签名原生模块和内嵌 Node，再签名应用。使用 Hardened Runtime 和安全时间戳，按 [TN3127](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements) 核验证书链。仅给 Node 开启 JIT，Intel 版 V8 额外需要可执行内存例外。不会沿用上游 Node 的调试权限。
- 脚本对最外层 DMG 签名，等待公证结果，收到 `Accepted` 后将票据装订到 DMG，再验证装订、签名、镜像及 Gatekeeper 的镜像打开和应用执行评估。全部通过才交付该架构的文件。请对装订后的最终文件计算下载校验值。
- 超时或拒绝后，使用构建输出中的提交 ID 运行 `xcrun notarytool log <提交ID> --keychain-profile <配置名>` 查看详情。超时后 Apple 仍可能在处理，可用 `xcrun notarytool info` 查询。两份包都通过后再更新下载页，另从实际下载地址在干净电脑上验收首次打开。

## 隔离验证

```sh
bash desktop/macos/smoke.sh "$out"/Kada-*-mac-arm64.dmg
bash desktop/macos/smoke.sh "$out"/Kada-*-mac-x64.dmg
```

分别在可运行对应架构的环境中执行。脚本临时挂载 DMG 并复制应用，验证签名，使用独立 HOME 和随机端口，在不显示窗口的 WKWebView 中验证一次性登录、首次引导、打开并返回时间范围选择和原生收起消息。再用替代的浏览器打开命令，确认管理页登录、UI 资源和后台关闭。该检查不覆盖真实拖动、跨屏定位或系统剪贴板。随后用内嵌 Node 和 Git 验证模拟会话交接、同名项目隔离、撤权和断开连接。不会操作现有客户端、请求模型或打开用户浏览器。Apple Silicon 上借助已安装的 Rosetta 运行 Intel 包无法覆盖 Intel 实机的所有差异。
