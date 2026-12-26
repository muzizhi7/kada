# Changelog

## 0.8.2-rc.3 (release candidate)

- Skip unnecessary recall work for revoked hooks and keep the per-repository checks for authorized requests.
- Use the versioned CLI archive or matching source checkout for the preview. The npm registry still serves an older stable version.

## 0.8.2-rc.2 (local acceptance build)

- Open the web console in a new chat with the Kada companion. Set up a model, return to a previous chat or run a local demo without a key.
- Preview a local project handoff in its own workspace. Recheck session access on send. Summarize the reviewed draft without tools on the first turn and restore normal chat tools on follow-up.
- Guide the first cross-tool handoff through setup and receipt verification. Improve Hook startup, repository boundaries and project search.
- Load the 3D companion on demand and keep a static companion for reduced motion or software rendering.
- Before switching builds, save work, stop the previous daemon and review tool paths. See [upgrade steps](docs/USAGE.md#upgrade-081).

## 0.8.2-rc.1 (GitHub prerelease)

- Request separate permissions for reading local sessions and sending excerpts to a selected model. Existing file-only grants keep both off. Apply changes to the running watcher and cached context.
- Scope project handoffs by repository root, including offline hooks. Ambiguous old entries may need a fresh scan.
- Preview tool configuration, preserve unrelated hooks and back up existing settings. Use `kada disconnect` to inspect managed connections and `kada stop` for shutdown instructions.
- Resolve the running daemon port for prompt and stop hooks. Install globally for persistent connections. Reconnect after moving an installation.
- Include UI licenses, privacy and usage documentation. See [upgrade and rollback](docs/USAGE.md) and [issue reporting](https://github.com/muzizhi7/kada/issues). Avoid posting keys or raw sessions.

## 0.8.1 (npm)

- Published the [scoped CLI package](https://www.npmjs.com/package/@kada-ai/kada/v/0.8.1) with the local web console, memory tools and Pi-based tasks. See the candidate notes above for changes to session consent and configuration handling.

## Main branch — 2026-11-03

- Read bounded local user guidance and prior agent memory into source-linked work context for new tasks, with explicit corrections and stale-source handling.
- Keep ordinary conversation in the existing Pi session; introduce a task brief only for work requiring delivery and confirmation.
- Add the native handoff bar, source-aware memory view, revised task and budget confirmation, quiet execution, and deliverable opening.
- Preserve existing tasks, settings and credentials. Real computer-use and automated learning remain off by default.

These changes are available in the main branch and are not included in the v0.8.0-alpha.1 release archive. Hour-scale reliability and quality/cost improvements remain unproven.

## v0.8.0-alpha.1 — 2026-11-02

First public source preview. Runtime/package compatibility version remains 0.8.0; the GitHub release is explicitly marked prerelease.

- Kada product name and C6 purple/lilac interlocking pixel companion with mint eyes.
- Goal preparation, one confirmation, Pi-backed background execution, budget controls, pause/resume and delivery checks.
- Native Pi Skills and bounded first-run local environment discovery.
- Native macOS attachments, Chinese input continuity, appearance customization and deliverable opening.
- Source installation instructions in Chinese and English, MIT licensing, third-party notices, privacy/support/security documents and issue templates.
- Model-free regression coverage and documented experiments, including failures and evaluation limitations.

### Preview limitations

No standalone installer, signing/notarization or automatic updates. Windows is unverified. The shell is not sandboxed. Real computer-use and automatic learning are disabled by default. Effective hour-scale reliability and repeatable quality/cost gains over Pi remain unproven.

Development history and frozen experiment results remain in docs/. They predate this first public release and do not imply earlier public releases.
