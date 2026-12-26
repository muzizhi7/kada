<div align="center">

![Kada — 让每个 AI 工具，一开场就懂你和你的项目](https://raw.githubusercontent.com/muzizhi7/kada/main/assets/readme/hero.png)

<p align="center">
  <a href="https://www.npmjs.com/package/@kada-ai/kada"><img src="https://img.shields.io/npm/v/@kada-ai/kada?style=flat-square&color=7040BF&label=npm" alt="npm @kada-ai/kada" /></a>
  <a href="#打开之后是什么体验"><img src="https://img.shields.io/badge/Experience-Cross--Tool_Live_Context-7040BF?style=flat-square" alt="Cross-Tool Live Context" /></a>
  <a href="#技术原理简单说"><img src="https://img.shields.io/badge/Memory-Engine_Wiki_%2B_BM25-53299A?style=flat-square" alt="Engine Wiki and BM25" /></a>
  <a href="#ecosystem"><img src="https://img.shields.io/badge/Works_with-10%2B_Local_AI_Tools-1F8A4D?style=flat-square" alt="Works with 10+ Local AI Tools" /></a>
  <a href="https://github.com/muzizhi7/kada/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-4E5261?style=flat-square" alt="License: MIT" /></a>
  <a href="https://github.com/muzizhi7/kada/blob/main/README.en.md"><img src="https://img.shields.io/badge/Docs-English-3B4050?style=flat-square" alt="English README" /></a>
</p>

**不要再把项目背景、工程规范和刚改到一半的代码，在 Codex、Claude Code、Cursor、Antigravity 之间复制来复制去。**  
允许读取本机会话并接入工具后，Kada 可以在同一仓库的新对话中带入最近进展，帮你接着做。

[English](https://github.com/muzizhi7/kada/blob/main/README.en.md) · [解决什么问题](#为什么你需要-kada) · [真实界面](#打开之后是什么体验) · [技术原理](#技术原理简单说) · [一分钟上手](#quickstart) · [支持的工具](#ecosystem)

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
| **越堆越杂的老记忆** | 手删半天，或者留着过时结论误导 AI | **定时自动整理 (`memory dream`)**，检查整理结果与支持撤销的记忆变更 |

---

## 打开之后是什么体验？

在「连接」允许读取本机会话并接入工具后，可在本地控制台查看近期工作和工程档案。

- **左侧导航与实体筛选**：在「画像 / 方法论 / 项目 Wiki / 自动更新 / 连接」之间一步直达，支持按技术栈与关联仓库快速检索。
- **实时热现场**：自动记录最近哪个工具在哪个分支改了哪些文件（`M auth/jwt.ts`），切去别的工具直接续写。
- **架构热点与可执行命令**：从 Git 提交与文档中自动沉淀核心模块、高频改动文件与常用 `dev / build / test` 命令，随取随用或一键复制整份档案。

![Kada 本地控制台真实窗口：左侧导航、单仓工程 Wiki、实时热现场与架构热点档案](https://raw.githubusercontent.com/muzizhi7/kada/main/assets/readme/showcase.png)

---

## 技术原理（简单说）

Kada 不依赖黑盒式的云端向量检索，而是围绕**「结构化、确定性、可回滚」**设计了一套轻量本地流水线：

![Kada 工作流程：本地工作现场 → 编译单仓 Wiki 与 BM25 实体图谱 → 实际 Hook 上下文直投](https://raw.githubusercontent.com/muzizhi7/kada/main/assets/readme/workflow.svg)

1. **增量采集，不打扰开发**：允许读取会话后，约每 30 秒扫描本机会话与仓库 `git` 状态，提取真实修法、实验结论与改动符号，绝不执行外部插件脚本。
2. **Wiki + Okapi BM25 + 实体图谱**：比起模糊的文本向量，工程问题往往需要精准命中具体的**文件路径、报错关键词与命令**——Kada 用结构化单仓 Wiki 配合 BM25 + 一跳实体图谱及 `SKILL.md` 路由完成毫秒级精准定位。
3. **无感注入 + 定时自我消化**：通过原生 Hook 与 `stdio MCP` 按需注入并保留每次投喂回执；`memory dream` 会定期合并重复条目、淘汰过期内容，常见凭证会尽量过滤。`memory undo` 只撤销支持回退的记忆操作。

---

<a id="quickstart"></a>

![01 · 一分钟本地跑起来：拉起服务并打开工具开关，之后一切在后台默默运转](https://raw.githubusercontent.com/muzizhi7/kada/main/assets/readme/section-quickstart.svg)

### 安装并打开控制台

准备 **Node.js ≥ 24.7.0** 和 Git。这里说明的是当前源码，安装 npm 包后请用 `kada --version` 对照[更新日志](https://github.com/muzizhi7/kada/blob/main/CHANGELOG.md)。

```sh
npm install -g @kada-ai/kada
kada ui
```

1. 打开「连接」，允许读取本机会话。仅做本地交接时保持模型处理关闭，无需给 Kada 填 API Key。各客户端沿用自己的登录与计费。
2. 检查要修改的文件，接入 Codex 和 Claude Code，重启客户端。在 Codex 输入 [`/hooks`](https://developers.openai.com/codex/hooks/)，逐条核对并信任 Kada 的三项命令，未确认时可能跳过交接。全局 MCP 可只读访问所有工作区的工作记忆（`*`）。只想授权单个项目时，使用 `kada memory connect <名称> --workspace <绝对路径>`。
3. 在一个 Git 仓库改动文件并说清下一步。看到成功扫描后，从另一个工具打开同一仓库，说「接着做」，核对文件、下一步和注入回执。

临时体验可用 `npx @kada-ai/kada ui`。先用 `npx @kada-ai/kada stop --yes` 停止预览，再全局安装。临时缓存会被清理，不能用于持久接入命令。

**从源码运行**

```sh
git clone https://github.com/muzizhi7/kada.git
cd kada && npm ci && npm run build && npm run harness -- ui
```

**升级与卸载**　运行 `kada disconnect` 预览，确认后执行 `kada disconnect --yes`。保存任务后用 `kada stop --yes` 停止后台。执行 `npm install -g @kada-ai/kada@latest` 后重新接入，或执行 `npm uninstall -g @kada-ai/kada` 卸载。项目级规则和独立授权需单独撤回，历史与备份会保留。[完整步骤](https://github.com/muzizhi7/kada/blob/main/docs/USAGE.md)

---

<a id="ecosystem"></a>

### 工具配置范围

表中为相对用户主目录的配置路径。客户端版本、插件和信任设置会影响实际效果。首发验收重点为 Codex 与 Claude Code，其余工具仅列出配置适配范围。

| 工具 | 自动注入 Hook | 全局只读 MCP | 托管规则 |
| --- | --- | --- | --- |
| **Codex** | `.codex/hooks.json` | `.codex/config.toml` | `.codex/AGENTS.md`¹ |
| **Claude Code** | `.claude/settings.json` | `.claude.json` | `.claude/CLAUDE.md` |
| Gemini CLI | `.gemini/settings.json` | `.gemini/settings.json` | `.gemini/GEMINI.md` |
| Qwen Code | `.qwen/settings.json` | `.qwen/settings.json` | `.qwen/QWEN.md` |
| Qoder | `.qoder/settings.json` | `.qoder.json` | `.qoder/AGENTS.md` |
| Antigravity | — | `.gemini/antigravity/mcp_config.json` | `.gemini/config/AGENTS.md` |
| Cursor | — | `.cursor/mcp.json` | `.cursor/rules/kada-profile.mdc` |
| Pi | — | `.pi/agent/mcp.json` | `.pi/agent/AGENTS.md` |
| Copilot CLI | — | `.copilot/mcp-config.json` | `.copilot/copilot-instructions.md` |
| OpenCode | — | `.config/opencode/opencode.json` | `.config/opencode/AGENTS.md` |

¹ 已存在 `.codex/AGENTS.override.md` 时优先写入该文件。

### 隐私、安全与执行边界

- 服务监听 `127.0.0.1`。使用云模型、联网工具或第三方客户端时，资料可能发送到相应服务。`desktop-model.json` 和工具备份可能含明文密钥。[查看数据流和撤销方式](https://github.com/muzizhi7/kada/blob/main/docs/PRIVACY.md)
- **可控的 Pi 1.4.0 执行层**：如需让 Kada 直接代为修改代码或跑长任务，底层基于 [Pi 1.4.0](https://github.com/earendil-works/pi) 运行；写操作未经 `--yes` 明确授权前默认进入确认准备态，支持预算限制与随时暂停。

---

## 文档与协议

| 文档 | 适合何时查阅 |
| :--- | :--- |
| [使用指南](https://github.com/muzizhi7/kada/blob/main/docs/USAGE.md) | 查看控制台各个面板、CLI 参数、Hook 挂载与规则同步说明 |
| [记忆桥接与 Wiki 设计](https://github.com/muzizhi7/kada/blob/main/docs/memory-bridge.md) | 了解热现场采集、工程 Wiki 编译、BM25 召回与定时整理机制 |
| [隐私与安全白皮书](https://github.com/muzizhi7/kada/blob/main/docs/PRIVACY.md) | 查阅敏感字段脱敏规则、只读发现边界与本地 `token` 鉴权说明 |
| [桌面伴侣](https://github.com/muzizhi7/kada/blob/main/docs/desktop-pet.md) · [Windows 桌面端](https://github.com/muzizhi7/kada/blob/main/desktop/windows/README.md) · [架构规格](https://github.com/muzizhi7/kada/blob/main/SPEC.md) | 了解 3D 桌面伴侣联动、Windows 客户端打包与整体状态机设计 |

基于 [MIT License](https://github.com/muzizhi7/kada/blob/main/LICENSE) 开源（含源代码与 `docs/brand` / `assets/readme` 品牌视觉资产） · [English README](https://github.com/muzizhi7/kada/blob/main/README.en.md)
