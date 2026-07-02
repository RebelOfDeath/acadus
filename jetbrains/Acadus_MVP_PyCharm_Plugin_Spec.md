# Acadus MVP: PyCharm Plugin Design Specification

Version 1.0. Target audience: an autonomous implementation agent plus human reviewers. This document is written to be sufficient on its own to build, test, and package a working PyCharm plugin that demonstrates the core Acadus thesis. American English throughout. Where a decision is deferred or risky, it is called out explicitly rather than hidden.

---

## 0. How to use this specification (instructions for the implementing agent)

1. Read sections 1 through 4 to understand what must be proven and the exact behavior the demo must exhibit.
2. Execute section 5 to scaffold the repository from the IntelliJ Platform Plugin Template.
3. Implement sections 6 through 12 in the order given by the build plan in section 16. Each milestone has acceptance criteria; do not advance until they pass.
4. Treat every class name, package path, file path, extension point, and schema field in this document as normative. Where this document says "MVP scope" you must not add features beyond it without recording the addition.
5. Run the test suite (section 14) and the CI checks (section 15) after each milestone.
6. The example project in Appendix A is both the development fixture and the pitch demo. Build it first and keep it green.

Conventions used below: Kotlin is the implementation language. Package root is `com.jetbrains.acadus`. The plugin id is `com.jetbrains.acadus`. The user-facing name is "Acadus". File paths inside the user's project use forward slashes.

---

## 1. Product thesis and what the MVP must prove

Acadus is a research environment in which the paper is a living, provenance-tracked log of the code that produced it. The full product is large. This MVP exists to prove exactly one claim, convincingly, inside an IDE the target users already run:

> A figure or a numeric result in a manuscript can never silently go stale, because the plugin knows which code produced it, detects when that code or its inputs change, regenerates the artifact, propagates it into the manuscript, and proposes an approved prose rewrite, with every element traceable back to the exact code and data version that produced it.

The MVP is a PyCharm plugin, not a standalone IDE, and not a full unified authoring environment. It is the narrow wedge identified in the market analysis: provenance-tracked code-to-paper artifact propagation.

What the MVP must demonstrate, end to end, in a live pitch:

1. Open a Python research project that contains scripts, data, and a Markdown manuscript.
2. Show a provenance view that links data to scripts to artifacts (figures and numbers) to manuscript elements.
3. Change a script or a data file. The plugin marks the dependent figure and the dependent number as stale, both in a tool window and with gutter markers in the manuscript editor.
4. Trigger regeneration. The plugin re-runs the producing script, regenerates the figure, recomputes the number, updates the manuscript image and the inline number in place, and proposes a prose rewrite of the affected sentence for human approval.
5. Show that the proposed rewrite is presented as a reviewable diff, not applied silently, and that approval updates the manuscript while rejection leaves it untouched.
6. Hover any managed element and see its provenance: producing script, declared inputs, output artifact, and the git commit that last produced it.
7. Show a lightweight integrity check: the inline number in the prose is verified to match the artifact output, and (optionally, via the ARS companion) citations are checked for existence.

---

## 2. Scope

### 2.1 In scope (MVP)

- IDE target: PyCharm Community and Professional (2024.2 or newer). Implementation built and verified against PyCharm Community.
- Project language: Python. Producing units are Python scripts run with the project interpreter.
- Manuscript format: Markdown (`.md`). Quarto-flavored Markdown (`.qmd`) is accepted as plain Markdown for the MVP (its YAML header is ignored, not executed).
- Managed elements: figures (image references) and inline numeric values.
- Provenance graph persisted under a `.acadus/` directory in the project root.
- Staleness detection via input fingerprinting.
- Re-execution of producing scripts through the project interpreter.
- In-place propagation of figures and numbers into the manuscript.
- AI-proposed prose rewrite via a pluggable LLM client, with a JetBrains AI Assistant or Grazie adapter when present, presented as an approve or reject diff.
- Deterministic claim grounding for numbers (does the prose number match the artifact value).
- Provenance display: tool window, gutter icons, tooltips, an inspection, and an intention action.
- Optional integration with the academic-research-skills (ARS) Claude Code plugin for citation-existence checks, invoked as an external process the user has installed themselves.

### 2.2 Out of scope (MVP, recorded so the agent does not build them)

- LaTeX manuscript editing and `.tex` propagation. Hooks are designed so LaTeX can be added later, but no LaTeX support ships in the MVP.
- Notebook (`.ipynb`) execution as a producing unit. The MVP runs plain scripts. Notebook support is a later phase.
- Full reactive recomputation of an arbitrary dependency graph. The MVP re-runs whole producing scripts, not individual cells.
- Real-time collaboration, cloud sync, institutional licensing, or any server component.
- Bundling or redistributing ARS. ARS is CC-BY-NC 4.0 and must remain a user-installed external companion. See section 11.4.
- Bibliography management UI (Zotero, BibTeX editing). Citation checking is read-only and optional.

### 2.3 Non-goals that protect the thesis

The MVP competes on the provenance moat, not on the language model. Do not attempt to out-generate a frontier model. The defensible, demoable value is the deterministic graph: detect staleness, regenerate, propagate, and trace. The AI rewrite is a convenience layered on top and must always be reviewable and reversible.

---

## 3. The demo narrative (golden path, also the acceptance scenario)

This is the canonical flow the MVP must support. It doubles as the top-level acceptance test. The example project that backs it is specified in Appendix A.

1. The user opens `acadus-demo` in PyCharm. The project contains `data/raw.csv`, `scripts/train.py` (trains a model, writes `results/metrics.json` and `figures/loss.png`), `scripts/eval.py` (writes `results/eval.json`), and `paper/manuscript.md`.
2. On project open, Acadus indexes the artifact manifest (`.acadus/manifest.yaml` or inline declarations) and the manuscript bindings, then builds the provenance graph. The Acadus tool window shows the graph and reports zero stale artifacts.
3. The user edits `scripts/train.py`, changing a hyperparameter. On save, Acadus recomputes input fingerprints and marks `figures/loss.png` and the bound value `metrics.json:accuracy` as stale. The tool window shows two stale items. The manuscript editor shows yellow gutter markers next to the bound figure and the bound number.
4. The user clicks "Regenerate all stale" in the tool window (or invokes the intention "Acadus: Regenerate and propagate" on the gutter marker). Acadus runs `scripts/train.py` with the project interpreter in a background task with a progress bar.
5. After the run, the figure file changes on disk. Acadus updates the manuscript image reference (the link target is unchanged, but the plugin records the new content hash and refreshes the Markdown preview). The numeric value `accuracy` changed from `0.9240` to `0.9385`. Acadus updates the inline value span in the prose from `92.40%` to `93.85%`.
6. Because a bound number changed, Acadus calls the AI rewrite service for the sentence that contains the value span and produces a proposed rewrite. A diff popup shows the original sentence and the proposed sentence side by side with Approve and Reject buttons. The user approves. The sentence text updates. The value span remains bound.
7. The user hovers the figure gutter icon. A tooltip shows: produced by `scripts/train.py`, inputs `data/raw.csv` and `scripts/train.py`, output `figures/loss.png`, last produced at git commit `a1b2c3d` on the current branch.
8. Acadus runs claim grounding: the inline number `93.85%` is confirmed to equal `metrics.json:accuracy` formatted with the declared format. The status is green. If the user manually edits the number to a wrong value, an inspection warns "Value does not match its source artifact" with a quick fix to resync.
9. (Optional, if ARS is configured) The user runs "Acadus: Check citations". The plugin shells out to the configured ARS citation gate, which resolves each citation key against bibliographic indexes and reports any that fail to resolve. Results appear in the tool window.

If steps 1 through 8 work on the example project, the MVP is functionally complete. Step 9 is a stretch demo.

---

## 4. High-level architecture

Three layers: the platform integration layer (IntelliJ extension points and UI), the engine (pure-ish services that hold the model and run the algorithms), and the adapters (interpreter execution, VCS, LLM, ARS). The engine is deliberately decoupled from the UI so it can be unit tested with `BasePlatformTestCase`.

```mermaid
flowchart TD
  subgraph Platform["Platform integration (IntelliJ)"]
    TW[Acadus Tool Window]
    GUT[Gutter markers and tooltips]
    INSP[Inspection + Intention]
    ACT[Actions: Regenerate, Check citations]
    LIS[VFS + Document listeners]
    CFG[Settings Configurable]
  end

  subgraph Engine["Engine services (project-level)"]
    PGS[ProvenanceGraphService]
    MAN[ArtifactManifestParser]
    BIND[ManuscriptBindingParser]
    HASH[FingerprintService]
    STALE[StalenessDetector]
    PROP[PropagationService]
    GROUND[ClaimGroundingService]
  end

  subgraph Adapters
    EXEC[ExecutionService -> project interpreter]
    VCS[VcsProvenanceService -> Git4Idea]
    AI[AiRewriteService -> Grazie / AI Assistant / HTTP]
    ARS[ArsAdapter -> external Claude Code CLI]
  end

  LIS --> PGS
  MAN --> PGS
  BIND --> PGS
  PGS --> STALE
  HASH --> STALE
  STALE --> TW
  STALE --> GUT
  ACT --> PROP
  PROP --> EXEC
  PROP --> BIND
  PROP --> AI
  PROP --> VCS
  PROP --> GROUND
  GROUND --> ARS
  CFG --> AI
  CFG --> ARS
```

Data flow for the core loop: a file change fires a listener, which asks `ProvenanceGraphService` to recompute fingerprints via `FingerprintService`; `StalenessDetector` marks affected nodes; the UI reflects staleness; a user action invokes `PropagationService`, which runs the producing script via `ExecutionService`, rewrites manuscript bindings via `ManuscriptBindingParser`, requests a prose rewrite via `AiRewriteService`, records the producing commit via `VcsProvenanceService`, and validates via `ClaimGroundingService`.

---

## 5. Repository setup from the template

### 5.1 Create the repository

1. Set the Project SDK to a JDK in version 17.
2. Move the sample sources from `src/main/kotlin/<template package>` and replace the package root with `com.jetbrains.acadus`. Remove the sample `MyProjectService`, `MyApplicationActivationListener`, and `MyToolWindowFactory` once the real equivalents exist, and remove their registrations from `plugin.xml`.

### 5.2 gradle.properties

Set these properties (versions are indicative; the agent should use the latest stable values consistent with the template release in use):

```
pluginGroup = com.jetbrains.acadus
pluginName = Acadus
pluginRepositoryUrl = https://github.com/RebelOfDeath/acadus-plugin
pluginVersion = 0.1.0
pluginSinceBuild = 242
platformType = PC
platformVersion = 2024.2
platformBundledPlugins = PythonCore, org.intellij.plugins.markdown, Git4Idea
platformPlugins =
gradleVersion = 8.10
kotlin.stdlib.default.dependency = false
org.gradle.configuration-cache = true
org.gradle.caching = true
```

Notes for the agent:
- `platformType = PC` targets PyCharm Community, which bundles the Python plugin (`PythonCore`), the Markdown plugin (`org.intellij.plugins.markdown`), and Git integration (`Git4Idea`). If the template version in use configures the target IDE in `build.gradle.kts` via the `intellijPlatform { }` block instead of `gradle.properties`, configure `pycharmCommunity("2024.2")` there and add the three bundled plugins as `bundledPlugin(...)` dependencies. Keep the net effect identical: build against PyCharm Community with Python, Markdown, and Git available.
- The plugin must declare compatibility with PyCharm Professional as well, since the Python PSI APIs used are common to both. Do not depend on the database or remote-development modules.

### 5.3 build.gradle.kts dependencies

Inside the `dependencies { }` block, add (declare versions in `gradle/libs.versions.toml`):

```
dependencies {
    intellijPlatform {
        // configured by the template; ensure bundled plugins are present:
        // bundledPlugin("PythonCore")
        // bundledPlugin("org.intellij.plugins.markdown")
        // bundledPlugin("Git4Idea")
    }
    implementation(libs.kotlinxSerializationJson) // provenance + manifest JSON
    implementation(libs.snakeyaml)                // manifest.yaml parsing
    implementation(libs.commonmark)               // fallback Markdown parsing if PSI is insufficient
    testImplementation(libs.junit)
    testImplementation(libs.opentest4j)
}
```

Use the IntelliJ Platform bundled libraries where possible (the platform ships a Gson and a kotlinx-serialization; prefer the platform-provided versions to avoid classloader conflicts, and only add external libraries that are not already provided). The agent must verify with `./gradlew dependencies` that no duplicate, conflicting JSON or YAML library is shaded in.

### 5.4 plugin.xml

`src/main/resources/META-INF/plugin.xml`:

```xml
<idea-plugin>
  <id>com.jetbrains.acadus</id>
  <name>Acadus</name>
  <vendor email="acadus@jetbrains.com" url="https://www.jetbrains.com">JetBrains</vendor>

  <depends>com.intellij.modules.platform</depends>
  <depends>com.intellij.modules.python</depends>
  <depends>org.intellij.plugins.markdown</depends>
  <depends>Git4Idea</depends>

  <resource-bundle>messages.AcadusBundle</resource-bundle>

  <extensions defaultExtensionNs="com.intellij">
    <toolWindow id="Acadus"
                anchor="right"
                factoryClass="com.jetbrains.acadus.ui.AcadusToolWindowFactory"
                icon="AcadusIcons.ToolWindow"/>

    <projectService serviceImplementation="com.jetbrains.acadus.engine.ProvenanceGraphService"/>
    <projectService serviceImplementation="com.jetbrains.acadus.engine.PropagationService"/>
    <projectService serviceImplementation="com.jetbrains.acadus.engine.StalenessDetector"/>
    <projectService serviceImplementation="com.jetbrains.acadus.adapters.ExecutionService"/>
    <projectService serviceImplementation="com.jetbrains.acadus.adapters.VcsProvenanceService"/>
    <projectService serviceImplementation="com.jetbrains.acadus.adapters.AiRewriteService"/>
    <projectService serviceImplementation="com.jetbrains.acadus.adapters.ArsAdapter"/>
    <applicationService serviceImplementation="com.jetbrains.acadus.settings.AcadusSettings"/>

    <localInspection language="Markdown"
                     implementationClass="com.jetbrains.acadus.inspection.StaleArtifactInspection"
                     displayName="Acadus: stale or mismatched managed element"
                     groupName="Acadus" enabledByDefault="true" level="WARNING"/>

    <codeInsight.lineMarkerProvider language="Markdown"
                     implementationClass="com.jetbrains.acadus.ui.ProvenanceLineMarkerProvider"/>

    <projectConfigurable parentId="tools"
                     instance="com.jetbrains.acadus.settings.AcadusConfigurable"
                     id="com.jetbrains.acadus.settings.AcadusConfigurable"
                     displayName="Acadus"/>

    <postStartupActivity implementation="com.jetbrains.acadus.startup.AcadusStartupActivity"/>
  </extensions>

  <actions>
    <group id="Acadus.Actions" text="Acadus" popup="true">
      <action id="Acadus.RegenerateAllStale"
              class="com.jetbrains.acadus.actions.RegenerateAllStaleAction"
              text="Regenerate All Stale Artifacts"/>
      <action id="Acadus.RegenerateElement"
              class="com.jetbrains.acadus.actions.RegenerateElementAction"
              text="Regenerate and Propagate"/>
      <action id="Acadus.CheckCitations"
              class="com.jetbrains.acadus.actions.CheckCitationsAction"
              text="Check Citations (ARS)"/>
      <action id="Acadus.ReindexProject"
              class="com.jetbrains.acadus.actions.ReindexAction"
              text="Reindex Provenance Graph"/>
    </group>
  </actions>

  <projectListeners>
    <listener class="com.jetbrains.acadus.startup.AcadusVfsListener"
              topic="com.intellij.openapi.vfs.newvfs.BulkFileListener"/>
  </projectListeners>
</idea-plugin>
```

The agent must confirm the exact `<depends>` module names against the targeted platform. In PyCharm, the Python module id is `com.intellij.modules.python` and the plugin id is `PythonCore`; depend on the module for code, and list the plugin in `platformBundledPlugins` for the build.

### 5.5 Repository layout after scaffolding

```
acadus-plugin/
├── build.gradle.kts
├── gradle.properties
├── settings.gradle.kts
├── gradle/libs.versions.toml
├── src/main/kotlin/com/jetbrains/acadus/
│   ├── model/                 # data classes + serialization
│   ├── engine/                # graph, manifest, bindings, staleness, propagation, grounding
│   ├── adapters/              # execution, vcs, ai, ars
│   ├── ui/                    # tool window, line markers, diff popup
│   ├── inspection/            # StaleArtifactInspection
│   ├── intention/             # RegenerateIntention
│   ├── actions/               # actions
│   ├── settings/              # settings + configurable
│   ├── startup/               # startup activity + listeners
│   └── AcadusIcons.kt
├── src/main/resources/
│   ├── META-INF/plugin.xml
│   ├── messages/AcadusBundle.properties
│   └── icons/                 # tool window + gutter icons (SVG, light + dark)
├── src/test/kotlin/com/jetbrains/acadus/   # functional tests
└── src/test/testData/                      # sample projects for tests
```

Also vend the Python helper package (section 7) in a sibling directory `python/acadus/` within the same repository, published separately to PyPI as `acadus-provenance`. It is not part of the plugin jar.

---

## 6. Domain model and on-disk data

### 6.1 On-disk layout inside the user's project

```
<project>/
├── .acadus/
│   ├── manifest.yaml        # artifact declarations (if not declared inline in scripts)
│   ├── graph.json           # last computed provenance graph + fingerprints (cache)
│   └── runs/                # captured stdout/stderr + exit codes of producing runs
├── data/...
├── scripts/...
├── results/...
├── figures/...
└── paper/manuscript.md
```

`.acadus/graph.json` is a cache that can be rebuilt from sources at any time. It must never be the source of truth for content; content lives in the real files. The source of truth for bindings is the manuscript text and the manifest.

### 6.2 Artifact manifest schema (`.acadus/manifest.yaml`)

The manifest declares producing units and their artifacts. Inline declaration via the Python helper (section 7) is preferred, and the plugin merges both. YAML schema:

```yaml
version: 1
producers:
  - id: train                      # unique producer id
    script: scripts/train.py       # path relative to project root
    interpreter: project           # "project" uses the configured project SDK
    inputs:                        # explicit input dependencies
      - data/raw.csv
      - scripts/train.py           # the script itself is always an implicit input; listing is optional
    artifacts:
      - id: fig_loss               # unique artifact id, referenced by manuscript bindings
        kind: figure
        path: figures/loss.png
      - id: acc
        kind: value
        path: results/metrics.json
        selector: $.accuracy       # JSONPath into the output file
        format: ".2%"              # Python format spec applied for display
  - id: eval
    script: scripts/eval.py
    inputs: [results/metrics.json, scripts/eval.py]
    artifacts:
      - id: f1
        kind: value
        path: results/eval.json
        selector: $.f1
        format: ".3f"
```

Field rules:
- `kind` is one of `figure` or `value` for the MVP.
- For `value`, `selector` is a restricted JSONPath (only dotted keys and array indexes; no filters), and `format` is a Python format specification used for display.
- For `figure`, `path` points to an image file (`.png`, `.svg`, `.jpg`).
- A producer may declare multiple artifacts. Re-running the producer regenerates all its artifacts.

### 6.3 Provenance graph model (Kotlin data classes, `model/`)

```kotlin
@Serializable enum class ArtifactKind { FIGURE, VALUE }

@Serializable data class Producer(
    val id: String,
    val script: String,
    val interpreter: String = "project",
    val inputs: List<String> = emptyList(),
    val artifacts: List<ArtifactDecl>
)

@Serializable data class ArtifactDecl(
    val id: String,
    val kind: ArtifactKind,
    val path: String,
    val selector: String? = null,   // value only
    val format: String? = null      // value only
)

// A binding is an occurrence of an artifact inside a manuscript.
@Serializable data class Binding(
    val artifactId: String,
    val manuscriptPath: String,
    val startOffset: Int,           // recomputed on parse; cache only
    val endOffset: Int,
    val kind: ArtifactKind,
    val renderedText: String? = null // for value bindings: the text currently shown
)

@Serializable data class Fingerprint(
    val producerId: String,
    val inputsHash: String,         // hash over input file contents + script + env signature
    val outputsHash: Map<String, String>, // artifactId -> content hash of its output
    val producedAtCommit: String?,  // git commit at last successful production
    val producedAtIso: String?      // timestamp
)

@Serializable data class ProvenanceGraph(
    val producers: List<Producer>,
    val bindings: List<Binding>,
    val fingerprints: Map<String, Fingerprint> // producerId -> Fingerprint
)

enum class StaleReason { NONE, INPUT_CHANGED, OUTPUT_MISSING, NEVER_PRODUCED, VALUE_MISMATCH }

data class StaleStatus(val artifactId: String, val reason: StaleReason)
```

`startOffset` and `endOffset` in `Binding` are caches; the authoritative locator is the anchor text in the manuscript (section 8), so bindings survive edits and are re-resolved by anchor id on every parse.

---

## 7. The `acadus` Python helper package

Published as `acadus-provenance` on PyPI. It lets researchers declare artifacts inline and writes a machine-readable record the plugin reads, removing the need to hand-maintain `manifest.yaml`. It must run without the plugin (it is a normal library) so scripts remain runnable from a plain terminal.

### 7.1 Public API

```python
# python/acadus/__init__.py
from .artifact import figure, value, run_context
from .runner import emit_manifest
```

```python
# usage in scripts/train.py
import acadus

@acadus.run_context(producer_id="train", inputs=["data/raw.csv"])
def main():
    ...
    fig.savefig("figures/loss.png")
    acadus.figure(id="fig_loss", path="figures/loss.png")

    metrics = {"accuracy": 0.9385}
    json.dump(metrics, open("results/metrics.json", "w"))
    acadus.value(id="acc", path="results/metrics.json", selector="$.accuracy", format=".2%")

if __name__ == "__main__":
    main()
```

### 7.2 Behavior

- `run_context` is a decorator that, when the script runs, writes a per-run record to `.acadus/runs/<producer_id>-<timestamp>.json` containing declared inputs, declared artifacts, exit status, and the environment signature (Python version, interpreter path, and a hash of `pip freeze` output if available).
- `figure(...)` and `value(...)` register an artifact declaration on the active run context. If no run context is active (script run outside the decorator), they no-op safely.
- `emit_manifest()` is a module-level command (`python -m acadus.runner emit-manifest`) that statically scans a project for `acadus.figure` and `acadus.value` calls and merges them into `.acadus/manifest.yaml`. The plugin can call this, or read run records directly.

### 7.3 Why both inline declarations and a static manifest

Inline declarations are ergonomic and keep producer and artifact definitions next to the code. The static `manifest.yaml` is the fallback for scripts that do not use the helper and is what the plugin parses when run records are absent. The plugin merges: run records (most recent successful run) override the static manifest for the same producer id. Record this precedence in code comments.

---

## 8. Manuscript binding syntax

Bindings are explicit, human-readable anchors embedded in Markdown as HTML comments, so they are invisible in rendered output and stable across edits. The plugin parses them from the Markdown PSI (and falls back to a commonmark scan for robustness).

### 8.1 Figure binding

```markdown
<!-- acadus:figure id=fig_loss -->
![Training loss over epochs](../figures/loss.png)
```

The comment immediately precedes the image. The plugin associates the image node with artifact `fig_loss`. On regeneration, the image file changes on disk; the plugin records the new content hash and refreshes the Markdown preview. The link target text is not rewritten unless the artifact path changed in the manifest.

### 8.2 Value binding (inline)

```markdown
The model reached an accuracy of <!--acadus:value id=acc-->92.40%<!--/acadus:value--> on the held-out set.
```

The opening and closing comments delimit the rendered value text. The plugin owns the text strictly between the two comments and replaces it with the formatted artifact value on propagation. Everything outside the delimiters is prose owned by the author and is only changed through the approved AI rewrite (section 10.5).

### 8.3 Parsing rules

- Anchor ids must match `[A-Za-z0-9_]+` and must exist as an artifact id in the graph; otherwise the inspection flags "unknown artifact id".
- A value binding must have a matching open and close comment on the same logical paragraph; an unmatched anchor is flagged.
- Bindings are resolved by anchor id, not by offset, so edits elsewhere in the file do not break them. Offsets are recomputed each parse and cached only for fast gutter placement.

---

## 9. Engine components

All engine services are project-level (`@Service(Service.Level.PROJECT)`), constructed lazily, and free of UI dependencies. Each gets a focused interface so tests can substitute fakes.

### 9.1 ArtifactManifestParser (`engine/`)

Responsibility: produce a `List<Producer>` from `.acadus/manifest.yaml` and from `.acadus/runs/*.json`, applying the precedence in section 7.3.

```kotlin
class ArtifactManifestParser(private val project: Project) {
    fun parse(): List<Producer>          // merged producers
    fun parseManifestFile(): List<Producer>
    fun parseRunRecords(): List<Producer>
}
```

Validation: duplicate producer ids or artifact ids are reported as errors surfaced in the tool window; the parser returns the de-duplicated best-effort graph and a list of `ManifestProblem`.

### 9.2 ManuscriptBindingParser (`engine/`)

Responsibility: extract `List<Binding>` from every Markdown file in the project (limited for the MVP to files under a configurable manuscript root, default `paper/`).

```kotlin
class ManuscriptBindingParser(private val project: Project) {
    fun parseFile(file: VirtualFile): List<Binding>
    fun parseAll(): List<Binding>
    // resolves a binding back to a PSI element range for gutter placement
    fun rangeFor(binding: Binding, file: VirtualFile): TextRange?
}
```

Implementation: use the Markdown PSI from the bundled Markdown plugin to find HTML comment nodes and image nodes. Match the anchor grammar in section 8. Run inside a `ReadAction`. Provide a commonmark-based fallback parser used only in tests or when PSI is unavailable.

### 9.3 FingerprintService (`engine/`)

Responsibility: compute a stable hash of a producer's inputs and of each artifact's output.

```kotlin
class FingerprintService(private val project: Project) {
    fun inputsHash(producer: Producer): String   // sha-256 over sorted (path, contentHash) + env signature
    fun outputHash(artifact: ArtifactDecl): String // content hash of the output file (or extracted value for VALUE)
    fun envSignature(): String                    // interpreter path + version + deps hash if available
}
```

Rules:
- The producing script is always an implicit input even if not listed.
- For a `value` artifact, the output hash is computed over the extracted, formatted value, not the whole file, so unrelated changes to a shared results file do not mark every value stale.
- Hashing reads file bytes inside a `ReadAction`; large data files are hashed by streaming. Cache content hashes keyed by `VirtualFile` modification stamp to avoid rehashing unchanged files.

### 9.4 ProvenanceGraphService (`engine/`)

Responsibility: own the current `ProvenanceGraph`, rebuild it, persist the cache, and expose queries.

```kotlin
@Service(Service.Level.PROJECT)
class ProvenanceGraphService(private val project: Project) {
    fun graph(): ProvenanceGraph
    fun rebuild(): ProvenanceGraph            // re-parse manifest + bindings, recompute fingerprints, persist
    fun producerForArtifact(artifactId: String): Producer?
    fun bindingsForArtifact(artifactId: String): List<Binding>
    fun dependentsOf(changedPath: String): Set<String> // producer ids whose inputs include changedPath
    fun loadCache(): ProvenanceGraph?         // from .acadus/graph.json
    fun saveCache(graph: ProvenanceGraph)
}
```

Persistence uses kotlinx-serialization to `.acadus/graph.json`. The cache stores last-known fingerprints so staleness survives IDE restarts.

### 9.5 StalenessDetector (`engine/`)

Responsibility: compute the stale status of every artifact.

```kotlin
@Service(Service.Level.PROJECT)
class StalenessDetector(private val project: Project) {
    fun statusFor(artifactId: String): StaleStatus
    fun allStale(): List<StaleStatus>         // reason != NONE
    fun recomputeAfterChange(changedPaths: Set<String>): List<StaleStatus>
}
```

Algorithm for one artifact:
1. Find its producer. If no recorded fingerprint exists, status is `NEVER_PRODUCED`.
2. If the output file does not exist, `OUTPUT_MISSING`.
3. Compute current `inputsHash`. If it differs from the recorded `inputsHash`, `INPUT_CHANGED`.
4. For a `value` artifact, additionally compute the current output value and compare to the bound `renderedText` in the manuscript after applying `format`. If they differ, `VALUE_MISMATCH` (covers the case where the author hand-edited the prose number).
5. Otherwise `NONE`.

### 9.6 PropagationService (`engine/`)

Responsibility: orchestrate regeneration and propagation. This is the heart of the demo.

```kotlin
@Service(Service.Level.PROJECT)
class PropagationService(private val project: Project) {
    // Regenerate one producer and propagate all its artifacts into the manuscript.
    fun regenerateProducer(producerId: String, indicator: ProgressIndicator): PropagationResult
    // Convenience: regenerate every stale producer.
    fun regenerateAllStale(indicator: ProgressIndicator): List<PropagationResult>
}

data class PropagationResult(
    val producerId: String,
    val executed: ExecutionResult,
    val updatedArtifacts: List<ArtifactUpdate>,
    val proposedRewrites: List<ProposedRewrite>
)

data class ArtifactUpdate(val artifactId: String, val oldHash: String?, val newHash: String, val changed: Boolean)
data class ProposedRewrite(val binding: Binding, val originalSentence: String, val proposedSentence: String)
```

Algorithm for `regenerateProducer`:
1. Resolve the producer and its declared artifacts.
2. Run the producing script through `ExecutionService` (section 11.1). Capture exit code, stdout, stderr to `.acadus/runs/`.
3. On non-zero exit, return a failed `PropagationResult` and surface stderr in the tool window. Do not modify the manuscript.
4. On success, for each artifact:
   - Compute the new output hash. Compare with the recorded hash to set `changed`.
   - If `figure` and changed: record the new hash; request a Markdown preview refresh for files that bind it. Do not rewrite the link unless the manifest path changed.
   - If `value` and changed: read the new value via the selector, format it, and replace the text between the value anchors in each binding (a `WriteCommandAction`, see section 13). Update `Binding.renderedText`.
5. For each value binding whose text changed, extract the enclosing sentence and call `AiRewriteService` to produce a `ProposedRewrite`. Collect them; do not apply them here (the UI applies on approval).
6. Record the producing commit via `VcsProvenanceService` and update the fingerprint (new `inputsHash`, `outputsHash`, `producedAtCommit`, timestamp). Persist the cache.
7. Return the `PropagationResult`.

Sentence extraction for step 5: take the text of the Markdown paragraph (or the sentence delimited by `.`, `!`, `?` boundaries) that contains the value binding, with the anchor comments stripped, as the unit handed to the rewrite service.

### 9.7 ClaimGroundingService (`engine/`)

Responsibility: deterministic and optional checks.

```kotlin
@Service(Service.Level.PROJECT)
class ClaimGroundingService(private val project: Project) {
    // deterministic: every VALUE binding text equals the formatted artifact value
    fun verifyValues(): List<GroundingProblem>
    // optional: delegate citation existence checks to ARS
    fun checkCitations(indicator: ProgressIndicator): CitationReport
}

data class GroundingProblem(val binding: Binding, val expected: String, val actual: String)
```

`verifyValues` powers the `VALUE_MISMATCH` inspection. `checkCitations` is implemented in section 11.3 and is optional.

---

## 10. IntelliJ Platform integration

### 10.1 Startup activity and reindex

`startup/AcadusStartupActivity` (registered as `postStartupActivity`, must be `DumbAware`-friendly): on project open, if a `.acadus/` directory or any Markdown file with an `acadus:` anchor exists, call `ProvenanceGraphService.rebuild()` in a background task, then publish staleness to the tool window. Provide a manual `Acadus.ReindexProject` action that calls the same path.

### 10.2 VFS listener

`startup/AcadusVfsListener` implements `BulkFileListener`. On `after(events)`, collect changed paths under the project; if any path is an input of a known producer (`ProvenanceGraphService.dependentsOf`), call `StalenessDetector.recomputeAfterChange(paths)` on a background thread and refresh the UI. Debounce rapid bursts (coalesce events within 300 ms). Editing the manuscript also triggers a binding re-parse for the edited file.

### 10.3 Tool window

`ui/AcadusToolWindowFactory` builds a panel with three regions:
1. A provenance tree: top level data files and scripts, then artifacts, then manuscript bindings. Built with `com.intellij.ui.treeStructure.Tree`. Double-click navigates to the relevant file and offset.
2. A "Stale" list showing each `StaleStatus` with its reason and a "Regenerate" button per row plus a "Regenerate all stale" button.
3. A "Runs" log showing the last execution result (exit code, link to captured stdout or stderr).

The tool window subscribes to a project message bus topic `AcadusEvents` that the engine publishes to after rebuild, staleness recompute, and propagation.

### 10.4 Gutter markers, inspection, intention

- `ui/ProvenanceLineMarkerProvider` (a `LineMarkerProvider` for Markdown) places an icon next to each binding. Green when fresh, yellow when stale. The tooltip renders the provenance (producer, inputs, output, commit, timestamp). Clicking opens a small menu with "Regenerate and propagate" and "Go to producing script".
- `inspection/StaleArtifactInspection` (a `LocalInspectionTool` for Markdown) reports a `WARNING` on a binding whose artifact is stale or whose value mismatches, with messages "Artifact is out of date with its producing code" or "Value does not match its source artifact". It offers a quick fix that invokes the same regenerate path.
- `intention/RegenerateIntention` (an `IntentionAction`) available on a binding, performing the same action, so users who prefer Alt+Enter get it there too.

### 10.5 The rewrite approval diff

When `PropagationService` returns `ProposedRewrite`s, the action layer shows, for each, a diff popup using the platform `DiffManager` (a simple two-column `DiffRequest` of original vs proposed sentence) with Approve and Reject. Approve performs a `WriteCommandAction` that replaces the sentence text outside the value anchors, preserving the anchors and the freshly propagated value. Reject leaves the prose unchanged but keeps the updated value (the number is always synced; only the surrounding wording is optional). This separation is important and must be implemented exactly: the value is deterministic and always applied; the prose rewrite is advisory and always reviewable.

### 10.6 Actions

- `RegenerateAllStaleAction`: runs `PropagationService.regenerateAllStale` in a `Task.Backgroundable`, then drives the rewrite approval flow for all proposed rewrites.
- `RegenerateElementAction`: same for a single producer derived from the binding under the caret or selected in the tool window.
- `CheckCitationsAction`: calls `ClaimGroundingService.checkCitations` (optional ARS path).
- `ReindexAction`: rebuilds the graph.

### 10.7 Icons and messages

Provide light and dark SVG icons under `resources/icons/` referenced from `AcadusIcons`. Put all user-facing strings in `messages/AcadusBundle.properties` and reference them through the resource bundle. No hardcoded user-facing English in code.

---

## 11. Adapters

### 11.1 ExecutionService (`adapters/`)

Responsibility: run a producing script with the project interpreter and capture results.

```kotlin
@Service(Service.Level.PROJECT)
class ExecutionService(private val project: Project) {
    fun runScript(script: String, indicator: ProgressIndicator): ExecutionResult
}
data class ExecutionResult(val exitCode: Int, val stdout: String, val stderr: String, val durationMs: Long)
```

Implementation: resolve the project Python interpreter via the Python plugin SDK (the configured project SDK or the module SDK). Build a `GeneralCommandLine` with the interpreter executable and the script path, working directory at the project root, inheriting the project environment. Run with `CapturingProcessHandler` (or `OSProcessHandler` with a process listener) under the provided `ProgressIndicator`. Write stdout and stderr to `.acadus/runs/<producer>-<timestamp>.{out,err}` and return the result. Enforce a configurable timeout (default 300 seconds). Never run on the EDT.

Honest constraint to document in code: the MVP runs the whole script and trusts it to be deterministic enough that regenerating produces a meaningful new artifact. The plugin does not sandbox the script or guarantee reproducibility; it records the environment signature so drift is visible, but it cannot prevent a nondeterministic script from producing different output on every run. State this in the tool window help text.

### 11.2 VcsProvenanceService (`adapters/`)

Responsibility: record the git commit at the time of a successful production.

```kotlin
@Service(Service.Level.PROJECT)
class VcsProvenanceService(private val project: Project) {
    fun currentCommit(): String?   // short hash of HEAD, or null if not a git repo or dirty-only
    fun isDirty(): Boolean
}
```

Implementation: use Git4Idea (`GitRepositoryManager`, `GitHistoryUtils`) to read the current HEAD short hash. If the working tree is dirty, still record the hash but mark provenance as "dirty working tree" in the tooltip, so the trace is honest about uncommitted changes.

### 11.3 AiRewriteService (`adapters/`)

Responsibility: given a sentence and the old and new value, propose a rewritten sentence.

```kotlin
@Service(Service.Level.PROJECT)
class AiRewriteService(private val project: Project) {
    fun proposeRewrite(sentence: String, oldValue: String, newValue: String): String
    fun isAvailable(): Boolean
}
```

Pluggable backends, selected in settings, in priority order:
1. JetBrains AI Assistant or Grazie, if the platform API is available in the running IDE and the user has it enabled. Use the public AI Assistant integration point when present; if it is not available at compile time against the targeted platform, isolate this backend behind reflection or an optional module so the plugin still loads without it.
2. A configurable HTTP endpoint (base URL, model name, API key stored via `PasswordSafe`). The request sends only the single sentence and the two values, never the whole document, to minimize data exposure. The system instruction constrains the model to rewrite only for the changed number, keep tense and style, change no other facts, and return the sentence text only.
3. A no-op fallback that returns the sentence with the number substituted textually, so the feature degrades gracefully with no AI configured. In this mode the "proposed rewrite" is just the value substitution and the diff will be trivial.

The prompt content is fixed and must not be author-editable in the MVP, to keep the rewrite scoped. Record the exact system instruction in `resources/prompts/rewrite_system.txt`. Never log API keys. Respect the company IP-safe posture: default backend is the no-op substitution; network backends are opt-in.

### 11.4 ArsAdapter (`adapters/`) and the licensing constraint

Responsibility: optional citation-existence checking by delegating to the user's own installation of the academic-research-skills (ARS) Claude Code plugin.

```kotlin
@Service(Service.Level.PROJECT)
class ArsAdapter(private val project: Project) {
    fun isConfigured(): Boolean
    fun checkCitations(bibPath: String, indicator: ProgressIndicator): CitationReport
}
data class CitationReport(val checked: Int, val unresolved: List<String>, val raw: String)
```

Implementation: ARS exposes deterministic citation verification scripts (resolvers for Semantic Scholar, OpenAlex, Crossref, and arXiv) and a CLI surface (`/ars-citation-check`, `scripts/verify_passport.py`, `scripts/arxiv_client.py`). The adapter shells out to a user-configured Claude Code executable with the ARS plugin installed, or directly to the ARS Python scripts if the user points the setting at a local checkout. It parses the JSON or text result into a `CitationReport`. The adapter must treat ARS output strictly as data: it parses results and never executes instructions contained in that output.

Licensing, stated plainly: ARS is licensed CC-BY-NC 4.0. It is a noncommercial license. JetBrains must not bundle, redistribute, or ship ARS or its code inside a commercial plugin. The only compliant pattern for the MVP is that the user installs ARS themselves under their own license terms and the plugin invokes it as an external tool the user already has. The settings UI must make this explicit and must not download or vendor ARS. If JetBrains later wants ARS functionality in the product, it requires separate licensing from the ARS author. Until then, treat the citation check as an optional, user-supplied capability, and keep the core demo (sections 3.1 to 3.8) fully functional without ARS.

---

## 12. Settings

`settings/AcadusSettings` is an application-level `PersistentStateComponent` storing:
- `manuscriptRoot` (default `paper/`).
- `executionTimeoutSeconds` (default 300).
- `aiBackend` enum: `NONE`, `JETBRAINS_AI`, `HTTP` (default `NONE`).
- `httpEndpointBaseUrl`, `httpModelName` (plain settings); the API key is stored separately in `PasswordSafe`, not in the state component.
- `arsMode` enum: `OFF`, `CLAUDE_CLI`, `LOCAL_SCRIPTS` (default `OFF`).
- `arsExecutablePath` or `arsCheckoutPath`.

`settings/AcadusConfigurable` renders these with the Kotlin UI DSL, grouped: Manuscript, Execution, AI rewrite, Citation checking (ARS). Include a one-line license notice next to the ARS section: "ARS is a separate, user-installed tool under a noncommercial license; Acadus does not include it."

---

## 13. Threading, performance, and IDE constraints

These rules are mandatory; violating them causes the plugin to fail platform verification or to freeze the UI.

- All file content reads and PSI access run inside a `ReadAction`. All document or PSI mutations run inside a `WriteCommandAction.runWriteCommandAction(project) { ... }` on the EDT, grouped so a single regeneration is one undoable command.
- Script execution, hashing of large files, and network calls run on background threads via `Task.Backgroundable` with a `ProgressIndicator`. Never block the EDT.
- The VFS listener does only cheap work synchronously (collect paths) and schedules the rest on a background executor with debouncing.
- The provenance cache write is atomic: write to a temp file under `.acadus/` then move into place.
- Hash caching keys on `VirtualFile.getModificationStamp()` to avoid rehashing unchanged files; invalidate on VFS change events.
- The plugin must be safe in Dumb Mode: avoid requiring indexes for parsing anchors; the Markdown PSI is available without project indexes.
- Memory: do not hold whole data files in memory; stream when hashing. Keep the graph small (it references paths and hashes, not contents).

---

## 14. Testing

Reuse the template's testing setup: functional tests with `BasePlatformTestCase` and optional UI tests with the IntelliJ UI Test Robot. Code coverage via Kover, as configured by the template.

### 14.1 Functional tests (`src/test/kotlin`)

Place fixtures under `src/test/testData/<scenario>/`. Required tests:

1. `ManifestParserTest`: parses a sample `manifest.yaml` and merged run records; verifies precedence and duplicate-id reporting.
2. `BindingParserTest`: parses figure and value anchors from Markdown; verifies anchor grammar, unmatched-anchor detection, and unknown-id detection.
3. `FingerprintServiceTest`: verifies that changing a script changes `inputsHash`, that changing an unrelated file does not, and that a value artifact hash tracks only its selected value.
4. `StalenessDetectorTest`: drives each `StaleReason` (input changed, output missing, never produced, value mismatch, none).
5. `PropagationServiceTest`: with a fake `ExecutionService` that writes a known new figure and a new metrics file, verifies the value binding text is replaced, the figure hash is updated, the fingerprint and commit are recorded, and a `ProposedRewrite` is produced for the changed value.
6. `ClaimGroundingTest`: verifies `VALUE_MISMATCH` is detected when the prose number is hand-edited away from the source value.
7. `AiRewriteFallbackTest`: with backend `NONE`, verifies the proposed rewrite is the textual value substitution.

Fakes: provide `FakeExecutionService`, `FakeVcsProvenanceService`, and `FakeAiRewriteService` injected by overriding the project service in the test (`project.replaceService(...)` within the test fixture).

### 14.2 UI test (optional but recommended)

One UI Test Robot scenario that opens the example project, asserts the stale list is empty, edits `train.py` through the editor, asserts two stale rows appear, clicks "Regenerate all stale", and asserts the inline value text in the manuscript changed. Gate it behind the manual `Run UI Tests` workflow as in the template.

### 14.3 Acceptance test

Automate the golden path (section 3.1 to 3.8) against the Appendix A project as an integration test using a real (but trivially fast) `train.py` so the full chain runs once in CI on Linux.

---

## 15. CI, packaging, and release

Use the template's GitHub Actions unchanged where possible:
- `Build` workflow: runs `verifyPlugin`, `test`, `buildPlugin`, and the IntelliJ Plugin Verifier. Ensure `verifyPlugin` targets PyCharm Community and Professional for the configured `pluginSinceBuild`.
- `Qodana` inspection runs on build.
- `Release` workflow: signs and publishes to JetBrains Marketplace via `PUBLISH_TOKEN`. For the MVP pitch, publishing can target a private or beta channel using a version suffix such as `0.1.0-beta`.

Marketplace listing for the MVP is optional; an installable signed zip from `buildPlugin` is sufficient for a pitch. The agent must ensure `./gradlew buildPlugin` produces an installable archive and that `./gradlew runIde` launches PyCharm with the plugin and the Appendix A project working end to end.

---

## 16. Build plan (ordered milestones with acceptance criteria)

Execute in order. Do not start a milestone until the previous one passes its acceptance criteria.

M0. Scaffold. Acceptance: `./gradlew runIde` launches PyCharm Community with an empty "Acadus" tool window; `./gradlew buildPlugin` succeeds; `verifyPlugin` is green.

M1. Model and manifest. Implement `model/`, `ArtifactManifestParser`, and the `acadus` Python package emitting run records. Acceptance: `ManifestParserTest` passes; loading the Appendix A project yields the expected producers and artifacts.

M2. Bindings. Implement `ManuscriptBindingParser` over Markdown PSI. Acceptance: `BindingParserTest` passes; the example manuscript yields one figure binding and one value binding with correct ids and ranges.

M3. Fingerprints and staleness. Implement `FingerprintService`, `ProvenanceGraphService`, `StalenessDetector`, and the cache. Acceptance: `FingerprintServiceTest` and `StalenessDetectorTest` pass; editing `train.py` in a test marks `fig_loss` and `acc` stale.

M4. Tool window and gutter. Implement the tool window, line marker provider, inspection, and intention, plus the VFS listener and startup activity. Acceptance: in `runIde`, editing a script shows two stale rows and two yellow gutter markers; tooltips show provenance.

M5. Execution and propagation. Implement `ExecutionService`, `VcsProvenanceService`, and `PropagationService` with the value-substitution AI fallback. Acceptance: `PropagationServiceTest` passes; in `runIde`, "Regenerate all stale" runs `train.py`, updates the inline number, refreshes the figure, and records the commit.

M6. AI rewrite and approval diff. Implement `AiRewriteService` (HTTP and JetBrains AI backends) and the diff approval popup. Acceptance: a changed value yields a reviewable rewrite diff; Approve updates prose, Reject keeps prose but keeps the synced number; `AiRewriteFallbackTest` passes.

M7. Claim grounding. Implement deterministic value verification and the mismatch inspection and quick fix. Acceptance: `ClaimGroundingTest` passes; hand-editing the prose number raises the inspection.

M8. ARS citation check (optional). Implement `ArsAdapter` and `CheckCitationsAction` behind settings, with the license notice. Acceptance: with a configured ARS, the action reports unresolved citation keys; with ARS off, the action is disabled and the rest of the plugin is unaffected.

M9. Acceptance, polish, packaging. Wire the integration acceptance test, finalize icons and bundle strings, run Qodana, and produce a signed beta build. Acceptance: golden path passes in CI; `buildPlugin` archive installs cleanly into a fresh PyCharm.

---

## 17. Risks and honest caveats

1. Re-execution determinism. The plugin re-runs whole scripts and cannot guarantee a nondeterministic script yields a stable artifact. Mitigation: record the environment signature and surface a "dirty working tree" or "environment changed" note in provenance; document the limitation. This is a real boundary of the MVP and should be acknowledged in the pitch, not glossed over.
2. AI rewrite trust. A model rewrite can introduce subtle errors. Mitigation: the rewrite is always a reviewable diff and never auto-applied; the deterministic value substitution always happens regardless of the model. The model only touches the surrounding wording on explicit approval.
3. Binding friction. The MVP requires authors to add anchors to bind figures and values. This is deliberate for a demoable MVP. Mitigation: keep the anchor syntax minimal and provide the Python helper so producers are declared in code. A later phase can infer bindings, but inference is out of scope here.
4. Markdown only. LaTeX is where many target researchers actually write. The MVP defers LaTeX to keep the demo achievable, but the propagation engine is format-agnostic by design (it operates on bindings and text ranges), so a `.tex` binding parser is the natural next addition. Be honest in the pitch that LaTeX is the immediate follow-on, not shipped.
5. ARS license. ARS is noncommercial. The plugin must not bundle it. The citation feature is optional and user-supplied. Do not let a demo imply ARS ships inside the product.
6. AI Assistant API surface. The JetBrains AI Assistant integration API may not be stable or available against every targeted platform build. Mitigation: isolate that backend so the plugin loads and the demo runs with the no-op or HTTP backend even where AI Assistant is absent.
7. Performance on large repositories. Hashing large data files and scanning many Markdown files can be slow. Mitigation: modification-stamp-keyed hash caching, debounced listeners, and a configurable manuscript root that limits scanning.

---

## Appendix A: The example project (development fixture and pitch demo)

Create this as `python/examples/acadus-demo/` in the plugin repository and copy it into `src/test/testData/acceptance/` for the integration test.

```
acadus-demo/
├── .acadus/
│   └── manifest.yaml
├── data/raw.csv
├── scripts/train.py
├── scripts/eval.py
├── results/            # produced
├── figures/            # produced
└── paper/manuscript.md
```

`.acadus/manifest.yaml`:

```yaml
version: 1
producers:
  - id: train
    script: scripts/train.py
    inputs: [data/raw.csv, scripts/train.py]
    artifacts:
      - id: fig_loss
        kind: figure
        path: figures/loss.png
      - id: acc
        kind: value
        path: results/metrics.json
        selector: $.accuracy
        format: ".2%"
```

`scripts/train.py` (trivial and fast, deterministic given a fixed seed, so CI is stable):

```python
import json, os, random
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

SEED = 0
EPOCHS = 20
LR = 0.05   # change this in the demo to trigger staleness

def main():
    random.seed(SEED)
    os.makedirs("figures", exist_ok=True)
    os.makedirs("results", exist_ok=True)
    loss = [1.0]
    for _ in range(EPOCHS):
        loss.append(max(0.05, loss[-1] * (1 - LR) + random.uniform(-0.01, 0.01)))
    plt.figure()
    plt.plot(loss)
    plt.xlabel("epoch"); plt.ylabel("loss")
    plt.savefig("figures/loss.png")
    accuracy = round(1 - loss[-1], 4)
    json.dump({"accuracy": accuracy}, open("results/metrics.json", "w"))

if __name__ == "__main__":
    main()
```

`paper/manuscript.md`:

```markdown
# Results

<!-- acadus:figure id=fig_loss -->
![Training loss over epochs](../figures/loss.png)

The model reached an accuracy of <!--acadus:value id=acc-->92.40%<!--/acadus:value--> on the held-out set.
```

Demo gesture: change `LR` in `train.py` from `0.05` to `0.08`, save, and the figure and the accuracy go stale; regenerate to propagate the new figure and number and review the proposed sentence rewrite.

## Appendix B: Example provenance cache (`.acadus/graph.json`)

```json
{
  "producers": [
    {
      "id": "train",
      "script": "scripts/train.py",
      "interpreter": "project",
      "inputs": ["data/raw.csv", "scripts/train.py"],
      "artifacts": [
        {"id": "fig_loss", "kind": "FIGURE", "path": "figures/loss.png"},
        {"id": "acc", "kind": "VALUE", "path": "results/metrics.json", "selector": "$.accuracy", "format": ".2%"}
      ]
    }
  ],
  "bindings": [
    {"artifactId": "fig_loss", "manuscriptPath": "paper/manuscript.md", "startOffset": 0, "endOffset": 0, "kind": "FIGURE"},
    {"artifactId": "acc", "manuscriptPath": "paper/manuscript.md", "startOffset": 0, "endOffset": 0, "kind": "VALUE", "renderedText": "92.40%"}
  ],
  "fingerprints": {
    "train": {
      "producerId": "train",
      "inputsHash": "sha256:...",
      "outputsHash": {"fig_loss": "sha256:...", "acc": "sha256:..."},
      "producedAtCommit": "a1b2c3d",
      "producedAtIso": "2026-06-21T10:00:00Z"
    }
  }
}
```

## Appendix C: Open-source and reuse references

- IntelliJ Platform Plugin Template (Apache-2.0): the scaffold. Use its CI, Qodana, Kover, and Gradle setup as is.
- IntelliJ Platform SDK: tool windows, line marker providers, local inspections, intentions, `DiffManager`, `Task.Backgroundable`, `WriteCommandAction`, message bus.
- Bundled Python plugin (`PythonCore`): project interpreter resolution and Python PSI.
- Bundled Markdown plugin (`org.intellij.plugins.markdown`): Markdown PSI and preview refresh.
- Git4Idea (`Git4Idea`): commit hashes for provenance.
- commonmark-java (BSD-2-Clause): fallback Markdown parsing for tests.
- SnakeYAML (Apache-2.0): manifest parsing.
- kotlinx-serialization (Apache-2.0): provenance and manifest models.
- academic-research-skills (ARS, CC-BY-NC 4.0): optional, user-installed citation-existence and claim audit companion invoked as an external process. Not bundled. See section 11.4 for the licensing constraint. Conceptual reuse worth noting in the pitch: ARS already implements deterministic citation resolvers (Semantic Scholar, OpenAlex, Crossref, arXiv) and a Material Passport provenance ledger; Acadus provenance can later interoperate with that ledger format if a commercial license is arranged.
- Marimo and Quarto are referenced for design inspiration only (reactive reproducibility and reproducible manuscripts). No code dependency.
```
