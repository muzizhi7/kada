# Windows 桌面入口

原生 WinForms 客户端复用 Kada 的本机鉴权 API。执行、记忆、预算和恢复仍由现有 Pi 路径提供。宠物造型和默认数据位置沿用原 Windows 适配版。

## 使用下载包

选取与系统架构相符的 Windows ZIP。建议 x64 环境准备 .NET Framework 4.8，ARM64 环境使用 Windows 11 和 .NET Framework 4.8.1。完整解压到固定的本地目录，双击 `KadaPet.exe`。保留同目录的运行时、依赖和脚本。工作台优先使用系统的 Edge WebView2，缺少运行时时尝试使用浏览器。涉及 Git 仓库时需安装 Git。

退出宠物后，已确认的任务仍可在后台运行。升级、移动或卸载前，请保存任务，在「连接」断开已接入的工具，右键托盘图标选择「停止后台并退出」。移动后重新接入，确保外部工具使用新路径。删除解压目录会保留本地数据。授权、历史记录和已签发的凭据应分别处理，见[隐私说明](../../docs/PRIVACY.md)。

## 编译

在仓库根目录用 Windows PowerShell 执行 `./desktop/windows/build.ps1`。脚本使用系统已有的 .NET Framework C# 编译器，默认在 `desktop/windows/build/` 生成 AnyCPU 主程序和 `windows-host.mjs`。

完整运行目录还需包含同一次构建的 `dist/`、目标平台锁定版本的生产 `node_modules/`、`package.json` 及与目标架构相符的 `runtime/node.exe`。先在仓库根目录运行 `npm run build`。不要把本机凭据或用户状态复制到发布包。

### macOS 或 Linux 交叉编译

使用本地 .NET 9 或 10 运行时，并将微软发布的 [Roslyn 5.0.0](https://www.nuget.org/packages/Microsoft.Net.Compilers.Toolset/5.0.0) 与 [.NET Framework 4.8 参考程序集 1.0.3](https://www.nuget.org/packages/Microsoft.NETFramework.ReferenceAssemblies.net48/1.0.3) 两份 NuGet 包解压至临时目录。以下命令假设两者分别位于 `$tools/csc` 和 `$tools/refs`，运行时位于 `$tools/dotnet`。

```sh
DOTNET="$tools/dotnet/dotnet" \
KADA_CSC_DLL="$tools/csc/tasks/netcore/bincore/csc.dll" \
KADA_NET48_REFS="$tools/refs/build/.NETFramework/v4.8" \
sh desktop/windows/build-cross.sh
```

编译工具和参考程序集只在构建时使用，不随产品分发。交叉编译后仍需在目标系统验证。

## 已接入能力

- 普通对话、任务说明与预算确认、交付查看，以及暂停/恢复/取消。
- 当前提案的批准或拒绝，提交显示时的提案 ID，拒绝理由返回原任务。
- 时间和文件等待状态，以及定时提醒（`reminder`）、夜间记忆整理（`dream`）和定时目标（`goal`）的创建与漏跑补跑。提醒与夜间整理均无需模型、0 费用。
- 分组收件箱：查看审批、交付、提醒和记忆复核提案；支持已读/撤销已读、本地时区安静时段与早/午/晚分组，双击记忆复核项可直接批准或拒绝。
- 画像与记忆轻操作：一键复制画像 Copy Pack、一键撤销上次记忆修改（Undo），以及“本机记忆授权”开关。

首次默认关闭本机扫描。在工作台的「连接」中分别选择读取规则、笔记、本机会话或允许向当前模型发送会话片段。传统应急窗口的「更多能力 → 本机记忆授权」只支持规则和笔记，提交会关闭两项会话权限。旧配置如果完全禁用了本机发现，传统窗口在用户确认后会启用该配置并重新启动后台。

## 隔离验证

`KADA_WINDOWS_DATA_DIR` 可以覆盖数据目录，必须是绝对路径。`KADA_WINDOWS_PORT` 只在生成新配置时使用。生产默认仍为 `%LocalAppData%/KadaWindows/data`。默认进程互斥锁与已安装旧版一致，隔离测试则按数据路径生成互斥锁。

从已解压的完整目录，在新的 PowerShell 会话中运行以下命令。选用未占用的端口，数据目录使用空目录或尚未创建的路径。

```powershell
$env:KADA_WINDOWS_DATA_DIR = Join-Path $env:TEMP ("kada-test-" + [guid]::NewGuid())
$env:KADA_WINDOWS_PORT = "24317"
$test = Start-Process -FilePath ".\KadaPet.exe" -ArgumentList "--self-test" -PassThru -Wait
if ($test.ExitCode -ne 0) { throw "Kada self-test failed ($($test.ExitCode))" }
Get-Content (Join-Path $env:KADA_WINDOWS_DATA_DIR "windows-pet-selftest.log")
```

自检启动隔离后台，核对授权默认值、一次性登录与工作台、无需模型的提醒、费用、收件箱已读撤销和全天安静保护，并绘制离屏截图。结束后通过鉴权接口关闭隔离后台。日志和图片写入该隔离数据目录。退出码 2 表示未指定隔离目录、目录非空或互斥锁已被占用。
