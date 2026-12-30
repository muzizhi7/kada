# Windows 桌面入口

原生 WinForms 客户端复用 Kada 的本机鉴权 API。执行、记忆、预算和恢复仍由现有 Pi 路径提供。宠物造型和默认数据位置沿用原 Windows 适配版。

## 使用下载包

选取与系统架构相符的 Windows ZIP（或 `-setup.exe` 安装程序）。建议 x64 环境准备 .NET Framework 4.8，ARM64 环境使用 Windows 11 和 .NET Framework 4.8.1。便携 ZIP 完整解压到固定的本地目录后双击 `KadaPet.exe`。请保留同目录的运行时、依赖和脚本。涉及 Git 仓库时需安装 Git。

## 从桌宠开始

- 首次启动时，桌宠展开读取权限提示。可先选择时间范围，默认全部历史。点「允许并自动更新」后，Kada 在本机整理对话和项目进度，收起窗口后仍会定期检查。点「暂不允许」不会读取历史。
- 点桌宠查看最近进度，点项目名切换项目。只需连接接手的 Agent。首次配置后重启它，在同一项目目录新开对话。Antigravity 需要你说「用 Kada 查一下上次的进度，接着做」。支持自动获取的 Agent 在启用并信任钩子后可直接提出下一步要求。连接不负责同步代码文件。
- 按住桌宠拖动可以换位置。再点一下、点击其他窗口或按 Esc 可以收起小窗。右键选择「隐藏桌宠，只留托盘」。位置和显隐设置保存在数据目录的 `pet-position.json`，下次启动仍生效。
- 单击系统托盘图标看最近项目。右键可以恢复桌宠、打开管理页或退出。资料与权限、Agent 连接和完整对话留在管理页。命令行参数 `--open-chat` 仍可直接打开完整界面。

小窗使用系统的 [Edge WebView2 Runtime](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution)。缺少运行时或初始化失败时，启动仍会显示桌宠，主动点开后改用浏览器。浏览器模式请从托盘菜单切换桌宠显隐，使用浏览器的关闭按钮退出页面。

退出宠物后，已确认的任务仍可在后台运行。升级、移动或卸载前，请保存任务，在「连接 Agent」断开已接入的工具，右键托盘图标选择「停止后台并退出」。移动后重新接入，确保外部工具使用新路径。删除解压目录会保留本地数据。授权、历史记录和已签发的凭据应分别处理，见[隐私说明](../../docs/PRIVACY.md)。

## 编译

在仓库根目录用 Windows PowerShell 执行 `./desktop/windows/build.ps1`。脚本使用系统已有的 .NET Framework C# 编译器，自动嵌入 `kada.ico`，默认在 `desktop/windows/build/` 生成 AnyCPU 主程序和 `windows-host.mjs`。

完整运行目录还需包含同一次构建的 `dist/`、目标平台锁定版本的生产 `node_modules/`、`package.json` 及与目标架构相符的 `runtime/node.exe`。先在仓库根目录运行 `npm run build`。不要把本机凭据或用户状态复制到发布包。

### 打包 Windows 安装程序（`-setup.exe`）与便携包（`.zip`）

在仓库根目录执行 `.\desktop\windows\package.ps1`，脚本会自动构建 `dist/`、编译 `KadaPet.exe`、裁剪非运行文件、运行隔离 `--self-test`，并在 `desktop/windows/release/` 输出 `Kada-<版本>-windows-x64-setup.exe`（需已安装 [Inno Setup 6](https://jrsoftware.org/isinfo.php)）、`Kada-<版本>-windows-x64.zip` 与 `SHA256SUMS.txt`。

### macOS 或 Linux 交叉编译

使用本地 .NET 9 或 10 运行时，并将微软发布的 [Roslyn 5.0.0](https://www.nuget.org/packages/Microsoft.Net.Compilers.Toolset/5.0.0) 与 [.NET Framework 4.8 参考程序集 1.0.3](https://www.nuget.org/packages/Microsoft.NETFramework.ReferenceAssemblies.net48/1.0.3) 两份 NuGet 包解压至临时目录。以下命令假设两者分别位于 `$tools/csc` 和 `$tools/refs`，运行时位于 `$tools/dotnet`。

```sh
DOTNET="$tools/dotnet/dotnet" \
KADA_CSC_DLL="$tools/csc/tasks/netcore/bincore/csc.dll" \
KADA_NET48_REFS="$tools/refs/build/.NETFramework/v4.8" \
sh desktop/windows/build-cross.sh
```

编译工具和参考程序集只在构建时使用，不随产品分发。交叉编译后仍需在目标系统验证。

## 为 Windows 发布版签名

在有 Windows SDK 和发行证书的受控 Windows 主机上操作。先编译，再签名，最后将同一个已签名的 `KadaPet.exe` 放入两个架构的压缩包。重新编译会改变文件内容，需要重新签名和验证。

在签名账户的 Windows 证书库中配置带代码签名用途的有效证书和可用私钥。为该进程设置 `KADA_WINDOWS_CERT_THUMBPRINT`，值为证书的 40 位十六进制指纹。不要将私钥文件、密码或密钥服务凭据写入仓库。默认使用 `CurrentUser\My`，机器证书可加 `-StoreLocation LocalMachine`。

```powershell
./desktop/windows/sign.ps1 -Path ./desktop/windows/build/KadaPet.exe
```

脚本用 [Windows SDK SignTool](https://learn.microsoft.com/windows/win32/seccrypto/signtool) 对副本签名，文件摘要与 RFC 3161 时间戳摘要均为 SHA-256。签名阶段需允许访问时间戳服务，默认使用 DigiCert，也可用 `-TimestampUrl` 指定服务。仅在签名、证书指纹和时间戳校验通过后才替换原文件。普通候选构建不访问签名证书。

## 已接入能力

- 普通对话、任务说明与预算确认、交付查看，以及暂停/恢复/取消。
- 当前提案的批准或拒绝，提交显示时的提案 ID，拒绝理由返回原任务。
- 时间和文件等待状态，以及定时提醒（`reminder`）、夜间记忆整理（`dream`）和定时目标（`goal`）的创建与漏跑补跑。提醒与夜间整理均无需模型、0 费用。
- 分组收件箱：查看审批、交付、提醒和记忆复核提案；支持已读/撤销已读、本地时区安静时段与早/午/晚分组，双击记忆复核项可直接批准或拒绝。
- 画像与记忆轻操作：一键复制画像 Copy Pack、一键撤销上次记忆修改（Undo），以及“本机记忆授权”开关。

首次默认关闭本机扫描。可以在「资料与权限」中分别选择读取规则、笔记、本机会话或允许向当前模型发送会话片段。传统应急窗口的「更多能力 → 本机记忆授权」只支持规则和笔记，提交会关闭两项会话权限。旧配置如果完全禁用了本机发现，传统窗口在用户确认后会启用该配置并重新启动后台。

## 隔离验证

在 Windows x64 上，`npm run test:package` 需要 PowerShell 7（`pwsh.exe`）。它会在临时目录中构建便携包，运行 `--self-test`，再用 ZIP 读取器检查包内的启动程序、运行时和控制台文件。此检查跳过安装程序，无需 Inno Setup。

`KADA_WINDOWS_DATA_DIR` 可以覆盖数据目录，必须是绝对路径。`KADA_WINDOWS_PORT` 只在生成新配置时使用。生产默认仍为 `%LocalAppData%/KadaWindows/data`。默认进程互斥锁与已安装旧版一致，隔离测试则按数据路径生成互斥锁。

在对应架构的 Windows 环境解压完整 ZIP，从仓库根目录使用 PowerShell 7.2 或以上版本运行以下命令。请把路径换成解压后的目录。ARM64 机器改用 `-Architecture arm64`。验证发行版时加 `-RequireSignature`，若设置了 `KADA_WINDOWS_CERT_THUMBPRINT`，脚本也会核对发行证书指纹。

```powershell
./desktop/windows/verify.ps1 -PackageDirectory C:\test\Kada -Architecture x64 -ReportPath C:\test\x64.json
```

验证脚本在运行前检查主机、内置 Node 的架构和所选测试参数。旧版缺少测试参数时会直接拒绝，避免打开正常桌面或浏览器。每项原生测试使用单独的临时数据目录，结束后清理。随后使用 ZIP 内置 Node 和系统 Git，在全新临时目录测试登录、模拟会话交接、同名仓库隔离、撤权以及断开工具。

- `--self-test` 启动隔离后台，核对首次引导条件、不同缩放比例和显示器下的小窗定位、消息来源限制、授权默认值、一次性登录与工作台、无需模型的提醒、费用、收件箱已读撤销和全天安静保护，并绘制离屏截图。结束后通过鉴权接口关闭后台。默认限时 180 秒，可用 `-TimeoutSeconds` 调整。
- `--window-test` 打开真实 WinForms 伙伴窗口并绘制。脚本检查系统返回的主窗口句柄和窗口自身记录的句柄是否匹配，随后请求关闭并等待正常退出。此项不启动托盘、WebView2 和外部浏览器，不覆盖网页交互。
- 在安装了 WebView2 的交互式 Windows 会话中，给 `verify.ps1` 加上 `-WebView2` 可再运行 `--companion-test`。它在真实 WebView2 小窗中完成登录、查看权限、打开并返回时间范围选择和点击收起，随后核对授权仍在等待。测试不会操作系统剪贴板。缺少运行时或小窗未就绪会失败，不回退到外部浏览器。

人工验收时再检查拖动到另一台显示器、点外部收起、隐藏后重启、从托盘恢复，以及无 WebView2 时的浏览器回退。

`-ReportPath` 可选。所有检查成功后写出架构、主程序 SHA-256 和签名核验结果。仅在指定 `-RequireSignature` 并通过验签时，报告中的 `signed` 字段才为 `true`。
