# 数据、权限与本地存储 / Privacy and permissions

Kada runs locally and calls the cloud model you configure. Local storage does not mean offline inference.

## 数据流

1. CLI / macOS 伙伴连接监听 127.0.0.1 的本地服务，使用本地 token 鉴权并拒绝跨源请求。
2. 任务说明、消息以及模型通过工具读取的相关内容会进入所选供应商的模型请求。使用联网适配时，查询和 URL 发送至 DeepSeek 或已配置的 Agent Reach 服务。
3. Pi 会话、用量、目标与产物保存在本机 .harness 中。macOS 伙伴的连接和外观偏好另存本机应用配置目录。源码发行包不含这些目录。

供应商的数据保存、训练与收费政策由你选择的供应商决定。Kada 没有单独加入产品遥测或崩溃上报通道；外部工具、供应商和已安装服务可能有自己的网络行为。

## 跨 Agent 共享（未发布源码）

本地 MCP 连接默认只读，按项目签发。写入提议须由用户批准，生活记忆和交接分别授权。客户端可把返回的内容传给其配置的模型。Kada 将令牌摘要保存在数据目录的 `local-context/connections`，客户端启动配置包含明文令牌。不要公开这份配置。撤销阻止后续调用，无法收回先前返回的数据。

[手动登记的来源](agent-memory-sources.md)会在刷新时进入本地记忆。登记目录也会纳入以后新增的匹配文件，请只选专用目录。通过标准输入导入的摘要保存在本机待审列表，批准后才参与召回。导出仅将所选范围的片段输出到终端，请先检查文本再分享。

默认只保留经过常见凭据过滤的文本快照。原文归档需要主动开启，可能包含未删减的凭据。关闭归档或忘记记忆均保留历史文件。请留意系统同步、备份以及同账户程序的文件访问权限。详见[接入与撤销](memory-bridge.md)。

## 本机发现

当前源码的后台在你选择“开始了解我”后才自动发现本机材料。按选择读取已知位置的指导规则和记忆文件，同时发现 Agent、Skills 和插件元数据。跳过会保留已有资料和 MCP 授权。显式运行命令行发现或读取记忆仍可访问本机来源。选择记录保存在数据目录的 `memory-consent.json`。

桌面模型连接测试只发送 `Reply OK`，成功后将所选模型与各供应商的 API Key 保存在数据目录下的 `desktop-model.json`。这是权限为 `0600` 的明文文件，同一用户运行的程序和工具可能读取。请勿将数据目录放在同步或共享目录中。更换供应商会保留旧供应商的密钥，以支持旧任务。不会改写 `.env`。

点击“开始了解我”后，Kada 会将所有符合条件的记忆和规则分批发送给已配置的模型，并发送整理所需的中间摘要，不再单独确认范围。内容可能含个人信息和项目资料。没有模型时先展开配置，点击“连接并开始”并通过测试后自动整理。连接测试和整理都可能产生费用。进度、中间摘要和最终结果保存在本机，同一模型可复用未变化的批次。

启动时不调用模型。新任务获得短概况和最多六项短记忆，按需读取匹配的证据、项目记忆与 Skill 内容；这些相关内容会进入所选供应商的模型上下文。当前任务会话可整理记忆和保存用户明确给出的纠正，费用计入原任务。原文来源不被改写，发现的插件不会执行；常见秘密会省略，但该处理不能保证识别所有秘密格式。扫描不覆盖普通聊天、会话、命令历史或整个硬盘。

在 harness.config.json 设置 `"discovery": false` 可关闭发现。用 `npm run discover` 查看，`npm run discover -- --refresh` 显式刷新。范围见 [local-discovery.md](local-discovery.md)。

原生交接栏在本地带认证接口 `/v1/environment/memory` 查看活跃线索、已有引用与范围，或提交编辑、忘记、审核和撤回操作，不返回完整来源文档。打开记忆页不会请求线上模型、创建任务或写入新的用户事实；来源时效核对仍由已有派生缓存负责。

## 执行权限

- Shell 与文件工具使用当前本地用户权限，没有操作系统沙箱。工作目录和路径检查不能限制任意 Shell 命令的权限。
- 终端环境不会自动注入后台供应商密钥，但命令仍可能读取用户可访问的文件。请先使用工作副本。
- 真实 computer-use 默认关闭；Kada 桌面 UI 本身不启用辅助功能或录屏驱动。
- 原始会话可能包含任务材料。分享日志前应手动删去隐私、供应商密钥、本地 API token 和绝对路径。

## 管理数据

配置和任务数据保留在本机；卸载源码不会自动清理它们。删除前先保存需要的产物，停止相关任务与后台，然后由用户选择删除对应数据目录。升级不会自动迁移、删除或重置历史任务/凭据。

## English summary

Task context and tool-read material can be sent to the configured cloud provider. Web integrations send queries/URLs to their configured service. Automatic daemon discovery requires opt-in. Explicit CLI reads and existing MCP grants are independent. The desktop connection test sends only a fixed prompt. Keys are stored in plaintext in desktop-model.json (0600). Keep the data directory out of shared or synced folders. Starting the profile sends all eligible memories and rules in batches, including personal and project material, followed by intermediate summaries as needed. There is no separate scope confirmation. If you need to configure a model, analysis starts once the connection test succeeds. Both steps may incur charges. Progress, summaries and the profile are saved locally. The same model can reuse unchanged batches. The main branch also reads bounded, known user guidance and Agent memory files; short source-bound memories enter new tasks, and the existing Pi session can organize them. Startup makes no model call. Plugins are not executed by discovery. Task storage stays local, but shell tools have the OS user's permissions and are not sandboxed. Do not post raw sessions, .env, local API tokens or private task files in public issues.
