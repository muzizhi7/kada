# 把不同助手的记忆带到 Kada

适用于未发布的 0.8.1 源码。以下区分产品公开能力、在本机观察到的路径和 Kada 已实现的接入方式。即使桌面安装了某个助手，也可能只有云端保存了记忆。

## 先看支持范围

| 助手 | Kada 可以获取的内容 | 接入条件与限制 |
|---|---|---|
| [Antigravity](https://antigravity.google/docs/rules/) | 自动发现本机全局和当前项目的指导文件，以及明确声明 `trigger: always_on` 的规则 | [学习结果](https://antigravity.google/docs/commands/learn/)写入支持的规则文件后可见。跳过条件规则、无触发方式的模块、嵌套目录和远程工作区 |
| [WorkBuddy AI](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Memory) | macOS 5.12.5 本机观察到一组账号记忆和用户资料，匹配时自动发现 | 仅核对过目录结构。升级后路径可能变化。多账号或文件不成对时，手动登记自己的文件。[客户端连接](https://open.workbuddy.cn/docs/connector)另行配置 |
| [ZCode](https://zcode.z.ai/cn/docs/memory) | 自动读取[全局指导文件](https://zcode.z.ai/cn/docs/agents)。项目索引 MEMORY.md 和同目录的单条记忆可持续刷新 | 在设置的记忆页核对设备和工作区。登记对应文件夹必须指定项目，不按内部 ID 猜测项目 |
| [Kimi Code CLI](https://www.kimi.com/code/docs/kimi-code-cli/configuration/data-locations.html) | 自动发现 `~/.kimi-code/AGENTS.md`、共享的 `~/.agents/AGENTS.md` 和项目指导文件 | 与 Kimi 聊天产品的记忆空间分开 |
| [Kimi 聊天](https://www.kimi.com/help/features/memory-space) | 从设置中的个性化、记忆、记忆空间导出。用下方命令登记可读文本，或导入整理过的摘要 | 入口随版本变化。压缩包要先解压并筛选。不会自动解析整包账号导出 |
| [豆包](https://o.doubao.com/) | 在产品内核对已有记忆，复制自己选定的文字或请助手整理摘要 | 尚未确认稳定、公开的本机记忆文件或批量读取接口 |
| [Muse](https://muse.ai/security-and-privacy) | 如指 muse.ai 的个人助手，可查看云端 MEMORY.md 或询问它记得什么，将选定内容保存到本机 | 云端虚拟机里的文件需要先取回。其他同名产品可走通用入口 |
| [Grok Bot](https://docs.grok.com/grok-bot/faq) | 询问助手已记住的内容，核对后导入摘要 | [Grok Bot 的 stdio](https://docs.grok.com/grok-bot/mcp) 在其云电脑运行，无法直接启动这台 Mac 上的 Kada |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/user-guide/which-file-does-what.md) | 自动发现 `~/.hermes/memories/USER.md` 和 `MEMORY.md` | 默认用户目录，其他配置单独登记 |
| [nanobot](https://github.com/HKUDS/nanobot/blob/main/docs/memory.md) | 自动发现 `~/.nanobot/workspace/USER.md` 和 `memory/MEMORY.md` | 不读取角色文件或 HISTORY.md |

其他内置来源见[本机发现清单](local-discovery.md)。Antigravity 扫描 `~/.gemini/`、`~/.gemini/config/`、工作区到仓库根目录及各层 `.agents/` 的 AGENTS.md 和 GEMINI.md。模块目录为全局 `~/.gemini/config/rules/` 和各层 `.agents/rules/`、`.agent/rules/` 的直属 Markdown 文件。共用的文件只登记一次，来源可能显示 Gemini、Codex 或 shared。已有 Codex override 优先级保留。

WorkBuddy 的两个相对用户目录路径为 `.workbuddy-ai/memory/<UUID>_memory.md` 和 `.workbuddy-ai/user-<UUID>-personal/USER.md`。只用同一 UUID 匹配。Kada 无法核实桌面登录状态，共用操作系统账号时请特别注意。ZCode 全局指导文件为 `~/.zcode/AGENTS.md`。

## 有本地记忆文件的助手

在 Kada 源码目录运行 `npm run build`。以下示例中的路径替换成实际路径。沿用原来的数据目录和配置。若不依赖当前目录的 .env，可为 memory 命令加 `--no-env-file`。

```sh
node dist/cli.js memory sources --workspace "$PWD"
node dist/cli.js memory register zcode "/path/to/zcode/memory" --workspace "$PWD"
node dist/cli.js memory register kimi "/path/to/reviewed-preferences.md" --domain general
node dist/cli.js memory register my-agent "/path/to/dedicated-memory-folder" --domain life
node dist/cli.js memory imports
node dist/cli.js memory unregister "/path/to/dedicated-memory-folder"
```

- `sources` 刷新记忆并列出本机来源元数据和跳过提示，会读取正文并生成本地快照。输出含私有路径和账号标识，请勿直接公开。`imports` 只列手动登记。
- `register` 表示信任选定的本地来源。它会在下次刷新时直接成为待核实线索，符合共享规则的片段可能被接入的 Agent 读取。全局默认 unknown，项目默认 work。没有常驻监听。取消登记后，下次刷新会停用仅靠该登记采集的线索，保留历史快照、已确认的独立记忆及内置发现规则。
- 登记单文件或**只放记忆的专用目录**。只读第一层的 .md、.mdc、.txt，最多 128 份，跳过链接和常见隐藏、历史、日志、角色、日期及凭据文件名。文件名过滤无法判断正文用途，避免登记下载目录、聊天导出目录或整个工作区。文件来源的大小及脱敏限制见[本机发现](local-discovery.md)。

## 云端助手和没有 MCP 的客户端

请原助手只列出已经确认且长期有效的偏好，每行一条，分别整理通用、工作、生活和各项目内容。剔除凭据、临时指令、无关个人信息和猜测。核对剪贴板或文本文件后，每次导入一个范围。

```sh
pbpaste | node dist/cli.js memory import grokbot --domain general
node dist/cli.js memory import muse --domain work --workspace "$PWD" < reviewed.txt
node dist/cli.js memory import doubao --domain life < personal.txt
node dist/cli.js memory pending
node dist/cli.js memory approve <提议ID>
node dist/cli.js memory reject <提议ID>
```

每批最多 64 KiB UTF-8 文本、100 行记忆，每条最多 640 个 UTF-16 代码单元。忽略空行和 Markdown 标题，支持普通列表。同来源同范围的相同待审提议去重。检测到常见凭据、代码围栏、超限或缺少项目绑定的明显项目线索时整批拒绝。审批前不进入召回。也可在 macOS 伙伴的用户记忆菜单审核。

换助手时，优先使用[按项目授权的本机 MCP](memory-bridge.md)。[MCP 工具](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)需要对方实际调用，不能直接取得对方全部私有记忆。无法使用本机 MCP 时，可生成一份文本供本人预览并自行粘贴。

```sh
node dist/cli.js memory export
node dist/cli.js memory export --domain work --workspace "$PWD"
node dist/cli.js memory export --domain life
```

每次只输出指定领域的至多 12 条可共享记忆，默认仅全局通用偏好。指定工作区后可包含该项目以及同领域的全局内容。不会附加证据文件路径或令牌，正文仍可能含敏感信息。命令只写标准输出，不上传、不写剪贴板。粘贴出去的内容由接收方保管，撤销本地连接无法收回。无需公开本机服务端口。
