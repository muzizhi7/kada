# 项目知识与结构化交接试用

2026-12-19 本地试用实现。CLI、本机鉴权 API、MCP 和 Windows 原生客户端已接入。安装版已升级，原配置、凭据、状态文件与宠物位置保留。此文描述本地工作副本，远端正式发行包以发布记录为准。

候选采集按项目默认关闭。管理、发布、读取、回滚和文件核查均无需模型。可选的模型整理使用现有 Pi 会话，只能读取所选证据、保存未发布草稿。

## 开始使用

以下命令在项目源码目录运行。`<项目目录>` 应为已存在的工作区。所有命令仍接受 `--config <配置文件>`。

```powershell
node dist/cli.js memory project capture on --workspace "<项目目录>"
node dist/cli.js memory project status --workspace "<项目目录>"
node dist/cli.js memory list
```

采集使用工作领域、当前项目的有效事实。项目外文件需要通过已有 `memory register` 显式登记并绑定该项目。引文、内容版本和当前登记均会重新核对。来源变化、被遗忘或取消登记后，依赖的知识停止展示。

`status` 的 `unavailableCandidates` 仅列出来源失效候选的 ID 与状态，不回传旧正文。仍可按 ID 拒绝待处理候选，释放待审容量。

Kada 的 `user_remember` 会为已开启的项目留下候选。内部 Agent 也可调用 `user_project_offer`，使用已有事实 ID 提出决定、约束、失败教训或未决事项。完成任务时主机记录结果边界和待写状态，采集失败可恢复。这种边界记录没有语义候选时，不能算作已经提取了决定。

## 无模型编辑与发布

手工提出候选的输入示例如下。`refs` 为当前项目的事实 ID，可从 `memory list` 查看。

```json
{"boundary":"manual-review-1","kind":"constraint","text":"发布时检查源码和编译入口。","refs":["<24位事实ID>"]}
```

```powershell
Get-Content -Raw -Encoding UTF8 offer.json | node dist/cli.js memory project offer --workspace "<项目目录>"
```

然后编辑草稿输入，使用返回的候选 ID。正文和适用条件可选。改写正文会保留推导标记。

```json
{"items":[{"candidateId":"<24位候选ID>","title":"发布入口核查","condition":"Windows 发布"}]}
```

```powershell
Get-Content -Raw -Encoding UTF8 draft.json | node dist/cli.js memory project draft --workspace "<项目目录>"
node dist/cli.js memory project preview <草稿ID> --workspace "<项目目录>"
node dist/cli.js memory project publish <草稿ID> --workspace "<项目目录>"
node dist/cli.js memory project publish <草稿ID> --workspace "<项目目录>" --yes
```

**草稿发布后会替换本项目当前知识集合。** 要保留的条目应一并选择。本轮没有自动合并已有版本或通用语义冲突处理。未加 `--yes` 的 publish 只返回预览。预览后相关来源、候选或当前知识版本变化会使旧草稿失效。历史版本保留。

```powershell
node dist/cli.js memory project history --workspace "<项目目录>"
node dist/cli.js memory project rollback <版本ID> --workspace "<项目目录>" --yes
node dist/cli.js memory project forget <条目ID> --workspace "<项目目录>"
node dist/cli.js memory project reject <候选ID> --workspace "<项目目录>"
node dist/cli.js memory project capture off --workspace "<项目目录>"
```

回滚继续应用最新遗忘与拒绝状态。停止采集会停止新增候选，已发布版本仍可读取。关闭本机记忆会拒绝新知识操作。历史文件仍在，逻辑遗忘不保证物理清除或撤回外部已读副本。

## 可选模型整理

先以 `{"ids":["<候选ID>"]}` 作为输入预览。

```powershell
Get-Content -Raw -Encoding UTF8 selected.json | node dist/cli.js memory project organize --workspace "<项目目录>"
```

核对返回的所选证据、模型和预算。将 `selectionDigest` 放入输入的 `digest` 字段，保留相同 `ids`，再使用 `--yes` 开始。此步骤需要同一构建的后台已经启动并配置模型。

```powershell
Get-Content -Raw -Encoding UTF8 selected-reviewed.json | node dist/cli.js memory project organize --workspace "<项目目录>" --yes
node dist/cli.js status <返回的任务ID>
```

任务状态的 `knowledgeDraft.id` 是草稿 ID。全部材料被排除时，ID 为空，仅保存报告。仍需使用前面的 preview 和 publish 明确发布非空草稿。整理任务不能接收新的普通续聊内容，修改选择后重新预览并创建整理任务。

模型工具仅有 `knowledge_sources` 和 `knowledge_draft`，无法调用 shell、文件写入或子任务。单任务最多发送 4 次请求，单请求输出上限 2,048 token，总 token 上限为配置与 16,000 中较小值，总时限为配置与 120 秒中较小值。费用沿用配置的任务限额。恢复保留已消耗用量与持久化请求次数。

Pi 1.4.0 的生成钩子异常只会被报告，不能用来阻止派发。因此本实现通过 Pi 公开 `Models` 接口的请求转换，实际派发前重新核对来源、剩余预算和请求次数。模型、凭据、调用及用量仍由原有 Pi 处理。请求中途产生的计费无法撤销，预算按提供商返回用量估算，可能出现单次在途超额。

## 分层召回

```powershell
node dist/cli.js memory project read index --workspace "<项目目录>"
node dist/cli.js memory project read detail --workspace "<项目目录>"
node dist/cli.js memory project read evidence --workspace "<项目目录>"
```

MCP 新增只读 `memory_knowledge`。项目由连接决定，支持 `level`、`ids`、`query`、`after`、`limit` 和 `maxBytes`。返回有效 JSON、实际字节数，以及需要时的 `partial`、`cursor` 或 `omittedIds`。单条超出预算时可选择该 ID 并提高 `maxBytes`，最高 32 KiB。工作领域的 `memory_context` 可附加短索引，原 `matches` 保留。general 与 life 不附加项目知识索引。

Kada 内部使用 `user_project_knowledge` 按相同层级读取。读取每次检查最新来源和控制，不保证通用同义搜索效果。外部连接仍默认只读，已有提议审批机制保留。

## 结构化交接

```powershell
node dist/cli.js memory share <任务ID> --structured
node dist/cli.js memory share <任务ID> --structured --yes
node dist/cli.js memory handoff inspect <交接ID> --workspace "<项目目录>"
```

文字摘要继续存在。额外包保存任务约定、相对路径、文件快照与历史检查，不传整段对话。含凭据或需要改写绝对路径的命令不共享。检查命令从不自动执行，历史 proof 不会导入接手任务。

本机核查返回文件一致、变化、缺失或无法核实。它只观察文件字节，始终返回 `executionVerified=false`。实际扫描最多 32 个声明路径、256 个文件、64 MiB 和 5 秒，任一预算耗尽后停止扫描。时限在文件系统调用之间检查，不能打断操作系统阻塞的单次调用。

## 本机 API

所有新路由沿用本机 Bearer token、Origin 检查和 64 KiB 请求上限。

| 路由 | 方法及输入 |
|---|---|
| `/v1/project-knowledge` | POST，`workspace` 和严格校验的 `request` |
| `/v1/project-knowledge/organize` | POST，`workspace`、`ids`、`digest` 和 `confirmed=true` |

API 发布或回滚同样需要外层 `confirmed=true`。完成边界 `record` 由主机处理，owner API 不允许伪造边界。

## 数据与当前限制

仅在首次新状态写入时迁移 `user-memory.json` 到 schema 2，已有 schema 1 文件先备份。首次全新数据目录没有旧文件可备份。查询和关闭默认不强制迁移。不可变知识对象保存在原 `local-context/project-knowledge`，继续使用原记忆目录锁。

旧程序不能读取 schema 2。禁止旧版本与新版本同时写同一数据目录，也不要用迁移前备份覆盖当前用户决定。当前未提供 schema 1 降级导出命令。

已实现选定材料的定时整理、时间或文件等待、确定性提醒、版本差异、逐项处置报告和 Windows 入口。强制终止后的等待及提醒恢复有专项覆盖。尚未验证真实模型质量、供应商费用、物理断电、完整 Windows 文件占用与目录联接矩阵、高 DPI 或长时间运行。自动矛盾检测只产生建议，由主人决定，未验证准确率。


## 有效期、复核与矛盾

`memory project validity|reconfirm|conflict|resolve|diff` 从标准输入读取严格 JSON。Windows“维护与冲突”通过候选、日期、冲突和版本表单提供同一接口。修改有效期保留停用决定，恢复需显式重新确认。后端拒绝输入时保留表单内容供修正。复核到期和失效条目停止注入，遗忘与拒绝在回滚后继续生效。整理报告可包含选定条目间的矛盾建议，建议不会自动建立或解决主人冲突记录。

到期条目进入本地收件箱。普通续聊遇到相关话题时，最多每周追加一次可选复核建议，遵守安静时段，无新增模型请求。历史会话仍保存原消息，真实模型是否重复提问尚未验证。

## Git 核查与整理报告

```powershell
node dist/cli.js memory project git AGENTS.md --workspace "<项目目录>"
```

仅核查显式选择的最多八个文件与有限提交记录。累计读取预算为 8 MiB、十六次文件读取、五秒，返回正文最多 32 KiB。Git 提交说明与文件均作为未受信材料。模型需逐候选说明纳入或排除依据。Git 历史无法独立证明决定正确。

## 选定聊天或文档预热

创建一个 selection.json，仅填入自己选择的文本导出路径和来源名。

```json
{"provider":"selected-export","paths":["C:/selected/chat.txt"]}
```

```powershell
node dist/cli.js memory project quick-start selection.json --workspace "<项目目录>"
```

核对预览后，将返回的 selectionDigest 写入 selection.json 的 expectedDigest，再添加 `--yes`。最多五个 md、mdc 或 txt 文件，单个 256 KiB、合计 640 KiB。无模型调用，不扫描聊天数据库。原有未变项目规则保持来源身份，更新或取消登记会使旧证据失效。

## 项目迁移与单写者目录

```powershell
node dist/cli.js memory project export "<已有同步目录>" --workspace "<项目目录>"
node dist/cli.js memory project export "<已有同步目录>" --workspace "<项目目录>" --yes
node dist/cli.js memory project import "<包文件.kada-project.json>" --workspace "<空目标项目>"
node dist/cli.js memory project import "<包文件.kada-project.json>" --workspace "<空目标项目>" --yes
```

保留版本、纠正、复核、冲突和遗忘记录，仅携带引用过的来源摘录。原始来源哈希用作出处标识，摘录正文不与整文件哈希等同。来源访问权限、凭据和外部连接授权不会迁移，导入后采集关闭，未发布草稿需重新制作与预览。

目录接受单写者不可变快照。相同包重复导入无操作，同一写者较新快照可以推进未改动副本。本地有决定或来源变更时拒绝覆盖，不做多写者合并。文件先完整写临时文件并刷新，再原子改名。旧版中断留下的无效包在重试时保留为 invalid 文件后重建。无效写者标识会阻止写入，需要检查归属，不会静默接管。

包有完整性校验，没有发送者签名或内置加密。同步目录应由用户自行选择和保护，文件服务的远端行为未验证。

## 持续任务与自动化

时间、文件条件、审批和恢复都使用原 Pi 任务。等待不重置目标、验收标准与累计预算，暂停和取消同步停止后续执行。审批绑定明确提案 ID，拒绝理由返回原目标。无人值守任务遇到审批立即拒绝并说明，不能永久等待或自行批准。

Windows“更多能力”可创建提醒、目标任务和所选知识的定时整理，预览后才确认。CLI 接受 spec.json，至少包含以下字段。

```json
{"key":"daily-local-review","kind":"reminder","objective":"核对本地工作结果","at":1797753600000,"intervalMs":86400000,"maxOccurrences":7,"maxRunsPerDay":1,"runTimeoutMs":60000,"missed":"latest"}
```

示例日期须换成需要的未来毫秒时间。`conditionPath` 可限制为项目内文件变化，`model` 可指定后台 provider 和 modelId。kind 为 knowledge 时需附带 organize 预览的 ids 与 digest。生产间隔至少一分钟，每日次数以 UTC 日切计算。

```powershell
node dist/cli.js automation create spec.json --workspace "<项目目录>"
node dist/cli.js automation create spec.json --workspace "<项目目录>" --yes
node dist/cli.js status <任务ID>
node dist/cli.js pause <任务ID>
node dist/cli.js resume <任务ID>
node dist/cli.js cancel <任务ID>
node dist/cli.js automation makeup <任务ID> <事件key>
```

补跑核对后添加 `--yes`，沿用原范围、每日限制和累计预算。相同补跑 key 幂等。每条规则保留最近二百条事件，区分执行、重叠、漏跑、条件未变、失败与超时。简单提醒零模型请求。目标与整理各轮上下文重置，费用与 token 持续累计，每次供应商请求前检查预算和时限。单次在途请求仍可能超额。

## 分组收件箱

```powershell
node dist/cli.js inbox view
node dist/cli.js inbox read <条目ID>
node dist/cli.js inbox undo <条目ID>
node dist/cli.js inbox settings settings.json
```

默认使用本地时区，22 至 8 时安静，8、13、19 时分组。settings.json 可设置 timezone、quiet 和 groups。开始与结束小时相同表示全天安静。通知认领和已读状态持久化，撤销已读不会重新发送已认领通知。Windows 托盘使用同一路径，收件箱可打开审批或关联任务。当前未实现手机推送、加密 hub 或跨设备执行。
