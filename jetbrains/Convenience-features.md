# Acadus Wave 3 Specification: LaTeX PDF Preview with SyncTeX, Writerside Documentation, Onboarding, and Reinspection Findings

Audience and conventions are the same as the previous document: junior-dev-ready, with exact placement, platform APIs, links, and acceptance criteria. Repository state as reinspected on July 2: waves 1 and 2 have landed nearly completely (A, S, W, most of R, T, P1 to P6, U1, U2, D1 to D8 verified in source). This wave adds three requested capabilities and the defects found while reinspecting the new code.

Parts in this document:
- **Part V (P0/P1)**: a native split-editor PDF preview for `.tex` files with SyncTeX-based forward sync (editor scroll/caret follows into the PDF) and inverse sync (click in the PDF jumps to the source line, across files). This is the Markdown-preview experience, ported to multi-file LaTeX projects.
- **Part DOC (P1)**: a Writerside documentation site in the repository, built and deployed by CI, with in-IDE help buttons wired to it.
- **Part ONB (P1)**: a new-user onboarding flow: a Get Started checklist in the tool window, Got It tooltips, and a timeboxed IDE Features Trainer course.
- **Part N (P0 to P2)**: defects and leftovers found in this reinspection of the wave-2 code.

General references:
- IntelliJ Platform SDK docs: https://plugins.jetbrains.com/docs/intellij/
- Extension point list (search any EP named below): https://plugins.jetbrains.com/docs/intellij/extension-point-list.html
- Threading rules: https://plugins.jetbrains.com/docs/intellij/threading-model.html
- Markdown plugin sources (the canonical split-editor reference): https://github.com/JetBrains/intellij-community/tree/master/plugins/markdown

---

## Part V: Native LaTeX PDF preview with SyncTeX (P0/P1)

### Design overview

The feature is four layers, each independently testable:
1. **V0**: compile with SyncTeX enabled and wrap the `synctex` CLI in a service. SyncTeX is the backbone for both sync directions and handles multi-file projects natively, which resolves the thesis-with-chapter-files concern by construction.
2. **V1**: per-file root-document resolution, so opening `chapters/ch3.tex` knows its PDF is `main.pdf`.
3. **V2/V3**: a `TextEditorWithPreview`-based split editor for `.tex` files with a PDFBox-rendered preview panel (editor only, split, preview only, exactly the Markdown layout control).
4. **V4/V5**: forward sync (caret/scroll to PDF position with a highlight band) and inverse sync (double-click in the PDF to the producing source line, opening the file if needed).

### V0. SyncTeX-enabled compilation and the SyncTeXService (P0, prerequisite)

**Compile flags.** `LaTeXCompilationService.buildCommandLine` currently passes no SyncTeX flag, so no `.synctex.gz` is produced and nothing in this part can work. Add `-synctex=1` to all four engine invocations (latexmk forwards it to the underlying engine; the direct engines accept it natively). While in there, add `-file-line-error` to the three direct engines; it makes `LaTeXLogParser`'s job easier and costs nothing. The compile output directory gains `<root>.synctex.gz` next to the PDF.

**The CLI.** The `synctex` binary ships with TeX Live and MiKTeX (same distribution that provides `latexmk`), maintained at https://github.com/jlaurens/synctex. Two subcommands matter:
- Forward: `synctex view -i "LINE:COLUMN:TEXFILE" -o "PDFFILE"` prints one or more records containing `Page:`, `x:`, `y:`, `h:`, `v:`, `W:`, `H:` lines. Take the first record.
- Inverse: `synctex edit -o "PAGE:X:Y:PDFFILE"` prints `Input:`, `Line:`, `Column:` lines.

**New service.** `engine/latex/SyncTeXService.kt`, project service:

```kotlin
data class PdfLocation(val page: Int, val x: Double, val y: Double, val height: Double)
data class SourceLocation(val filePath: String, val line: Int, val column: Int)

@Service(Service.Level.PROJECT)
class SyncTeXService(private val project: Project) {
    fun isAvailable(): Boolean            // cached probe: run `synctex help`, exit code != 127
    fun forward(texFile: VirtualFile, line: Int, pdf: File): PdfLocation?
    fun inverse(page: Int, xPt: Double, yPt: Double, pdf: File): SourceLocation?
}
```

Implementation notes, all learned the hard way by every SyncTeX consumer (TeXstudio, Okular, VS Code LaTeX Workshop) and worth encoding as comments:
- Run the CLI with `GeneralCommandLine` in the PDF's directory; pass the PDF by filename, the tex file by the same path form TeX saw at compile time. Since compilation runs in the root document's directory, pass the tex path relative to that directory; if `synctex view` returns nothing, retry once with the absolute path. Never call from the EDT.
- Parse with two pure functions `parseViewOutput(String): PdfLocation?` and `parseEditOutput(String): SourceLocation?` so they are unit-testable against canned CLI output fixtures without a TeX installation (put two real captured outputs in `src/test/resources/synctex/`).
- Coordinates are PDF points (72 per inch) with the origin at the top-left of the page in synctex's output. Do not trust that statement blindly: write one calibration acceptance test against a known one-page document (a rule at a known position) and adjust the y-axis handling if it lands mirrored. This is the single most common SyncTeX integration bug.
- `Input:` paths come back absolute or compile-dir-relative depending on the engine; normalize both against the compile directory, then resolve to a `VirtualFile` via `LocalFileSystem`.
- Cache `(texPath, line, pdfLastModified) -> PdfLocation` in an LRU (say 512 entries); the pdf mtime in the key gives free invalidation on recompile.
- When `isAvailable()` is false, every sync feature degrades to hidden buttons plus a one-line hint in the preview toolbar ("SyncTeX not found on PATH; install it with your TeX distribution"), never an error dialog.

**Acceptance.** After a compile, `main.synctex.gz` exists; `parseViewOutput`/`parseEditOutput` unit tests pass; the calibration test maps a known source line to within one text-line height of its rendered position.

### V1. Per-file root-document resolution (P0, prerequisite)

**What is missing.** `LaTeXProjectService.findRootDocument()` finds one global root (first magic comment in the project, else first `\documentclass`). The preview needs the answer per file: which root does `chapters/ch3.tex` belong to, and therefore which PDF should its preview show.

**How.** Add `fun resolveRootFor(file: VirtualFile): VirtualFile?` to `LaTeXProjectService` with this precedence:
1. The file's own `% !TEX root = <path>` magic comment, resolved relative to the file (the regex already exists; apply it to this file only).
2. The project setting `latexRootDocument` when set.
3. Reverse include-closure: for every candidate root in the project (files containing `\documentclass`), compute `resolveIncludedFiles(root)` and return the root whose closure contains the file. Build the `path -> root` map once and cache it; invalidate on any `.tex` VFS change (hook the existing `hasTexChange` branch in `AcadusVfsListener`) and on graph rebuild.
4. The file itself if it contains `\documentclass`; otherwise null (preview shows the "no root document" empty state with a hint about the magic comment).

The closure walk in `collectIncludes` misses `\subfile{}` and `\import{dir}{file}`; extend the regex to cover `subfile` and treat `\import`/`\subimport` as a two-argument form. Keep the existing read patterns but wrap `contentsToByteArray` calls in `ReadAction.compute` (same D8 rule as everywhere else; the current implementation predates that fix).

**Acceptance.** Unit test with a fixture tree (main.tex including three chapters, one chapter carrying a magic comment pointing elsewhere): each file resolves to the correct root; the magic comment wins over the closure.

### V2. Split editor for .tex files (P0)

**What.** Opening any `.tex` file yields the Markdown-style editor: text left, PDF preview right, with the standard three-way layout toggle in the editor toolbar, layout persisted per user.

**How.** This is the exact architecture of the Markdown plugin (`MarkdownSplitEditorProvider` / `MarkdownEditorWithPreview` in intellij-community, linked above); mirror it:
- `ui/latex/LaTeXPreviewFileEditorProvider.kt` implementing `FileEditorProvider`: `accept` returns true for extension `tex` (case-insensitive), `getEditorTypeId() = "acadus-latex-preview"`, `getPolicy() = FileEditorPolicy.HIDE_DEFAULT_EDITOR`. In `createEditor`, build the text side via `TextEditorProvider.getInstance().createEditor(project, file) as TextEditor` and return `AcadusLaTeXEditorWithPreview(textEditor, AcadusPdfPreviewEditor(project, file), defaultLayout)`.
- `AcadusLaTeXEditorWithPreview` extends `TextEditorWithPreview`; the base class supplies the layout actions, state persistence, and toolbar plumbing for free. Default layout comes from a new `AcadusProjectSettings` field `latexPreviewDefaultLayout` (EDITOR_AND_PREVIEW default).
- `AcadusPdfPreviewEditor` implements `FileEditor` (and `Disposable`): holds the V3 panel, resolves the root and PDF via V1 on load and on VFS changes to the resolved PDF path, and exposes `scrollTo`/`clickAt` pass-throughs for V4/V5.
- Registration: `<fileEditorProvider implementation="com.jetbrains.acadus.ui.latex.LaTeXPreviewFileEditorProvider"/>` in the main `plugin.xml` (not the TeXiFy optional descriptor: the preview must work in plain PyCharm without TeXiFy).
- Compatibility note to verify at implementation time: TeXiFy integrates with external PDF viewers and does not register a `.tex` `FileEditorProvider`, and the marketplace PDF Viewer plugin registers for `.pdf` files, so no conflict is expected; confirm by running `runIde` with TeXiFy installed once.

**Acceptance.** Opening `main.tex` in the demo LaTeX project shows the split view; the layout toggle cycles the three modes; the chosen mode survives an IDE restart.

### V3. PDF rendering panel (P0)

**Backend decision, stated honestly.** Two viable backends: JCEF with PDF.js (what the marketplace PDF Viewer plugin does; gives a text layer, selection, and built-in search, at the price of a JavaScript bridge for click coordinates and scroll control) versus Apache PDFBox rendering pages to images in plain Swing (no web stack, click coordinates and programmatic scrolling are trivial, works even where JCEF is unavailable, no text selection). For the MVP choose **PDFBox**: both SyncTeX directions need exact coordinate control, which is a ten-line Swing computation with PDFBox and a bridge-debugging exercise with PDF.js, and a junior developer can carry the whole panel. Hide the choice behind a small `PdfView` interface so a JCEF backend can replace it later without touching V4/V5 (text selection and Ctrl+F inside the preview are the P2 items that would motivate that swap).

**Dependency.** `org.apache.pdfbox:pdfbox` 3.x (Apache-2.0) in `gradle/libs.versions.toml`. https://pdfbox.apache.org/

**Implementation.** `ui/latex/PdfPreviewPanel.kt`:
- A `JBScrollPane` over a custom `JComponent` that lays out pages vertically with gaps; page sizes come from `PDDocument` metadata; preferred size is the cumulative height at the current zoom.
- Rendering: `PDFRenderer.renderImageWithDPI(pageIndex, 72f * zoom * JBUIScale.sysScale(this))` so HiDPI screens get crisp output. Render only the visible pages plus one on each side, on a bounded background executor (`AppExecutorUtil.getAppScheduledExecutorService()` or a two-thread pool); paint a neutral placeholder until the image lands, then repaint. LRU-cache roughly 12 rendered images keyed `(page, zoomBucket)`; a 300-page thesis must never be fully resident.
- Zoom: fit-width default, plus/minus and percentage in the preview toolbar; zoom changes invalidate the cache bucket.
- `fun scrollTo(page: Int, yPt: Double, highlight: Boolean)`: converts to component coordinates, scrolls the viewport so the target sits at roughly one-third height, and when highlighting draws a translucent full-width band (about one line tall) that fades after roughly a second (Swing `Timer`), the Overleaf affordance.
- Click handling: convert mouse position to `(page, xPt, yPt)` by subtracting the page origin and dividing by the effective scale; expose as a listener for V5.
- `fun reload(preserveScroll: Boolean)`: called when the PDF file changes on disk (VFS listener on the resolved PDF path); reopen the document and restore `(page, fractional offset)`.
- States: no PDF yet (empty state with a "Compile to preview" button invoking a new public `LaTeXPdfSyncService.compileNow()`), compile failed (first `LaTeXLogParser` error plus an "Open log" link), loading, and loaded.
- Stale banner: a thin bar at the top of the preview, "PDF is out of date with propagated values", with a Compile link, shown when the T-part digest check says the state hash differs. Expose `fun isPdfCurrent(): Boolean` on `LaTeXPdfSyncService` (it already computes both hashes; this is a public read of the comparison) and add a `pdfStateChanged()` method to `AcadusEvents` so the banner updates after compiles and propagations.
- Dispose: close the `PDDocument`, cancel pending renders.

**Acceptance.** A 200-plus-page PDF scrolls smoothly with bounded memory; recompiling reloads in place preserving position; the stale banner appears after a value propagation and disappears after Compile.

### V4. Forward sync: editor to PDF (P1)

**What.** Two behaviors, both toggleable from the preview toolbar and both defaulting on: caret sync (moving the caret repositions the PDF to the corresponding output, with the highlight band) and scroll-follow (scrolling the source keeps the PDF tracking the line at the viewport's vertical midpoint). Plus an explicit "Locate in PDF" action in the editor context menu (Acadus group) and as a toolbar button for on-demand jumps.

**How.** In `AcadusLaTeXEditorWithPreview`:
- Attach a `CaretListener` (`editor.caretModel.addCaretListener`) and a `VisibleAreaListener` (`editor.scrollingModel.addVisibleAreaListener`), both funneling into a single 200 ms `Alarm(POOLED_THREAD)` debounce. Caret events win over scroll events inside one debounce window.
- On fire: skip when the layout is editor-only or a sync is already in flight (a `syncInProgress` flag set around programmatic preview scrolls prevents feedback loops); compute the line (caret line, or the line at the viewport midpoint via `editor.xyToLogicalPosition`); resolve the root and PDF via V1; call `SyncTeXService.forward(thisFile, line, pdf)`; on a hit, `invokeLater { panel.scrollTo(page, y, highlight = caretDriven) }`. Highlight only on caret-driven jumps; continuous scroll-follow without bands.
- Multi-file behavior falls out naturally: the edited chapter file's path goes to synctex, which maps it into the root's PDF. If the file's resolved root differs from the PDF the panel currently displays (possible in a project with two independent documents), swap the panel's document first.
- Misses (synctex returns nothing, common for lines inside preamble or comments): do nothing on scroll-follow; on explicit "Locate in PDF", show a transient status hint.

**Acceptance.** In the thesis fixture, placing the caret on a sentence in `chapters/ch2.tex` scrolls the PDF to that paragraph with a highlight band; scrolling through `ch3.tex` tracks the PDF continuously; toggles persist per project.

### V5. Inverse sync: PDF to source, across files (P1)

**What.** Double-click anywhere in the rendered PDF places the cursor on the producing source line, opening the file if it is not open, exactly the Overleaf behavior the request names. A right-click context menu on the preview offers "Go to Source" (same action) for discoverability.

**How.** The V3 click listener supplies `(page, xPt, yPt)`; call `SyncTeXService.inverse(page, xPt, yPt, pdf)` on a pooled thread; on a hit, resolve `Input:` to a `VirtualFile` (normalization rules from V0) and navigate on the EDT with `OpenFileDescriptor(project, vf, line - 1, maxOf(column - 1, 0)).navigate(true)`. Flash the target line for about a second with a temporary `MarkupModel` range highlighter so the eye lands correctly. On a miss (margins, figures without source mapping), show a transient hint, never a dialog. The cross-file requirement needs no extra work: synctex returns the chapter file, and `OpenFileDescriptor` opens it; the only Acadus-side work is the path normalization already specified in V0.

**Acceptance.** In the thesis fixture with only `main.tex` open, double-clicking a paragraph that lives in `chapters/ch3.tex` opens that file at the correct line with the flash; double-clicking a margin does nothing loud.

### V6 (P2). Standalone .pdf editor registration

Once the panel exists, registering a second `FileEditorProvider` for `.pdf` files (policy `PLACE_BEFORE_DEFAULT_EDITOR`) makes double-clicking any PDF in the project view open the same viewer, and fixes the "Open PDF" notification action for free (see N4). One class, twenty lines; do it after V5 stabilizes, and skip silently when the marketplace PDF Viewer plugin is installed (check `PluginManagerCore.isPluginInstalled`).

---

## Part DOC: Writerside documentation with CI/CD (P1)

### DOC1. The Writerside module in the repository

**Layout.** Writerside's conventional in-repo layout at the repository root:

```
Writerside/
├── writerside.cfg          # instance registry
├── acadus.tree             # instance "acadus": the TOC
├── v.list                  # variables (plugin version, docs base URL)
├── topics/                 # one .md file per topic (Markdown flavor; .topic XML only where needed)
└── images/
```

Author in Writerside's Markdown; the IDE plugin (JetBrains Writerside plugin, or the standalone Writerside EAP) previews and lints locally. Documentation: https://www.jetbrains.com/help/writerside/discover-writerside.

**Topic inventory** (each maps to shipped behavior; write these, in this order of value):
1. Overview (what Acadus is, the propagation loop diagram, honest scope statement: Python producers, Markdown or LaTeX manuscripts).
2. Installation and requirements (PyCharm version, TeX Live with latexmk and synctex for the LaTeX features).
3. Quickstart (the dogfooding walkthrough: initialize, register a producer, bind a value, break it, regenerate, approve).
4. Concepts: the provenance model (producers, artifacts, bindings, fingerprints) and a reference table of every `StaleReason` with its meaning and the recommended action (INPUT_CHANGED, OUTPUT_MISSING, NEVER_PRODUCED, VALUE_MISMATCH, OUTPUT_DRIFTED).
5. Declaring artifacts (intention, Register as Producer, manifest hand-editing with the schema).
6. Manifest reference (every field: script, interpreter, args, env, cwd, inputs including globs, artifact kinds including the values shorthand, selectors including `csv:`).
7. Binding the manuscript (anchor syntax for Markdown, live templates, completion).
8. LaTeX guide (`acadus.sty`, the generated values file, root-document resolution and the `% !TEX root` magic comment, PDF sync modes, the split preview and both SyncTeX directions).
9. AI configuration (HOCON layering with the precedence table, the api-key rules and resolution order, model selection, what Degraded outcomes mean).
10. Working with external runs (OUTPUT_DRIFTED and Propagate from Current Outputs, the cluster workflow).
11. Citations via ARS (modes, configuration, what the report means).
12. Settings reference (every field in both the application-level and project-level settings).
13. Troubleshooting (Explain Freshness, run records under `.acadus/runs/`, log locations).
14. FAQ and known limitations (include-closure approximation in the compile hash, single-sentence rewrite scope).

Keep the changelog canonical in `CHANGELOG.md` (the Gradle changelog plugin owns it) and link to the GitHub releases page from the docs rather than duplicating content.

### DOC2. CI/CD integration

**New workflow** `.github/workflows/docs.yml`, alongside the existing build workflow. Use JetBrains' official actions (https://github.com/JetBrains/writerside-github-action; deployment guide: https://www.jetbrains.com/help/writerside/deploy-docs-to-github-pages.html):

```yaml
name: Docs
on:
  push:
    branches: [ main ]
    paths: [ 'Writerside/**', '.github/workflows/docs.yml' ]
  pull_request:
    paths: [ 'Writerside/**' ]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

env:
  INSTANCE: Writerside/acadus
  DOCKER_VERSION: 243.22562        # pin; update deliberately

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - name: Build docs
        uses: JetBrains/writerside-github-action@v4
        with:
          instance: ${{ env.INSTANCE }}
          docker-version: ${{ env.DOCKER_VERSION }}
      - name: Upload build artifact
        uses: actions/upload-artifact@v7
        with:
          name: docs
          path: |
            artifacts/webHelpACADUS2-all.zip
            artifacts/report.json
          retention-days: 7

  test:
    needs: build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v7
        with: { name: docs, path: artifacts }
      - name: Check docs quality
        uses: JetBrains/writerside-checker-action@v1
        with: { instance: ${{ env.INSTANCE }} }

  deploy:
    if: github.ref == 'refs/heads/main'
    needs: [ build, test ]
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/download-artifact@v7
        with: { name: docs, path: artifacts }
      - name: Unzip artifact
        run: unzip -O UTF-8 -qq artifacts/webHelpACADUS2-all.zip -d dir
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v4
        with: { path: dir }
      - id: deployment
        uses: actions/deploy-pages@v4
```

Two conventions to know so the artifact name does not surprise anyone: the ZIP is named `webHelp<INSTANCE_ID_UPPERCASED>2-all.zip` (instance id `acadus` gives `webHelpACADUS2-all.zip`), and GitHub Pages must be set to "GitHub Actions" as the source in the repository settings once, manually. PRs build and check but do not deploy; main deploys. Verify the pinned action versions and Docker builder tag against the Writerside documentation at implementation time, since these move.

### DOC3. In-IDE help wired to the published docs

**What.** The help button and F1 in Acadus dialogs and the settings page open the corresponding published topic, which is the difference between documentation that exists and documentation that gets read.

**How.** Implement `settings/AcadusWebHelpProvider.kt` extending `com.intellij.openapi.help.WebHelpProvider`: `getHelpPageUrl(helpTopicId)` maps ids under the prefix `com.jetbrains.acadus.` to Pages URLs (base URL in one constant, sourced from `v.list` to keep docs and code agreeing). Register `<webHelpProvider implementation="..."/>`. Then set stable ids: `getHelpId()` in `DeclareArtifactDialog`, `InitializeProjectDialog`, `RegisterProducerDialog`, `ExplainFreshnessDialog`, `RewriteApprovalDialog`; `getHelpTopic()` in `AcadusConfigurable`. A dialog with a help id automatically shows the help button; the configurable gets context help for free. Six small edits, one new class.

**Acceptance.** Pressing the help button in Declare Artifact opens the "Declaring artifacts" topic on the published site.

### DOC4. Process and repository hygiene

Adopt a one-line definition-of-done addition: a user-visible change lands with its topic edit in the same PR (reviewers check the `Writerside/` diff). Before the docs go public, clean the template residue that would embarrass the repository: delete `.github/workflows/template-cleanup.yml`, `.github/workflows/template-verify.yml`, the `.github/readme/` screenshot folder, `.github/template-cleanup/`, and `iris.zip` at the root; update the plugin `description` and the README to point at the Pages site. P2, deferrable: a Gradle task that extracts the action and setting inventory from `plugin.xml` and fails CI when it diverges from a checked-in `Writerside/topics/reference-actions.md`, a cheap guard against silent doc drift.

---

## Part ONB: New-user onboarding flow (P1)

Three layers, ordered by reliability. ONB1 is fully under plugin control and is the guaranteed deliverable; ONB3 uses the IDE's interactive-training infrastructure and is explicitly timeboxed because its API is the least stable surface in this document.

### ONB1. Get Started checklist in the tool window (P1)

**What.** A checklist card at the top of the Acadus tool window (or a dedicated first tab shown while incomplete), with live checkmarks driven by real project state, one action link per step, and one docs link per step (DOC3 URLs):
1. Initialize the project (done when `.acadus/manifest.yaml` exists) — link runs `Acadus.InitializeProject`.
2. Register a producer (done when the graph has at least one producer) — link runs `Acadus.RegisterProducer` guidance or opens the docs topic.
3. Bind a value in the manuscript (done when at least one binding exists).
4. Regenerate (done on the first `propagationCompleted` with exit code 0).
5. Approve a rewrite (done on the first approval in `RewriteApprovalFlow`).
6. Compile the PDF (LaTeX projects only; done on the first successful `LaTeXPdfSyncService` compile).

Dismiss control ("Hide this"), reopenable from the tool window gear menu.

**How.** State lives in `AcadusProjectSettings.State` as `var onboardingSteps: MutableList<String> = mutableListOf()` plus `var onboardingDismissed: Boolean = false` (both serialize fine in a `PersistentStateComponent`). Steps 1 to 3 are computed from the graph on every `graphRebuilt` (no persistence needed); steps 4 to 6 are event-recorded: add a one-line marker write in `RewriteApprovalFlow.run` (on first approval), in the propagation success path, and in `LaTeXPdfSyncService` after a successful compile. UI: a `JPanel` of rows (icon, label, link via `ActionLink`), inserted above the toolbar in `AcadusToolWindowPanel` and hidden when complete or dismissed; refresh alongside the existing `refresh()`. New file `ui/GetStartedPanel.kt`; roughly 150 lines, no new platform concepts.

**Acceptance.** A fresh scaffolded project shows six unchecked rows; walking the quickstart checks them off in order; the card disappears on completion and stays hidden across restarts.

### ONB2. Got It tooltips at first encounters (P1)

**What.** Three one-time contextual hints, no more (tooltip fatigue is real):
1. First time the stale list becomes non-empty: anchored to the Stale tab, "Artifacts whose code or data changed. Double-click a row to navigate; use Regenerate All in the toolbar."
2. First time a run fails: anchored to the Runs tab, "Every run is recorded here. Double-click a failed run to open its stderr."
3. First time the LaTeX preview opens: anchored to the preview toolbar, "Double-click the PDF to jump to the source line. The caret follows into the PDF automatically."

**How.** `com.intellij.ui.GotItTooltip(id, text, parentDisposable).show(component, positionProvider)`; persistence of "already shown" is built into the class via its id, so no state management is needed. Ids under `acadus.gotit.*`. UI guidelines: https://plugins.jetbrains.com/docs/intellij/tooltip.html and the platform UI guidelines entry for Got It tooltips. Wire points: `refreshStaleList` (on empty-to-non-empty transition), `RunsPanel.reload` (first record with non-zero exit), `AcadusPdfPreviewEditor` first show.

**Acceptance.** Each tooltip appears exactly once per user, ever, at the described moment.

### ONB3. IDE Features Trainer course (P2, timeboxed)

**What.** An "Acadus" module in the IDE's Learn tool window (the same interactive-lesson infrastructure PyCharm uses for its own onboarding): Lesson 1 "From script to paper" (open the sample project, edit the learning-rate constant, watch the gutter marker go stale, regenerate from the tool window, approve the rewrite) and Lesson 2 "Keep the PDF honest" (LaTeX variant with the compile notification and the preview).

**How and the honest caveat.** The IDE Features Trainer lives in intellij-community (`plugins/ide-features-trainer`); third-party plugins contribute courses via the `training.ift.learning.course` extension point with a `LearningCourse` implementation whose lessons are `KLesson` subclasses built from the task DSL (`task { text(...); stateCheck { ... }; trigger(...) }`). Declare `<depends optional="true" config-file="acadus-ift.xml">training</depends>` so Acadus loads without the trainer installed, and put the EP registration in that optional descriptor. The lesson project: generate it with `ProjectScaffolder` (sample-content variant) into the trainer's learning-projects directory, which is also independently useful as a Tools menu action "Open Sample Project" (ship that action unconditionally; it is ONB's cheapest win). The caveat: the trainer's API carries internal-stability markers and has shifted between platform releases, and third-party usage in the wild is thin. Verify every class name against the `ide-features-trainer` sources for the pinned platform version (2024.2) before writing lesson code, and timebox the whole item to two days: ONB1 plus ONB2 plus the sample-project action already deliver the tutorial value, so an API fight is not worth winning.

**Acceptance (if built).** The Learn tool window lists the Acadus module; Lesson 1 completes end to end on the generated sample project.

---

## Part N: Reinspection findings in the wave-2 code (P0 to P2)

### N1 (P0). Producer-aware execution is never used in propagation

**What is broken.** `PropagationService.regenerateProducer` calls `executionService.runScript(producer.script, indicator)`, the legacy string overload. The producer-aware overload that honors `args`, `env`, `cwd`, and a custom `interpreter` exists but has no production caller; worse, the producer overload itself short-circuits to the string overload whenever `interpreter == "project"` (the default), dropping args, env, and cwd for the common case. Meanwhile `FingerprintService.inputsHash` includes args and env. Net effect: changing `args` in the manifest correctly marks artifacts stale, and the regeneration then runs the script without those args, recording a fingerprint that claims the new args produced the output. That is a provenance integrity bug, not a convenience gap.

**How to fix.** Build the command line in exactly one private method taking `(interpreterPath, producer)` and applying script, args, env, and cwd uniformly; the string overload becomes a thin adapter that synthesizes a bare `Producer` and is kept only for the test fakes (mark it `@Deprecated` with a pointer). `regenerateProducer` and `propagateOnly`'s sibling call sites switch to the producer overload. Update `FakeExecutionService` in the tests to override the producer overload. Add a functional test: a producer with `args: [--flag]` runs a script that writes its `sys.argv` to the output; assert the flag arrives.

**Where.** `adapters/ExecutionService.kt`, `engine/PropagationService.kt`, test fakes.

### N2 (P1). Mid-loop staleness re-check in regenerateAllStale reads a stale snapshot

`regenerateAllStale` re-checks `detector.allStale()` between producer runs, but the snapshot only updates via debounced VFS events (300 ms) and startup, so the check races the writes the previous iteration just made and can skip or rerun incorrectly. Fix: inside the loop, compute the statuses of the candidate producer's artifacts directly via `detector.statusFor` (live compute) instead of reading the snapshot, or call `recomputeAll()` before each check with a comment on cost. One targeted test with a two-producer chain asserting the downstream producer runs after the upstream one changed its output, and is skipped when the upstream output came out byte-identical.

### N3 (P1). Compile-inputs hash: use the include closure and read actions

`LaTeXPdfSyncService.computeCompileInputsHash` hashes the root's directory siblings only, although `LaTeXProjectService.resolveIncludedFiles` computes the real closure, so a thesis with `chapters/` subdirectories misses every chapter: edits there never trigger the out-of-date notification. It also calls `contentsToByteArray` from a pooled thread without a read action (the D8 rule regressed in new code). Fix both: hash `resolveIncludedFiles(root)` plus the values file, wrapping VFS reads in `ReadAction.compute`. This also becomes the exact digest V3's stale banner reads.

### N4 (P1). "Open PDF" opens a binary in the text editor

`LaTeXPdfSyncService.notifySuccess` uses `FileEditorManager.openTextEditor` on the PDF, which renders garbage or fails. Use `FileEditorManager.getInstance(project).openFile(vf, true)` instead; once V6 lands, that call opens the Acadus viewer, and until then the platform shows its standard unsupported-format banner, which is at least honest.

### N5 (P1). statusFor recomputes fingerprints on every call

`StalenessDetector.statusFor` always computes live, and it is called per binding by the line marker provider and the inspection on every daemon pass, so a manuscript with 30 bindings re-hashes inputs 30 times per keystroke-quiet period. Change the read path to snapshot-first with a `fresh: Boolean = false` parameter for the few callers that need live truth (the regeneration loop from N2, Explain Freshness); the daemon consumers read the snapshot, which S3's event flow already keeps current.

### N6 (P1). OpenAiHttpBackend hardening and the R3 leftover

Verified gaps in `adapters/ai/OpenAiHttpBackend.kt`: retry covers 429 but not 5xx (add 500 to 599 to the retry condition, single retry, jittered); code-fence stripping uses `removePrefix("```")` which leaves language tags and leading newlines (use a regex trim: `^```[a-zA-Z]*\n?` and trailing fence); `degrade()` replaces every occurrence of `oldValue` and silently no-ops when `oldValue` is absent from the masked sentence (replace the first occurrence only, and when absent return the sentence unchanged with the reason noting substitution was not possible); the R3 paragraph-context option was never implemented (extend `RewriteBackend.propose` with `context: String?`, thread `acadus.ai.context = sentence|paragraph` from `AcadusConfig`, and include the paragraph read-only in the user message); and when the base URL host is `openrouter.ai`, add the optional attribution headers `HTTP-Referer` and `X-Title: Acadus` that OpenRouter recommends. Also verify `AcadusConfigurable` has the "Test connection" button from R1; it was not re-read in this pass, so treat as a checklist item rather than a confirmed gap.

### N7 (P1, verify first). AutoRegenOnSaveListener registration pattern

`plugin.xml` registers `AutoRegenOnSaveListener` under `<applicationListeners>`. Application-level listener classes must be no-arg-constructible; if the class takes a `Project` (as its siblings do), the platform fails to instantiate it and the feature silently never fires. Verify the constructor; if it is project-bound, either subscribe it per-project from `AcadusStartupActivity` on the message bus, or make it parameterless and resolve the project from the saved document's file via `ProjectLocator`. Add a functional test that saves a producer script with auto-regen enabled and asserts a run record appears, so the wiring can never silently regress again.

### N8 (P2). RegenerateIntention has no language filter

The first `intentionAction` registration carries no `<language>`, so its `isAvailable` runs in every editor of every language. Add `<language>Markdown</language>` to the main descriptor and a `TeX`-scoped duplicate in the TeXiFy optional descriptor if the intention is meant to work there.

### N9 (P2). Module-SDK resolution leftover from D4

`resolveInterpreter` still checks only the project SDK. Insert `com.jetbrains.python.sdk.PythonSdkUtil.findPythonSdk(module)` for the module containing the script between the producer-interpreter and project-SDK steps; matters only for multi-module projects, hence P2.

### N10 (P2). ARS output contract

`ArsAdapter.parseCitationOutput` greps stdout for "UNRESOLVED"/"NOT FOUND", which will misparse the first time the scripts change their wording. Define a `--json` protocol with the ARS scripts (a versioned `{checked, unresolved: [{key, reason}], warnings}` document), parse with kotlinx-serialization, and keep the grep as a fallback for the CLI mode. Render the report in a tool window tab or dialog instead of raw text.

---

## Build order for this wave

1. **Sprint A (integrity plus the preview skeleton):** N1, N3, N4, then V0, V1, V2, V3. Ends with: correct producer execution, and a working split preview with compile, reload, and the stale banner, no sync yet.
2. **Sprint B (the sync experience):** V4, V5, plus N2, N5, N6. Ends with: the full Overleaf-style loop, both directions, multi-file.
3. **Sprint C (tell the world how it works):** DOC1, DOC2, DOC3, DOC4 hygiene, ONB1. Ends with: published docs, in-IDE help, and the Get Started checklist.
4. **Sprint D (polish):** ONB2, ONB3 (timeboxed to two days), V6, N7 through N10, the DOC4 P2 drift check.

## Acceptance definition for this wave

Done when, on the thesis-style fixture project: (1) opening any chapter file shows the split editor with the root document's PDF, (2) caret and scroll in a chapter track into the PDF with the highlight band, and double-clicking a paragraph in the PDF opens the correct chapter file at the correct line, (3) a producer declaring `args` runs with those args and the run record proves it, (4) editing a chapter in a subdirectory raises the PDF-out-of-date state in both the notification and the preview banner, and compiling clears both, (5) the documentation site builds and deploys from CI, every Acadus dialog's help button lands on the right topic, and (6) a brand-new user in a scaffolded project can reach an approved rewrite by following only the Get Started checklist, with no external instructions.