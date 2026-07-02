# Acadus: Complete Feature List to a Personally Usable MVP (Dogfooding Release)

Target: a version of the plugin that Roham can use end to end on a real research project (Python producing scripts, Markdown manuscript, optional LaTeX) without hitting silent failures or hand-editing YAML. Audience: a junior developer with basic Kotlin knowledge but no IntelliJ Platform experience. Every item states what to build, why, exactly where in the repository, how (including the platform APIs involved and links), and an acceptance criterion.

Repository root referenced throughout: `acadus-plugin/` (package root `com.jetbrains.acadus`, sources under `src/main/kotlin/com/jetbrains/acadus/`).

Priority tiers:
- **D (Defects, P0)**: existing features that silently do nothing or misbehave. Nothing else matters until these are fixed, because dogfooding will hit them within the first hour.
- **A (Authoring, P0/P1)**: the manifest and binding creation ergonomics explicitly requested (right-click actions, intentions, completion). This removes the hand-written YAML friction.
- **P (Pipeline realism, P1)**: features a real research pipeline needs that the demo project does not exercise (producer DAG cascade, script arguments, glob inputs, environment fingerprinting).
- **U (UI completeness, P1)**: tool window buttons, Runs tab, notifications, navigation.
- **R (AI overhaul, P0/P1)**: OpenRouter-backed rewrite pipeline as the working default, layered HOCON configuration, strict output validation, loud degradation.
- **S (Staleness reliability, P0/P1)**: root-cause fixes for the intermittent staleness behavior, a central staleness cache, external-run detection, and explainability.
- **T (LaTeX PDF sync, P1)**: auto-compile or notify when the compiled PDF is stale relative to propagated values.
- **W (Project scaffolding, P1)**: an Acadus research project generator in the New Project wizard plus a non-destructive convert action for existing codebases.
- **Q (Quality of life, P2)**: nice-to-haves that can wait until after the first dogfooded paper.

General references used throughout:
- IntelliJ Platform SDK docs root: https://plugins.jetbrains.com/docs/intellij/
- Explore the IntelliJ Platform API: https://plugins.jetbrains.com/docs/intellij/explore-api.html
- PyCharm plugin development (Python PSI availability): https://plugins.jetbrains.com/docs/intellij/pycharm.html
- Threading rules (ReadAction/WriteCommandAction/EDT): https://plugins.jetbrains.com/docs/intellij/threading-model.html

---

## Part D: Defects to fix first (P0)

These were verified by reading the current source, not inferred from the spec. Each one causes a user-visible feature to silently fail.

### D1. Rewrite approval never applies the approved sentence

**What is broken.** `RegenerateAllStaleAction.applyRewrite` (in `actions/RegenerateAllStaleAction.kt`) strips acadus anchor comments from `originalSentence`, then does `text.indexOf(anchorlessOriginal)` against the raw document text. The document still contains the anchors, so the anchor-less string is never found, `indexOf` returns -1, and the method returns without modifying anything. Clicking Approve on the rewrite dialog is a no-op for every sentence that contains a value binding, which is every sentence the feature targets.

**Where.** `actions/RegenerateAllStaleAction.kt` (`applyRewrite`), `engine/PropagationService.kt` (`extractSentence`, the construction of `ProposedRewrite`), `adapters/AiRewriteService.kt`.

**How to fix (recommended design).** Stop stripping anchors and stop locating by string search. Instead:

1. In `PropagationService`, before calling the AI service, mask the anchor comments the same way `LaTeXRewriteProtector` masks LaTeX commands: replace each `<!--acadus:value id=X-->` and `<!--/acadus:value-->` occurrence in the sentence with sentinel tokens (`⟦A0⟧`, `⟦A1⟧`, ...), keep a span table, send the masked sentence to `AiRewriteService`, and restore the sentinels afterward. `LaTeXRewriteProtector` in `engine/latex/LaTeXRewriteProtector.kt` is a working template for exactly this mask/restore pattern; generalize it or add a small `AnchorProtector` object next to it in `engine/`.
2. Carry the location, not the string. Extend `ProposedRewrite` (in `model/PropagationResult.kt`) with `manuscriptPath: String`, `sentenceStartOffset: Int`, `sentenceEndOffset: Int` captured at extraction time. At apply time, re-read the document, re-find the value binding by artifact id (the regex already exists as `VALUE_BINDING_PATTERN`), re-extract the sentence range with the same `extractSentence` logic, verify the current sentence text still equals `originalSentence` (the document may have changed while the dialog was open), and only then `document.replaceString(start, end, proposedSentence)` inside `WriteCommandAction.runWriteCommandAction(project) { ... }`. If verification fails, show a notification (see U3) saying the sentence changed and the rewrite was skipped.
3. Because both original and proposed now contain the literal anchors, the diff dialog keeps showing them; that is acceptable and honest. If you want them hidden in the diff, strip for display only, never for application.

**Platform knowledge.** Document mutation rules: all edits inside `WriteCommandAction` on the EDT (https://plugins.jetbrains.com/docs/intellij/threading-model.html and https://plugins.jetbrains.com/docs/intellij/documents.html). `FileDocumentManager.getInstance().getDocument(virtualFile)` obtains the `Document`; save afterward with `saveDocument`.

**Acceptance.** In `runIde` on the demo project: change `LR`, regenerate, approve the proposed rewrite, and observe the prose (not just the number) change in `manuscript.md`. Add a functional test that drives `applyRewrite` against a fixture document and asserts the sentence text after approval.

### D2. The Alt+Enter intention is an empty stub

**What is broken.** `intention/RegenerateIntention.invoke()` contains only the comment "Will be wired to PropagationService in M5". `isAvailable` works, so the intention appears in the Alt+Enter menu and then does nothing when selected.

**Where.** `intention/RegenerateIntention.kt`.

**How to fix.** Replicate the body of `RegenerateElementAction.actionPerformed`: resolve the artifact id from the anchor on the caret line (the regex is already in the companion object), resolve the producer via `ProvenanceGraphService.producerForArtifact`, then queue a `Task.Backgroundable` that calls `PropagationService.regenerateProducer(producer.id, indicator)` and, on completion, drives the same rewrite-approval flow as D1 (extract the approval loop from `RegenerateAllStaleAction` into a shared helper, e.g. `ui/RewriteApprovalFlow.kt`, so all three entry points, action, intention, and quick fix, use one implementation). `startInWriteAction()` must remain `false` because the work is backgrounded.

**Platform knowledge.** Intentions: https://plugins.jetbrains.com/docs/intellij/code-intentions.html. Background tasks: https://plugins.jetbrains.com/docs/intellij/background-processes.html.

**Acceptance.** Alt+Enter on a stale anchor regenerates the producer and shows the rewrite dialog when wording changes.

### D3. RegenerateElementAction discards proposed rewrites

**What is broken.** `actions/RegenerateElementAction.kt` calls `regenerateProducer` and ignores the returned `PropagationResult.proposedRewrites`. Regenerating a single element never offers the rewrite dialog, inconsistent with Regenerate All.

**Where.** `actions/RegenerateElementAction.kt`.

**How to fix.** After D2's shared `RewriteApprovalFlow` exists, call it with the result's rewrites via `ApplicationManager.getApplication().invokeLater { ... }` from the task's `onSuccess`.

**Acceptance.** Regenerate and Propagate on a single value binding shows the approval dialog when the AI backend proposes a wording change.

### D4. ExecutionService ignores settings and the manifest interpreter field

**What is broken.** `adapters/ExecutionService.kt` hardcodes `timeoutMs = 300_000L`, ignoring `AcadusSettings.state.executionTimeoutSeconds`, and never reads `Producer.interpreter`, so a producer declaring a non-project interpreter (for example a per-experiment venv) silently runs with the project SDK. It also resolves only the project SDK, not the module SDK, which matters in multi-module PyCharm projects.

**Where.** `adapters/ExecutionService.kt`; signature change ripples to `engine/PropagationService.kt` (pass the `Producer`, not just the script string) and the fakes in `src/test/kotlin`.

**How to fix.**
1. Change the signature to `runScript(producer: Producer, indicator: ProgressIndicator): ExecutionResult` (keep a deprecated overload if you want to limit churn).
2. Timeout: `AcadusSettings.getInstance().state.executionTimeoutSeconds * 1000`.
3. Interpreter resolution order: (a) if `producer.interpreter` is a path that exists, use it; (b) if it is `"project"`, resolve the module SDK first via `com.jetbrains.python.sdk.PythonSdkUtil.findPythonSdk(module)` for the module containing the script, falling back to `ProjectRootManager.getInstance(project).projectSdk`; (c) the current PATH fallback last. `PythonSdkUtil` lives in the bundled `PythonCore` plugin your `plugin.xml` already depends on (`com.intellij.modules.python`).
4. Working directory: default project root as now, but honor a new optional `cwd` field (see P2 below).

**Platform knowledge.** PyCharm SDK access: https://plugins.jetbrains.com/docs/intellij/pycharm.html. Process execution with `GeneralCommandLine` and `CapturingProcessHandler` is already correct in the current code.

**Acceptance.** Setting the timeout to 5 seconds in Settings > Tools > Acadus kills a `time.sleep(10)` script; a producer with `interpreter: /path/to/venv/bin/python` runs with that interpreter (assert via a script that prints `sys.executable`).

### D5. IDE-triggered runs write no run record, so the Runs tab and manifest merging have no data

**What is broken.** `ExecutionService.writeRunLog` writes only `.out`/`.err` text files. `ArtifactManifestParser.parseRunRecords` and the (unimplemented) Runs tab both expect JSON run records with `producer_id`, `exit_code`, and `timestamp`. Only the Python helper writes those, so a script that does not use the helper leaves the run history empty and the exit code invisible.

**Where.** `adapters/ExecutionService.kt`, model `model/RunRecord.kt` (already has the correct `@SerialName` snake_case mapping; reuse it for writing).

**How to fix.** After each run, serialize a `RunRecord` (producer id, script, inputs, declared artifacts, exit code, timestamp, duration) with kotlinx-serialization to `.acadus/runs/<producerId>-<timestamp>.json`, alongside the `.out`/`.err` files, and store the out/err filenames in the record (add two nullable fields `stdout_file`, `stderr_file` to `RunRecord`, mirrored in the Python helper for symmetry). Important interaction: `ArtifactManifestParser.parseRunRecords` currently lets run records **override** the manifest for the same producer id. An IDE-written record has the same artifact list as the manifest, so the override is harmless, but write the record with the merged artifact list from the graph, not an empty list, or the override will erase the producer's artifacts. Add a test for this in `ManifestParserTest`.

**Acceptance.** After Regenerate All, `.acadus/runs/` contains a JSON record with `exit_code: 0` for each producer, and `ManifestParserTest` covers IDE-written records not degrading the merged graph.

### D6. Tool window navigation is broken for everything except bare input paths

**What is broken.** `ui/AcadusToolWindowFactory.navigateToSelected` treats the node's display string as a project-relative path. Producer nodes render as `"train: scripts/train.py"`, artifact nodes as `"acc (value) → results/metrics.json"`, binding nodes as `"→ paper/manuscript.md"`; none of these resolve as paths, so double-click silently does nothing except on plain input rows.

**Where.** `ui/AcadusToolWindowFactory.kt`.

**How to fix.** Give tree nodes typed user objects instead of strings. Define a small sealed class in the same file:

```kotlin
sealed class AcadusNode(val label: String) {
    class ProducerNode(val producer: Producer) : AcadusNode("${producer.id}: ${producer.script}")
    class InputNode(val path: String) : AcadusNode(path)
    class ArtifactNode(val artifact: ArtifactDecl) : AcadusNode("${artifact.id} (${artifact.kind.name.lowercase()}) → ${artifact.path}")
    class BindingNode(val binding: Binding) : AcadusNode("→ ${binding.manuscriptPath}")
    override fun toString() = label
}
```

Navigation then switches on the node type: producer opens the script, artifact opens the output path, binding opens the manuscript at `binding.startOffset` via `OpenFileDescriptor(project, file, offset)`.

**Acceptance.** Double-clicking each node type opens the correct file; a binding opens at the anchor location.

### D7. envSignature is a constant, so environment drift never invalidates fingerprints

**What is broken.** `engine/FingerprintService.envSignature()` returns the literal string `"project-interpreter"` (plus a LaTeX signature). Changing the Python interpreter or installing packages never marks artifacts stale, contradicting the spec (section 9.3) and the provenance pitch. It also constructs `LaTeXCompilationService` directly instead of via `project.service<...>()`, bypassing the registered service.

**Where.** `engine/FingerprintService.kt`.

**How to fix.** Compute and cache (per graph rebuild) the interpreter path from the same resolution logic as D4 (extract a small `InterpreterResolver` used by both), plus the interpreter version obtained once by running `python --version` off the EDT and caching by interpreter path. Do not include the pip-freeze hash in the IDE-side signature for the MVP (running pip on every fingerprint is too slow); rely on the Python helper's run record for dependency drift visibility instead, and document that decision in a comment. Replace the direct construction with `project.service<LaTeXCompilationService>()`.

**Trade-off to record.** Including the interpreter path in `inputsHash` means switching interpreters marks everything stale. That is correct behavior for provenance, but note it in the tool window help text so it does not look like a bug.

**Acceptance.** `FingerprintServiceTest` gains a case: changing the resolved interpreter path changes `inputsHash`.

### D8. Rebuild and hashing run on non-EDT threads without read actions

**What is broken (borderline).** `AcadusVfsListener.processChanges` and `AcadusStartupActivity` call `graphService.rebuild()` from pooled threads. `rebuild` iterates the VFS and calls `contentsToByteArray` on files. In practice `VirtualFile.contentsToByteArray` tolerates this, but the platform contract is that VFS/PSI reads happen inside a read action, and the plugin verifier and future platform versions get stricter about it. The spec (section 13) also mandates it.

**Where.** `engine/ProvenanceGraphService.rebuild`, `engine/ManuscriptBindingParser.parseAll/parseFile`, `engine/FingerprintService` file reads.

**How to fix.** Wrap the VFS traversal and content reads in `ReadAction.compute<T, Throwable> { ... }` (or `com.intellij.openapi.application.readAction { }` from the coroutine-friendly API in the startup activity, which is already a suspend function). Keep hashing of raw bytes outside the read action; only the VFS access needs it.

**Platform knowledge.** https://plugins.jetbrains.com/docs/intellij/threading-model.html (see "Read Actions" and slow-operations assertions).

**Acceptance.** `runIde` with `-Didea.is.internal=true` produces no threading assertions in idea.log during startup indexing and VFS-triggered recomputation.

### D9. JetBrains AI backend is a dead setting

**What is broken.** `AiRewriteService.jetbrainsAiRewrite` returns `null` unconditionally; `isJetBrainsAiAvailable` probes a class name (`com.intellij.ai.AIManager`) that is not a stable public API. Users can select JETBRAINS_AI in settings and silently get the no-op fallback.

**Where.** `adapters/AiRewriteService.kt`, `settings/AcadusConfigurable.kt`.

**How to fix (updated, superseded in part by R1).** Part R replaces the "HTTP backend as the dogfooding path" recommendation: the default backend becomes OpenRouter (R1). What stands from this item: hide the JETBRAINS_AI option in the configurable (keep the enum value for forward compatibility) and add a comment that the AI Assistant public API integration is deferred; the HTTP backend pointed at an OpenAI-compatible endpoint is the dogfooding path. This follows the spec's own guidance (risk 6) that this backend must degrade cleanly. If you want it later, the supported path is a plugin dependency on the AI Assistant plugin and its published extension API, verified against the marketplace page at implementation time (the API surface has been moving; do not hardcode reflection probes).

**Acceptance.** Settings shows two backends (None, HTTP); selecting HTTP with a valid endpoint produces model-generated rewrites; no silent fallback from a visible option.

### D10. Manuscript root setting is ignored; the whole project is scanned

**What is broken.** `AcadusSettings.state.manuscriptRoot` exists but `ManuscriptBindingParser.parseAll` iterates every `.md`/`.qmd` under the project root. On a real repository (with a `docs/`, vendored dependencies, or a large monorepo) this is slow and produces bindings from files that are not the manuscript.

**Where.** `engine/ManuscriptBindingParser.kt`.

**How to fix.** Resolve `baseDir.findFileByRelativePath(settings.manuscriptRoot)` and iterate only under it; if the setting is blank or the directory does not exist, fall back to the project root (current behavior) and surface a one-line note in the tool window. Apply the same root restriction to the LaTeX parser for consistency.

**Acceptance.** With `manuscriptRoot = paper/`, an anchored `.md` file outside `paper/` produces no binding; clearing the setting restores whole-project scanning.

---

## Part A: Manifest and binding authoring ergonomics (your explicit request)

The goal: never hand-write `manifest.yaml` or anchor comments again. Everything below funnels through one new engine service so the write logic exists once.

### A0 (P0, prerequisite). ManifestWriteService

**What.** A project service that performs safe, merging writes to `.acadus/manifest.yaml`: add or update a producer, add an artifact to a producer, guaranteeing id uniqueness (auto-suffix `_2` on collision and inform the caller), preserving unknown keys, and writing atomically (temp file, then rename, matching `ProvenanceGraphService.saveCache`). After each write it triggers `ProvenanceGraphService.rebuild()` on a background thread and publishes `AcadusEvents.graphRebuilt`.

**Where.** New file `engine/ManifestWriteService.kt`, registered in `plugin.xml` as a `projectService`. Reuse SnakeYAML (already a dependency) with `DumperOptions` set to block style so the output stays human-readable and diff-friendly.

**API sketch.**

```kotlin
@Service(Service.Level.PROJECT)
class ManifestWriteService(private val project: Project) {
    data class WriteOutcome(val producerId: String, val artifactId: String, val created: Boolean, val problems: List<String>)
    fun declareArtifact(script: String, producerId: String?, artifact: ArtifactDecl, extraInputs: List<String> = emptyList()): WriteOutcome
    fun registerProducer(producer: Producer): WriteOutcome
}
```

Rules: `producerId == null` derives the id from the script filename (`train.py` -> `train`); if the producer exists, the artifact is appended; the script is added as an input implicitly (the parser already treats it as implicit, so do not duplicate it in the file); file writes happen off the EDT under `WriteAction` only for the VFS refresh, plain `java.io` for the file itself is fine since `.acadus/` is plugin-owned.

**Testing.** New `ManifestWriteServiceTest` (BasePlatformTestCase): create from scratch, merge into existing, id collision, preservation of hand-added YAML keys.

**Acceptance.** All A1 to A5 features write through this service; two consecutive declarations from different entry points produce one well-formed manifest.

### A1 (P0). Editor intention on Python code: "Acadus: Declare figure/value artifact"

This is the "right-click a specific element in code" feature. Implemented as an intention (Alt+Enter) plus a context-menu action delegating to it, since intentions automatically appear in the editor right-click menu under "Show Context Actions".

**What.** With the caret on a Python call that plausibly produces an artifact, offer:
- On `*.savefig("figures/loss.png")` (matplotlib figure or pyplot), `fig.write_image(...)` (plotly), `plt.imsave(...)`: "Acadus: Declare as figure artifact". Prefill kind=figure, path=the string literal, artifact id derived from the filename stem (`loss` -> `fig_loss`).
- On `json.dump(obj, open("results/metrics.json", "w"))`, `Path(...).write_text(json.dumps(...))`, `df.to_json(...)`, `df.to_csv(...)`: "Acadus: Declare as value artifact". Prefill kind=value, path=the literal; the dialog asks for the selector and format.
- On any plain string literal ending in `.png/.svg/.pdf/.jpg/.json/.csv`: offer both, since heuristics will miss wrapper functions.

The intention opens a small dialog (Kotlin UI DSL v2, `DialogWrapper`): producer id (prefilled from the script filename, editable), artifact id, kind, path (editable), selector and format (enabled only for value), and an "extra inputs" text field (comma-separated, later replaced by A4's picker). OK calls `ManifestWriteService.declareArtifact`, then shows a lightweight popup offering "Copy manuscript anchor to clipboard" containing either the figure anchor pair or the `<!--acadus:value id=X-->0<!--/acadus:value-->` skeleton (`CopyPasteManager.getInstance().setContents(StringSelection(...))`).

**Where.**
- New `intention/DeclareArtifactIntention.kt` extending `com.intellij.codeInsight.intention.PsiElementBaseIntentionAction`.
- New `ui/DeclareArtifactDialog.kt`.
- Registration in `plugin.xml`:

```xml
<intentionAction>
  <language>Python</language>
  <className>com.jetbrains.acadus.intention.DeclareArtifactIntention</className>
  <category>Acadus</category>
</intentionAction>
```

**How (Python PSI specifics).** The bundled Python plugin exposes the PSI you need; the `<depends>com.intellij.modules.python</depends>` already in `plugin.xml` makes it compileable once you add the Gradle-side bundled plugin (already present: `PythonCore`).
- Walk up from the caret element with `PsiTreeUtil.getParentOfType(element, PyCallExpression::class.java)`.
- Callee name: `call.callee` as `PyReferenceExpression`, use `.referencedName` (do not resolve; resolution needs indexes and would break Dumb Mode; name-based heuristics are enough here and keep the intention `DumbAware`).
- First string argument: iterate `call.arguments`, find the first `PyStringLiteralExpression`, take `.stringValue`.
- Normalize the path: producing scripts run with cwd at the project root (ExecutionService contract), so treat the literal as project-root-relative; if it is absolute or starts with `..`, disable the prefill and let the user edit.
- Classes live in `com.jetbrains.python.psi.*` (`PyCallExpression`, `PyReferenceExpression`, `PyStringLiteralExpression`).

**Links.** Intentions: https://plugins.jetbrains.com/docs/intellij/code-intentions.html. Kotlin UI DSL: https://plugins.jetbrains.com/docs/intellij/kotlin-ui-dsl-version-2.html. PSI navigation: https://plugins.jetbrains.com/docs/intellij/navigating-psi.html. Dumb-aware behavior: https://plugins.jetbrains.com/docs/intellij/indexing-and-psi-stubs.html.

**Acceptance.** Alt+Enter on `plt.savefig("figures/loss.png")` in a fresh project with no `.acadus/` directory creates a valid manifest declaring the figure, the tool window updates without a manual reindex, and the anchor lands on the clipboard.

### A2 (P1). Project View action: "Acadus: Register script as producer"

**What.** Right-click a `.py` file in the Project tool window, choose Acadus > Register as Producer. The action statically scans the file with the same heuristics as A1 (all `savefig`/`to_csv`/`json.dump`/string-literal candidates), presents a table dialog with one row per candidate (checkbox, id, kind, path, selector, format), plus the producer id field, and writes everything selected in one `ManifestWriteService.registerProducer` call.

**Where.** New `actions/RegisterProducerAction.kt`; new `ui/RegisterProducerDialog.kt` using `com.intellij.ui.table.JBTable` with a simple `AbstractTableModel` (or `TableView` with `ColumnInfo`, which is the idiomatic platform way). Registration in `plugin.xml` inside the existing `Acadus.Actions` group plus:

```xml
<group id="Acadus.ProjectViewGroup" popup="false">
  <reference ref="Acadus.RegisterProducer"/>
  <add-to-group group-id="ProjectViewPopupMenu" anchor="last"/>
</group>
```

Guard `update(e)` so the action is visible only when the selection is a single `.py` file (`e.getData(CommonDataKeys.VIRTUAL_FILE)`), and set `ActionUpdateThread.BGT` via `getActionUpdateThread()` (mandatory on 2024.2+).

**How (static scan).** Obtain `PsiManager.getInstance(project).findFile(vf)` as `PyFile` inside a read action, then `PsiTreeUtil.findChildrenOfType(pyFile, PyCallExpression::class.java)` and apply the A1 heuristics. Factor the heuristics into `engine/PythonArtifactHeuristics.kt` shared by A1 and A2.

**Links.** Actions: https://plugins.jetbrains.com/docs/intellij/basic-action-system.html. Action groups and `add-to-group`: https://plugins.jetbrains.com/docs/intellij/grouping-action.html. Popups and dialogs: https://plugins.jetbrains.com/docs/intellij/dialog-wrapper.html.

**Acceptance.** Registering `scripts/train.py` from the demo project via right-click, with both candidates checked, yields a manifest equivalent to the hand-written Appendix A one.

### A3 (P1). Markdown editor action: "Acadus: Bind selection as value" / "Insert figure binding"

**What.** Close the loop on the manuscript side.
- With a numeric text selection in a `.md` file, right-click > Acadus > Bind as Value: shows a chooser popup of known value artifacts (`JBPopupFactory.getInstance().createPopupChooserBuilder(list)`), with a final entry "New artifact..." that opens the A1 dialog minus the script fields (the user picks the producing script via a file chooser, `FileChooserFactory`/`FileChooserDescriptorFactory.createSingleFileDescriptor("py")`). On selection, wrap the selection in the anchor pair via `WriteCommandAction`.
- With the caret on an image line (`![...](...)`), offer "Bind as figure": inserts the `<!-- acadus:figure id=X -->` comment on the line above, with the same chooser.

**Where.** New `actions/BindValueAction.kt`, `actions/BindFigureAction.kt`; register in a group added to `EditorPopupMenu` with visibility limited to Markdown files (`e.getData(CommonDataKeys.PSI_FILE)?.language?.id == "Markdown"` in `update`).

**Links.** Popups: https://plugins.jetbrains.com/docs/intellij/popups.html.

**Acceptance.** Selecting `92.40%` in prose and binding it to `acc` produces exactly the spec's anchor syntax, and the gutter marker appears after the debounced re-parse.

### A4 (P1). Completion for anchor ids and manifest paths

**What.** Two completion contributors:
1. Markdown: inside an `acadus:figure id=` or `acadus:value id=` comment, complete artifact ids from the graph (`CompletionContributor` with a pattern on comment text; the simple robust route is to check the text before the caret with a regex in `fillCompletionVariants` rather than fighting PSI patterns for HTML comments inside Markdown).
2. YAML manifest: when editing `.acadus/manifest.yaml`, complete `script:` and `path:`/`inputs:` values with project-relative file paths (iterate the project VFS filtered by extension), and `kind:` with `figure`/`value`.

**Where.** New `completion/AnchorCompletionContributor.kt` and `completion/ManifestCompletionContributor.kt`. Registration:

```xml
<completion.contributor language="Markdown" implementationClass="...AnchorCompletionContributor"/>
<completion.contributor language="yaml" implementationClass="...ManifestCompletionContributor"/>
```

The YAML one requires `<depends>org.jetbrains.plugins.yaml</depends>`; YAML is bundled in PyCharm, so add it to `platformBundledPlugins` in the Gradle config as well. Restrict to the manifest file by checking `parameters.originalFile.virtualFile.path.endsWith(".acadus/manifest.yaml")`.

**Links.** Completion: https://plugins.jetbrains.com/docs/intellij/code-completion.html.

**Acceptance.** Typing `<!--acadus:value id=` in the manuscript offers `acc` and `f1`; typing `script: ` in the manifest offers `scripts/train.py`.

### A5 (P2). Manifest JSON Schema for validation and hover docs

**What.** Ship a JSON Schema for the manifest and register it for `.acadus/manifest.yaml`, giving field validation, enum checking for `kind`, and quick documentation for free through the platform's schema support (which covers YAML files too).

**Where.** Schema at `src/main/resources/schemas/acadus-manifest.schema.json`; provider `settings/AcadusManifestSchemaProviderFactory.kt` implementing `com.jetbrains.jsonSchema.extension.JsonSchemaProviderFactory`, registered as:

```xml
<extensions defaultExtensionNs="JavaScript">
  <JsonSchema.ProviderFactory implementation="com.jetbrains.acadus.settings.AcadusManifestSchemaProviderFactory"/>
</extensions>
```

**Caution to verify at implementation time.** On 2024.3+ the JSON support moved into a separate bundled plugin (`com.intellij.modules.json`); confirm the extension namespace and module dependency against your exact `platformVersion` before relying on it (check the JSON plugin's `plugin.xml` in the intellij-community sources for the EP qualified name). If it turns out fragile for your target range, A4's completion contributor plus the existing `ManifestProblem` reporting is an adequate substitute, so treat A5 as strictly optional.

**Acceptance.** An invalid `kind: table` in the manifest gets a yellow squiggle with a schema message.

### A6 (P2). Live templates and file template

**What.** Cheap wins: live templates `acv` (value anchor pair with `$ID$` and `$VALUE$` variables) and `acf` (figure anchor plus image line) for Markdown; a "New > Acadus Manifest" file template producing a commented skeleton manifest.

**Where.** `src/main/resources/liveTemplates/Acadus.xml` registered via `<defaultLiveTemplates file="/liveTemplates/Acadus"/>`; file template via `<internalFileTemplate name="Acadus Manifest"/>` plus template body in `resources/fileTemplates/internal/Acadus Manifest.yaml.ft`, and a `CreateFileFromTemplateAction` subclass in the New group if you want it in the New menu.

**Links.** Live templates: https://plugins.jetbrains.com/docs/intellij/providing-live-templates.html. File templates: https://plugins.jetbrains.com/docs/intellij/using-file-templates.html.

**Acceptance.** Typing `acv` then Tab in a Markdown file expands the anchor pair.

---

## Part P: Pipeline realism (P1)

The demo project is one script, one figure, one number. A real paper is a DAG of scripts with arguments, data directories, and a dozen reported numbers. These features are what makes the plugin usable for actual research rather than the pitch.

### P1. Cascading regeneration over the producer DAG

**What.** `PropagationService.regenerateAllStale` currently snapshots the stale set once and runs those producers in arbitrary order. If `eval.py` consumes `results/metrics.json` produced by `train.py` (exactly the Appendix A layout), regenerating train makes eval stale mid-run, and eval either runs before train (using stale metrics) or is skipped. Both are provenance violations.

**How.**
1. Build edges in `ProvenanceGraphService`: producer A -> producer B when any of A's artifact paths appears in B's inputs. Add `fun producerDag(): Map<String, Set<String>>` and `fun topologicalOrder(ids: Set<String>): List<String>` (Kahn's algorithm; on a cycle, report a `ManifestProblem` "circular producer dependency" and fall back to declaration order, never hang).
2. In `regenerateAllStale`: compute the initial stale producer set, expand it with all downstream producers reachable in the DAG (they will become stale once upstream runs), topologically sort, run in order, and after each run recompute staleness only for the remaining ones so producers whose inputs turned out byte-identical are skipped (`outputsHash` unchanged means downstream inputsHash unchanged; the fingerprint machinery already gives you this for free).
3. Cap iterations at the producer count to guarantee termination.

**Where.** `engine/ProvenanceGraphService.kt`, `engine/PropagationService.kt`; new `PropagationDagTest` with a two-producer fixture asserting execution order and the skip-on-identical-output case.

**Acceptance.** In a train -> eval project, editing `train.py` and clicking Regenerate All runs train then eval exactly once each, and both bound values update.

### P2. Producer arguments, environment, and working directory

**What.** Real scripts take CLI arguments and environment variables (`--config configs/exp1.yaml`, `PYTHONHASHSEED=0`). Extend the manifest schema and model:

```yaml
producers:
  - id: train
    script: scripts/train.py
    args: [--config, configs/exp1.yaml]
    env: {PYTHONHASHSEED: "0"}
    cwd: .                     # optional, project-root-relative
```

**How.** Add `args: List<String> = emptyList()`, `env: Map<String, String> = emptyMap()`, `cwd: String? = null` to `Producer` (`model/ProvenanceModel.kt`, `@Serializable` already), parse them in `ArtifactManifestParser.parseYamlContent`, feed them into `GeneralCommandLine` in ExecutionService (`withParameters`, `withEnvironment`, `withWorkDirectory`). Include `args` and `env` in `FingerprintService.inputsHash` (serialize them into the digest) so changing an argument marks artifacts stale, and hash any arg that is an existing project-relative file path as a content input (simple heuristic: if the arg resolves to a file under the project root, treat it as an input). Mirror the fields in the Python helper's `run_context` and the schema (A5) and completion (A4).

**Acceptance.** Changing `--config` from `exp1.yaml` to `exp2.yaml`, or editing `configs/exp1.yaml` itself, marks the producer's artifacts stale.

### P3. Glob and directory inputs

**What.** `inputs: [data/raw.csv]` does not scale to `data/` with 40 files. Support glob patterns:

```yaml
inputs:
  - data/**/*.csv
  - configs/exp1.yaml
```

**How.** In `FingerprintService.inputsHash`, detect glob metacharacters (`*`, `?`, `[`); for globs, match project-relative paths using `FileSystems.getDefault().getPathMatcher("glob:" + pattern)` against paths collected by one VFS walk (reuse and share a per-rebuild file index rather than walking per pattern), sort matches, and fold `(path, contentHash)` pairs into the digest exactly as for explicit files, so files appearing or disappearing changes the hash. In `ProvenanceGraphService.dependentsOf(changedPath)`, a changed path matches a producer when it equals an explicit input, equals the script, or matches any glob input (cache compiled matchers on the `Producer` via a transient wrapper, not the serializable model). Update `AcadusVfsListener`: it already forwards all changed relative paths, so only `dependentsOf` needs the matcher logic.

**Performance note.** Hash caching already keys on `(path, modificationStamp)`, so re-fingerprinting a 40-file glob after a single-file edit re-hashes one file. Keep it that way.

**Acceptance.** `FingerprintServiceTest` case: adding a new CSV under a globbed directory changes `inputsHash`; editing an unmatched file does not.

### P4. Multi-value declaration shorthand

**What.** A results-heavy paper binds 10 to 30 numbers from one metrics file. Declaring 30 artifact blocks is tedious. Add a shorthand expanded at parse time into ordinary value artifacts (no engine changes downstream):

```yaml
artifacts:
  - kind: values
    path: results/metrics.json
    prefix: m_                # optional artifact id prefix
    entries:
      acc:  {selector: $.accuracy, format: ".2%"}
      f1:   {selector: $.f1, format: ".3f"}
```

**How.** Handle `kind: values` inside `ArtifactManifestParser.parseArtifacts`, emitting one `ArtifactDecl(id = prefix + key, kind = VALUE, ...)` per entry. Extend the schema, completion, and the Python helper with a matching `acadus.values(path=..., entries={...})` convenience. Keep the on-disk graph and all engine services untouched since expansion happens at parse time.

**Acceptance.** `ManifestParserTest` case for the shorthand; the tool window shows the expanded artifacts individually.

### P5. CSV value selectors

**What.** Values only extract from JSON today (`engine/JsonSelector.kt`). Pipelines frequently emit CSV. Add a CSV selector syntax, dispatched by output file extension:

```
selector: "csv:col=accuracy,row=last"     # named column, last data row
selector: "csv:col=2,row=0"               # zero-based indices
```

**How.** New `engine/CsvSelector.kt` (hand-rolled parsing of the tiny selector grammar; for the CSV itself use commons-csv or a minimal RFC-4180 splitter, since commonmark and SnakeYAML set the precedent of small focused libraries; check `gradle/libs.versions.toml`). `FingerprintService.extractFormattedValue` and `outputHash` dispatch on the selector prefix (`$.` -> JsonSelector, `csv:` -> CsvSelector). Keep `format` semantics identical.

**Acceptance.** A value artifact over `results/table.csv` with `csv:col=accuracy,row=last` renders and grounds correctly; a hand-edited prose number still raises VALUE_MISMATCH.

### P6. Dirty working tree surfaced in provenance

**What.** `VcsProvenanceService.isDirty()` exists and is never called; the spec (section 11.2) requires the tooltip to flag provenance recorded against a dirty tree, which matters for the honesty claim.

**How.** Add `producedDirty: Boolean = false` to `Fingerprint` (kotlinx-serialization default keeps old caches readable), set it in `PropagationService.regenerateProducer`, and render "(dirty working tree)" after the commit hash in `ProvenanceLineMarkerProvider` and its LaTeX sibling. Note that the current `isDirty` implementation checks only the staging area; extend it to also consult `GitRepository`'s local changes via `ChangeListManager.getInstance(project).allChanges.isNotEmpty()` restricted to the repo root, which catches unstaged modifications.

**Acceptance.** Regenerating with an uncommitted change to `train.py` shows the dirty flag in the tooltip; committing and regenerating clears it.

---

## Part U: UI completeness (P1)

### U1. Tool window: Regenerate buttons and a real stale table

**What.** The demo walkthrough instructs the presenter to click "Regenerate All Stale Artifacts" in the tool window; no such button exists, and the stale list is a plain string list with no per-row action.

**How.**
1. Add a toolbar to the panel: `ActionManager.getInstance().let { am -> ActionToolbar via am.createActionToolbar("AcadusToolWindow", DefaultActionGroup(am.getAction("Acadus.RegenerateAllStale"), am.getAction("Acadus.ReindexProject")), true) }`, set `toolbar.targetComponent = panel`, add at `BorderLayout.NORTH`. Reusing the registered actions keeps one code path.
2. Replace the `JBList<String>` with a `TableView<StaleStatus>` using `ColumnInfo`s for artifact id, reason, and a button column (simplest reliable approach: no in-cell button, instead a row popup menu or double-click meaning "regenerate this artifact's producer", wired to the shared flow from D2; in-cell Swing buttons in JBTable are fiddly and not worth it for the MVP).

**Where.** `ui/AcadusToolWindowFactory.kt`.

**Links.** Tool windows: https://plugins.jetbrains.com/docs/intellij/tool-windows.html. Toolbars in tool windows: https://plugins.jetbrains.com/docs/intellij/basic-action-system.html#buildingUI.

**Acceptance.** The walkthrough's Beat 4 works as written.

### U2. Runs tab with history

**What.** The Runs tab is an empty label. After D5, the data exists on disk.

**How.** A `TableView<RunRecord>` listing records from `.acadus/runs/*.json` sorted by timestamp descending (parse with the existing `RunRecord` serializer), columns: producer, timestamp, exit code, duration. Double-click opens the associated `.out`/`.err` file in the editor (paths from the D5 fields). Refresh on `AcadusEvents.propagationCompleted`. Cap the display at the most recent 200 records and add a "Clean old runs" link that deletes records older than N days (keep the manifest-merging invariant: never delete the most recent successful record per producer).

**Where.** `ui/AcadusToolWindowFactory.kt` (or split the panel into `ui/RunsPanel.kt` for reviewability).

**Acceptance.** After a failed run (script with `sys.exit(1)`), the Runs tab shows exit code 1 and double-click opens the stderr capture.

### U3. Notifications for run failures and propagation summaries

**What.** A failed producer currently returns a failed `PropagationResult` that nothing displays; the user learns about it only by noticing nothing changed. Real dogfooding needs failure to be loud.

**How.** Register a notification group in `plugin.xml`:

```xml
<notificationGroup id="Acadus" displayType="BALLOON"/>
```

In the shared regeneration flow, on failure post `NotificationGroupManager.getInstance().getNotificationGroup("Acadus").createNotification("train failed (exit 1)", stderrFirstLine, NotificationType.ERROR)` with an `AnAction` hyperlink "Open stderr" opening the captured file; on success post an INFORMATION summary ("Regenerated 2 producers, 3 artifacts updated, 1 rewrite proposed").

**Where.** New `ui/AcadusNotifications.kt`; called from `RewriteApprovalFlow`/actions.

**Links.** Notifications: https://plugins.jetbrains.com/docs/intellij/notifications.html.

**Acceptance.** A deliberately failing script produces an error balloon with a working stderr link; the manuscript is untouched (already guaranteed by `PropagationService`).

### U4. Gutter marker click menu

**What.** The spec (10.4) calls for clicking the gutter icon to open a menu with "Regenerate and propagate" and "Go to producing script". The current `LineMarkerInfo` passes a null navigation handler, so clicks do nothing.

**How.** Pass a `GutterIconNavigationHandler` that builds a `DefaultActionGroup` of the two actions and shows it via `JBPopupFactory.getInstance().createActionGroupPopup(...)` at the mouse location. "Go to producing script" opens the producer's script with `OpenFileDescriptor`. Mirror in `LaTeXProvenanceLineMarkerProvider`.

**Where.** `ui/ProvenanceLineMarkerProvider.kt`.

**Acceptance.** Clicking a stale marker offers both entries and both work.

### U5. Line markers on producing Python scripts

**What.** The provenance story is one-directional today (manuscript -> code via tooltip text). Add a gutter marker in the Python editor on the top-level of any script that is a registered producer: icon, tooltip listing its artifacts and their staleness, click menu with "Regenerate" and "Show in Acadus tool window".

**How.** A `LineMarkerProvider` registered for `language="Python"`, matching only the file's first leaf element (same `firstChild == null` guard pattern as the Markdown provider) when `file.virtualFile` path equals a producer's script path (compare project-relative). Alternatively `RelatedItemLineMarkerProvider` for the "related items" affordance; the plain provider is simpler and sufficient.

**Where.** New `ui/ProducerLineMarkerProvider.kt`; registration `codeInsight.lineMarkerProvider language="Python"` in `plugin.xml`.

**Links.** Line markers: https://plugins.jetbrains.com/docs/intellij/line-marker-provider.html.

**Acceptance.** Opening `scripts/train.py` in the demo project shows the producer marker with two artifacts in the tooltip; the marker updates from fresh to stale on edit.

---

## Part R: AI integration overhaul, OpenRouter as the working default (P0/P1)

### R0. Diagnosis: why the AI features do not work today

Verified in `adapters/AiRewriteService.kt`. Three independent failures compound:
1. The JETBRAINS_AI backend returns `null` unconditionally (D9), and its availability probe checks a class name that is not a stable public API.
2. The HTTP backend builds the request body by string concatenation and parses the response with a regex (`extractContent` takes the last `"content"` field in the raw body). This breaks on error bodies, on providers that include `"content"` in other positions, on escaped-quote edge cases, and on any non-200 nuance; every failure is logged to idea.log and silently falls back to plain substitution, so from the editor the AI looks dead even when it was called.
3. The default backend is NONE, so a fresh install never calls a model at all.

The fix is not patching the regex; it is a proper client with typed serialization, strict output validation, visible degradation, and a default backend that works with one environment variable.

### R1. OpenRouter backend as the default (P0)

**What.** A new backend abstraction with three implementations, OpenRouter being the default:

```kotlin
// adapters/ai/RewriteBackend.kt
sealed class RewriteOutcome {
    data class Proposed(val sentence: String) : RewriteOutcome()
    data class Degraded(val sentence: String, val reason: String) : RewriteOutcome() // substitution fallback
}
interface RewriteBackend {
    fun isAvailable(): Boolean
    fun propose(maskedSentence: String, oldValue: String, newValue: String, context: String?): RewriteOutcome
}
```

Implementations: `OpenRouterBackend` (default), `CustomHttpBackend` (migration of the existing HTTP backend onto the typed client), `SubstitutionBackend` (the no-op). `AiRewriteService` becomes a thin dispatcher that masks anchors and LaTeX (per D1/H1), calls the selected backend, validates, and restores.

**OpenRouter specifics.** OpenRouter exposes an OpenAI-compatible endpoint: `POST {base-url}/chat/completions` with `Authorization: Bearer <key>`, default base URL `https://openrouter.ai/api/v1`. Optionally send the attribution headers `HTTP-Referer` and `X-Title: Acadus` that OpenRouter recommends. Docs: https://openrouter.ai/docs/quickstart and https://openrouter.ai/docs/api-reference/overview. Model ids are strings like `anthropic/claude-sonnet-4.5` or `openai/gpt-4.1-mini`; do not hardcode a model in code, only in the default config (R2), since OpenRouter ids churn.

**Transport and parsing.**
- DTOs with kotlinx-serialization (already a dependency): `ChatRequest(model, messages, max_tokens, temperature)`, `ChatMessage(role, content)`, `ChatResponse(choices: List<Choice>)`, `Choice(message: ChatMessage)`, decoded with `Json { ignoreUnknownKeys = true }`. Delete `escapeJson` and `extractContent`.
- `java.net.http.HttpClient`: connect timeout 10 s, request timeout from config (default 60 s). One retry with jittered backoff on HTTP 429 and 5xx. Non-200 responses parse the OpenRouter error body and carry the message into the degradation reason.
- Never run on the EDT (the call sites are already backgrounded; add an assertion `ApplicationManager.getApplication().assertIsNonDispatchThread()` in the backend to catch regressions).

**Output contract validation (the "proper pipeline" part).** A model reply is accepted only if it is non-blank, is a single sentence or line (strip surrounding quotes and code fences defensively), contains `newValue` verbatim, and preserves every sentinel token that was present in the masked input (same check the LaTeX protector needs per H4). Any violation returns `Degraded` with the substitution result and a reason string. Every `Degraded` outcome raises a one-time-per-session warning notification (U3 group) naming the reason ("no API key configured", "model omitted the new value", "HTTP 401"), with an "Open Acadus settings" action. Silent fallback is abolished; that is the difference between "the AI is broken" and "the AI told me what it needs."

**Where.** New package `adapters/ai/` (`RewriteBackend.kt`, `OpenRouterBackend.kt`, `OpenRouterClient.kt`, `CustomHttpBackend.kt`, `SubstitutionBackend.kt`); `adapters/AiRewriteService.kt` slims down to dispatch plus masking; `settings/AcadusSettings.kt` changes the default to `AiBackend.OPENROUTER` and adds the enum value; `settings/AcadusConfigurable.kt` reorders the combo (OpenRouter, Custom HTTP, None) and adds a "Test connection" button that performs a minimal completion (or `GET {base-url}/models`) off the EDT and reports the result inline.

**Acceptance.** On a machine where the only configuration is `export OPENROUTER_API_KEY=...`, a fresh IDE with default settings produces a model-generated rewrite on the demo project. Unsetting the key and regenerating produces the substitution diff plus exactly one warning notification, not silence.

### R2. Layered HOCON configuration (P0, with one hard rule)

**What.** File-based configuration for the AI pipeline (and reusable later for other pipeline settings), as requested, using HOCON via Typesafe Config (`com.typesafe:config`, Apache-2.0, add to `gradle/libs.versions.toml`). HOCON's `withFallback` merge semantics fit the layering exactly, which is why it is the right pick over reusing SnakeYAML here.

**Layering for non-secret settings**, lowest to highest precedence:
1. Built-in defaults shipped at `src/main/resources/reference.conf` (idiomatic Typesafe Config location, loaded automatically by `ConfigFactory.load()`).
2. User-level file `~/.acadus/acadus.conf` (machine-wide preferences).
3. Project-level file `.acadus/acadus.conf` (committed, shared with collaborators).

```hocon
# .acadus/acadus.conf (committed; non-secret settings only)
acadus {
  ai {
    provider = openrouter          # openrouter | custom-http | none
    context = sentence             # sentence | paragraph, how much prose the model sees
    openrouter {
      base-url = "https://openrouter.ai/api/v1"
      model = "anthropic/claude-sonnet-4.5"
      temperature = 0.2
      max-tokens = 400
      request-timeout-seconds = 60
    }
  }
}
```

**The hard rule on secrets.** The API key is never read from the project-level file, because that file lives in git. If `api-key` appears in `.acadus/acadus.conf`, the loader refuses it and raises a warning notification telling the user to move it. Key resolution order: environment variable `ACADUS_OPENROUTER_API_KEY`, then `OPENROUTER_API_KEY`, then `acadus.ai.openrouter.api-key` in the user-level file only, then IDE `PasswordSafe` (settings UI field). This gives you "works in any checkout with one env var" without ever inviting a committed key.

**Implementation.** New `settings/AcadusConfig.kt` (project service): builds `projectConf.withFallback(userConf).withFallback(referenceConf)`, caches the parsed result keyed by both files' `lastModified`, and exposes typed getters with defaults. Reload triggers: the S2 listener fix makes `.acadus/acadus.conf` changes visible; on change, invalidate the cache and publish a config-reloaded event so an open settings page can refresh its "effective value" hints. The settings UI shows the effective model and provider with an "overridden by .acadus/acadus.conf" hint when a file wins over the UI value (file beats UI for non-secrets, so collaborators share behavior; document this precedence in the configurable's help text). Add a "Create config files" action in settings that writes both templates (user-level with a commented api-key line, project-level without one).

**Links.** HOCON spec and library: https://github.com/lightbend/config. Persistent settings (for the PasswordSafe part): https://plugins.jetbrains.com/docs/intellij/persisting-sensitive-data.html.

**Testing.** Pure JVM unit tests for precedence (parse from strings with `ConfigFactory.parseString`), the secret-in-project-file refusal, and missing-file fallbacks.

**Acceptance.** With `model` set project-level and `temperature` user-level, the effective config merges both; deleting the project file falls back live without restart.

### R3. Prompt pipeline hardening (P1)

**What.** The pipeline that surrounds the HTTP call:
1. System prompt remains a fixed resource (`resources/prompts/rewrite_system.txt`), tightened to an explicit contract: return only the rewritten sentence, no quotes, no markdown, change nothing except wording made necessary by the value change, treat `⟦A0⟧`-style tokens as opaque and mandatory to preserve.
2. Optional paragraph context (`acadus.ai.context = paragraph`): the user message includes the enclosing paragraph read-only and names the target sentence, improving rewrites like "improved from X to Y" where the old value appears earlier in the paragraph. Default stays `sentence` to minimize data exposure, consistent with the spec's privacy posture (section 11.3).
3. Masking is applied before any backend call (anchors per D1, LaTeX per the existing protector), restoration after validation; validation per R1.

**Where.** `adapters/AiRewriteService.kt`, `resources/prompts/rewrite_system.txt`.

**Acceptance.** `AiRewriteFallbackTest` extended: a fake backend returning a reply that drops a sentinel or the new value is rejected and degrades; a compliant reply is restored with anchors intact, byte-for-byte outside the prose.

---

## Part S: Staleness reliability overhaul (P0/P1)

### S0. Root causes of "sometimes worked, sometimes didn't" (verified in source)

1. **Nondeterministic environment signature.** `FingerprintService.envSignature()` appends a LaTeX toolchain signature inside a try/catch; when the call throws (missing toolchain, transient process failure), the signature silently changes shape, which flips `inputsHash`, which flips staleness. The same project state can evaluate stale and fresh on consecutive checks. It also constructs `LaTeXCompilationService` directly per call, so the probe cost and failure odds are paid on every fingerprint.
2. **Dead manifest-change branch in the VFS listener.** `AcadusVfsListener.after` discards every path containing `/.acadus/` before the debounce, yet `processChanges` later checks `paths.any { it.startsWith(".acadus/") }` to decide whether to rebuild. That condition can never be true. Editing `manifest.yaml` therefore never rebuilds the graph; producers and bindings silently reflect a stale manifest until a manual Reindex or IDE restart.
3. **External changes are invisible until an incidental VFS refresh.** Scripts run in a terminal, or results copied from a cluster, change files on disk without a VFS event; staleness then appears whenever the IDE happens to refresh (typically on window focus), which reads as random.
4. **Unnormalized value comparison.** `renderedText` is captured raw between anchors (with `DOT_MATCHES_ALL`), so leading/trailing whitespace or a line-wrapped anchor pair defeats the equality check against the formatted value; the same regex can also pair an open anchor with a distant close anchor across intervening bindings in pathological documents.
5. **Three uncoordinated evaluators.** The line marker provider, the inspection, and the tool window each call `statusFor` independently at different times against caches in different states, so the gutter, the squiggle, and the stale list can disagree within the same second, which reads as flakiness even when each individual answer was defensible.
6. **No concept of externally re-run producers.** If the output file changed but the inputs did not (external run, or a nondeterministic script), the recorded `outputsHash` is stale; today this surfaces indirectly as VALUE_MISMATCH or not at all.

### S1. Deterministic fingerprints (P0)

Compute `envSignature` once per graph rebuild, cache it on `ProvenanceGraphService`, and reuse it for every fingerprint until the next rebuild. Fold failures into stable tokens (`latex:unavailable`) so an exception can never change the hash shape between two evaluations of the same state. Obtain the LaTeX service via `project.service<LaTeXCompilationService>()`. This subsumes and extends D7; the interpreter-path component from D7 still applies.

**Where.** `engine/FingerprintService.kt`, `engine/ProvenanceGraphService.kt`. **Acceptance.** A property-style test: 100 consecutive `inputsHash` evaluations of an unchanged producer yield one distinct value, with the LaTeX toolchain both present and absent.

### S2. Fix the VFS listener path filter (P0)

Skip only the plugin-owned churn paths: `.acadus/runs/`, `.acadus/graph.json`, `.acadus/latex-state.json` (T1). Let `.acadus/manifest.yaml` and `.acadus/acadus.conf` through so the manifest branch rebuilds the graph and R2 reloads config. **Where.** `startup/AcadusVfsListener.kt`. **Acceptance.** Adding a producer to `manifest.yaml` in the editor updates the tool window tree within the debounce window, no Reindex needed.

### S3. Central staleness snapshot (P0)

`StalenessDetector` owns a volatile snapshot `Map<String, StaleStatus>` recomputed only on events (graph rebuilt, debounced VFS batch, propagation completed) on a background thread; `statusFor` becomes a snapshot read. Publish `stalenessChanged` after every recompute so all three consumers repaint from the same generation; expose a `SimpleModificationTracker` incremented per recompute so the inspection and line markers can key `CachedValue`s on it if profiling shows repeated daemon work. Consumers (line marker provider, inspection, tool window) become read-only over the snapshot and can never disagree.

**Where.** `engine/StalenessDetector.kt`, minor call-site changes in `ui/` and `inspection/`. **Links.** https://plugins.jetbrains.com/docs/intellij/psi-performance.html (CachedValue), https://plugins.jetbrains.com/docs/intellij/messaging-infrastructure.html. **Acceptance.** A test drives a change and asserts the snapshot generation is identical across `statusFor` calls until the next event; manually, gutter, squiggle, and stale list always show the same state.

### S4. Refresh before evaluate, and on frame activation (P1)

Two refresh points close the external-change hole:
1. Before fingerprinting a producer during a snapshot recompute, refresh its inputs and outputs from disk: `VfsUtil.markDirtyAndRefresh(false, false, false, *files)` on the background thread (synchronous refresh is permitted off the EDT).
2. Register an `ApplicationActivationListener` (application-level listener topic in `plugin.xml`) that, on frame activation, asynchronously refreshes the manuscript root, `results/`, `figures/`, and every declared producer input directory, then triggers an S3 recompute. This is exactly the "come back from the cluster, the IDE notices" workflow.

**Where.** `engine/StalenessDetector.kt`, new `startup/AcadusActivationListener.kt`, registration `<applicationListeners>` in `plugin.xml`. **Links.** https://plugins.jetbrains.com/docs/intellij/virtual-file-system.html (refresh semantics), https://plugins.jetbrains.com/docs/intellij/plugin-listeners.html. **Acceptance.** Run `python scripts/train.py` in an external terminal, alt-tab back to the IDE: the affected artifacts change state within a couple of seconds without touching any file in the editor.

### S5. Normalize and bound the value-binding match (P1)

Trim both sides of the `renderedText` versus formatted-value comparison (in `StalenessDetector`, `ClaimGroundingService`, and the binding parser's capture). Replace the `DOT_MATCHES_ALL` inner capture in `VALUE_BINDING_PATTERN` (both copies; deduplicate them into one constant in `engine/`) with a bounded pattern that refuses to cross into another open anchor: `((?:(?!<!--\s*acadus:value)[\s\S])*?)`. Add `BindingParserTest` cases: whitespace inside anchors, two adjacent bindings on one line, an anchor pair spanning a soft line wrap.

### S6. OUTPUT_DRIFTED and propagate-without-execute (P1)

**What.** New `StaleReason.OUTPUT_DRIFTED`: `inputsHash` matches the record but the current output hash differs from the recorded `outputsHash`, meaning the producer was re-run outside the IDE or is nondeterministic. Surface it with its own message ("Output changed outside Acadus; manuscript may show an outdated value"). Pair it with a new capability the real research workflow needs anyway: **"Acadus: Propagate from current outputs"**, which is `PropagationService.regenerateProducer` minus step 2 (no script execution): re-read values via selectors, update manuscript bindings, propose rewrites, rewrite the LaTeX values file, record the fingerprint against the current outputs and commit. This is the correct action when results were produced on a cluster or in CI and copied into the project; re-running training locally is exactly what you do not want.

**Where.** `model/ProvenanceModel.kt` (enum; kotlinx-serialization tolerates the addition), `engine/StalenessDetector.kt` (check ordered after INPUT_CHANGED), `engine/PropagationService.kt` (`propagateOnly(producerId, indicator)` sharing the artifact loop via a private helper), new `actions/PropagateFromOutputsAction.kt` registered in the Acadus group and offered contextually on OUTPUT_DRIFTED rows and gutter menus.

**Acceptance.** Overwrite `results/metrics.json` by hand (simulating a cluster copy): the artifact shows OUTPUT_DRIFTED; Propagate from current outputs updates the bound number and clears the state without running the script.

### S7. Freshness explainability (P1)

**What.** An "Explain freshness" action on tool window rows and the gutter menu, opening a small dialog: recorded versus current `inputsHash`, a per-input table (path, recorded content hash, current content hash, changed yes/no), the env signature components, and recorded versus current output hash. `FingerprintService` already computes per-file hashes; retain the last `(path, hash)` list per producer on the S3 snapshot to render the table without recomputation. This turns "the plugin flip-flops" into "config file X changed", which is the difference between mistrust and diagnosis, and it will shorten every future staleness bug report to a screenshot.

**Where.** New `ui/ExplainFreshnessDialog.kt`, action wiring in the tool window and U4 menu; snapshot extension in `engine/StalenessDetector.kt`.

**Acceptance.** After editing one of three inputs, the dialog highlights exactly that row as changed.

---

## Part T: LaTeX PDF auto-compile on value staleness (P1)

**What.** When propagated values have changed since the PDF was last compiled, the plugin either notifies with a one-click compile or compiles automatically, per a three-state setting `latexPdfSync = OFF | NOTIFY | AUTO` (default NOTIFY; auto-compiling a possibly minutes-long LaTeX build without consent would be hostile, so NOTIFY is the honest default and the notification itself offers a permanent upgrade to AUTO).

### T1. Compile-state tracking

Persist `.acadus/latex-state.json`: `{ "compileInputsHash": "sha256:...", "compiledAtIso": "...", "pdfPath": "paper/main.pdf" }`, written only after a successful compile. `compileInputsHash` is a digest over the generated values file plus the root document and its sibling `.tex` files (reuse `FingerprintService.contentHash`). Honest limitation to record in a comment: this approximates the true include closure; the `.fls`-based closure (LaTeX feature list D4/E2) is the eventual fix, and the approximation errs toward over-notifying, which is the safe direction. The file is excluded from staleness triggering by S2 and added to the scaffold `.gitignore` (W).

### T2. Detection and behavior

Triggers: (a) immediately after `PropagationService` rewrites the values file, (b) a debounced VFS change to any hashed compile input, (c) project open. On trigger, compare the current digest with the recorded one; if different and a PDF exists (or has never been produced), act per setting:
- NOTIFY: a sticky balloon "Manuscript PDF is out of date with propagated values" with actions **Compile now** (backgrounded compile), **Always compile automatically** (flips the setting to AUTO and compiles), and **Dismiss**. Do not re-notify for the same digest.
- AUTO: enqueue a compile with a 2-second debounce, cancel-and-restart on new changes, and a single-flight guard (one compile at a time; use the platform's `BackgroundTaskQueue` or an `AtomicBoolean` gate) so a save storm cannot stack builds.
- After success: write T1 state, refresh the PDF in the VFS so an open preview updates, and post a brief success notification with an "Open PDF" action. After failure: an error notification carrying the first error from `LaTeXLogParser`, linking the log.

### T3. Placement and wiring

New `engine/latex/LaTeXPdfSyncService.kt` (project service, registered in `plugin.xml`), consuming the existing `LaTeXCompilationService` and `LaTeXLogParser`; hooks in `engine/PropagationService.kt` (replacing the current bare `compileAfterPropagate` block, whose boolean setting migrates into the new enum: `compileAfterPropagate = true` maps to AUTO) and in `startup/AcadusVfsListener.kt` for trigger (b). Settings live project-level (W3). Notification group from U3.

**Acceptance.** In the LaTeX demo project with NOTIFY: propagate a changed value, the balloon appears, Compile now yields a PDF containing the new number; choose Always, propagate again, the PDF regenerates with no prompt; break the document, and the failure notification names the LaTeX error.

---

## Part W: Project scaffolding, research projects from day one (P1)

Design rule for the whole part: one idempotent scaffolder, two entry points. The generator (W1) and the convert action (W2) call the same `engine/ProjectScaffolder.kt`, which creates only what is missing, never overwrites, and reports what it skipped.

### W0. The scaffold

```
<project>/
├── .acadus/
│   ├── manifest.yaml          # skeleton with commented examples of figure, value, values, args, globs
│   └── acadus.conf            # non-secret config template (R2), api-key deliberately absent
├── data/                      # inputs (kept, .gitkeep)
├── scripts/
│   └── example_producer.py    # optional: minimal producer using acadus-provenance
├── results/                   # produced values (gitignored by default, toggleable)
├── figures/                   # produced figures
├── paper/
│   └── manuscript.md          # or main.tex + acadus.sty when LaTeX is selected
└── .gitignore                 # + .acadus/runs/, .acadus/graph.json, .acadus/latex-state.json
```

Options exposed by both entry points: manuscript format (Markdown or LaTeX), create example producer (default on for new projects, off for conversions), initialize git if absent, append `acadus-provenance` to `requirements.txt` (created if missing), and whether `results/` and `figures/` are gitignored (default: runs and caches always ignored; produced artifacts committed, since committed artifacts are what makes the provenance commit hash meaningful; state this rationale in the dialog's help text).

### W1. New Project wizard entry: "Acadus Research Project"

**What.** An entry in PyCharm's New Project list that creates the scaffold with a Python interpreter configured.

**How.** PyCharm populates its New Project list from `DirectoryProjectGenerator` implementations. Implement `com.intellij.platform.DirectoryProjectGeneratorBase<AcadusNewProjectSettings>` with a settings peer (Kotlin UI DSL panel exposing the W0 options), register:

```xml
<extensions defaultExtensionNs="com.intellij">
  <directoryProjectGenerator implementation="com.jetbrains.acadus.newproject.AcadusProjectGenerator"/>
</extensions>
```

`generateProject(project, baseDir, settings, module)` runs the scaffolder and then `ProvenanceGraphService.rebuild()`. To inherit PyCharm's interpreter selection panel, extend the Python plugin's project generator base class instead of the platform one; that base class's package has moved across PyCharm releases, so verify the current class name against the `PythonCore` sources for your `platformVersion` (search the intellij-community `python` module for `DirectoryProjectGenerator` subclasses). **Timebox this integration**: if the wizard API fights you for more than a day, ship W2 only; the convert action on an empty directory is functionally identical and version-proof, and W1 becomes cosmetic.

**Links.** Extension point list (search `directoryProjectGenerator`): https://plugins.jetbrains.com/docs/intellij/extension-point-list.html. PyCharm specifics: https://plugins.jetbrains.com/docs/intellij/pycharm.html.

**Acceptance.** New Project > Acadus Research Project with LaTeX selected produces a project that compiles `paper/main.tex` out of the box and shows the example producer in the tool window.

### W2. Convert an existing codebase: "Acadus: Initialize research project"

**What.** The action for your stated case: an existing repository becomes the paper's source folder later. Available in Tools > Acadus and on the project root in the Project View. Opens a dialog (Kotlin UI DSL): manuscript root (directory picker over existing dirs, with "create paper/" as the default offer), format, the W0 toggles, and a read-only preview list of what will be created versus skipped (computed by a dry-run of the scaffolder). On OK: scaffold, write project-level settings (W3), rebuild, and post a summary notification ("Created 6 items, skipped 2 existing"). Never touches existing files; if `manifest.yaml` exists, it is left untouched and the dialog says so.

**Where.** New `actions/InitializeAcadusProjectAction.kt`, `ui/InitializeProjectDialog.kt`, `engine/ProjectScaffolder.kt`; group registration as in A2.

**Acceptance.** Running it twice on the same project is a no-op the second time and says so; running it on a repository that already has `analysis/` as the code folder and choosing `writing/` as manuscript root sets `manuscriptRoot` accordingly and D10's restriction honors it.

### W3. Prerequisite: project-level settings (P1, blocks T and W2)

**What.** `AcadusSettings` is application-level (`Service.Level.APP`), so `manuscriptRoot`, `latexRootDocument`, `generatedValuesPath`, and the T setting would be shared across every open project, which is wrong the moment you have two research projects. Split the state: application-level keeps machine preferences (AI backend selection, ARS paths, execution timeout default); a new `AcadusProjectSettings` (`@State(name = "AcadusProjectSettings", storages = [Storage("acadus.xml")])`, `Service.Level.PROJECT`, stored under `.idea/`) holds `manuscriptRoot`, `latexRootDocument`, `generatedValuesPath`, `latexPdfSync`, and future per-project toggles. Migration: on first project access, seed from the app-level values so existing users lose nothing. Update every read site (`ManuscriptBindingParser`, LaTeX services, T, the configurable, which becomes a two-section page or a separate project configurable under the existing one).

**Links.** https://plugins.jetbrains.com/docs/intellij/persisting-state-of-components.html.

**Acceptance.** Two open projects with different manuscript roots scan the correct directories independently.

### W4 (P2). Detection banner for unconverted projects

On project open, if the project contains `.py` files and `.md`/`.tex` files but no `.acadus/`, post a non-sticky notification "This looks like a research project. Set up Acadus?" with actions Initialize (opens W2's dialog) and "Don't ask for this project" (flag in W3's state). One notification per project lifetime unless re-enabled. Deliberately a notification, not an editor banner, to stay unobtrusive.

---

## Part Q: Quality of life (P2, after the first dogfooded paper)

- **Q1. Value hover preview in prose.** A `documentationProvider` or inlay hint showing the source path, selector, and raw (unformatted) value when hovering a bound number. Inlay hints: https://plugins.jetbrains.com/docs/intellij/inlay-hints.html.
- **Q2. "Show unbound artifacts" panel section.** Artifacts declared in the manifest with zero manuscript bindings, and anchors referencing unknown ids, listed with navigation, so drift between manifest and manuscript is visible in one place (the parser already produces the problems; only surfacing is missing).
- **Q3. Regenerate on save (opt-in).** A settings toggle to auto-run regeneration when staleness is detected, gated to producers whose last run took under N seconds (duration is in the D5 run records). Default off; deterministic long-running training scripts must never auto-run.
- **Q4. Windows path audit.** `AcadusVfsListener` and the relative-path helpers do string-prefix work with `/`; before any external user touches this, normalize via `FileUtil.toSystemIndependentName`. Not a dogfooding blocker on macOS.
- **Q5. `emit_manifest` static AST scan.** The Python helper's docstring promises static scanning of `acadus.figure`/`acadus.value` calls, but `runner.py` only merges run records; either implement the `ast` walk (the file already imports `ast`) or fix the docstring. For dogfooding, the run-record path plus A1/A2 make this redundant, so fixing the docstring is acceptable.
- **Q6. `pyproject.toml` build backend.** `build-backend = "setuptools.backends._legacy:_Backend"` is a private path and will break on modern pip; change to `setuptools.build_meta` before anyone `pip install ./python`. Two-line fix, do it in the same commit as any Python helper change.
- **Q7. Settings verification pass.** Confirm `AcadusConfigurable` renders and persists every `State` field D4/D9 touch (I did not audit the configurable line by line); add a `PasswordSafe`-backed API key field if absent, per spec section 12.

---

## Suggested build order

1. **Sprint 1 (make what exists true, and trustworthy):** D1, D2, D3, D5, D6, U1, U3, plus the staleness determinism core S1, S2, S3, S5. After this, every advertised interaction actually works, failures are visible, and staleness never flip-flops on an unchanged project. This is the minimum bar before opening your real paper project with it.
2. **Sprint 2 (working AI plus your authoring ask):** R1, R2, R3 (which absorb D9), then A0, A1, A2, D10, D4. At this point the rewrite pipeline runs a real model by default with one environment variable set, and you can onboard a real project without hand-writing YAML.
3. **Sprint 3 (pipeline realism, external runs, LaTeX sync):** P1, P2, P3, S4, S6, S7, T1 to T3 with prerequisite W3, then W2, U2, U4, A3. This is the release you dogfood the upcoming project on: cascading DAG regeneration, cluster-produced results handled through OUTPUT_DRIFTED and propagate-without-execute, and the PDF kept honest via the compile notification.
4. **Sprint 4 (scaffolding and completion):** W1 (timeboxed), W4, P4, A4, U5, P5, P6, D7, D8.
5. **Sprint 5 (polish while dogfooding):** remaining Q items as friction reveals priorities; A5 and A6 whenever a slow afternoon appears.

Two honest caveats. First, the LaTeX layer already in the tree (parsers, propagator, compilation service, TeXiFy optional descriptor) is ahead of the Markdown layer in some respects but was not exercised by this audit beyond structure and the rewrite protector's use in `AiRewriteService`; if the upcoming project is LaTeX-first, budget a verification pass of the LaTeX golden path (the `LaTeXAcceptanceTest` exists, which is a good sign) before relying on it. Second, several platform integration points flagged above (JSON schema EP namespace, AI Assistant API) move between platform versions; the instruction "verify against your `platformVersion` at implementation time" in A5 and D9 is load-bearing, not boilerplate.

## Acceptance definition for the dogfooding release

The release is done when, on a fresh clone of your real project: (1) every producer is registered through A1/A2 without opening `manifest.yaml` in an editor, (2) editing any script, config, or globbed data file marks exactly the affected artifacts stale within a second, and an unchanged project never changes state, (3) Regenerate All runs the affected DAG slice in order, updates every bound number and figure, and proposes rewrites that actually apply on approval, (4) a failing script produces an error balloon and an inspectable stderr, (5) hand-editing any bound number is caught by the mismatch inspection with a working resync fix, (6) with only `OPENROUTER_API_KEY` exported and no IDE settings touched, every propagated value change yields a model-written rewrite, and removing the key degrades loudly to substitution, (7) results produced outside the IDE surface as OUTPUT_DRIFTED and Propagate from current outputs syncs the manuscript without re-running the script, (8) in a LaTeX project, propagation raises the PDF-out-of-date notification and one click (or AUTO mode) yields a fresh PDF containing the new value, and (9) a project scaffolded by the generator or the convert action reaches all of the above without hand-creating a single file. That is the full loop of the product thesis, exercised by one real paper.

---

## Implementation progress

| Item | Status | Notes |
|------|--------|-------|
| **Sprint** | **Item** | **Status** | **Notes** |
|---|---|---|---|
| **1** | **D1** — Rewrite approval (offset-based) | ✅ Done | `ProposedRewrite` carries `sentenceStartOffset/EndOffset`; `RewriteApprovalFlow` applies rewrites at stored offsets. |
| 1 | **D2** — Wire `RegenerateIntention.invoke()` | ✅ Done | Delegates to shared `RewriteApprovalFlow` via background task. |
| 1 | **D3** — `RegenerateElementAction` shows rewrites | ✅ Done | Uses shared `RewriteApprovalFlow` after propagation. |
| 1 | **D5** — JSON run records in ExecutionService | ✅ Done | `RunRecord` extended with `durationMs`, `stdoutFile`, `stderrFile`; JSON written to `.acadus/runs/`. |
| 1 | **D6** — Typed tree nodes for navigation | ✅ Done | Sealed `AcadusNode` class; double-click navigates to correct file/offset for all node types. |
| 1 | **U1** — Toolbar with Regenerate All button | ✅ Done | `ActionManager` toolbar with Regenerate All + Reindex added to tool window. |
| 1 | **U3** — Notifications for failures and summaries | ✅ Done | `notificationGroup id="Acadus"` in plugin.xml; `AcadusNotifications.kt` covers run failure/success/skip. |
| 1 | **S1** — Deterministic env signature | ✅ Done | `cachedEnvSignature` computed once per `rebuild()` in `ProvenanceGraphService`; no subprocesses (interpreter path + engine name). |
| 1 | **S2** — Fix VFS listener path filter | ✅ Done | Only `graph.json`, `latex-state.json`, `runs/` filtered; `manifest.yaml` and `acadus.conf` pass through. |
| 1 | **S3** — Central staleness snapshot | ✅ Done | `StalenessDetector` volatile snapshot refreshed by `recomputeAll()`; `statusFor` always computes fresh for correctness. |
| 1 | **S5** — Normalize value comparison | ✅ Done | `VALUE_BINDING_PATTERN` uses bounded lookahead; comparison trims whitespace both sides. |
| **2** | **R1** — Generic OpenAI-compatible HTTP backend | ✅ Done | `adapters/ai/` package: `RewriteBackend`, `OpenAiHttpBackend` (java.net.http.HttpClient + kotlinx-serialization, output validation), `SubstitutionBackend`. Base URL / model / key all configurable. |
| 2 | **R2** — Layered HOCON configuration | ✅ Done | Typesafe Config dep; `settings/AcadusConfig.kt` project service; three-layer merge (reference.conf → ~/.acadus/acadus.conf → .acadus/acadus.conf); api-key blocked from project file. |
| 2 | **R3** — Prompt hardening + anchor masking | ✅ Done | `rewrite_system.txt` adds sentinel-preservation rule; `engine/AnchorProtector.kt` masks anchors before AI call, restores after. |
| 2 | **D9** — Hide dead JetBrains AI setting | ✅ Done | `JETBRAINS_AI` hidden from settings UI; settings now shows HTTP checkbox + base URL + model + PasswordSafe key + Test Connection button. |
| 2 | **A0** — ManifestWriteService | ✅ Done | `engine/ManifestWriteService.kt`: atomic SnakeYAML merging writes, id-collision suffix, unknown-key preservation, triggers rebuild. |
| 2 | **A1** — "Declare artifact" intention on Python code | ✅ Done | `intention/DeclareArtifactIntention.kt` + `ui/DeclareArtifactDialog.kt`; `PythonArtifactHeuristics.kt`; writes via ManifestWriteService; copies anchor to clipboard. |
| 2 | **A2** — "Register script as producer" Project View action | ✅ Done | `actions/RegisterProducerAction.kt` + `ui/RegisterProducerDialog.kt`; BGT update check; static PSI scan via `PythonArtifactHeuristics.kt`. |
| 2 | **D10** — Manuscript root setting honoured | ✅ Done | `ManuscriptBindingParser.parseAll` iterates only under `manuscriptRoot`; falls back to project root when blank/missing. |
| 2 | **D4** — ExecutionService respects interpreter field and timeout | ✅ Done | `runScript(producer, indicator)` uses `producer.interpreter` when not "project"; honours `executionTimeoutSeconds`. |
| **3** | **P1** — Cascading DAG regeneration | ✅ Done | `producerDag()` + `topologicalOrder()` in `ProvenanceGraphService`; `regenerateAllStale` expands downstream, Kahn topo-sort, skips unchanged producers. |
| 3 | **P2** — Producer args, env, cwd | ✅ Done | `args`, `env`, `cwd` added to `Producer`; parsed in `ArtifactManifestParser`; fed into `GeneralCommandLine`; args and env included in `inputsHash`. |
| 3 | **P3** — Glob and directory inputs | ✅ Done | Glob detection in `FingerprintService.inputsHash`; `PathMatcher` against VFS walk; `dependentsOf` checks glob patterns. |
| 3 | **S4** — VFS refresh + frame activation listener | ✅ Done | `startup/AcadusActivationListener.kt` refreshes VFS dirs + triggers `recomputeAll()` on IDE focus. |
| 3 | **S6** — OUTPUT_DRIFTED + propagate-without-execute | ✅ Done | `StaleReason.OUTPUT_DRIFTED`; `PropagationService.propagateOnly()`; `actions/PropagateFromOutputsAction.kt`. |
| 3 | **S7** — Freshness explainability dialog | ✅ Done | `ui/ExplainFreshnessDialog.kt` shows inputs hash comparison and per-input current hash; wired to gutter menu. |
| 3 | **W3** — Project-level settings | ✅ Done | `AcadusProjectSettings` (`Service.Level.PROJECT`, `.idea/acadus.xml`); holds `manuscriptRoot`, `latexPdfSync`, etc.; seeded from app settings on first access. |
| 3 | **T1** — LaTeX compile-state tracking | ✅ Done | `LaTeXPdfSyncService` persists `.acadus/latex-state.json` with `compileInputsHash` after successful compile. |
| 3 | **T2** — PDF-out-of-date detection and behaviour | ✅ Done | Trigger on propagation + VFS `.tex`/`.sty` changes; NOTIFY/AUTO modes; sticky balloon with Compile now + Always AUTO actions. |
| 3 | **T3** — LaTeXPdfSyncService wiring | ✅ Done | `engine/latex/LaTeXPdfSyncService.kt`; `PropagationService` calls `onValuesWritten()`; `AcadusVfsListener` calls `onInputChanged()`. |
| 3 | **W2** — "Initialize research project" convert action | ✅ Done | `engine/ProjectScaffolder.kt` (idempotent); `actions/InitializeAcadusProjectAction.kt` in Tools menu; `ui/InitializeProjectDialog.kt` with dry-run preview. |
| 3 | **U2** — Runs tab with history | ✅ Done | `RunsPanel` reads `.acadus/runs/*.json`, sorted by timestamp desc, up to 200 records; double-click opens stderr/stdout. |
| 3 | **U4** — Gutter marker click menu | ✅ Done | `GutterIconNavigationHandler` in `ProvenanceLineMarkerProvider`; popup with Regenerate + Go to Script + Explain Freshness. |
| 3 | **A3** — Markdown "Bind as value/figure" actions | ✅ Done | `actions/BindValueAction.kt` + `BindFigureAction.kt`; artifact chooser popup; registered in EditorPopupMenu for Markdown files. |
| **4** | **W1** — New Project wizard entry | ✅ Done | `AcadusProjectGenerator` extends `DirectoryProjectGeneratorBase`; registered via `directoryProjectGenerator` EP; calls `ProjectScaffolder`. |
| 4 | **W4** — Detection banner for unconverted projects | ✅ Done | `AcadusStartupActivity` checks for `.py`+`.md`/`.tex` without `.acadus/`; non-sticky INFORMATION balloon with Initialize and Don't Ask buttons. |
| 4 | **P4** — Multi-value declaration shorthand | ✅ Done | `kind: values` with `entries` map expanded at parse time in `ArtifactManifestParser.parseValuesShorthand()`; no engine changes needed. |
| 4 | **A4** — Completion for anchor ids and manifest paths | ✅ Done | `completion/AnchorCompletionContributor.kt` completes artifact ids in Markdown anchors; `completion/ManifestCompletionContributor.kt` completes `kind:`, `script:`, `path:`, `inputs:` in manifest YAML. |
| 4 | **U5** — Line markers on producing Python scripts | ✅ Done | `ui/ProducerLineMarkerProvider.kt` for Python; tooltip lists artifacts + staleness; click popup with Regenerate + Explain Freshness. |
| 4 | **P5** — CSV value selectors | ✅ Done | `engine/CsvSelector.kt`; `csv:col=X,row=Y` syntax; dispatched in `FingerprintService.extractValue()` by selector prefix. |
| 4 | **P6** — Dirty working tree in provenance | ✅ Done | `producedDirty: Boolean` in `Fingerprint`; set in `PropagationService`; `VcsProvenanceService.isDirty()` checks staged + unstaged; rendered in line marker tooltip. |
| 4 | **D7** — envSignature interpreter version | ✅ Done | `python --version` probed once per unique interpreter path, cached in `interpreterVersionCache`; folded into `cachedEnvSignature`. |
| 4 | **D8** — ReadAction wrapping for VFS/PSI reads | ✅ Done | `ProvenanceGraphService.rebuild()` wraps manifest + binding parse in `ReadAction.compute`; `FingerprintService.contentHash()` and content reads wrapped. |
| **5** | **Q1** — Value hover preview (inlay hint) | ✅ Done | `ValueBindingInlayHintsProvider` shows `← artifactId: path = value` inline after anchor open tag. |
| 5 | **Q2** — "Show unbound artifacts" panel section | ✅ Done | New "Unbound" tab in tool window; lists zero-binding artifacts and unknown anchor ids. |
| 5 | **Q3** — Regenerate on save (opt-in) | ✅ Done | `AutoRegenOnSaveListener`; toggle + max-seconds threshold in Settings > Execution; uses run-record `durationMs`. |
| 5 | **Q4** — Windows path normalization | ✅ Done | `FileUtil.toSystemIndependentName` applied in `AcadusVfsListener` and `ManuscriptBindingParser.relativePath`. |
| 5 | **Q5** — Fix `emit_manifest` docstring | ✅ Done | `runner.py` docstring corrected: merges run records, does not do static AST scan. |
| 5 | **Q6** — Fix `pyproject.toml` build backend | ✅ Done | `setuptools.build_meta` (was `setuptools.backends._legacy:_Backend`). |
| 5 | **Q7** — Settings verification pass | ✅ Done | Removed orphaned `compileAfterPropagate` from configurable; `autoRegenOnSave`/`autoRegenMaxSeconds` added and wired. |
| 5 | **A5** — Manifest JSON Schema | ✅ Done | `schemas/acadus-manifest.schema.json` (Draft-07, full field coverage); `AcadusManifestSchemaProviderFactory` registered under `JavaScript.JsonSchema` EP (verified on 2024.2). |
| 5 | **A6** — Live templates | ✅ Done | `liveTemplates/Acadus.xml`: `acv` (value anchor pair) and `acf` (figure anchor + image line) for Markdown. |

---

# Wave 3: LaTeX PDF Preview, SyncTeX, Writerside Docs, Onboarding, Reinspection Fixes

## Progress Tracking Table

| Sprint | Item | Status | Notes |
|--------|------|--------|-------|
| A | **N1** — PropagationService producer-aware execution | ✅ Done | `runScript(producer, indicator)` instead of `runScript(producer.script, indicator)` |
| A | **N3** — Compile-inputs hash uses include closure | ✅ Done | `resolveIncludedFiles(root)` + `ReadAction.compute` wrapping |
| A | **N4** — "Open PDF" opens binary in text editor | ✅ Done | `openFile(vf, true)` instead of `openTextEditor(...)` |
| A | **N8** — RegenerateIntention has no language filter | ✅ Done | Added `<language>Markdown</language>` to `plugin.xml` |
| A | **V0** — SyncTeX-enabled compilation and SyncTeXService | ✅ Done | `SyncTeXService.kt` with LRU cache; `-synctex=1 -file-line-error` in all engine command lines |
| A | **V1** — Per-file root-document resolution | ✅ Done | `resolveRootFor(file)` in `LaTeXProjectService`; `\subfile`/`\import` in `collectIncludes`; `ReadAction` wrapping |
| A | **V2** — Split editor for .tex files | ✅ Done | `LaTeXPreviewFileEditorProvider` + `AcadusLaTeXEditorWithPreview` (TextEditorWithPreview) |
| A | **V3** — PDF rendering panel | ✅ Done | `PdfPreviewPanel` (PDFBox 3.0.3, background render, LRU cache 12 pages, stale banner) |
| A | **V4** — Forward sync (editor → PDF) | ✅ Done | Caret + scroll listeners, 200ms debounce, `SyncTeXService.forward()`, highlight band |
| A | **V5** — Inverse sync (PDF → source) | ✅ Done | Double-click → `SyncTeXService.inverse()` → `OpenFileDescriptor.navigate()` + 1s highlight |
| B | **N2** — Mid-loop staleness re-check races snapshot | ✅ Done | `detector.statusFor(it.id, fresh=true)` instead of reading snapshot |
| B | **N5** — statusFor recomputes on every call | ✅ Done | `fresh: Boolean = false` parameter; snapshot-first for daemon consumers |
| B | **N6** — OpenAiHttpBackend hardening | ✅ Done | 5xx retry; code-fence regex strip; `degrade()` replaceFirst; R3 paragraph context; OpenRouter headers |
| C | **ONB1** — Get Started checklist panel | ✅ Done | `GetStartedPanel.kt`; 6 steps; live checkmarks; dismiss; wired into tool window |
| C | **DOC1** — Writerside documentation | ✅ Done | 14 topic files covering all shipped features |
| C | **DOC2** — CI/CD docs workflow | ✅ Done | `.github/workflows/docs.yml` (build + test + deploy to GitHub Pages) |
| D | **N7** — AutoRegenOnSaveListener registration | N/A | Already correct: parameterless class, iterates open projects |
| D | **V6** — Standalone .pdf editor registration | Deferred (P2) | After V5 stabilizes |
| D | **ONB2** — Got It tooltips | Deferred (P1) | `GotItTooltip` at three moments |
| D | **ONB3** — IDE Features Trainer course | Deferred (P2, timeboxed) | Trainer API is unstable; timeboxed to 2 days |
| D | **DOC3** — In-IDE help wired to docs | Deferred (P1) | `WebHelpProvider` + help ids in dialogs |
| D | **DOC4** — Repository hygiene | Deferred (P1) | Delete template-cleanup workflows, update README |
| D | **N9** — Module-SDK resolution | Deferred (P2) | `PythonSdkUtil.findPythonSdk(module)` step |
| D | **N10** — ARS output contract | Deferred (P2) | `--json` protocol + kotlinx-serialization |

## Sprint D Progress (all done)

| Item | Status | Notes |
|------|--------|-------|
| **V6** — Standalone .pdf editor | ✅ Done | `AcadusPdfFileEditorProvider` + `AcadusPdfFileEditor`; skips when PDF Viewer marketplace plugin installed |
| **DOC3** — WebHelpProvider + help IDs | ✅ Done | `AcadusWebHelpProvider` maps 14 topic IDs; `getHelpId()` in 5 dialogs; `getHelpTopic()` in AcadusConfigurable |
| **DOC4** — Repository hygiene | ✅ Done | Deleted template-cleanup.yml, template-verify.yml, .github/readme/, .github/template-cleanup/; README updated with docs badge |
| **ONB2** — GotItTooltip at 3 moments | ✅ Done | Stale list first non-empty → tooltip on staleList; first failed run → tooltip on runs table; LaTeX preview first open → tooltip on scrollPane |
| **ONB3** — Features Trainer skeleton | ✅ Done | `acadus-ift.xml` optional descriptor + `AcadusLearningCourse.kt` skeleton (EP commented out pending training dep) |
| **N7** — AutoRegenOnSaveListener | ✅ N/A | Already correct (parameterless, iterates open projects) |
| **N9** — Module-SDK resolution | ✅ Done | `PythonSdkUtil.findPythonSdk(module)` step inserted between producer-interpreter and project-SDK in `resolveInterpreter` |
| **N10** — ARS --json protocol | ✅ Done | Versioned `ArsJsonReport` DTO; try `--json` first, fall back to grep; `UnresolvedCitation(key, reason)` in `CitationReport`; `CheckCitationsAction` renders structured details |
