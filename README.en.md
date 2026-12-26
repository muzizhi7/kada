<div align="center">

# Kada

**Shared engineering memory, compiled project wikis, and live working context across your local AI coding agents.**

<p align="center">
  <a href="https://www.npmjs.com/package/@kada-ai/kada"><img src="https://img.shields.io/npm/v/@kada-ai/kada?style=flat-square&color=7040BF&label=npm" alt="npm @kada-ai/kada" /></a>
  <a href="https://github.com/muzizhi7/kada/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/muzizhi7/kada/ci.yml?style=flat-square&label=checks" alt="CI checks" /></a>
  <a href="https://github.com/muzizhi7/kada/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-4E5261?style=flat-square" alt="License: MIT" /></a>
  <a href="https://github.com/muzizhi7/kada/blob/main/README.md"><img src="https://img.shields.io/badge/Docs-%E4%B8%AD%E6%96%87-3B4050?style=flat-square" alt="Chinese README" /></a>
</p>

Stop re-explaining project structure, engineering guardrails, and half-finished changes whenever you switch between **Codex, Claude Code, Cursor, Pi, or Antigravity**.  
Kada compiles local sessions and repository activity into structured **per-repo wikis** and **live hot capsules**, ready to be injected on the next prompt.

[中文](https://github.com/muzizhi7/kada/blob/main/README.md) · [Why Kada?](#why-kada) · [Live Console](#live-console) · [Quick Start](#quick-start) · [Tool Matrix](#supported-tools--security-boundaries) · [Privacy](https://github.com/muzizhi7/kada/blob/main/docs/PRIVACY.md)

</div>

---

## Why Kada?

- **Switch tools without starting from zero**: Fixed an auth issue in Codex and moving to Claude Code for tests? Live capsules carry your active branch, `git diff` symbols, and latest verified outcomes straight into the next session.
- **Per-repo engineering wikis instead of bloated rules files**: Instead of overloading a global `AGENTS.md` or `CLAUDE.md`, Kada distills architecture modules, hotspot files, run commands, and pitfalls scoped cleanly per repository.
- **Deterministic recall & reversible memory consolidation**: Combines Okapi BM25, 1-hop entity graphs, and `SKILL.md` intent routing with periodic consolidation (`memory dream`), best-effort secret filtering, and undo for supported memory edits (`memory undo`).

| Pain Point | Manual Copy / Static Rules | **With Kada** |
| :--- | :--- | :--- |
| **Cross-tool handoff** | Re-paste stack traces, branches, and modified paths | Hooks automatically inject recent hot context — just say *"continue from there"* |
| **Repo conventions** | Global rules leak across unrelated repositories | **Per-project Wiki & hotspots** retrieved for the active workspace |
| **Stale memory drift** | Old notes linger and pollute new sessions | Scheduled `memory dream` merges duplicates, supersedes conflicts, and supports `undo` |

---

## Live Console

Run code as usual while Kada updates in the background; open the local Web Hub anytime to inspect per-repo wikis, recent commits, executable commands, and live hook injections.

![Kada Local Web Hub console showing per-project wiki, hot context, architecture modules, and commands](https://raw.githubusercontent.com/muzizhi7/kada/main/assets/readme/showcase.png)

---

## Quick Start

Use **Node.js ≥ 24.7.0** and Git. The commands here describe this checkout. Check `kada --version` against the [changelog](https://github.com/muzizhi7/kada/blob/main/CHANGELOG.md) before using an npm release.

```sh
npm install -g @kada-ai/kada
kada ui
```

1. Open **连接** and allow local session reading. Leave model processing off for a local handoff. No Kada API key is needed. Your clients still need their own credentials.
2. Review files before connecting Codex and Claude Code. Restart the clients. In Codex, run [`/hooks`](https://developers.openai.com/codex/hooks/) and review the three Kada commands before trusting them. Unreviewed hooks may be skipped. Global MCP grants read-only work access across projects (`*`). For a single project, use `kada memory connect <name> --workspace <path>` instead.
3. Change a file in a Git repository and describe the next step. After a successful scan, open the same repository in the other client and ask it to continue. Verify the path and the injection receipt.

Preview with `npx @kada-ai/kada ui`. Stop it with `npx @kada-ai/kada stop --yes` before installing globally. Disposable npm cache paths cannot be used for persistent tool commands.

**From source**

```sh
git clone https://github.com/muzizhi7/kada.git
cd kada && npm ci && npm run build && npm run harness -- ui
```

**Upgrade or remove** · Run `kada disconnect` to preview, then `kada disconnect --yes` and `kada stop --yes` after saving work. Use `npm install -g @kada-ai/kada@latest` and reconnect, or `npm uninstall -g @kada-ai/kada`. For project rules use `kada memory sync codex --workspace <path> --undo --yes`. Review and revoke separate grants with `kada memory connections` and `kada memory revoke <name>`. Data and backups remain on disk.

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

- The local daemon listens on `127.0.0.1`. Cloud tasks, optional model processing and connected clients can send context to their providers. Keys in `desktop-model.json` and client configuration backups can be plaintext. See [Privacy](https://github.com/muzizhi7/kada/blob/main/docs/PRIVACY.md).
- **Controllable Pi 1.4.0 execution layer**: Optional autonomous tasks run on [Pi 1.4.0](https://github.com/earendil-works/pi); unconfirmed runs prepare a brief first unless `--yes` is explicitly supplied, with cost caps, pause/resume, and artifact checks.

---

## Documentation & License

| Document | Topic |
| :--- | :--- |
| [Usage Guide (中文)](https://github.com/muzizhi7/kada/blob/main/docs/USAGE.md) | Web Hub panels, CLI options, hooks, and sync workflows |
| [Memory Bridge Architecture (中文)](https://github.com/muzizhi7/kada/blob/main/docs/memory-bridge.md) | Hot capsules, compiled wiki, BM25 entity graph, and consolidation |
| [Privacy & Data Flow](https://github.com/muzizhi7/kada/blob/main/docs/PRIVACY.md) | Redaction policy, read-only discovery, and token auth |
| [Desktop Companion (中文)](https://github.com/muzizhi7/kada/blob/main/docs/desktop-pet.md) · [Windows Build](https://github.com/muzizhi7/kada/blob/main/desktop/windows/README.md) · [Architecture Spec](https://github.com/muzizhi7/kada/blob/main/SPEC.md) | 3D companion UI, desktop packaging, and state machine spec |
| [Contributing](https://github.com/muzizhi7/kada/blob/main/CONTRIBUTING.md) · [Security](https://github.com/muzizhi7/kada/blob/main/SECURITY.md) · [Third-Party Notices](https://github.com/muzizhi7/kada/blob/main/THIRD_PARTY_NOTICES.md) | Development checks, vulnerability reporting, and notices |

Open-source under the [MIT License](https://github.com/muzizhi7/kada/blob/main/LICENSE) for Kada's source code and `docs/brand` / `assets/readme` brand assets. Built on [Pi](https://github.com/earendil-works/pi).
