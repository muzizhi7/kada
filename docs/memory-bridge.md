# 用 Kada 在本机的 Agent 之间共享记忆

下文主要说明项目级授权。控制台全局接入默认只读，可访问所有工作区的工作记忆。会话读取和模型处理请分别在「连接」授权，详见[隐私说明](PRIVACY.md)。Kada 从[已支持的本地文本和登记的导出](local-discovery.md)提取线索，按来源和范围保存在你的数据目录。切换工具后，接入的 Agent 可以读取相关偏好，接续你主动分享的任务。实时读取需要客户端支持本地 MCP stdio 并实际调用工具。其他助手可通过[记忆目录登记、摘要导入和导出](agent-memory-sources.md)交换信息。下方 CLI 命令输出供手动配置的内容。通过控制台接入时会写入勾选工具的本地配置，原文件会先备份。

## 第一次接入

在 Kada 源码目录使用 Node.js 24.7 或更高版本。首次安装运行 `npm ci --ignore-scripts`，更新源码后运行 `npm run build`。以下命令假设你要关联当前仓库，其他项目请把 `"$PWD"` 换成其绝对路径。

```sh
node dist/cli.js memory list --workspace "$PWD"
node dist/cli.js memory connect editor --workspace "$PWD"
```

如果当前目录的 `.env` 暂不可用，可为 memory 子命令追加 `--no-env-file`。此时请确保原来在该文件中指定的数据目录已通过环境变量 HARNESS_DATA_DIR 或 `--config` 提供，以免操作另一个记忆库。

第二条命令只给名为 `editor` 的连接开通读取。把输出的 `mcpServers` 下对应条目合并到该客户端的**私有项目配置**。使用其他格式时，分别填写输出中的 command、args 和 env。保留客户端原有条目。输出含明文令牌，避免写入仓库、聊天、截图或公开日志。源码开发也可用 `npm run --silent harness -- memory …`，这时客户端启动依赖本机的 tsx。

客户端重新连接后，可让它调用 `memory_context`，只复述相关偏好和当前项目约定，并保留不确定性。结果为空时检查 `memory list`、项目路径、领域和 `discovery` 设置。两个客户端使用独立连接名。需要另一端提出更正、交接任务时，可为它单独授权。

```sh
node dist/cli.js memory connect reviewer --workspace "$PWD" --write --handoff
node dist/cli.js memory connections
node dist/cli.js memory revoke reviewer
```

- 每个名字绑定一个目录所属的最近 Git 仓库根，非仓库使用真实目录。同名重建会轮换令牌，旧进程下次调用失效。连接绑定的是授权项目，无法验证客户端实际打开的目录。请按项目配置，避免同一凭据用于多个工作区。
- 默认提供 `memory_profile`（全局画像）、`memory_context`（当前项目与偏好）、`memory_search`（必填 query 的关键词检索）。可传 domain，默认 work，general 只查通用信息。life 需连接另开 `--life`。默认最多返回 6 条，limit 可设 1 到 12。partial 提示截断或来源限制。
- `--write` 增加 `memory_remember` 和 `memory_correct`，只能提议。前者需要 text，默认 project 和 work，支持显式 scope 为 global。后者需要工具返回的 id 和替换内容 text。每条最长 640 个 UTF-16 代码单元。外部客户端不能批准、忘记、开启归档或改权限。
- `--handoff` 增加 `memory_handoff`，默认读该项目最近 5 条，可按 id 查一条。配合写入权限，可用 `memory_remember` 传入 `handoff: true`、work 和 project 提议交接。
- npm 包通常使用 `~/.kada`，源码及已有项目配置可能使用 `.harness`。自定义时始终在同一目录使用相同的 `--config` 或 HARNESS_DATA_DIR。连接按绝对路径启动，无需另开记忆后台。路径迁移后重新生成配置。配置文件设置 `"discovery": false` 会让该配置下的连接下次调用失败，已有数据保留。若要永久断开请撤销连接。

## 纠正与忘记

macOS 原生菜单的“用户记忆…”可搜索、查看证据、编辑文字与领域、忘记、处理提议、撤回交接、查看和撤销连接、切换原文归档。也可在终端操作。下面的 ID 取自对应列表。

```sh
node dist/cli.js memory list "回复"
node dist/cli.js memory edit <记忆ID> "请用简短的中文回复" --domain general
node dist/cli.js memory edit <线索ID> "这个项目提交前运行单元测试" --workspace "$PWD" --domain work
node dist/cli.js memory forget <记忆ID>
node dist/cli.js memory pending
node dist/cli.js memory approve <提议ID>
node dist/cli.js memory reject <提议ID>
node dist/cli.js memory archive off
```

请将尖括号及其中内容整体替换。list 是所有者视图，包含其他项目和待核实线索。`--workspace` 在 list 时触发项目来源刷新，在 edit 时把一条未绑定的线索限定到该项目。已绑定的项目不能直接切换。领域可选 general、work、life、unknown，待分类条目不提供给外部连接。

同一领域、相同范围和项目中的同文记忆合并显示，保留多个引用。编辑或忘记会阻止同文线索再次导入，匹配时规范化 Unicode、大小写和空白。用户明确给出的简短或详细、中文或英文回复偏好优先于识别出的相反表述。原有冲突仍可在本地核对。复杂条件、同义改写、未标项目或领域的自然语言可能判断错误。忘记停止召回，保留原文件、旧证据、历史快照和原会话，无法删除其他客户端已经收到的副本。

## 交接一项任务

从已运行的同构建版本 Kada 后台读取指定任务。先看预览，确认内容适合共享后再发布。

```sh
node dist/cli.js memory share <任务UUID> "检查生成的报告是否包含来源"
node dist/cli.js memory share <任务UUID> "检查生成的报告是否包含来源" --yes
node dist/cli.js memory handoffs
node dist/cli.js memory withdraw <交接ID>
```

摘要按发布时的任务状态生成，包含目标、计划、最近交付、产物、验证结果、阻塞与下一步中已有的字段。不会复制整段对话或附件。目标和路径也可能含敏感内容。发布后同项目获交接权限的所有连接均可查看，Kada 内可要求 Pi 通过 `user_memory_handoff` 继续。接收端需要核对实际文件、权限和当前指令。交接不转移模型会话、执行权限或预算，也不会自动启动任务。

## 数据边界与验证

外部读取仅返回筛选后的片段、提供方和观察时间。环境类别、仅靠目录编码推断的项目、无法绑定的项目线索和未经用户确认的全局工作或生活材料默认不外发。来源中的通用偏好和明确绑定项目的材料可以作为参考返回，仍需核实。片段自身可能包含文件路径或未识别的隐私。使用者应只连接可信工具。相同系统账户下拥有文件或终端权限的程序仍可能直接读取文件。模型、客户端日志和同步策略见[隐私说明](PRIVACY.md)。

可用 `node_modules/.bin/tsx --test test/memory-bridge.test.ts` 复查多进程接入。评估实际收益时，用相同模型、工具与权限的原生 Pi 做对照，记录换 Agent 后重新解释偏好的次数、错误带入其他项目或生活信息的次数、交接后首步是否正确、任务完成率和额外 token。协议和隔离测试无法直接证明这些收益。
