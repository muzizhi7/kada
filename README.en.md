<div align="center">

# Kada

**Shared engineering memory, compiled project wikis, and live working context across your local AI coding agents.**

<p align="center">
  <a href="https://www.npmjs.com/package/@kada-ai/kada"><img src="https://img.shields.io/npm/v/@kada-ai/kada?style=flat-square&color=7040BF&label=npm" alt="npm @kada-ai/kada" /></a>
  <a href="https://github.com/muzizhi7/kada/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/muzizhi7/kada/ci.yml?style=flat-square&label=checks" alt="CI checks" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-4E5261?style=flat-square" alt="License: MIT" /></a>
  <a href="./README.md"><img src="https://img.shields.io/badge/Docs-%E4%B8%AD%E6%96%87-3B4050?style=flat-square" alt="Chinese README" /></a>
</p>

Stop re-explaining project structure, engineering guardrails, and half-finished changes whenever you switch between **Codex, Claude Code, Cursor, Pi, or Antigravity**.  
Kada compiles local sessions and repository activity into structured **per-repo wikis** and **live hot capsules**, ready to be injected on the next prompt.

[中文](./README.md) · [Why Kada?](#why-kada) · [Live Console](#live-console) · [Quick Start](#quick-start) · [Tool Matrix](#supported-tools--security-boundaries) · [Privacy](./docs/PRIVACY.md)

</div>

---

## Why Kada?

- **Switch tools without starting from zero**: Fixed an auth issue in Codex and moving to Claude Code for tests? Live capsules carry your active branch, `git diff` symbols, and latest verified outcomes straight into the next session.
- **Per-repo engineering wikis instead of bloated rules files**: Instead of overloading a global `AGENTS.md` or `CLAUDE.md`, Kada distills architecture modules, hotspot files, run commands, and pitfalls scoped cleanly per repository.
- **Deterministic recall & reversible memory consolidation**: Combines Okapi BM25, 1-hop entity graphs, and `SKILL.md` intent routing with periodic consolidation (`memory dream`), secret redaction before disk writes, and one-step rollback (`memory undo`).

| Pain Point | Manual Copy / Static Rules | **With Kada** |
| :--- | :--- | :--- |
| **Cross-tool handoff** | Re-paste stack traces, branches, and modified paths | Hooks automatically inject recent hot context — just say *"continue from there"* |
| **Repo conventions** | Global rules leak across unrelated repositories | **Per-project Wiki & hotspots** retrieved for the active workspace |
| **Stale memory drift** | Old notes linger and pollute new sessions | Scheduled `memory dream` merges duplicates, supersedes conflicts, and supports `undo` |

---

## Live Console

Run code as usual while Kada updates in the background; open the local Web Hub anytime to inspect per-repo wikis, recent commits, executable commands, and live hook injections.

![Kada Local Web Hub console showing per-project wiki, hot context, architecture modules, and commands](./assets/readme/showcase.png)

---

## Quick Start

Requires **Node.js `>= 24.7.0`**. Start the local Web Hub (`127.0.0.1`) directly via `npx` or install globally:

```bash
# Run directly with npx
npx @kada-ai/kada ui

# Or install globally and use the `kada` CLI anywhere
npm install -g @kada-ai/kada
kada ui
```

Once open, switch to **Connections (连接)** to toggle Hooks, `stdio MCP`, and rule-file sync per tool. Existing user config files are preserved, and any managed block can be cleanly reverted.

<details>
<summary>CLI commands, source setup, and optional Pi 1.4.0 execution</summary>

```bash
# Read-only environment discovery and memory inspection
kada discover
kada memory list

# Sync tool rules, run memory consolidation, or undo recent changes
kada memory sync codex --yes
kada memory dream --yes
kada memory undo

# Daemon-only mode or scripted offline demo
kada serve
kada demo

# Optional: interactive Pi 1.4.0 task execution (requires model API key in .env)
kada chat
kada run "task description" --workspace /path/to/repo --yes

# From source (also enables the 3D desktop companion via `npm run pet`)
git clone https://github.com/muzizhi7/kada.git
cd kada && npm ci && npm run harness -- ui
```

</details>

---

## Supported Tools & Security Boundaries

| Tool | Auto-Inject Hook | `stdio MCP` | Lossless Rule Sync |
| :--- | :---: | :---: | :---: |
| **Claude Code** | `settings.json` | `.claude.json` | `CLAUDE.md` |
| **Codex** | `hooks.json` | `config.toml` | `AGENTS.md` |
| **Antigravity** | — | `mcp_config.json` | `AGENTS.md` |
| **Cursor** | — | `mcp.json` | `kada-profile.mdc` |
| **Gemini CLI** | — | `settings.json` | `GEMINI.md` |
| **Qwen Code / Qoder** | — | `settings.json` | `QWEN.md` / `AGENTS.md` |
| **Pi / Copilot / OpenCode** | — | Supported protocols | `AGENTS.md` / `copilot-instructions.md` |

- **Strict localhost & read-only discovery**: The daemon binds exclusively to `127.0.0.1`, guarded by a local random `token` (`~/.kada/token` or `HARNESS_DATA_DIR/token`). Environment discovery never executes third-party plugin hooks, and API keys/tokens are redacted before persistence ([Privacy Details](./docs/PRIVACY.md)).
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
