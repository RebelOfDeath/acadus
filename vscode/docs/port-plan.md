# Acadus for VS Code: port plan

Status: draft for iteration, 2026-11-26. Base: acadus-plugin 0.2.0 plus the unreleased fixes in its CHANGELOG.

## Goal and ground rules

A VS Code extension, written in TypeScript, with the same features as the PyCharm plugin. A project can be opened in either IDE: both read and write the same files under `.acadus/`, produce the same fingerprints and run records, and expose the same `acadus_*` agent tools.

The rules every workstream follows:

1. The Kotlin plugin is the reference for behaviour. Its tests are ported first and act as the spec; the code is ported to make them pass.
2. Formats owned elsewhere stay owned elsewhere. The run format belongs to acadus-exp (`docs/run-format.md`), the implementation record to acadus-exp (`docs/implementations.md`), the trajectory JSON to acadus-kb. Their fixtures are copied unchanged, as the plugin already does.
3. `packages/core` never imports `vscode`. Everything that touches the editor goes through an interface, so the core runs and tests under plain Node. A lint rule and a guard test enforce this (the same idea as `ClaudeCliGuardTest`).
4. Where Kotlin behaviour looks wrong, the agent records it in `PORT_NOTES.md` and ports it as it is. Fixes land in both codebases later, so the two stay comparable during the port.

## Architecture

```
packages/
  core/          pure TypeScript on Node: models, engine, adapters, agents, ops (the logic behind the MCP tools)
  extension/     VS Code glue: activation, seam implementations, commands, providers, views, MCP host
  webview-ui/    the shared UI kit and the webview apps (views, review editor, forms, PDF viewer)
  test-fixtures/ copied fixtures (run-format, trajectory, implementation), fake acadus-exp, fake acadus-kb
```

The seams replace the IntelliJ types the engine uses today: `Project` and `service<T>()` become a per-folder `AcadusWorkspace` container, `ProgressIndicator` becomes `Progress` plus a cancellation token, `GeneralCommandLine`/`CapturingProcessHandler` become `ProcessRunner`, VFS reads go through `ProjectTree` (already an interface in `engine/runformat/ProjectTree.kt`), and dialogs become `Prompts` calls (`confirm`, `pick`, `review`) that the extension answers with quick picks or webviews.

The MCP server runs inside the extension host and listens on Streamable HTTP on 127.0.0.1 with a per-session token. That way the tools share state with the UI (pending rewrites, the `AcadusMcpSession` propose/apply pairs, confirmations), as they do in the IDE today. It is registered for VS Code's own agents through `vscode.lm.registerMcpServerDefinitionProvider` with an `McpHttpServerDefinition`, and for Claude Code and Codex through the config files that Connect Agents already writes. This needs a spike (decision D4).

## Features

Status values: Same (same behaviour, VS Code UI), Changed (works differently, described), New (VS Code only), Not supported.

### Project setup

| Feature | In VS Code | Status |
|---|---|---|
| Initialize Research Project: `.acadus/`, folders, manuscript from a plain or venue template, `CLAUDE.md` section, `acadus` skill | Command, with a webview form for the options | Same |
| Six venue templates (ACM, IEEE, NeurIPS, ICML, ICLR, AAAI), bundled unmodified, with guidelines and style skills | Same resources | Same |
| New Project wizard entry (`newproject/`) | VS Code has no New Project wizard; Initialize runs in the open folder | Changed |
| Setup wizard and Get Started panel | A walkthrough (`contributes.walkthroughs`) and a Get Started section in the Overview view | Changed |
| Template migration (shadow copy, agent reconciliation, partial-accept review) | Same flow; the review opens in the review editor | Same |
| Skill registry (dialog and settings page) | Webview | Same |
| Interactive learning course (IFT) | Walkthrough steps; VS Code has no in-editor lesson engine | Changed, smaller |
| Help per tab (header button, F1) | A help icon in each view's title bar opens the docs page | Changed |

### Provenance and staleness

| Feature | In VS Code | Status |
|---|---|---|
| Manifest `.acadus/manifest.yaml`, v1 and v2 | Same parser | Same |
| Manifest completion and schema validation | Own completion provider; schema validation through the Red Hat YAML extension when installed, own diagnostics otherwise | Changed (D9) |
| Register Producer, Declare Artifact, Detect Artifacts | Explorer context menu and multi-step quick picks; Declare Artifact is also a code action in Python files | Same |
| Artifact detection in Python code (Python PSI today, `PythonArtifactHeuristics`) | tree-sitter Python parser (WASM) | Same behaviour, different parser (D8) |
| Provenance tree: producers, inputs, artifacts, bindings | Tree view in an Acadus sidebar | Same |
| Overview and Issues tabs | Views in the sidebar; issues also appear in the Problems panel | Same |
| Explain Freshness | Webview | Same |
| Staleness on edit and on focus, once per burst of events, with hash cache and excluded folders | File system watchers, save events, window focus | Same |
| Fingerprints (versions 1 and 2), inputs hash, output hashes, git dirtiness | Same rules, checked against acadus-exp's fixtures | Same, must match byte for byte |

### Running and regeneration

| Feature | In VS Code | Status |
|---|---|---|
| Regenerate element, Regenerate All Stale, Propagate From Outputs | Commands, CodeLens on bindings, view title buttons | Same |
| Built-in runner with the project's Python interpreter | Interpreter from the Python extension's environment API | Same |
| acadus-exp runner: detach, watch, logs, cancel; targets list and check | Same CLI calls | Same |
| acadus-exp missing: notification offering install or the built-in runner | Notification with actions | Same |
| Runs that outlive the IDE (`.acadus/jobs/`) | Picked up again on activation | Same |
| Runs tab | Webview view | Same |
| Auto-regenerate on save | Save events | Same |
| Run export (`acadus-run` /1 and /2) | Same | Same |
| Remote development (SSH, dev containers, Codespaces) | The extension runs on the remote host, so producers, LaTeX and the agents run there | New |

### Manuscript (LaTeX)

| Feature | In VS Code | Status |
|---|---|---|
| `\acadusvalue{id}` and `% acadus:figure id=X` bindings | Same parser | Same |
| Gutter markers on bindings | Gutter decoration plus a CodeLens with the actions | Changed, looks different |
| Value inlay hints | Inlay hints provider | Same |
| Hover documentation for values | Hover provider | Same |
| Stale value highlighting (annotator) | Decorations | Same |
| Stale artifact and superseded result inspections, with fixes | Diagnostics and code actions | Same |
| Toggle bold, italic, underline, link | Keybindings scoped to LaTeX files; Cmd+Shift+B is VS Code's Run Build Task, so one binding must change (D10) | Changed |
| Root document detection | Same | Same |
| Compile with latexmk, log parsing, bibliography failures as errors, thin biber copy on macOS | Same | Same |
| PDF preview beside the editor, PDF file editor, SyncTeX both ways | Own pdf.js webview and a custom editor for `.pdf`; SyncTeX through the `synctex` CLI as today | Same (D2) |
| Depends on TeXiFy for the editor features | VS Code's built-in LaTeX language support is enough; coexists with LaTeX Workshop | Changed, fewer prerequisites |

### AI rewrites

| Feature | In VS Code | Status |
|---|---|---|
| Rewrite proposal after a value changes, shown as a diff to approve or reject | Review editor | Same |
| Partial accept per hunk (`PartialAcceptDiffPanel`) | Custom review webview; VS Code's diff editor has no hunk-level accept in the stable API that I know of | Same, new UI |
| Config layers `.acadus/acadus.conf` and `~/.acadus/acadus.conf` (HOCON) | HOCON reader in TypeScript, same layering | Same (R2) |
| API key | SecretStorage (OS keychain) | Same |

### References and Overleaf

| Feature | In VS Code | Status |
|---|---|---|
| Zotero: libraries, groups, collections, search, the Zotero tab | Zotero view (webview) and a search quick pick | Same |
| `.bib` sync and conflict resolution | Same; conflicts open in the review editor | Same |
| Citation checking (ARS) | Same | Same |
| Overleaf: connect, pull, push, pull automatically, conflict review | Same; token in SecretStorage | Same |

### Knowledge base, ideas, experiments, implementation

| Feature | In VS Code | Status |
|---|---|---|
| Knowledge base: set up, open, open hosted, sync, pull, add paper, connect agents, server sign-in, subscriptions | Same commands; the knowledge base opens in an editor tab (webview showing acadus-kb's web UI) | Same |
| Experiments tab: list, status, compare, run, cancel, aggregate, export | Webview view | Same |
| Promote a statistic or pinned run to a manuscript value; superseded warning | Same | Same |
| Record a result in the knowledge base, with fallbacks | Same | Same |
| Idea trajectory; Discuss Result with the cost confirmation | Webview; confirmation as a modal message | Same |
| Plans from ideas, approve, implement on a branch in a worktree, review, feedback, mark implemented | Commands and the review editor | Same |
| Editor banners on plan files and implementation records | CodeLens on the first line; VS Code has no editor banner API | Changed |

### Agents and agent tools

| Feature | In VS Code | Status |
|---|---|---|
| Agent jobs: roles, engines (claude-cli, codex-cli, openai-compatible), job records, timeouts, structured output checks, prompt templates | Same | Same |
| 76 `acadus_*` tools in 15 toolsets, brave mode, propose/apply pairs | Same names and input schemas, hosted by the extension | Same |
| How agents find the tools | Copilot through the MCP provider API; Claude Code and Codex through the files Connect Agents writes | Changed (D4) |
| Copilot's language models as an agent engine (`vscode.lm`) | New engine option | New, optional |
| Tools in Copilot agent mode as native `languageModelTools` | Not in the first release; the MCP server already covers Copilot | Later |

### Settings

| Feature | In VS Code | Status |
|---|---|---|
| Application settings: Runner, Agents, Implementation, AI rewrite | User settings under `acadus.*` | Same |
| Project settings in `.idea/acadus.xml` and `acadus-runner.xml` | VS Code cannot read these; see D1 | Changed |
| Secrets in the IDE password safe | SecretStorage | Same |

### Not supported

The browser build of VS Code (vscode.dev, github.dev), since producers, LaTeX and agents need local processes. VS Code forks (Cursor, Windsurf) install the extension, but Cursor registers MCP servers through its own API, so the tools may not appear there in the first release.

## Decisions to make

Decided on 2026-11-26: D1 is option a (IDE settings stay isolated: VS Code project settings live in `.vscode/settings.json` and workspace state, and neither IDE reads the other's settings; shared project state under `.acadus/` and `acadus.conf` stays shared). D2 is the own pdf.js viewer. D4 is HTTP inside the extension host. D5 is a new repository, `JetBrains-Research/acadus-vscode`. The other decisions are made by the lead during phase 0 and recorded in `docs/decisions.md` in the repository.

D1. Where project settings live. Option a: `.vscode/settings.json`, which leaves a project opened in both IDEs with two configurations. Option b: a neutral `.acadus/settings.json` that both read, which needs a change to the PyCharm plugin.

D2. PDF viewer. Own pdf.js webview (parity, works without other extensions) or delegate to LaTeX Workshop (less work, but it exposes no API, so there is no build-finished signal and no way to drive SyncTeX from Acadus). The own viewer gets a setting that steps aside when LaTeX Workshop's viewer is preferred, to avoid two compiles on save.

D3. Webview UI stack. One stack for every webview. Candidates: web components from `@vscode-elements/elements` with lit, or Preact. This must be fixed before phase 2.

D4. MCP hosting. HTTP inside the extension host (shares state with the UI) or a separate stdio process (simpler, but cannot reach editor state and needs its own copy of every service). The phase 0 spike checks that Claude Code (CLI and its VS Code extension), Codex and Copilot can all reach the HTTP server.

D5. Repository. A new `acadus-vscode` repository, or a `vscode/` folder in `acadus-plugin`. A folder keeps the shared fixtures and docs in one place; a repository keeps the Gradle and Node builds apart.

D6. Base commit and drift. The port targets a fixed Kotlin commit. Changes to the plugin after it become port tasks (see "Drift").

D7. Minimum VS Code version. Set by the MCP provider API and the inlay hints API; phase 0 records the exact version.

D8. Python parsing. tree-sitter WASM (closer to the PSI heuristics, adds about a megabyte) or regexes (smaller, weaker).

D9. Manifest validation. Depend on Red Hat YAML for schema validation, or write the diagnostics ourselves.

D10. Which formatting shortcut moves off Cmd+Shift+B.

D11. Documentation. Separate VS Code pages on the docs site, or one set of pages with a per-IDE note where they differ.

## Phases and the agent team

The work splits into four phases. At the peak, seven or eight agents work at once, each in its own worktree and branch. A lead (you and me in this session) owns the contracts, merges, and decisions.

### Phase 0: foundation (serial, gate for everything else)

| ID | Task | Output |
|---|---|---|
| F1 | Parity checklist | One file per area, derived from `docs/*.md` and the tables above. Every item has an ID (for example `MAN-07`), the Kotlin files behind it, and an acceptance check. Every workstream's definition of done points at these IDs |
| F2 | Repository scaffold | pnpm workspaces, TypeScript, esbuild, vitest, `@vscode/test-electron`, lint rule and guard test for "core imports no `vscode`", CI |
| F3 | Contracts | `model/` ported as types with zod schemas for every disk format; the seam interfaces; the service container. Owned by the lead after this phase |
| F4 | Spikes | MCP over HTTP in the extension host reached by Claude Code, Codex and Copilot (D4); HOCON parsing and layering matching Typesafe on `reference.conf` and the layering tests (R2); pdf.js webview with a SyncTeX click (D2); tree-sitter Python inside the bundle (D8) |
| F5 | Test harness | A temp-directory project fixture replacing `BasePlatformTestCase`; the fake acadus-exp script reused as is; `FakeAcadusKb` and `FakeAgentEngine` ported |

F1 and F2 can run as two agents in parallel; F3 needs F2; F4 runs alongside F3 as one agent per spike; F5 needs F3.

### Phase 1: core (parallel, no `vscode` import)

| ID | Workstream | Kotlin to port | Tests to port | Depends on |
|---|---|---|---|---|
| C1 | Run format and records | `engine/runformat/*`, `model/RunRecords`, `adapters/GitHead`, `FingerprintService`, `RunExportService` | `RunFormatFixturesTest` on the acadus-exp cases, `FingerprintServiceTest`, `RunRecordsTest`, `RunExportServiceTest`, `GitHeadTest` | F3 |
| C2 | Manifest, graph, staleness | `ArtifactManifestParser`, `ManifestWriteService`, `ProvenanceGraphService`, `StalenessDetector`, `JsonSelector`, `CsvSelector`, `PythonArtifactHeuristics`, `ExperimentValues`, manifest schema | `ManifestParserTest`, `ManifestV2Test`, `ManifestWriteServiceTest`, `ProvenanceGraphServiceTest`, `StalenessDetectorTest`, `StalenessBenchmarkTest`, `PerformanceGuardsTest` | F3, C1 for fingerprints |
| C3 | LaTeX engine and propagation | `engine/latex/*`, `AnchorProtector`, `PropagationService`, `ClaimGroundingService` | `LaTeX*Test`, `PropagationServiceTest`, `PropagationRewriteTest`, `ClaimGroundingTest`, `VectorFigureTest` | F3, C2 models |
| C4 | Agents and AI rewrite | `agents/*`, `adapters/ai/*`, `AiRewriteService`, `AcadusConfig`, `prompts/` | `agents/*Test`, `AiRewriteFallbackTest`, `AcadusConfigLayeringTest` | F3, F4 HOCON |
| C5 | Runners and experiments | `ExecutionService`, `ProducerRunner`, `adapters/exp/*`, `ExperimentPromotion`, `ExperimentResultRecorder` | `ExecutionServiceTest`, `AcadusExpRunnerTest`, the experiment tests | C1, C2 |
| C6 | Knowledge base, ideation, trajectory | `engine/kb/*`, `adapters/kb/*`, `trajectory/*` | `KnowledgeBaseServerTest`, `trajectory/*Test` | F3, F5 |
| C7 | Manuscript services | `OverleafSyncAdapter`, Zotero adapter and parsers, `BibSyncService`, `BibFileParser`, `ArsAdapter`, `ProjectScaffolder` and templates, `TemplateMigrationService`, `SkillRegistry`, `DirDiffUtil` | The matching `adapters/*Test`, `ProjectScaffolderTest`, `TemplateMigrationServiceTest`, `SkillRegistryServiceTest` | F3, C4 for migration |
| C8 | Implementation | `implementation/*` | `ImplementationFlowTest` against the copied record schema | C4 |

C1 starts first, since staleness, runners and exports all rest on its hashes. C2, C4, C6 and C7 start at the same time against the contracts. C3, C5 and C8 start when their dependencies merge, so about six agents run at once during this phase.

### Phase 2: extension (parallel, starts as the core it needs merges)

| ID | Workstream | Scope | Needs |
|---|---|---|---|
| E1 | Shell | Activation, one container per workspace folder, seam implementations (watchers, progress, SecretStorage, settings contributions, notifications, output channel), all 35 commands with menus and keybindings, status bar | F3; lands before the other E workstreams |
| E2 | Editor features | Diagnostics, code actions, hover, inlay hints, CodeLens, decorations, manifest completion and validation, formatting shortcuts, auto-regenerate on save | E1, C2, C3 |
| E3 | PDF | pdf.js webview, custom editor for `.pdf`, preview beside the editor, compile on save, SyncTeX both ways, page cache | E1, C3 |
| E4 | UI kit and sidebar views | The webview-ui package (message protocol, components on the D3 stack); Overview, Provenance, Issues, Runs, Experiments, Zotero views | E1, C2, C5, C7 |
| E5 | Review editor and forms | Partial-accept review editor used by rewrites, template migration, Overleaf conflicts, `.bib` conflicts and implementation review; forms for Initialize, Register Producer, Declare Artifact, Explain Freshness, Overleaf Connect, Zotero search, skill registry, template migration | E4's kit, C3, C7 |
| E6 | Knowledge base, trajectory, implementation UI | Knowledge base editor tab, trajectory view, Discuss Result, plan and record CodeLens, feedback form, implementation commands | E4's kit, C6, C8 |
| E7 | MCP host | The `*Ops` logic of the 15 toolsets in core, `AcadusMcpSession`, brave mode, the HTTP server, provider registration, Connect Agents config writer; a registration test that compares tool names and input schemas with a snapshot exported from the Kotlin plugin | E1, then each toolset as its core workstream merges |

E4 and E5 hold most of the UI effort, so E4 delivers its kit before its views, and E5 starts with the review editor, which five features share.

### Phase 3: integration

| ID | Task |
|---|---|
| I1 | End-to-end tests with `@vscode/test-electron` on `python/examples/iris-classification` and `acadus-demo`, one scenario per checklist area; the opt-in real-agent and real-acadus-exp tests, as `agentIntegrationTest` and `expIntegrationTest` do today |
| I2 | Parity audit by an agent that did not implement anything: it gets the built extension and the checklist, not the implementers' reports. It also opens one project in both IDEs and checks that fingerprints, records and values agree |
| I3 | Docs pages, README, CHANGELOG, VSIX packaging, GitHub release workflow |

## How the agents work

Each agent gets a brief with: its workstream ID, the exact Kotlin files and tests to port, the checklist IDs it owns, the contracts it may use, and its definition of done. Contracts are read-only for workstream agents; a needed change goes to the lead, who changes the contract and tells the affected agents.

Definition of done for a workstream: its ported tests pass, every checklist ID it owns has a test, the guard test passes, and `PORT_NOTES.md` lists every deliberate difference from the Kotlin code.

Before a merge, a separate review agent reads the diff against the checklist and the Kotlin source, without the implementer's summary. The lead merges in dependency order, and CI runs on every merge.

Drift: while the port runs, changes to the PyCharm plugin after the base commit are turned into port tasks by a small agent that reads `git log <base>..main` once a week.

## Risks

R1. Hashes and canonical JSON must match the JVM byte for byte. Known traps: key ordering (the fixtures include `env-utf16-order`, since JavaScript and Java both sort by UTF-16 code units but a careless port may sort by code points), number formatting, line endings. The acadus-exp fixtures catch these, which is why C1 goes first.

R2. HOCON in TypeScript. I have not checked how much of HOCON (includes, substitutions, fallback merging) the npm parsers support. The spike tests them against `reference.conf` and `AcadusConfigLayeringTest`; the fallback is a reader for the subset Acadus uses.

R3. MCP reachability. The provider API serves Copilot; Claude Code and Codex depend on config files; Cursor has its own API. The spike settles which clients work in the first release.

R4. The webview UI is the largest part of phase 2 and the hardest to test automatically. I1's end-to-end scenarios and I2's audit are the checks for it.

R5. After release there are two engines. The shared fixtures cover the formats; propagation, staleness and agent-job behaviour have no shared oracle beyond the two test suites. A rule is needed for whether new features must land in both.

R6. Process environment. VS Code started from the Dock on macOS resolves the login shell's environment, while the plugin uses `PathEnvironmentVariableUtil`; finding `latexmk`, `synctex`, `biber`, `claude` and `acadus-exp` may behave differently and needs a test on a clean machine.
