<div align="center">

![Kada — 让每个 AI 工具，一开场就懂你和你的项目](./assets/readme/hero.png)

<p align="center">
  <a href="https://www.npmjs.com/package/@kada-ai/kada"><img src="https://img.shields.io/npm/v/@kada-ai/kada?style=flat-square&color=7040BF&label=npm" alt="npm @kada-ai/kada" /></a>
  <a href="#打开之后是什么体验"><img src="https://img.shields.io/badge/Experience-Cross--Tool_Live_Context-7040BF?style=flat-square" alt="Cross-Tool Live Context" /></a>
  <a href="#技术原理简单说"><img src="https://img.shields.io/badge/Memory-Engine_Wiki_%2B_BM25-53299A?style=flat-square" alt="Engine Wiki and BM25" /></a>
  <a href="#ecosystem"><img src="https://img.shields.io/badge/Works_with-10%2B_Local_AI_Tools-1F8A4D?style=flat-square" alt="Works with 10+ Local AI Tools" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-4E5261?style=flat-square" alt="License: MIT" /></a>
  <a href="./README.en.md"><img src="https://img.shields.io/badge/Docs-English-3B4050?style=flat-square" alt="English README" /></a>
</p>

**不要再把项目背景、工程规范和刚改到一半的代码，在 Codex、Claude Code、Cursor、Antigravity 之间复制来复制去。**  
Kada 在本机默默把这些零散过程整理成 **单仓工程 Wiki** 与 **实时热现场**——下次打开任何工具，你只需要说一句**「接着做」**。

[English](./README.en.md) · [解决什么问题](#为什么你需要-kada) · [真实界面](#打开之后是什么体验) · [技术原理](#技术原理简单说) · [一分钟上手](#quickstart) · [支持的工具](#ecosystem)

</div>

---

## 为什么你需要 Kada？

同时用多个 AI 编程工具时，最耗心力的从来不是写提示词，而是**每次重头介绍一遍**——Kada 正是为彻底抹平这件事而生：

- **切工具，不用从零交底**：刚在 Codex 排完接口 bug，想切 Claude Code 写单测或用 Antigravity 接着改 UI？Kada 自动把你当前的分支、`git diff` 改动符号和上一轮刚验证的结论带着走，换工具直接续上。
- **工程 Wiki 自己长出来**：不必再手写又长又乱、跨项目互相污染的 `AGENTS.md` / `CLAUDE.md`。Kada 从 Git 提交热度、决策记录与日常对话里，自动给每个仓库攒出结构化的**工程 Wiki**（核心模块、高频文件、坑点避雷、常用命令）。
- **越用越懂你的工作习惯**：你偏好的技术栈、代码底线与界面品味会定期自动消化、合并旧结论，不再每次新开窗口都得把规矩重念一遍。

| 你现在的痛点 | 之前只能这样凑合 | **装了 Kada 之后** |
| :--- | :--- | :--- |
| **换个 AI 接着改** | 复制上一轮对话、翻文件路径、重讲报错 | Hook 自动在提示瞬间带入热现场，**说一句「接着做」即可** |
| **记住项目规矩** | 全局规则越写越长，新项目还经常串台 | **按仓库隔离的 Wiki**，走到哪个目录就精准带哪份记忆 |
| **越堆越杂的老记忆** | 手删半天，或者留着过时结论误导 AI | **定时自动整理 (`memory dream`)**，冲突自动替换且**随时可撤销** |

---

## 打开之后是什么体验？

装好后只需正常写代码，Kada 在后台安静运作；随时打开本地控制台，每个仓库自动攒好的现场与工程档案一目了然：

- **左侧导航与实体筛选**：在「画像 / 方法论 / 项目 Wiki / 自动更新 / 连接」之间一步直达，支持按技术栈与关联仓库快速检索。
- **实时热现场**：自动记录最近哪个工具在哪个分支改了哪些文件（`M auth/jwt.ts`），切去别的工具直接续写。
- **架构热点与可执行命令**：从 Git 提交与文档中自动沉淀核心模块、高频改动文件与常用 `dev / build / test` 命令，随取随用或一键复制整份档案。

![Kada 本地控制台真实窗口：左侧导航、单仓工程 Wiki、实时热现场与架构热点档案](./assets/readme/showcase.png)

---

## 技术原理（简单说）

Kada 不依赖黑盒式的云端向量检索，而是围绕**「结构化、确定性、可回滚」**设计了一套轻量本地流水线：

![Kada 工作流程：本地工作现场 → 编译单仓 Wiki 与 BM25 实体图谱 → 实际 Hook 上下文直投](./assets/readme/workflow.svg)

1. **增量采集，不打扰开发**：每 30 秒静默扫描本机会话与仓库 `git` 状态，提取真实修法、实验结论与改动符号，绝不执行外部插件脚本。
2. **Wiki + Okapi BM25 + 实体图谱**：比起模糊的文本向量，工程问题往往需要精准命中具体的**文件路径、报错关键词与命令**——Kada 用结构化单仓 Wiki 配合 BM25 + 一跳实体图谱及 `SKILL.md` 路由完成毫秒级精准定位。
3. **无感注入 + 定时自我消化**：通过原生 Hook 与 `stdio MCP` 按需注入并保留每次投喂回执；`memory dream` 会定期合并重复条目、淘汰过期内容，敏感凭证落盘前自动脱敏，任何调整都可用 `memory undo` 一键回退。

---

<a id="quickstart"></a>

![01 · 一分钟本地跑起来：拉起服务并打开工具开关，之后一切在后台默默运转](./assets/readme/section-quickstart.svg)

### 安装并打开控制台

```bash
# 直接运行（需要 Node.js >= 24.7.0）
npx @kada-ai/kada ui

# 或全局安装后随处使用 kada 命令
npm install -g @kada-ai/kada
kada ui
```

启动后即可完成最关键的三件事：**扫出本机已有项目 → 切换到「连接」打开 Claude Code / Codex 等工具开关 → 回到编辑器正常对话，感受自动续接上下文**。

<details>
<summary>常用 CLI 命令、从源码运行与可选 Pi 1.4.0 长任务</summary>

```bash
# 只读查看本机已发现的 AI 工具、Skills 与记忆条目
kada discover
kada memory list

# 命令行同步规则、触发一次记忆整理，或随时撤回修改
kada memory sync codex --yes
kada memory dream --yes
kada memory undo

# 仅运行后台守护进程，或启动离线仿真演示
kada serve
kada demo

# 可选：搭配 Pi 1.4.0 执行交互对话或后台长任务
kada chat
kada run "目标描述" --workspace /path/to/repo --yes

# 如需从源码本地构建运行（包括桌面 3D 伴侣 `npm run pet`）
git clone https://github.com/muzizhi7/kada.git
cd kada && npm ci && npm run harness -- ui
```

</details>

---

<a id="ecosystem"></a>

![02 · 工具接入矩阵与安全边界：通过 Hook 自动注入、stdio MCP 检索与无损规则同步打通 10 大本地 AI 工具](./assets/readme/section-ecosystem.svg)

### 支持接入的工具

在控制台 **「连接」** 页中可按需要单独开关，写入外部配置时保留原有内容，随时可撤回：

| 工具 | 自动注入（Hook） | MCP 按需查询 (`stdio`) | 规则文件同步 | 说明 |
| :--- | :---: | :---: | :---: | :--- |
| **Claude Code** | `settings.json` | `.claude.json` | `CLAUDE.md` | 新开对话或提问时自动带入热现场与避坑记录 |
| **Codex** | `hooks.json` | `config.toml` | `AGENTS.md` | 同步工程底线、热点文件地图与单仓 Wiki |
| **Antigravity** | — | `mcp_config.json` | `AGENTS.md` | 通过 MCP 按需检索单仓 Wiki 与近期进展 |
| **Cursor** | — | `mcp.json` | `kada-profile.mdc` | 按工作区隔离同步项目规范与踩坑要点 |
| **Gemini CLI** | — | `settings.json` | `GEMINI.md` | 同步通用开发习惯与项目深度上下文 |
| **Qwen Code / Qoder** | — | `settings.json` | `QWEN.md` / `AGENTS.md` | 共享跨工具排障流与单仓上下文 |
| **Pi / Copilot / OpenCode** | — | 按对应协议接入 | `AGENTS.md` / `copilot-instructions.md` | 无损更新托管规则区段 |

### 隐私、安全与执行边界

- **纯本机回环 + 密钥自动脱敏**：服务仅监听 `127.0.0.1` 并由本地随机 `token` 鉴权；所有 API Key、Token 与私钥在落盘及同步前自动脱敏，扫描配置时绝不运行第三方脚本（详见 [PRIVACY.md](./docs/PRIVACY.md)）。
- **可控的 Pi 1.4.0 执行层**：如需让 Kada 直接代为修改代码或跑长任务，底层基于 [Pi 1.4.0](https://github.com/badlogic/pi-mono) 运行；写操作未经 `--yes` 明确授权前默认进入确认准备态，支持预算限制与随时暂停。

---

## 文档与协议

| 文档 | 适合何时查阅 |
| :--- | :--- |
| [使用指南](./docs/USAGE.md) | 查看控制台各个面板、CLI 参数、Hook 挂载与规则同步说明 |
| [记忆桥接与 Wiki 设计](./docs/memory-bridge.md) | 了解热现场采集、工程 Wiki 编译、BM25 召回与定时整理机制 |
| [隐私与安全白皮书](./docs/PRIVACY.md) | 查阅敏感字段脱敏规则、只读发现边界与本地 `token` 鉴权说明 |
| [桌面伴侣](./docs/desktop-pet.md) · [Windows 桌面端](./desktop/windows/README.md) · [架构规格](./SPEC.md) | 了解 3D 桌面伴侣联动、Windows 客户端打包与整体状态机设计 |

基于 [MIT License](./LICENSE) 开源（含源代码与 `docs/brand` / `assets/readme` 品牌视觉资产） · [English README](./README.en.md)
