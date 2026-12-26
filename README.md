<div align="center">

![Kada — 让每个 AI 工具，一开场就懂你和你的项目](https://raw.githubusercontent.com/muzizhi7/kada/main/assets/readme/hero.png)

<p align="center">
  <a href="#quickstart"><img src="https://img.shields.io/badge/preview-0.8.2--rc.3-7040BF?style=flat-square" alt="Kada 0.8.2-rc.3" /></a>
  <a href="#打开之后是什么体验"><img src="https://img.shields.io/badge/Experience-Cross--Tool_Live_Context-7040BF?style=flat-square" alt="Cross-Tool Live Context" /></a>
  <a href="#技术原理简单说"><img src="https://img.shields.io/badge/Memory-Engine_Wiki_%2B_BM25-53299A?style=flat-square" alt="Engine Wiki and BM25" /></a>
  <a href="#ecosystem"><img src="https://img.shields.io/badge/Config_for-10_Local_AI_Tools-1F8A4D?style=flat-square" alt="Configuration for 10 local AI tools" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-4E5261?style=flat-square" alt="License: MIT" /></a>
  <a href="./README.en.md"><img src="https://img.shields.io/badge/Docs-English-3B4050?style=flat-square" alt="English README" /></a>
</p>

**不要再把项目背景、工程规范和刚改到一半的代码，在 Codex、Claude Code、Cursor、Antigravity 之间复制来复制去。**  
允许读取本机会话并接入工具后，Kada 可以在同一仓库的新对话中带入最近进展，帮你接着做。

[English](./README.en.md) · [解决什么问题](#为什么你需要-kada) · [真实界面](#打开之后是什么体验) · [技术原理](#技术原理简单说) · [试用候选版](#quickstart) · [支持的工具](#ecosystem)

</div>

---

## 为什么你需要 Kada？

在 Codex 排完接口问题，想换到 Claude Code 补测试时，新对话通常要先弄清改了哪个文件、验证过什么、下一步做什么。Kada 可以从已授权的会话和 Git 状态中提取这些线索，按仓库整理，供接入的工具使用。

| 你现在的痛点 | 之前只能这样凑合 | **装了 Kada 之后** |
| :--- | :--- | :--- |
| **换个 AI 接着改** | 复制上一轮对话、翻文件路径、重讲报错 | 受信任的 Hook 可把最近改动和下一步带进同仓新对话 |
| **记住项目规矩** | 全局规则越写越长，新项目还经常串台 | 按仓库查阅工程 Wiki、常改文件和命令 |
| **越堆越杂的老记忆** | 手删半天，或者留着过时结论误导 AI | 查看整理结果，用 `memory undo` 撤销支持回退的变更 |

---

## 打开之后是什么体验？

首次打开 Web 控制台会进入「新对话」。点左上角的 Kada 回到对话，点首页中央的宠物即可输入。选好模型后点「发送」或按 Ctrl+Enter（Mac 上用 Cmd+Enter）。未配置模型时，首次点发送会打开模型设置并保留草稿，配置后仍需手动发送。

- 想先试用，点「运行示例任务」即可在本机模拟，无需密钥。
- 点「接续项目」，首次使用时勾选「读取本机会话与项目现场」，点「开启并扫描」。预览后可直接「复制交接」。项目有本地路径时，也可点「放入新对话」，检查、编辑后再发送给所选模型。
- 从侧栏打开「项目」，按关键词或关联实体筛选仓库，查看工程 Wiki。
- 在**近期改动**中查看上次扫描发现的工具、分支和文件（如 `M auth/jwt.ts`）。
- **架构热点与可执行命令**：从 Git 提交与文档中自动沉淀核心模块、高频改动文件与常用 `dev / build / test` 命令，随取随用或一键复制整份档案。

![Kada 首页，点击宠物开始对话，或选择接续项目](https://raw.githubusercontent.com/muzizhi7/kada/fix/release-readiness/site/assets/kada-app-preview.png)

---

## 技术原理（简单说）

![Kada 工作流程：本地工作现场 → 编译单仓 Wiki 与 BM25 实体图谱 → 实际 Hook 上下文直投](https://raw.githubusercontent.com/muzizhi7/kada/main/assets/readme/workflow.svg)

1. 授权后，Kada 约每 30 秒扫描支持的本机会话和仓库 Git 状态，整理近期改动和决策。
2. 根据仓库、文件路径、报错关键词和命令，在工程 Wiki 中用 BM25 和实体关联检索相关记录。
3. 支持的客户端可通过 Hook 或 MCP 获取上下文。在线 Hook 回执记录后台生成的内容，模型是否采用还需核对实际回答。

---

<a id="quickstart"></a>

## 试用候选版

**本分支是尚未发布到 npm 的 `0.8.2-rc.3`。** 当前 npm `latest` 为 `0.8.1`，缺少独立的会话授权和停服命令。请按下面的步骤从指定分支构建，避免用旧版读取真实会话。[版本差异](./CHANGELOG.md)

准备 **Node.js ≥ 24.7.0**、Git 和桌面浏览器。已有旧版后台或配置时，请先看[从 0.8.1 或旧候选版迁移](./docs/USAGE.md#upgrade-081)。

```sh
git clone --branch fix/release-readiness --single-branch https://github.com/muzizhi7/kada.git kada-rc
cd kada-rc
npm ci --ignore-scripts
npm run build
node dist/cli.js --version
```

若显示其他版本，请先核对源码来源。确认输出 `0.8.2-rc.3` 后，在同一目录运行 `node dist/cli.js ui`。接入工具后请保留这个目录，Hook 和 MCP 会引用其中的文件。

### 从 Codex 接到 Claude Code

1. 在首页或侧栏点「连接工具」，按需选择资料。勾选「读取本机会话与项目现场」，点「开始扫描」。仅做本机交接时可保持「允许把对话片段发给当前模型」关闭，无需给 Kada 配置密钥。接入的客户端可能把上下文发给各自的模型。
2. 逐一检查 Codex 和 Claude Code 将修改的配置，再接入并重启客户端。全局 MCP 可只读访问所有工作区的工作记忆（`*`）。只需单仓授权时，请先看[按项目配置 MCP](./docs/memory-bridge.md)。
3. 在 Codex 输入 [`/hooks`](https://developers.openai.com/codex/hooks/)，核对并信任 Kada 的三项命令。在 Git 仓库中改动一个文件，明确写出下一步，例如「下一步给登录接口补一个过期令牌测试」。
4. 回到「连接工具」点「立即扫描」，核对项目路径和来源工具。先点「开始检查」，再在 Claude Code 中打开同一仓库的新对话，问「接着做，先告诉我刚改了什么、下一步是什么」。
5. 看到 Codex → Claude Code 后点「查看回执」，对照客户端回答核实文件和下一步。若 30 秒内没有新回执，核对仓库路径、Hook 信任和客户端超时提示，再点「重新检查」并提问。离线交接没有回执。

**结束试用**  在「连接工具」停用扫描。运行 `node dist/cli.js disconnect` 预览，确认后运行 `node dist/cli.js disconnect --yes`。保存任务后用 `node dist/cli.js stop --yes` 停止后台。独立授权和项目规则需单独撤回，历史与备份会保留。[全局安装与卸载](./docs/USAGE.md)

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

- 服务监听 `127.0.0.1`。使用云模型、联网工具或第三方客户端时，资料可能发送到相应服务。`desktop-model.json` 和工具备份可能含明文密钥。[查看数据流和撤销方式](./docs/PRIVACY.md)
- **可控的 Pi 1.4.0 执行层**：如需让 Kada 直接代为修改代码或跑长任务，底层基于 [Pi 1.4.0](https://github.com/earendil-works/pi) 运行；写操作未经 `--yes` 明确授权前默认进入确认准备态，支持预算限制与随时暂停。

---

## 文档与协议

| 文档 | 适合何时查阅 |
| :--- | :--- |
| [使用指南](./docs/USAGE.md) | 查看控制台各个面板、CLI 参数、Hook 挂载与规则同步说明 |
| [记忆桥接与 Wiki 设计](./docs/memory-bridge.md) | 了解热现场采集、工程 Wiki 编译、BM25 召回与定时整理机制 |
| [隐私与安全白皮书](./docs/PRIVACY.md) | 查阅敏感字段脱敏规则、只读发现边界与本地 `token` 鉴权说明 |
| [桌面伴侣](./docs/desktop-pet.md) · [Windows 桌面端](./desktop/windows/README.md) · [架构规格](./SPEC.md) | 了解 3D 桌面伴侣联动、Windows 客户端打包与整体状态机设计 |

基于 [MIT License](./LICENSE) 开源（含源代码与 `docs/brand` / `assets/readme` 品牌视觉资产） · [English README](./README.en.md)
