# Kada

[![checks](https://github.com/muzizhi7/kada/actions/workflows/ci.yml/badge.svg)](https://github.com/muzizhi7/kada/actions/workflows/ci.yml)

**换个 Agent，不用从头介绍自己。**

Kada 是你放在本机的跨 Agent 记忆库。它把散落在不同助手里的偏好、项目约定和任务进度整理到一起。你能查到每条记忆的出处，改掉过时的内容，决定哪些助手可以读到它。

[English](README.en.md) · [支持的助手](docs/agent-memory-sources.md) · [接入与交接](docs/memory-bridge.md) · [数据与权限](docs/PRIVACY.md) · [使用手册](docs/USAGE.md) · [MIT](LICENSE)

> 跨 Agent 记忆功能在 `main` 分支的 0.8.1 源码中。请从源码运行，[v0.8.0-alpha.1 预览包](https://github.com/muzizhi7/kada/releases)尚未包含这些功能。

## 从一个助手换到另一个助手

比如，你习惯先看结论，再看细节。手头的项目要求提交前跑一遍测试。你在 Codex 里完成了修复，想换另一个助手继续验证。

| 你希望它知道什么 | Kada 怎么处理 |
| --- | --- |
| “先说结论” | 你可以把它确认为通用偏好，接入的助手就能在不同项目里参考它。 |
| “提交前跑哪些测试” | 将约定绑定到这个项目。其他项目的连接读不到这条项目记忆。 |
| “修到哪里了” | 你核对并分享任务摘要。获准交接的助手能看到已完成的步骤、验证结果和下一步。 |

Kada 会[发现支持的本地文本](docs/local-discovery.md)，包括 Codex、Claude Code 和 WorkBuddy 的部分记忆，以及 Antigravity 等工具的规则。你也可以登记 ZCode 的项目记忆目录，或导入从 Kimi、豆包、Muse、Grok Bot 等助手整理出的摘要。**云端内容需要你主动带回来**，Kada 不登录这些账号或抓取聊天记录。

接收方可通过本机 MCP 按项目读取相关片段，写入提议由你审核。没有本机 MCP 的助手也可以使用你选定并导出的文字。已经分享的副本无法远程收回。

## 先试记忆功能

本地记忆库支持分层 `PROFILE.md` 与 Copy Pack 导出、托管标记块写回（`codex`/`claude`/`gemini`/`antigravity`，支持 `--undo` 撤销）、按预算渐进披露的本机 MCP、零模型增量夜间蒸馏（`memory dream` / 定时 `dream`），以及编辑/遗忘/审批一键撤销（`memory undo`）。

只需 **Node.js 24.7+** 和 npm，管理记忆无需模型密钥。在本地可信目录运行以下命令。最后一条会读取支持的记忆文件，在本机保存快照并列出来源路径。

```sh
git clone https://github.com/muzizhi7/kada.git
cd kada
npm ci --ignore-scripts
npm run build
node dist/cli.js memory sources
```

查看偏好、导出 Copy Pack、托管写回其他 Agent、增量整理或一键撤销：

```sh
node dist/cli.js memory list "回复"
node dist/cli.js memory export --pack --workspace "$PWD" --handoff
node dist/cli.js memory sync claude --yes           # 仅写入托管标记块，可用 --undo --yes 撤销
node dist/cli.js memory dream --yes                 # 零模型增量整理，删除只作待确认提案
node dist/cli.js memory undo                        # 一键撤销最近一次编辑、遗忘或审批
```

没有可共享的条目时，先检查来源、确认偏好或导入摘要。[连接第一个 Agent](docs/memory-bridge.md) · [登记目录与导入导出](docs/agent-memory-sources.md)

## 也可以让 Kada 继续做事

![Kada 的待机、工作和交付状态](docs/images/kada-states.png)

Kada 通过 Pi 在终端、macOS 桌面或 Windows 原生客户端继续推进任务，把已有的偏好和项目约定用到实际交付中。

- **确认一次，再推进任务**：自然语言整理要求，明确产物、授权范围、验收条件和预算。
- **后台执行与接回**：退出聊天后已确认任务继续；支持暂停、恢复、取消和费用查看。电脑与服务需保持运行。
- **带证据交付**：运行已有检查，绑定检查时的输入与产物版本；缺文件或检查失败时在预算内修正。
- **复用你的工作方法**：Pi 原生 Skills 按需读取；首次启动可发现已有 Agent 配置、Skills 和插件清单。插件仅列清单，不自动启动。
- **桌面伙伴**：C6 双模块像素角色，支持中文输入、添加资料、预算确认和打开交付物；可改名字和造型。
- **原生交接栏（主分支）**：直接聊天、内联查看记忆来源、调整并确认任务约定；执行收起后安静交付。[原生界面与验证](docs/verification-2026-11-03-handoff.md)

执行、模型接入、会话、压缩、持久化、恢复与子 Agent 都复用 **Pi 1.4.0**。Kada 增加目标衔接、任务预算、交付检查和本地入口。[产品范围](SPEC.md)

### 启动任务助手

完成源码安装后，macOS 用户可运行 `npm run pet`。点“开始了解我”，Kada 会把本机所有可用的助手记忆和规则（含个人和项目内容）分批发给已配置的模型，可能按用量计费。没有模型时会在原页展开配置。每步结果保存在本机。使用同一模型时，Kada 会复用未变的批次，只补充分析有变化的批次和相关汇总。整理期间可查看进度、暂停或收起窗口。完成后先读“我对你的理解”，再展开各项目的细节和来源。也可以跳过引导，直接聊天。详见[桌面伙伴](docs/desktop-pet.md)。

桌面设置会将密钥以明文保存在数据目录的 `desktop-model.json`（权限 `0600`），请避免同步该目录。若要跳过读取项目的 `.env`，运行 `npm run pet -- --no-env-file`。

也可直接在 Kada 目录配置模型。终端入口无需 Swift，桌面伙伴需要 **macOS 13+** 和 Apple Swift 命令行工具。Linux 已配置 CI。Windows 本地试用版使用原生 WinForms 客户端和 Node.js 24.24.0，详见[Windows 构建](desktop/windows/README.md)。模型费用由你的供应商收取。

```sh
# 首次使用时创建；已有 .env 时保留原文件
cp -n .env.example .env
```

用 `npm run harness -- models [provider]` 查看已安装 Pi 的模型目录。在 `.env` 填写供应商、模型 ID 和对应密钥，例如：

```dotenv
MODEL_PROVIDER=deepseek
MODEL_ID=deepseek-flash
DEEPSEEK_API_KEY=replace_with_your_own_key
```

再启动一个入口：

```sh
npm run chat                 # 终端；自动启动或连接本地后台
npm run pet                  # 可选：macOS 原生 Kada，首次按需编译
```

在其他目录使用时指定项目路径，或在项目目录运行 `npm run chat -- --workspace /absolute/path/to/work-copy`。

主分支新增：终端和桌面默认普通对话，问答、记忆交流和结束语直接回复，不创建 Goal。请求实际交付时才在同一 Pi 会话内准备任务说明，确认后执行；历史任务保持原流程。升级后需重启后台与桌面入口，新建对话使用这一行为。

你可以这样开始：

> 把 incoming 的资料整理成可交接目录和清单，保留原件、隐藏文件和空文件。先说明如何核对遗漏、重名与失败项，总费用最多 0.25 美元。

> 阅读这个项目和缺陷描述，做最小修复，保留原有测试和其他行为。先确认允许修改的范围、核对命令与预算，再执行。

说明完整展示后回复“确认开始”或 `/confirm`。普通阶段切换无需反复说“继续”；真实阻塞和预算耗尽会提示。配置和全部命令见[使用手册](docs/USAGE.md)。

### 先离线看看

```sh
npm run demo
```

此演示使用脚本化模型，运行真实 Pi、文件、进程与 SQLite，不调用线上模型。它验证机制，不代表真实模型的完成率。

<details>
<summary>桌面入口预览（原生窗口，脚本化测试数据）</summary>

<img src="docs/images/kada-desktop.png" width="410" alt="Kada native desktop window" />

</details>

## 当前边界

- **本地执行，线上模型**：任务读取的材料可能发送给选定模型供应商。本机存储不等于离线推理。[数据与权限](docs/PRIVACY.md)
- **终端使用当前用户权限，没有 OS 沙箱**。先用工作副本试用；工作目录与验收器路径检查不构成终端权限隔离。
- **检查通过只证明检查覆盖的事实**，不能保证所有业务语义正确。模型自检、命令核验和独立评审分别呈现。
- 费用是 Pi usage 的估算；在途请求可能越过额度，供应商账单为准。`/resume` 使用剩余预算；`/refill` 显式追加预算。
- 自动学习默认关闭；真实 computer-use 默认关闭。桌面伙伴本身不操控其他应用。
- 小样本对照尚未证明稳定优于 Pi、普遍省钱或有效小时级可靠性。[实验记录](docs/experiments/2026-11-01-office-code-results.md) · [路线图](docs/ROADMAP.md)

## 验证与贡献

```sh
npm run check
npm audit --audit-level=moderate
npm run test:pet              # macOS 原生窗口联调，不调用线上模型
```

2026-12-19 本地试用增量的最新测试结果与范围见[能力验证](docs/verification-2026-12-19-alignment.md)。历史原生核心、中文输入和定制检查仅代表各自记录的构建。远端 CI 的实际结果以仓库 Actions 为准。带线上模型的脚本可能计费，参阅[贡献说明](CONTRIBUTING.md)。

欢迎用自己的真实工作副本试用，反馈可用交付、人工纠正、费用，以及是否愿意再次使用。[提交问题](https://github.com/muzizhi7/kada/issues/new/choose) · [安全报告](SECURITY.md) · [支持](SUPPORT.md)

## 文档

[使用手册](docs/USAGE.md) · [桌面伙伴](docs/desktop-pet.md) · [本机发现](docs/local-discovery.md) · [完整交接示例](examples/handover/README.md) · [变更记录](CHANGELOG.md)

## 许可证与致谢

Kada 源码和仓库自有角色素材使用 [MIT](LICENSE)。依赖、外部服务与实验下载材料保留各自条款，见[第三方说明](THIRD_PARTY_NOTICES.md)。感谢 [Pi](https://github.com/earendil-works/pi) 提供执行与会话基础，联网适配复用 DeepSeek API / 可选 Agent Reach。Kada 是独立社区项目。
