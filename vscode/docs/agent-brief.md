# Brief for every agent working on acadus-vscode

Read this file and `docs/port-plan.md` before you start. Your task prompt names your workstream, your worktree, and your branch.

## What this project is

acadus-vscode is a full TypeScript port of the Acadus PyCharm plugin to VS Code. Acadus keeps a LaTeX research manuscript in step with the Python code that produced its results: provenance of figures and values, staleness, regeneration, propagation into the manuscript, AI rewrites, experiments, a literature knowledge base, implementation of ideas by agents, and `acadus_*` MCP tools for agents.

A user must be able to open any existing Acadus project (made with the PyCharm plugin) in VS Code and continue working with minimal friction. Everything under `.acadus/` and `acadus.conf` is shared between the two IDEs and must stay byte-compatible. IDE settings are isolated: the VS Code extension keeps its settings in VS Code (`acadus.*` user and workspace settings, workspace state, SecretStorage) and never reads or writes `.idea/`.

## Where things are

| What | Path | Access |
|---|---|---|
| This repository | `/Users/roham.koohestani/Desktop/JetBrains/acadus/acadus-vscode` (main branch, owned by the lead) | Do not edit main directly |
| Your worktree | given in your task prompt, under `/Users/roham.koohestani/Desktop/JetBrains/acadus/worktrees/acadus-vscode/` | Read and write |
| Kotlin plugin (the behaviour reference) | `/Users/roham.koohestani/Desktop/JetBrains/acadus/acadus-plugin` (commit d4e8d2c plus its working tree); read its `CLAUDE.md`, `docs/*.md`, `src/main/kotlin/com/jetbrains/acadus/`, `src/test/` | Read only |
| acadus-exp (runs, experiments; owns the run format) | `/Users/roham.koohestani/Desktop/JetBrains/acadus/acadus-exp`, installed as `acadus-exp` 0.2.0 | Read only |
| acadus-kb (knowledge base) | `/Users/roham.koohestani/Desktop/JetBrains/acadus/acadus-kb`, installed as `acadus-kb` 2.1.0 | Read only |
| Example Acadus projects | `acadus-plugin/python/examples/iris-classification`, `acadus-plugin/python/examples/acadus-demo` | Read only; copy into a temp dir to experiment |

Never modify anything outside your worktree. Never push, never touch other branches, never change git config or remotes.

## Rules for the port

1. The Kotlin code is the reference for behaviour. Port its tests first (as vitest tests), then port the code until they pass. Keep test names recognisable so a reader can map them back.
2. Formats owned elsewhere stay owned elsewhere: run records, fingerprints and exports follow acadus-exp's `docs/run-format.md`; implementation records follow acadus-exp's `docs/implementations.md`; the trajectory JSON comes from acadus-kb. Fixtures copied from those sources are never edited.
3. `packages/core` never imports `vscode`. It runs under plain Node and is tested with vitest. Everything that touches the editor goes through the interfaces in `packages/core/src/contracts/`.
4. The contracts in `packages/core/src/contracts/` belong to the lead. If you need a change, stop and say so in your report (or work around it locally and flag it). Do not change them silently.
5. Where the Kotlin behaviour looks wrong, port it as it is and add an entry to `PORT_NOTES.md` (area, Kotlin file and line, what looks wrong, what you did).
6. Any deliberate difference from the Kotlin behaviour (because VS Code works differently) also goes into `PORT_NOTES.md`.
7. Bundled resources (templates, prompts, `.sty` files, skills) are copied from the plugin unchanged.

## Engineering standards

- Node 24, npm workspaces (pnpm is not installed), TypeScript in strict mode, vitest, esbuild for bundling. VS Code 1.146 is installed locally (`code`).
- Test edge cases, not only the happy path. For each unit think about: empty and missing files, malformed input, unicode and spaces in paths, CRLF line endings, Windows-style paths, symlinks, very large projects, cancellation half way, concurrent events, external tools missing from PATH or failing, timeouts. Write the cases down as tests.
- Before you report, run the full build, lint, and test suite of the packages you touched, and paste the summary lines in your report. A task is not done with failing or skipped tests unless you explain why.
- Tests never call a real model or agent (`claude`, `codex`, network LLM endpoints). Tests that need real external tools (acadus-exp, acadus-kb, latexmk, a real agent) are opt-in, named `*.integration.test.ts`, excluded from the default run, and skip cleanly when the tool is missing.
- Performance matters: the extension must not slow the editor. No synchronous file system calls in providers, event handlers, or anything that runs per keystroke; debounce bursts of file events; keep heavy work (hashing large trees) off the hot path; activate only on `workspaceContains:.acadus/manifest.yaml` and explicit commands; import heavy modules lazily.
- UI must look modern and native to VS Code: use VS Code theme colours (CSS variables), codicons, the shared webview UI kit once it exists, and support light, dark, and high-contrast themes.

## Commits

Commit to your branch in small logical steps with clear messages in the imperative mood. No `Co-Authored-By` lines and no mention of AI tools in commits. Do not push.

## Prose

Docs, README text, user-facing messages, and comments follow these rules: no em dashes or en dashes (use commas, colons, parentheses, or two sentences); no "not X but Y" or "X rather than Y" constructions; no openers like "Notably," or "Importantly,"; no promotional words. Write plainly.

## Your report

When you finish (or get blocked), reply with: what you did (files and commits), the exact test, lint, and build commands you ran with their summary output, the edge cases you covered, every `PORT_NOTES.md` entry you added, and open questions or contract changes you need from the lead.

## Phase 1 and 2: working in parallel

Several workstreams run at the same time. To keep merges clean:

- Read `docs/contracts.md`, `docs/decisions.md`, and the parity files that list your workstream as owner (`grep -l "Owner:\*\* <ID>" docs/parity/*.md`, or search for your ID). Your definition of done includes every parity item you own: each has a test, or a written reason in your report why it cannot have one yet.
- Stay inside the folders your workstream owns (table below). If you need a change elsewhere, ask the lead.
- Each area has `packages/core/src/<area>/index.ts` (its public exports) and `register.ts` (a `ServiceRegistration` that registers its services under their keys). Add one export line for your area to `packages/core/src/index.ts` and nothing else there.
- New npm dependencies only when needed, pinned with `^` to a current major, licence compatible with Apache 2.0, and named in your report with the reason. Never add a dependency that pulls a native module into the extension bundle.
- Bundled resources go under `packages/core/resources/<kind>/`, copied unchanged from `git ls-files` of `acadus-plugin/src/main/resources/` (decision L14). Read them through the `Resources` seam.
- Merge `main` into your branch before you report, and again when the lead tells you main changed; resolve conflicts in your own folders. For `package-lock.json` conflicts, take main's version and run `npm install`.
- Tests: vitest files next to the code's area under `packages/core/test/<area>/`. Fixtures from the plugin go under `packages/test-fixtures/fixtures/<area>/` with a README naming the source path and commit.

| ID | Workstream | Owns |
|---|---|---|
| C1 | Run format, records, fingerprints, exports | `core/src/runformat/`, `core/src/records/`, `core/src/git/` |
| C2 | Manifest, graph, staleness | `core/src/manifest/`, `core/src/graph/`, `core/src/staleness/`, `core/src/python/`, `core/resources/schemas/` |
| C3 | LaTeX engine and propagation | `core/src/latex/`, `core/src/propagation/`, `core/src/grounding/`, `core/resources/latex/` |
| C4 | Agents, AI rewrite, config | `core/src/agents/`, `core/src/ai/`, `core/src/config/`, `core/resources/prompts/`, `core/resources/reference.conf` |
| C5 | Runners and experiments | `core/src/exec/`, `core/src/exp/` |
| C6 | Knowledge base, ideation, trajectory | `core/src/kb/`, `core/src/trajectory/`, `core/src/ideation/` |
| C7 | References, Overleaf, templates, migration, skills | `core/src/references/`, `core/src/overleaf/`, `core/src/scaffold/`, `core/src/migration/`, `core/src/skills/`, `core/resources/templates/`, `core/resources/skills/` |
| C8 | Implementation | `core/src/implementation/` |
| E1 | Extension shell | `packages/extension/` except the folders below, the root build scripts |
| E2 | Editor features | `packages/extension/src/editor/` |
| E3 | PDF viewer | `packages/extension/src/pdf/`, `packages/webview-ui/src/pdf/` |
| E4 | UI kit and sidebar views | `packages/webview-ui/src/kit/`, `packages/webview-ui/src/protocol/`, `packages/webview-ui/src/views/`, `packages/extension/src/views/` |
| E5 | Review editor and forms | `packages/webview-ui/src/review/`, `packages/webview-ui/src/forms/`, `packages/extension/src/review/`, `packages/extension/src/forms/` |
| E6 | Knowledge base, trajectory, implementation UI | `packages/extension/src/kb/`, `packages/extension/src/implementation/`, `packages/webview-ui/src/trajectory/` |
| E7 | MCP host and tool ops | `core/src/ops/`, `packages/extension/src/mcp/` |

## Never reach a real model (added after an audit probe made one paid call)

Every probe, manual run, screenshot harness and test that runs the extension or the core outside vitest's fakes must make a real agent call impossible, not merely unlikely: set `acadus.agents.claudeExecutablePath` and `acadus.agents.codexExecutablePath` (and any role engine) to `/usr/bin/false`, set the OpenAI-compatible endpoint to `http://127.0.0.1:9`, and assert before the first job that the role resolves to the fake engine. Write HOCON lines with a leading newline when appending to an existing `acadus.conf`.

The agent service enforces this in code: when `ACADUS_FORBID_REAL_ENGINES=1` is set it refuses every job whose engine is `claude-cli`, `codex-cli`, `openai-compatible` or `vscode-lm` before any process or request starts, and only registered fake engines (`FakeAgentEngine`) run. Every vitest config and every launcher of VS Code sets it (`packages/core/test/guards/forbidRealEngines.test.ts` fails when one forgets). Set it in any new config or launcher you add. Only `*.agent-integration.test.ts` with `ACADUS_REAL_AGENT=1` lifts it, and tests that run an engine against a stand-in script or a local server pass `service: { allowRealEngines: true }` to `createAgentRegistration`.
