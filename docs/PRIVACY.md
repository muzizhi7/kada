# 数据、权限与本地存储 / Privacy and permissions

## 在「资料与权限」中管理数据来源

| 选择 | 会读取什么 | 数据可能去哪里 |
| --- | --- | --- |
| 工具规则文件 | 已知位置的 AGENTS.md、CLAUDE.md 等规则 | 本机索引、规则同步、已接入的工具，以及使用模型整理或执行任务时的模型上下文 |
| 项目与历史笔记 | 记忆文件、已登记的导出和笔记 | 按来源和工作范围提取，可进入任务、检索、同步和模型整理 |
| 本机会话与项目进度 | 已支持客户端的对话、关联项目文档与 Git 状态 | 本机生成进度和检索索引。接入的客户端可能把所得内容发给自己的模型 |
| 按首页选择的时间整理历史 | 受支持目录下的历史会话，含 Codex 归档，按所选时间筛选消息 | 在本机保存对话文本和进度，供检索和项目交接使用。发送片段给 Kada 的模型需另行授权 |
| 允许把对话片段发给当前模型 | 在允许本机会话基础上，供画像更新与定时整理使用 | 发送到界面列出的模型。更换模型后重新确认。关闭「同步近期对话进展」也会停止整理时使用近期会话，单独允许的本机交接仍可工作 |

首次打开桌宠或首页时，默认范围是全部历史，可先调整日期。只有点允许才开始读取会话。选择自定义日期时，可取消「同时收录从现在开始的新消息」。旧版近期会话授权不会自动扩大。授权后历史对话文件变动会触发更新，后台也会约每 30 秒检查一次。数据目录内的 `local-context/session-history.json` 保存本地索引。取消「按首页选择的时间整理历史」会改为读取近期对话，可能超出原先选择的日期。要停止会话扫描，请取消「本机会话与项目进度」并保存。既有索引仍保留在本机。

会话相关权限默认关闭。旧版只有规则和笔记的授权不会开启它们。跳过或停用可停止后续扫描，选择保存在数据目录的 `memory-consent.json`。撤销不会追回已发出的请求，也不会删除已有记录、人工整理的笔记、同步到其他工具的副本或独立签发的凭据。撤销前已复制到另一个来源的文字仍受该来源的选择控制。主动执行 CLI 发现、登记文件或导入摘要有独立的范围。只登记专用目录，后续新增的匹配文件也可能被读取。

## 模型和外部工具

- 本机交接无需配置 Kada 模型。使用画像、模型整理或 Pi 任务时，选中的规则、笔记、任务材料、工具读取的内容或中间摘要可能发送给配置的供应商。模型测试会发送固定短请求。使用联网功能时，查询或 URL 会发送给所选服务。处理、保留与计费取决于供应商。
- 连接工具前可检查 Hook、MCP 和规则文件。Hook 在受支持的事件下向客户端提供上下文。全局 MCP 授权为只读，工作区范围 `*`。若只需要一个项目，请用 `kada memory connect <名称> --workspace <路径>` 单独创建，在客户端以项目为单位配置。另行授予写入提议、生活资料和交接权限时请检查范围。
- 停用扫描后，已签发的 MCP 连接会拒绝读取。重新授权后未撤销的连接可以恢复。请单独断开不再需要的连接。自动发现不会执行发现的第三方扩展脚本。连接后的客户端会执行已配置的命令。第三方工具怎样保存和发送返回内容由各自配置决定。

## 文件与保留

- 服务监听 `127.0.0.1`，使用本机令牌或登录会话认证。npm 安装通常使用 `~/.kada`，源码或已有项目配置可能使用 `.harness`。以启动时的 State 路径、`HARNESS_DATA_DIR` 或所选配置为准。
- `desktop-model.json` 以明文保存模型配置和已保存的供应商密钥，在支持 POSIX 权限的平台上使用 `0600`。切换供应商可保留原密钥供旧任务使用。MCP 启动配置含明文令牌，数据目录下的 `local-context/connections` 保存令牌摘要。配置备份位于 `~/.kada/backups/tools`，可能包含其他工具的密钥。
- 常见凭据会尽量过滤，无法保证覆盖所有格式。原文归档默认关闭，开启后会保留来源原文。请避开系统同步和共享目录，同一系统用户的程序可能读到这些文件。
- 记忆、派生索引、会话、模型配置、历史快照、任务产物和备份没有统一的到期删除时间。忘记条目、停用扫描、断开工具或卸载不会抹除这些历史文件。要清理，请按[使用手册](USAGE.md)撤回授权、断开、停止后台，核对实际数据目录并保留需要的任务与凭据，再选择清理范围。原始客户端记录由客户端管理。

## 执行权限

- Shell 与文件工具使用当前本地用户权限，没有操作系统沙箱。工作目录和路径检查不能限制任意 Shell 命令的权限。
- 终端环境不会自动注入后台供应商密钥，但命令仍可能读取用户可访问的文件。请先使用工作副本。
- 真实 computer-use 默认关闭；Kada 桌面 UI 本身不启用辅助功能或录屏驱动。
- 原始会话可能包含任务材料。分享日志前应手动删去隐私、供应商密钥、本地 API token 和绝对路径。

## English summary

Local session reading and use of session excerpts in Kada model digests require separate opt-ins. Both default to off, including for legacy file-only grants. Connected clients may send returned context to their own providers. Global MCP mounts can read work memory across workspaces. Use project credentials for narrower access. Rules, notes, tool output and task context may be sent to configured model and web providers. Keys, MCP client tokens and configuration backups may be plaintext. Data can persist indefinitely. Disable scanning, revoke credentials, disconnect clients, stop the daemon and review retained files before deletion. Shell tools run as the OS user without an OS sandbox.
