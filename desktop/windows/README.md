# Windows 桌面入口

原生 WinForms 客户端复用 Kada 的本机鉴权 API。执行、记忆、预算和恢复仍由现有 Pi 路径提供。宠物造型和默认数据位置沿用原 Windows 适配版。

## 编译与打包

- **仅编译桌面壳**：在 Windows PowerShell 中执行 `.\desktop\windows\build.ps1`（使用系统自带 `.NET Framework` C# 编译器，自动嵌入 `kada.ico`，产物在 `build/`）。
- **一键打包 `.exe` 安装程序与 `.zip` 便携包**：在仓库根目录执行 `.\desktop\windows\package.ps1`，脚本会自动完成前端/后端构建、编译 `KadaPet.exe`、安装精简生产 `node_modules`、内置 `runtime\node.exe`、运行隔离自检 `--self-test`，并输出到 `desktop\windows\release\`：
  - `Kada-<版本>-windows-x64-setup.exe`（需已安装 [Inno Setup 6](https://jrsoftware.org/isinfo.php)，可用 `winget install JRSoftware.InnoSetup` 安装；推送 `v*` tag 时 GitHub Actions 会自动构建发布）
  - `Kada-<版本>-windows-x64.zip`（绿色免安装便携包，内置 `node.exe`，解压双击 `KadaPet.exe` 即可运行）
  - `SHA256SUMS.txt`

不要把本机凭据或用户状态复制到发布包。

## 已接入能力

- 普通对话、任务说明与预算确认、交付查看，以及暂停/恢复/取消。
- 当前提案的批准或拒绝，提交显示时的提案 ID，拒绝理由返回原任务。
- 时间和文件等待状态，以及定时提醒（`reminder`）、夜间记忆整理（`dream`）和定时目标（`goal`）的创建与漏跑补跑。提醒与夜间整理均无需模型、0 费用。
- 分组收件箱：查看审批、交付、提醒和记忆复核提案；支持已读/撤销已读、本地时区安静时段与早/午/晚分组，双击记忆复核项可直接批准或拒绝。
- 画像与记忆轻操作：一键复制画像 Copy Pack、一键撤销上次记忆修改（Undo），以及“本机记忆授权”开关。

首次默认关闭本机扫描。用户在“更多能力 → 本机记忆授权”选择来源后，客户端启用配置并有序重启原后台，再调用现有授权接口。这个操作读取约定位置的本机材料，不运行模型整理，也不打开原始字节归档。原配置中的其他字段、模型凭据与任务目录保留。重启期间任务通过现有 Pi 持久化恢复。

## 隔离验证

`KADA_WINDOWS_DATA_DIR` 可以覆盖数据目录，必须是绝对路径。`KADA_WINDOWS_PORT` 只在生成新配置时使用。生产默认仍为 `%LocalAppData%/KadaWindows/data`。默认进程互斥锁与已安装旧版一致，隔离测试则按数据路径生成互斥锁。

`KadaPet.exe --self-test` 必须显式设置隔离数据目录。自检不会访问生产状态，启动隔离后台，创建一次无需模型的提醒，核对费用、收件箱已读撤销和全天安静保护，并绘制离屏截图。结束后通过鉴权接口关闭隔离后台。日志和图片写入该隔离数据目录。
