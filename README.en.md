<div align="center">

# Kada

**Shared engineering memory, compiled project wikis, and live working context across your local AI coding agents.**

<p align="center">
  <a href="#quick-start"><img src="https://img.shields.io/badge/preview-0.8.2--rc.3-7040BF?style=flat-square" alt="Kada 0.8.2-rc.3" /></a>
  <a href="https://github.com/muzizhi7/kada/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/muzizhi7/kada/ci.yml?style=flat-square&label=checks" alt="CI checks" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-4E5261?style=flat-square" alt="License: MIT" /></a>
  <a href="./README.md"><img src="https://img.shields.io/badge/Docs-%E4%B8%AD%E6%96%87-3B4050?style=flat-square" alt="Chinese README" /></a>
</p>

Stop re-explaining project structure, engineering guardrails, and half-finished changes whenever you switch between **Codex, Claude Code, Cursor, Pi, or Antigravity**.  
After you allow local session reading, Kada can bring recent changes and next steps into a new conversation in the same repository.

[中文](./README.md) · [Why Kada?](#why-kada) · [Live Console](#live-console) · [Quick Start](#quick-start) · [Tool Matrix](#supported-tools--security-boundaries) · [Privacy](./docs/PRIVACY.md)

</div>

---

## Why Kada?

- **Switch tools mid-task.** Move from debugging in Codex to writing tests in Claude Code. A trusted hook can supply recent file changes, branch information and notes about what to do next.
- **Look up repository context.** Find frequently edited files, commands and decisions in a project wiki. Kada uses BM25 and entity links to retrieve relevant notes.
- **Review memory updates.** Inspect consolidation results and use `memory undo` for supported edits.

---

## Live Console

The web console opens to **新对话** (New chat) on first use. Click Kada at the top left to return to chat or the pet in the center to focus the input. Choose a model and click **发送** (Send) or press Ctrl+Enter (Cmd+Enter on Mac). If no model is configured, Send opens model settings and keeps your draft. You still need to send it after setup.

- Try **运行示例任务** (Run sample task) for a local simulation without an API key.
- Open **接续项目** (Resume project). On first use, select **读取本机会话与项目现场** (Read local sessions and project state) and click **开启并扫描** (Enable and scan) to preview the handoff. Choose **复制交接** (Copy handoff) to use it elsewhere. If the project has a local path, choose **放入新对话** (Add to new chat) to edit the draft before sending it to your chosen model.

Once you allow session reading, Kada checks supported local sessions and Git state about every 30 seconds. Inspect recent changes, project wikis and online hook receipts in the local console.

![Start a chat with the Kada companion or resume a project](https://raw.githubusercontent.com/muzizhi7/kada/fix/release-readiness/site/assets/kada-app-preview.png)

---

## Quick Start

**This branch contains release candidate `0.8.2-rc.3`.** The current npm `latest` is `0.8.1`. It lacks separate session consent and the `stop` command. Build the branch below to keep the old version away from your real sessions. See the [changelog](./CHANGELOG.md).

Use **Node.js ≥ 24.7.0**, Git and a desktop browser. If you already use 0.8.1 or a previous candidate, read the migration note below before opening the console.

```sh
git clone --branch fix/release-readiness --single-branch https://github.com/muzizhi7/kada.git kada-rc
cd kada-rc
npm ci --ignore-scripts
npm run build
node dist/cli.js --version
```

Check that the version is `0.8.2-rc.3`, then run `node dist/cli.js ui` in the same directory. Keep the checkout in place while your clients reference its Hook and MCP commands.

1. Open **连接工具** (Connect tools) on the home page or in the sidebar. Select **读取本机会话与项目现场** (read local sessions and Git state), then **开始扫描** (start scanning). Leave model processing off for a local handoff. No Kada API key is needed. Connected clients may send context to their own providers.
2. Review the files for Codex and Claude Code before connecting each client. Restart both. Global MCP grants read-only access to work memory across all workspaces (`*`). For narrower access, see [project-scoped MCP](./docs/memory-bridge.md).
3. In Codex, open [`/hooks`](https://developers.openai.com/codex/hooks/). Review and trust the three Kada commands. Edit a file in a Git repository and record a concrete next step, such as adding a test for an expired login token.
4. In **连接工具**, click **立即扫描** (Scan now). Check the repo path and source tool. Click **开始检查** (Start check) before asking “What changed and what should I do next?” in a new Claude Code session in the same repo.
5. When Codex → Claude Code appears, click **查看回执** (View receipts). Verify the file and next step in the client's answer. If no new receipt appears within 30 seconds, check the repo path, hook trust and client timeout messages. Click **重新检查** (Retry) and ask again. Offline handoffs have no receipt.

**Migrating from 0.8.1 or a previous candidate**  Save work and close connected clients. Before launching the candidate, use its built CLI to run `node dist/cli.js stop --yes` against the old daemon with the same data directory, port and configuration. Back up the data and tool settings. Run `node dist/cli.js disconnect` to preview old managed entries and `node dist/cli.js disconnect --yes` to remove them after review. Open the candidate, review permissions and reconnect. [Migration details (中文)](./docs/USAGE.md#upgrade-081)

**Remove**  Disable scanning, preview and remove managed entries as above, then save work and run `node dist/cli.js stop --yes`. Project rules and separate credentials require individual revocation. History and backups remain on disk. [Global installation and removal (中文)](./docs/USAGE.md)

## Supported Tools & Security Boundaries

These are configuration targets relative to your home directory. Client versions, hook support, plugins and trust settings can affect delivery. The release checks focus on Codex and Claude Code.

| Client | Hook | Read-only MCP | Managed rules |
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

¹ An existing `.codex/AGENTS.override.md` takes precedence.

- The local daemon listens on `127.0.0.1`. Cloud tasks, optional model processing and connected clients can send context to their providers. Keys in `desktop-model.json` and client configuration backups can be plaintext. See [Privacy](./docs/PRIVACY.md).
- **Controllable Pi 1.4.0 execution layer**: Optional autonomous tasks run on [Pi 1.4.0](https://github.com/earendil-works/pi); unconfirmed runs prepare a brief first unless `--yes` is explicitly supplied, with cost caps, pause/resume, and artifact checks.

---

## Documentation & License

| Document | Topic |
| :--- | :--- |
| [Usage Guide (中文)](./docs/USAGE.md) | Web Hub panels, CLI options, hooks, and sync workflows |
| [Memory Bridge Architecture (中文)](./docs/memory-bridge.md) | Hot capsules, compiled wiki, BM25 entity graph, and consolidation |
| [Privacy & Data Flow](./docs/PRIVACY.md) | Redaction policy, read-only discovery, and token auth |
| [Desktop Companion (中文)](./docs/desktop-pet.md) · [Windows Build](./desktop/windows/README.md) · [Architecture Spec](./SPEC.md) | 3D companion UI, desktop packaging, and state machine spec |
| [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [Third-Party Notices](./THIRD_PARTY_NOTICES.md) | Development checks, vulnerability reporting, and notices |

Open-source under the [MIT License](./LICENSE) for Kada's source code and `docs/brand` / `assets/readme` brand assets. Built on [Pi](https://github.com/earendil-works/pi).
