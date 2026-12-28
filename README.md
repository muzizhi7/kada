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

比起每次新开窗口都把自己的技术栈、代码红线和项目结构重讲一遍，Kada 会先从你本机的历史会话、配置和仓库里，替你把「你是谁」和「你在做什么」整理清楚：

- **四维个人画像**：按「技术背景」「产品与审美」「协作节奏」「工程底线」四个维度沉淀你的个人特点。
- **四类工程方法论（Playbooks）**：把「前端与 UI」「技术栈与架构」「AI 协作」「工程与验收」分别整理成 **平时做法** 和 **明确避免**，让 Agent 少走弯路。
- **项目版图 + 单仓工程 Wiki**：自动扫描各个仓库的核心模块、高频改动文件、环境变量键名和 `dev / build / test` 命令。每个项目独立一份档案，在哪个仓库干活就只喂哪个仓库的上下文，互不串台。
- **开箱交底**：在控制台一键同步到 `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` 等规则文件，或者点顶栏 **「复制介绍」** 直接贴给任何新对话。

![Kada 本地控制台界面：单仓工程 Wiki、实时热现场与可执行命令](./assets/readme/showcase.png)

---

## 2. 跨工具 Memory 实时共享

你完全可以让不同的 Agent 各干各最擅长的活——比如让 **Codex** 写完后端接口，转头让 **Claude Code** 设计前端页面，再交给 **Cursor** 梳理项目进度或补单测。以前每切一个工具，都得人肉把刚定好的接口、踩过的坑和改动现场重新复制一遍。

**Kada 就是它们之间共同的记忆媒介**：你在任意工具里刚落地的代码变更、关键决策和项目上下文，都会在后台自动同步给下一个接手的 Agent，不用你当传话筒：

![Kada 工作流程：刚才在 Codex 采集现场 → Kada 本地编译单仓 Wiki 与 BM25 图谱 → 切去 Claude Code 或 Cursor 自动注入上下文](./assets/readme/workflow.png)

- **每 30 秒静默追踪「热现场」**：后台增量看一眼 Codex、Claude Code、Antigravity、Pi、Qoder、QwenWork 的最近会话和仓库 `git diff`，自动提取当前分支、改动文件和刚验证通过的修法。
- **提问瞬间自动带入**：Claude Code 和 Codex 通过原生 **Hook** 在会话开始或发消息时自动注入相关上下文并留存投喂回执；Cursor、Antigravity、Gemini CLI 等工具通过本地 **`stdio MCP`** 按需查询。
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
| 在 Codex / Claude / Cursor 之间手动复制文件路径和报错栈 | **30 秒实时热现场 + Hook / MCP**，切工具直接接着改 |
| 全局 `AGENTS.md` 越堆越厚、跨项目串台，老规矩没人清理 | **按仓库隔离 + 定时自我消化**，自动去重替旧、随时 `undo` |

---

## 快速开始

一行 `npx` 打开本地控制台（需 Node.js `24.7+`），也提供免装 Node 的 macOS / Windows 桌面客户端。

### 本地控制台（推荐）

```bash
# 免安装直接启动
npx @kada-ai/kada ui

# 或者全局装一次，以后随处都能敲 kada
npm install -g @kada-ai/kada
kada ui
```

打开后可以顺着做三件事：**在「画像 / 项目」确认你的档案 → 去「连接」打开要接入的工具开关 → 去「自动更新」按需开启定时整理**。默认把状态存在 `~/.kada`（若当前目录已有 `harness.config.json` 或 `.harness` 则沿用）。

### 桌面客户端（macOS / Windows）

直接前往 [GitHub Releases](https://github.com/muzizhi7/kada/releases) 下载对应平台版本，无需额外配置 Node.js：

- **macOS**：提供 `.dmg` 安装镜像与 `.zip` 免安装便携版（支持 Apple Silicon 与 Intel）。
- **Windows**：提供 `-setup.exe` 安装程序与 `.zip` 免安装便携版（解压双击 `KadaPet.exe` 即可运行）。

> 如需从源码自行编译桌面壳，详见 [桌面伴侣说明](./docs/desktop-pet.md) 与 [Windows 客户端说明](./desktop/windows/README.md)。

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

所有数据、索引与检索均运行在本地 `127.0.0.1`，扫描时不执行第三方脚本，密钥与 Token 落盘前自动脱敏。

---

## 为什么做 Kada

模型和 AI 工具更新得太快了，今天哪家顺手就换哪家。但我不想每次换一个客户端，就把任务交给一个完全不认识我的陌生 Agent，再把做过的项目、踩过的坑和自己的编程习惯重新交代一遍。

你的经验、规矩和写到一半的现场，本来就该留在自己手里，跟着人走，还会自己慢慢更新。

---

[使用指南](./docs/USAGE.md) · [设计文档](./docs/memory-bridge.md) · [隐私说明](./docs/PRIVACY.md) · [MIT License](./LICENSE)
