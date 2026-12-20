# Kada

[![checks](https://github.com/muzizhi7/kada/actions/workflows/ci.yml/badge.svg)](https://github.com/muzizhi7/kada/actions/workflows/ci.yml)

**Switch agents without introducing yourself all over again.**

Kada keeps a shared memory for your AI agents on your computer. Bring your preferences, project conventions and selected task updates with you. Inspect where each memory came from, correct it and choose which agents can use it.

[中文](README.md) · [Supported agents](docs/agent-memory-sources.md) · [Connection guide](docs/memory-bridge.md) · [Privacy](docs/PRIVACY.md) · [MIT](LICENSE)

> Use the 0.8.1 source on `main` for cross-agent memory. The [v0.8.0-alpha.1 preview](https://github.com/muzizhi7/kada/releases) predates these features. The detailed setup guides are in Chinese.

## What follows you to the next agent?

Say you fixed a bug in Codex and want another assistant to verify it.

| What the next agent needs | What you control |
| --- | --- |
| “Lead with the conclusion.” | Confirm a general preference that connected agents can use across projects. |
| “Run these checks before committing.” | Bind the convention to this project. Connections for other projects cannot retrieve that project memory. |
| “What is left to verify?” | Review and share a task summary with clients authorized for handoffs in this project. |

Kada reads supported local files from tools such as Codex, Claude Code and WorkBuddy, along with rules from Antigravity. You can register a ZCode memory folder for a project or import a summary from Kimi, Doubao, Muse or Grok Bot. You choose what to bring back from cloud services. Kada does not sign in to those accounts or scrape chats.

Local MCP clients can request relevant context for their authorized project. You review proposed changes. For other assistants, preview and copy a text export. Revoking a connection cannot recall copies already shared.

The local trial also provides versioned project knowledge, selected-input consolidation, durable waits, recurring rules, grouped notifications and single-writer project snapshots. Collection starts disabled. These mechanisms have local tests, while live model effectiveness and cost remain unverified.

## Try memory first

You need **Node.js 24.7+** and npm. Memory management requires no model key. Run these commands in a trusted local folder. The last command reads supported files, saves local snapshots and lists source paths.

```sh
git clone https://github.com/muzizhi7/kada.git
cd kada
npm ci --ignore-scripts
npm run build
node dist/cli.js memory sources
```

Find a preference and preview the general context available to share.

```sh
node dist/cli.js memory list "reply"
node dist/cli.js memory export
```

If there is nothing to export, check your sources, confirm a preference or import a summary. [Connect an agent](docs/memory-bridge.md) · [Register folders and transfer summaries](docs/agent-memory-sources.md)

## Continue a task with Kada

![Kada idle, working and delivering results](docs/images/kada-states.png)

Kada can also use your preferences and project context to run and verify tasks through Pi in the terminal or the macOS companion.

- Natural-language task preparation and one explicit confirmation.
- Background execution, pause/resume/cancel, budget tracking and reconnecting.
- File/version-bound command evidence and bounded repair after concrete failures.
- Native Pi Skills and optional discovery of existing local Agent/Skill/plugin metadata; discovered plugins are not automatically executed.
- A native macOS pixel companion with attachments, budget confirmation, customizable appearance and deliverable opening.
- Native handoff UI (main branch): ordinary chat, inline source-bound memory, revised task briefs and quiet delivery in a collapsed status strip. [Implementation and verification](docs/verification-2026-11-03-handoff.md)

Pi **1.4.0** provides model access, the agent loop, tools, sessions, compaction, persistence, recovery and child sessions. Kada adds task-specific goal continuity, budget boundaries, delivery checks and local clients.

### Start the task assistant

On macOS, run `npm run pet` and opt in to browse, search and export local excerpts without a model. Choosing “开始了解我” sends all eligible memories and rules, including personal and project material, to the configured model in batches. If needed, connect a model on the same screen to start. Charges may apply. Kada saves progress and results locally and reuses unchanged batches with the same model. You can skip onboarding. Desktop keys are saved in plaintext in the data directory as `desktop-model.json` (0600). Keep this directory out of sync services. Use `npm run pet -- --no-env-file` to skip loading the project’s `.env`.

You can also configure your model in the Kada directory. The optional desktop client requires **macOS 13+** and Apple Swift command-line tools. Linux has a CI job. A local Windows trial now includes a native WinForms companion. See [Windows build instructions](desktop/windows/README.md) and [verification scope](docs/verification-2026-12-19-alignment.md). Your model provider may charge for usage.

```sh
cp -n .env.example .env
npm run harness -- models deepseek
```

Edit `.env` with a provider, model ID and its key. Example:

```dotenv
MODEL_PROVIDER=deepseek
MODEL_ID=deepseek-flash
DEEPSEEK_API_KEY=replace_with_your_own_key
```

```sh
npm run chat
# Optional macOS client:
npm run pet
```

On the main branch: terminal and desktop sessions start as ordinary Pi conversations. Questions, memory discussions and closing remarks return direct answers without a Goal. Substantive work can propose a task brief in the same session; execution still requires confirmation. Restart the daemon and desktop client, then start a new conversation. Existing tasks keep their original behavior.

Try a task on a work copy: “Organize incoming files into a handover folder and manifest. Preserve originals, hidden files and empty files. Propose checks for omissions, collisions and failures before starting. Maximum total model cost: USD0.25.”

Review the proposed scope and budget, then confirm with `/confirm`. Use `/tasks`, `/attach`, `/status`, `/pause`, `/resume`, `/cancel` and `/quit`. Resume explicitly grants another task budget. The service and computer must stay running for background execution.

For a model-free mechanism demo, run `npm run demo`. It uses a scripted model with real Pi/file/process/SQLite behavior; it is not evidence of real-model task quality.

<details>
<summary>Native desktop preview (scripted test data)</summary>

<img src="docs/images/kada-desktop.png" width="410" alt="Kada native desktop window" />

</details>

## Boundaries

- Local execution uses cloud models. Read material may be sent to your configured provider. See [privacy and data flow](docs/PRIVACY.md).
- Shell tools run with your OS-user permissions: **there is no OS sandbox**. A workspace path is not a security boundary.
- Passing checks only establishes the facts covered by those checks, not complete semantic correctness.
- Costs are estimates; requests already in flight can exceed a configured limit.
- Automatic learning is off by default. Real computer-use is off by default. The desktop companion is a client, not a computer-use driver.
- Hour-scale reliability and repeatable quality/cost gains over Pi remain unproven. See [recorded experiments](docs/experiments/2026-11-01-office-code-results.md).

## Development

```sh
python3 -m pip install -r scripts/cases/requirements.txt
npm run check
npm audit --audit-level=moderate
npm run test:pet # macOS interactive smoke, no cloud-model requests
```

Local verification: 128 product tests; 74 native-core checks, 12 input-continuity checks and 6 customization checks. Consult Actions for the actual remote CI results. Paid model scripts require separate care and explicit execution; see [contributing](CONTRIBUTING.md).

[Usage (中文)](docs/USAGE.md) · [Desktop (中文)](docs/desktop-pet.md) · [Tryout (中文)](docs/TRYOUT.md) · [Changelog](CHANGELOG.md) · [Support](SUPPORT.md) · [Security](SECURITY.md)

## License

[MIT](LICENSE) for Kada's own source and repository-owned character assets. Dependencies, services and external experiment inputs retain their own terms; see [third-party notices](THIRD_PARTY_NOTICES.md). Built on [Pi](https://github.com/earendil-works/pi); this is an independent community project.
