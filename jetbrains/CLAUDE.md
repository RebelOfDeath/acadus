# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Build the plugin
./gradlew build

# Run the plugin in a sandboxed PyCharm instance
./gradlew runIde

# Run all tests and checks
./gradlew check

# Run a single test class
./gradlew test --tests "com.jetbrains.acadus.ManifestParserTest"

# Verify plugin structure (compatibility checks, plugin.xml validation)
./gradlew verifyPlugin

# Build the distributable plugin ZIP
./gradlew buildPlugin

# Run the plugin against a real acadus-exp on a tiny project (opt-in, NOT part of check/build;
# looks for ACADUS_EXP_EXECUTABLE, then the acadus-exp checkout's .venv, then PATH; skips without one)
./gradlew expIntegrationTest

# Run the end-to-end Claude Code agent integration test (opt-in only, NOT part of check/build).
# Shells out to a real `claude` CLI (real Anthropic usage) plus python3+numpy and latexmk on
# PATH; skips gracefully if any of those are unavailable. Can take several minutes.
./gradlew agentIntegrationTest
```

## Architecture

Acadus is a PyCharm plugin (Kotlin, IntelliJ Platform Gradle Plugin v2.x) that provides provenance-tracked code-to-paper artifact propagation for research projects.

**Layers:**
- **Platform integration** (`ui/`, `inspection/`, `intention/`, `actions/`, `startup/`): IntelliJ extension points, tool window, gutter markers, inspections, actions
- **Engine** (`engine/`): Pure services — provenance graph, manifest parsing, manuscript bindings, staleness detection, propagation, claim grounding
- **Agent jobs** (`agents/`): the one way to call a model or an agent. A caller builds an `AgentJob` (role, kind, prompts, workspace, permission profile, MCP servers, output schema, limits, needs) and submits it to the project service `AgentService`, which resolves the engine and model for the role from settings (`AgentRoleResolver`), refuses jobs the engine cannot satisfy, applies the timeout and cancellation, validates structured output with `JsonSchemaSubset`, and writes `.acadus/agent-jobs/<job id>.json`. Engines implement `AgentEngine` and register under the extension point `com.jetbrains.acadus.agentEngine`; `agents/claudecli/` is the `claude-cli` engine and the only place that builds a Claude Code command line (`ClaudeCliGuardTest` fails otherwise); `agents/codexcli/` runs `codex exec`; `agents/openai/` is the `openai-compatible` completion engine (HTTP, key and URL scrubbed from every message). Each engine turns the job's permission profile into its own enforced limits (see `docs/settings.md`, Permission profiles). Prompts that ship with the plugin are versioned templates (`PromptTemplates`, `prompts/<id>/v<n>.txt`). Never call `ClaudeCli` or run a model process from other code: submit a job. Nothing switches engine on its own; an unusable engine fails the job with a message that names it
- **Adapters** (`adapters/`): Producer runners (built-in, and the acadus-exp CLI in `adapters/exp/`), Git VCS, Overleaf git-sync, AI rewrite (a `rewrite` job through agent jobs, on whichever engine the role names), ARS citation checking
- **Agent tools** (`mcp/`): `acadus_*` tools on the IDE's built-in MCP server, so agents connected to the IDE can do what a user does. Each `*Toolset` is a thin wrapper over a plain `*Ops` class (testable without MCP); review dialogs become propose/apply call pairs with pending state in `AcadusMcpSession`. Tool results must be `@Serializable` objects (a bare `List` result makes the server drop the whole toolset), and `@McpDescription` text must be concatenated string constants, since the server does not trim it. `AcadusMcpToolRegistrationTest` guards both. When adding a user-facing feature, add or update its tool too.

**Run format:** run records, fingerprints, and `acadus-run` exports follow acadus-exp's `docs/run-format.md`, which owns the format; the plugin is one implementation of it. The pure rules (inputs hash, canonical JSON, output hashes) live in `engine/runformat/` and read files through `ProjectTree` (`DiskTree` for a project on disk, `VfsTree` for the virtual file system, which the light test fixtures need), so `RunFormatFixturesTest` can run acadus-exp's shared cases from `src/test/testData/run-format/` (copied, never edited here; its README names the source commit). `model/RunRecords` reads and writes records (v1 and v2, atomically), `GitHead` holds the git rules, `RunExportService` builds `/1` and `/2` exports. Fingerprints carry `fingerprintVersion` and are checked under the rules that wrote them (`FingerprintService.inputsHashMatches`); change a rule only by bumping the version. Producers run through a `ProducerRunner` (`adapters/ProducerRunner.kt`) that `ExecutionService` picks from the runner setting (`settings/RunnerSettings.kt`: `acadus-exp` by default, or `built-in`; a project may choose its own): `AcadusExpRunner` (`adapters/exp/`) calls the `acadus-exp` CLI (`AcadusExpCli`: `run --detach`, then `RunWatcher` polls `status` and reads `logs`, `cancel` on cancel) and `BuiltInRunner` is the plugin's local one, `ExecutionService.runBuiltIn`. Nothing switches runner on its own: acadus-exp selected and missing fails the run with `ExecutionResult.ACADUS_EXP_MISSING`, and only the notification's **Use the built-in runner** click changes the setting (`AcadusNotifications.useBuiltInRunner`). `RunMonitorService` follows runs left in flight (`.acadus/jobs/`) after a restart, `TargetCatalog` reads `targets list` and `targets check`, and the Runs tab reads the records acadus-exp writes. `acadus_exp.artifact` (from the acadus-exp package) writes records from inside a script, and the plugin no longer bundles a Python package. **Experiments** (`docs/experiments.md`): `ExperimentService` (`adapters/exp/`) wraps `acadus-exp experiment list|status|compare|run|cancel|aggregate|export` and follows running experiments with `RunWatcher`'s back-off (found again on project open from `.acadus/experiments/*.state.json`); `ExperimentModels.kt` parses the JSON; the Experiments tab is `ui/ExperimentsPanel.kt` over the table models in `ExperimentsModels.kt`; `engine/ExperimentPromotion` binds an aggregate statistic or a pinned run as a value artifact on the `<id>_summary` producer (`engine/ExperimentValues.kt` holds the origin and the superseded rule, `LaTeXSupersededResultInspection` the warning and fix); `engine/ExperimentResultRecorder` exports and records a result with the acadus-kb fallbacks; the tools are in `mcp/ExperimentsToolset.kt`. Tests that need files in both places (disk and the light fixture's in-memory file system) extend `ExperimentProjectTestCase`, and the fake acadus-exp's experiments come from `ExperimentFixtures`.

- **Implementation** (`implementation/`, `ui/implementation/`, `actions/implementation/`, `mcp/ImplementationToolset.kt`): plans (`Plan`, `.acadus/plans/<id>.md`), `ImplementationService` (branch, worktree, running record, `implement` job, definition of done, final record), `FeedbackService` (drafts, filing through `AcadusKbMcpClient`), the `SmokeRunner` seam, and `GitWork` (the git commands). The record format belongs to acadus-exp (`docs/implementations.md`); tests validate against the copy in `src/test/testData/implementation/` (never edit it). Plans, records, and checks follow `docs/implementation.md`. The opt-in `ImplementationAgentIntegrationTest` (excluded from `check` and CI by its name; run `ACADUS_KB_BIN=... ACADUS_EXP_BIN=... ./gradlew agentIntegrationTest test --tests '*ImplementationAgentIntegrationTest.testWithClaudeCli'`) runs the flow with a real engine on a scratch project. Never push or merge from this code

- **Trajectory** (`trajectory/`, `ui/TrajectoryPanel.kt`, `ui/TrajectoryTab.kt`, `ui/DiscussResultFlow.kt`, `actions/trajectory/`, `mcp/TrajectoryToolset.kt`): `TrajectoryJoin` joins acadus-kb's `ideation trajectory` JSON with `ProjectSideReader`'s plain-file reading of plans, implementation records, experiments, and runs (rules in `docs/ideation.md`, "The idea trajectory"); `TrajectoryService` asks `KnowledgeBaseService.ideaTrajectory` and falls back to one side with a note. `DiscussResultService` starts a session (`KnowledgeBaseService.startSession`) and sends the seed as a turn only after `DiscussResultFlow`'s confirmation, which names the cost; the `confirm` and `openRoute` fields are test seams. Fixtures are in `src/test/testData/trajectory/` (recorded from acadus-kb, never edited). The opt-in `TrajectoryExpIntegrationTest` (`ACADUS_KB_BIN=... ACADUS_KB_PAPERS=<kb folder with papers> ./gradlew expIntegrationTest test --tests '*TrajectoryExpIntegrationTest'`) runs the worked example with a fake agent engine and real acadus-exp and acadus-kb.

**Run format:** run records, fingerprints, and `acadus-run` exports follow acadus-exp's `docs/run-format.md`, which owns the format; the plugin is one implementation of it. The pure rules (inputs hash, canonical JSON, output hashes) live in `engine/runformat/` and read files through `ProjectTree` (`DiskTree` for a project on disk, `VfsTree` for the virtual file system, which the light test fixtures need), so `RunFormatFixturesTest` can run acadus-exp's shared cases from `src/test/testData/run-format/` (copied, never edited here; its README names the source commit). `model/RunRecords` reads and writes records (v1 and v2, atomically), `GitHead` holds the git rules, `RunExportService` builds `/1` and `/2` exports. Fingerprints carry `fingerprintVersion` and are checked under the rules that wrote them (`FingerprintService.inputsHashMatches`); change a rule only by bumping the version. The built-in runner is `ExecutionService`; `acadus_exp.artifact` (from the acadus-exp package) writes records from inside a script, and the plugin no longer bundles a Python package.

**Package root:** `com.jetbrains.acadus` under `src/main/kotlin/`.

**Key patterns:**
- Services are `@Service(Service.Level.PROJECT)` and retrieved via `project.service<T>()`.
- Localized strings live in `src/main/resources/messages/AcadusBundle.properties` and are accessed through `AcadusBundle.message()`.
- Tests extend `BasePlatformTestCase` (JUnit3-style `TestCase`, no `@Test` annotations — method names must start with `test`) and use `myFixture`. Test data under `src/test/testData/`. Agent tests extend `AgentTestCase` (`src/test/kotlin/.../agents/`), which registers a scriptable `FakeAgentEngine` and keeps job records in a scratch directory, so no test reaches a real `claude`. Tests that need an acadus-exp extend `FakeExpTestCase` (`adapters/exp/`), which points the runner at the scripted `src/test/testData/fake-acadus-exp/acadus-exp` and speeds up polling. Classes named `*ExpIntegrationTest` run the real acadus-exp and are excluded from `test`/`check` the same way (`./gradlew expIntegrationTest`; skips without an acadus-exp). Classes named `*AgentIntegrationTest` are excluded from `test`/`check` by classname pattern (see `build.gradle.kts`) and only run via `./gradlew agentIntegrationTest`.
- All file reads/PSI access run in `ReadAction`. All document mutations run in `WriteCommandAction`.
- Script execution, hashing, and network calls run on background threads via `Task.Backgroundable`.

**Target IDE:** PyCharm Professional 2025.3.6, build range 253.* to 263.* (configured in `build.gradle.kts` via `ideaVersion { sinceBuild / untilBuild }`). Bundled plugins: `Pythonid` (Python PSI), `Git4Idea`, `com.intellij.modules.json`. Optional dependencies: TeXiFy IDEA (LaTeX PSI, gated via `acadus-texify.xml`) and the bundled MCP Server plugin `com.intellij.mcpServer` (agent tools, gated via `acadus-mcp.xml`).

**Dependencies** (in `gradle/libs.versions.toml`): SnakeYAML (manifest parsing), kotlinx-serialization-json (provenance model serialization; `compileOnly` against the 1.8.x line the IDE ships, since the MCP API is typed against the IDE's copy), Typesafe Config (AI HOCON config), PDFBox (LaTeX PDF preview).

**Format support:** LaTeX only. Markdown manuscript support was removed — Acadus binds values/figures via `\acadusvalue{id}` macros and `% acadus:figure id=X` comments in `.tex` files exclusively.

**Paper templates:** `src/main/resources/templates/<id>/` bundles real, unmodified venue class/style files (ACM, IEEE, NeurIPS, ICML, ICLR, AAAI — `PaperTemplate` enum in `ProjectScaffolder`), each with a `guidelines.md` (research notes), `SKILL.md` (style-adherence checklist, scaffolded to `.claude/skills/style-<id>/`), and `claude-md-snippet.md` (appended to the project's `CLAUDE.md`). `TemplateMigrationService` migrates a project between templates via a shadow copy + Claude Code reconciliation, reviewed through the shared partial-accept diff UI (`PartialAcceptDiffPanel`) that Overleaf conflict resolution also uses.

**Plugin metadata:** `gradle.properties` has `group = com.jetbrains.acadus`, `version = 0.2.0`. `plugin.xml` is the descriptor.

**User docs:** `README.md` plus the flat pages in `docs/`, in the same structure and voice as the acadus-kb docs. `site/build.py` renders them into the documentation site (its `PAGES` list is the navigation order; add a new page there), and `.github/workflows/docs.yml` publishes it to `gh-pages` on every push to `main`. In-IDE help links to the pages through `AcadusWebHelpProvider`. `docs/vision.md` and `docs/knowledge-base-integration-plan.md` are internal notes, kept out of the site.

**History:** See `CHANGELOG.md` for what's shipped in each version; the original design specs were removed once fully implemented.
