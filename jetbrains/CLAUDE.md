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
```

## Architecture

Acadus is a PyCharm plugin (Kotlin, IntelliJ Platform Gradle Plugin v2.x) that provides provenance-tracked code-to-paper artifact propagation for research projects.

**Three layers:**
- **Platform integration** (`ui/`, `inspection/`, `intention/`, `actions/`, `startup/`): IntelliJ extension points, tool window, gutter markers, inspections, actions
- **Engine** (`engine/`): Pure services — provenance graph, manifest parsing, manuscript bindings, staleness detection, propagation, claim grounding
- **Adapters** (`adapters/`): Interpreter execution, Git VCS, AI rewrite, ARS citation checking

**Package root:** `com.jetbrains.acadus` under `src/main/kotlin/`.

**Key patterns:**
- Services are `@Service(Service.Level.PROJECT)` and retrieved via `project.service<T>()`.
- Localized strings live in `src/main/resources/messages/AcadusBundle.properties` and are accessed through `AcadusBundle.message()`.
- Tests extend `BasePlatformTestCase` (JUnit 4) and use `myFixture`. Test data under `src/test/testData/`.
- All file reads/PSI access run in `ReadAction`. All document mutations run in `WriteCommandAction`.
- Script execution, hashing, and network calls run on background threads via `Task.Backgroundable`.

**Target IDE:** PyCharm Community 2024.2+ (configured in `build.gradle.kts`). Bundled plugins: `PythonCore`, `org.intellij.plugins.markdown`, `Git4Idea`.

**Dependencies** (in `gradle/libs.versions.toml`): SnakeYAML (manifest parsing), commonmark (fallback Markdown parsing), kotlinx-serialization-json (provenance model serialization).

**Plugin metadata:** `gradle.properties` has `group = com.jetbrains.acadus`, `version = 0.1.0`. `plugin.xml` is the descriptor.

**Design spec:** See `Acadus_MVP_PyCharm_Plugin_Spec.md` for the full specification.
