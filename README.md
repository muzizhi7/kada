<div align="center">

![Kada — 别让不认识你的 Agent 替你干活](./assets/readme/hero.png)

**你不希望把项目交给一个根本不认识你的陌生 Agent。**

简体中文 | [English](./README.en.md)

</div>

每次打开一个新 AI 工具、或者新开一段对话，它都像第一天共事的陌生人：不知道你是谁、平时怎么写代码、哪些坑不能踩、手头正在做哪几个项目，也不知道你五分钟前在另一个工具里刚改过哪行代码。

所以我做了 **Kada** —— 一个跑在自己电脑上的本地 Memory 中枢，专门解决三件事：

1. **让新 Agent 一开场就认识你**：自动把你的身份背景、编程习惯、工程方法论和在做的项目整理成档案，新工具接入就能零磨合干活。
2. **跨工具 Memory 实时共享**：把你在 Codex、Claude Code、Cursor、Antigravity 等工具里刚改的代码现场、修好的报错和项目 Wiki 实时串起来，切工具不用人肉复制。
3. **后台定时自我消化**：按周期自动检查本机新增变动、合并重复记忆、淘汰过时结论并同步给各工具，不用手动维护又长又乱的规则文件。

---

## 1. 让新 Agent 一开场就认识你

比起每次新开窗口都把自己的技术栈、代码红线和项目结构重讲一遍，Kada 可以根据你授权读取的本机会话、配置和仓库，整理出「你是谁」和「你在做什么」。

- **四维个人画像**：按「技术背景」「产品与审美」「协作节奏」「工程底线」四个维度沉淀你的个人特点。
- **四类工程方法论（Playbooks）**：把「前端与 UI」「技术栈与架构」「AI 协作」「工程与验收」分别整理成 **平时做法** 和 **明确避免**，让 Agent 少走弯路。
- **项目版图 + 单仓工程 Wiki**：自动扫描各个仓库的核心模块、高频改动文件、环境变量键名和 `dev / build / test` 命令。每个项目独立一份档案，在哪个仓库干活就只喂哪个仓库的上下文，互不串台。
- **开箱交底**：在控制台一键同步到 `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` 等规则文件，或者点顶栏 **「复制介绍」** 直接贴给任何新对话。

![Kada 本地控制台首页：新对话、接续项目、连接工具与运行示例任务](./assets/readme/showcase.png)

---

## 2. 跨工具 Memory 实时共享

你完全可以让不同的 Agent 各干各最擅长的活——比如让 **Codex** 写完后端接口，转头让 **Claude Code** 设计前端页面，再交给 **Cursor** 梳理项目进度或补单测。以前每切一个工具，都得人肉把刚定好的接口、踩过的坑和改动现场重新复制一遍。

**Kada 帮你把项目进展交给下一个 Agent。** 开启本机会话读取并接入工具后，在同一仓库开新对话就能接着做。

![Kada 工作流程：刚才在 Codex 采集现场 → Kada 本地编译单仓 Wiki 与 BM25 图谱 → 切去 Claude Code 或 Cursor 自动注入上下文](./assets/readme/workflow.png)

- **桌宠先询问权限。** 首次打开可选择时间范围，默认全部历史。点「允许并自动更新」后，Kada 在本机整理对话、关联项目文档与 Git 状态。之后对话文件变动会触发更新，后台还会约每 30 秒检查一次。
- **换个 Agent 继续。** 只需连接接手的 Agent。已启用并信任 Hook 的客户端可以自动接收上下文。Antigravity 通过 MCP 按需查询，在同一项目目录新开对话，说「用 Kada 查一下上次的进度，接着做」。
- **Wiki + BM25 + 实体图谱精准召回**：工程查记忆最怕糊掉精确的文件路径、环境变量和报错关键字。Kada 在本机用 **Okapi BM25 + 一跳实体图谱 + `SKILL.md` 路由** 毫秒级精准定位，命中哪条带哪条。

---

## 3. 定时自我消化，越用越准

让某个 Agent 临时「帮我读一遍文件整理一下记忆」，只能管这一次——过两周需求变了、写法改了，旧规则还在误导新对话。

- **按周期后台自动整理**：在控制台 **「自动更新」** 打开定时开关（支持 **每 1 / 6 / 12 / 24 小时**），Kada 会定期检查本机是否有新会话和新改动——**没有新增变动时不调模型**；有变动时自动合并重复条目、用新结论替代旧说法。
- **自动刷新各工具，改错了随时撤销**：整理完成后可自动同步更新已挂载的各工具配置；每次更新都保留变更明细，不满意随时点 **「撤销上次」**（或执行 `kada memory undo`）一键退回。
- **底层定时任务支持**：除定时消化记忆外，CLI 与桌面客户端底层还内置了持久化的定时提醒、夜间记忆整理（`dream`）和周期任务调度，支持漏跑合并与预算上限。

| 以前只能这样 | **用 Kada 之后** |
| :--- | :--- |
| 每次换工具或开新对话，从头介绍自己、习惯和项目背景 | 新 Agent 通过画像、方法论与单仓 Wiki **一开场就认识你** |
| 在 Codex / Claude / Cursor 之间手动复制文件路径和报错栈 | 授权扫描后，通过 **Hook / MCP** 接续同一仓库的进展 |
| 全局 `AGENTS.md` 越堆越厚、跨项目串台，老规矩没人清理 | **按仓库隔离 + 定时自我消化**，自动去重替旧、随时 `undo` |

---

<a id="quickstart"></a>

## 快速开始

### 本地控制台（推荐）

准备 Git 和 Node.js `≥ 24.7.0`。当前 npm 默认安装的 `0.8.1` 缺少独立的会话授权。要试用上面的功能，请从源码构建 `0.8.2-rc.3`。已安装旧版的用户请先看[迁移步骤](./docs/USAGE.md#upgrade-081)。

```bash
git clone https://github.com/muzizhi7/kada.git
cd kada
npm ci --ignore-scripts
npm run build
node dist/cli.js ui
```

接入工具后请保留构建目录，Hook 和 MCP 会引用其中的文件。下方命令中的 `kada` 可替换为 `node dist/cli.js`，也可以[全局安装本地构建的 CLI](./docs/USAGE.md#选择版本)。

### 桌面客户端

从源码使用 macOS 或 Windows 桌宠，完成上面的依赖安装后运行 `npm run pet`。首次授权后可直接收起小窗，继续在常用 Agent 里工作。再次点开桌宠可查看最新进度、选择接手的 Agent，或打开 Kada 查看项目知识树。也可以隐藏桌宠，只保留菜单栏或系统托盘入口。详见[桌宠使用说明](./docs/desktop-pet.md)。

- **macOS** 可下载 [v0.8.2-rc.1 预览版](https://github.com/muzizhi7/kada/releases/tag/v0.8.2-rc.1) 的 `.dmg`。Apple Silicon 选 `arm64`，Intel 选 `x64`。该版本使用较早的控制台。
- **Windows** 暂无公开的安装包或便携包。可以先用上面的本地控制台，或按 [Windows 构建说明](./desktop/windows/README.md#编译) 从源码打包。

<details>
<summary>常用 CLI 命令（环境发现、记忆整理、或搭配 Pi 1.4.0 跑长任务）</summary>

```bash
kada discover                    # 只读查看本机已有的 AI 工具和 Skills
kada memory list                 # 列出当前整理出的记忆
kada memory sync codex --yes     # 把档案与规则同步进 Codex
kada memory dream --yes          # 手动跑一次记忆合并与冲突清理
kada memory undo                 # 撤销上一次记忆修改或同步

kada serve                       # 只在后台跑服务
kada demo                        # 运行无密钥的离线脚本演示

# 可选：通过 Pi 1.4.0 执行交互对话或后台长任务（需配置模型 API Key）
kada chat
kada run "目标描述" --workspace /path/to/repo --yes
```

</details>

---

## 支持的工具

支持 **Codex、Claude Code、Antigravity、Cursor、Gemini CLI、Qwen Code、Qoder、Pi、Copilot、OpenCode**。在控制台打开开关即可接入（Hook 自动注入 / `stdio MCP` / 规则文件同步），写入时保留你原有配置，随时可撤回。

Antigravity 从 `~/.gemini/config/mcp_config.json` 读取 MCP 配置。若此前只写入了旧目录 `~/.gemini/antigravity/`，请在「连接 Agent」里重新连接，再打开新对话。Kada 不会自动迁移或删除旧文件。

扫描、索引与检索在本机运行。若要让 Kada 在整理记忆时把对话片段发给当前模型，需另行授权。已接入的工具也可能把收到的上下文发给各自的模型。详见[隐私说明](./docs/PRIVACY.md)。

---

## 为什么做 Kada

模型和 AI 工具更新得太快了，今天哪家顺手就换哪家。但我不想每次换一个客户端，就把任务交给一个完全不认识我的陌生 Agent，再把做过的项目、踩过的坑和自己的编程习惯重新交代一遍。

你的经验、规矩和写到一半的现场，本来就该留在自己手里，跟着人走，还会自己慢慢更新。

---

[使用指南](./docs/USAGE.md) · [设计文档](./docs/memory-bridge.md) · [隐私说明](./docs/PRIVACY.md) · [MIT License](./LICENSE)
