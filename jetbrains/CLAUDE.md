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

# Run the end-to-end Claude Code agent integration test (opt-in only, NOT part of check/build).
# Shells out to a real `claude` CLI (real Anthropic usage) plus python3+numpy and latexmk on
# PATH; skips gracefully if any of those are unavailable. Can take several minutes.
./gradlew agentIntegrationTest
```

## Architecture

Acadus is a PyCharm plugin (Kotlin, IntelliJ Platform Gradle Plugin v2.x) that provides provenance-tracked code-to-paper artifact propagation for research projects.

**Three layers:**
- **Platform integration** (`ui/`, `inspection/`, `intention/`, `actions/`, `startup/`): IntelliJ extension points, tool window, gutter markers, inspections, actions
- **Engine** (`engine/`): Pure services — provenance graph, manifest parsing, manuscript bindings, staleness detection, propagation, claim grounding
- **Adapters** (`adapters/`): Interpreter execution, Git VCS, Overleaf git-sync, AI rewrite (HTTP or Claude CLI backend), ARS citation checking

**Package root:** `com.jetbrains.acadus` under `src/main/kotlin/`.

**Key patterns:**
- Services are `@Service(Service.Level.PROJECT)` and retrieved via `project.service<T>()`.
- Localized strings live in `src/main/resources/messages/AcadusBundle.properties` and are accessed through `AcadusBundle.message()`.
- Tests extend `BasePlatformTestCase` (JUnit3-style `TestCase`, no `@Test` annotations — method names must start with `test`) and use `myFixture`. Test data under `src/test/testData/`. Classes named `*AgentIntegrationTest` are excluded from `test`/`check` by classname pattern (see `build.gradle.kts`) and only run via `./gradlew agentIntegrationTest`.
- All file reads/PSI access run in `ReadAction`. All document mutations run in `WriteCommandAction`.
- Script execution, hashing, and network calls run on background threads via `Task.Backgroundable`.

**Target IDE:** PyCharm Professional 2025.3.6, build range 253.*-262.* (configured in `build.gradle.kts` via `ideaVersion { sinceBuild / untilBuild }`). Bundled plugins: `Pythonid` (Python PSI), `Git4Idea`, `com.intellij.modules.json`. Optional dependency: TeXiFy IDEA (LaTeX PSI, gated via `acadus-texify.xml`).

**Dependencies** (in `gradle/libs.versions.toml`): SnakeYAML (manifest parsing), kotlinx-serialization-json (provenance model serialization), Typesafe Config (AI HOCON config), PDFBox (LaTeX PDF preview).

**Format support:** LaTeX only. Markdown manuscript support was removed — Acadus binds values/figures via `\acadusvalue{id}` macros and `% acadus:figure id=X` comments in `.tex` files exclusively.

**Paper templates:** `src/main/resources/templates/<id>/` bundles real, unmodified venue class/style files (ACM, IEEE, NeurIPS, ICML, ICLR, AAAI — `PaperTemplate` enum in `ProjectScaffolder`), each with a `guidelines.md` (research notes), `SKILL.md` (style-adherence checklist, scaffolded to `.claude/skills/style-<id>/`), and `claude-md-snippet.md` (appended to the project's `CLAUDE.md`). `TemplateMigrationService` migrates a project between templates via a shadow copy + Claude Code reconciliation, reviewed through the shared partial-accept diff UI (`PartialAcceptDiffPanel`) that Overleaf conflict resolution also uses.

**Plugin metadata:** `gradle.properties` has `group = com.jetbrains.acadus`, `version = 0.4.0`. `plugin.xml` is the descriptor.

**User docs:** `docs/` is a flat, link-structured Markdown vault (rendered on GitHub, linked from in-IDE help via `AcadusWebHelpProvider`) — not Writerside, which was removed.

**History:** See `CHANGELOG.md` for what's shipped in each version; the original design specs were removed once fully implemented.
