# Parity checklist: manuscript (MAN)

Scope: the LaTeX side of Acadus. Bindings in `.tex` files, the generated values file and `acadus.sty`, propagation into the manuscript, rewrite protection, editor features on `.tex` files, root document detection, compiling, the PDF preview and SyncTeX.

Kotlin paths are relative to `src/main/kotlin/com/jetbrains/acadus/`. Tests are in `src/test/kotlin/com/jetbrains/acadus/`. MCP tools that touch these features (`acadus_compile_manuscript`, `acadus_bind_figure`) are specified in `agents.md` and `mcp-tools.json`. Actions are specified in `actions.md`; the command id of an action is derived from its Kotlin id (`Acadus.BindFigure` becomes `acadus.bindFigure`).

Settings referred to here, by Kotlin class and field:

- `AcadusSettings.latexEngine` (app level, default `LATEXMK`, label "Engine" in the "LaTeX" group), `AcadusSettings.executionTimeoutSeconds` (default 300, label `settings.executionTimeout`).
- `AcadusProjectSettings.latexRootDocument` (default empty, label `settings.latex.rootDocument`), `generatedValuesPath` (default `acadus-values.tex`, label `settings.latex.generatedValues`), `latexPdfSync` (`OFF`, `NOTIFY` default, `AUTO`; label "PDF sync"), `compileAfterPropagate` (default false; see MAN-53).
- Project settings are seeded once from the app-level copies (`AcadusProjectSettings.ensureSeeded`). Under decision D1 the VS Code port has no such seeding and never reads `.idea/`.

All line numbers refer to the Kotlin working tree at commit d4e8d2c plus its uncommitted changes.

## Bindings and the binding parser

### MAN-01 Value macro binding
- **Feature:** Every `\acadusvalue{id}` in a `.tex` file is a VALUE binding for artifact `id`. The id matches `[A-Za-z0-9_]+`; optional whitespace is allowed between the command and the brace (`\acadusvalue {acc}`). Ids with other characters (a hyphen, a dot) are not bindings. The binding span runs from the backslash to the closing brace (`startOffset` inclusive, `endOffset` exclusive, UTF-16 offsets in the file text). Comments are not stripped, so `% \acadusvalue{x}` still counts as a binding.
- **Kotlin:** `engine/latex/LaTeXBindingParser.kt`, `engine/BindingParser.kt`, `model/ProvenanceModel.kt` (`Binding`)
- **Tests:** `LaTeXBindingParserTest` (`testValueMacroBinding`, `testMultipleValueMacros`, `testMixedFigureAndValueBindings`, `testValueMacroOffsets`, `testMultiFileBindings`, `testNoBindingsInPlainLatex`, `testCommentOnlyLineIsBinding`)
- **Strings:** n/a
- **VS Code:** Same parser in `packages/core` (regex `\\acadusvalue\s*\{([A-Za-z0-9_]+)\}`), offsets in UTF-16 code units, which match JavaScript string indices. Proposed: the extension converts offsets to `vscode.Range` through `TextDocument.positionAt`.
- **Acceptance:** Open a `.tex` file containing `\acadusvalue{acc}`, `\acadusvalue {f1}` and `\acadusvalue{my-id}`. The provenance graph (Provenance view, Issues view) lists bindings for `acc` and `f1` and none for `my-id`. A unit test asserts the start and end offsets of each binding.
- **Owner:** C3
- **Plan status:** Same

### MAN-02 Figure comment binding
- **Feature:** `% acadus:figure id=fig_loss` (regex `%\s*acadus:figure\s+id=([A-Za-z0-9_]+)`) binds the next `\includegraphics` when only whitespace lies between the comment and the command. The binding span runs from the `%` to the closing brace of the `\includegraphics{...}` argument. A comment with no following `\includegraphics`, or with other text in between, produces no binding and no error.
- **Kotlin:** `engine/latex/LaTeXBindingParser.kt` (`parseFigureCommentBindings`)
- **Tests:** `LaTeXBindingParserTest` (`testFigureCommentBinding`, `testFigureCommentWithOptionalArgs`, `testFigureCommentWithNoIncludegraphicsIsIgnored`, `testCommentOnlyLineIsBinding`)
- **Strings:** n/a
- **VS Code:** Same parser. Port the lookup exactly: it first searches the rest of the file for `\includegraphics\s*\{...}` without options, and only when none exists anywhere later does it search for `\includegraphics[...]{...}`. This means a comment followed by an `\includegraphics[width=...]{a.pdf}` loses its binding when any option-less `\includegraphics{...}` appears later in the same file (the gap check then fails). Record this in `PORT_NOTES.md` and keep the behaviour until fixed in both codebases.
- **Acceptance:** Fixture A: comment, then `\includegraphics[width=\linewidth]{figures/a.pdf}` and no later option-less include: one FIGURE binding. Fixture B: the same plus a later `\includegraphics{b.pdf}`: no binding for the comment (documented quirk). Fixture C: comment, then a line of prose, then an include: no binding.
- **Owner:** C3
- **Plan status:** Same

### MAN-03 Figure option binding
- **Feature:** `\includegraphics[width=0.8\textwidth,acadus=fig_loss]{figures/loss.pdf}` binds figure `fig_loss` through the key `acadus=<id>` (regex `acadus\s*=\s*([A-Za-z0-9_]+)` inside the optional argument, which may not contain `]`). The span is the whole `\includegraphics[...]{...}`. An id already bound by a comment binding in the same file is skipped, so the same figure is not reported twice.
- **Kotlin:** `engine/latex/LaTeXBindingParser.kt` (`parseFigureOptArgBindings`)
- **Tests:** `LaTeXBindingParserTest` (`testFigureOptionalArgKeyBinding`, `testOptArgBindingDoesNotDuplicateCommentBinding`)
- **Strings:** n/a
- **VS Code:** Same parser.
- **Acceptance:** A file with the option form yields one FIGURE binding whose span covers the command. A file with both a comment and the option for the same id yields one binding.
- **Owner:** C3
- **Plan status:** Same

### MAN-04 Verbatim regions are ignored
- **Feature:** Before parsing, the text of `\begin{verbatim}...\end{verbatim}`, `lstlisting` and `minted` environments is replaced by spaces of equal length, so macros inside them are not bindings and offsets of later bindings stay correct. Other verbatim forms (`\verb|...|`, `\lstinline`, `\begin{Verbatim}`) are not masked.
- **Kotlin:** `engine/latex/LaTeXBindingParser.kt` (`stripVerbatimRegions`)
- **Tests:** `LaTeXBindingParserTest.testVerbatimRegionsSkipped`
- **Strings:** n/a
- **VS Code:** Same.
- **Acceptance:** A `.tex` file with `\acadusvalue{a}` inside `lstlisting` and `\acadusvalue{b}` after it yields one binding for `b` with the correct offset.
- **Owner:** C3
- **Plan status:** Same

### MAN-05 Which files are scanned
- **Feature:** Bindings are read from every `.tex` file under the project root, found by one walk that skips hidden folders and files (names starting with `.`), `node_modules`, `__pycache__`, `site-packages`, folders excluded in the IDE, and any folder holding a `pyvenv.cfg`. The list is cached and rebuilt only when a `.tex` file or any folder is created, deleted, moved or renamed; content changes do not rebuild it. No parser exists (and no bindings appear) when the project has no `.tex` file. An unreadable file yields one problem `Failed to read: <message>` with the file path, which reaches the Issues view as a manifest-style problem. This is the only binding problem the parser ever emits; there is no "malformed binding" diagnostic.
- **Kotlin:** `engine/latex/TexFiles.kt`, `engine/latex/LaTeXBindingParser.kt` (`createIfAvailable`, `parseAll`, `parseFile`), `engine/ProvenanceGraphService.kt` (`bindingParsers`, `rebuild`), `model/BindingProblem.kt`
- **Tests:** `PerformanceGuardsTest.testTexFilesFollowsCreatedFilesAndSkipsVirtualenvsAndExcludedFolders`, `LaTeXBindingParserTest.testMultiFileBindings`
- **Strings:** Problem text `Failed to read: {message}` (literal in `LaTeXBindingParser.kt`)
- **VS Code:** Same walk through the `ProjectTree` seam, off the hot path, invalidated by the file watcher on create, delete and rename events. Proposed: honour `files.exclude` and `search.exclude` as the equivalent of IDE exclusions, and add `.git` and `.venv` through the hidden-name rule.
- **Acceptance:** A project with `paper/main.tex`, `.hidden/x.tex`, `venv/pyvenv.cfg` plus `venv/y.tex`, `node_modules/z.tex`: only `paper/main.tex` is scanned. Creating `paper/new.tex` makes its bindings appear without a reload. Editing the content of an existing file does not trigger a new directory walk (verified by a counter in a test).
- **Owner:** C3
- **Plan status:** Same

### MAN-06 Rendered text of a value binding
- **Feature:** After parsing, each VALUE binding gets `renderedText` from the generated values file when the file exists: the entry for its artifact id, unescaped (see MAN-10). The file is located by `AcadusProjectSettings.generatedValuesPath()`. Two definition forms are read: `\expandafter\def\csname acadus@<id>\endcsname{<value>}` (id `[A-Za-z0-9_]+`) and `\newcommand{\acadus<Name>}{<value>}` or `\renewcommand` (id is `<Name>` with its first letter lowercased; the csname form wins when both define an id). A value ends at the first `}`, so a value containing an escaped brace is cut short.
- **Kotlin:** `engine/latex/LaTeXBindingParser.kt` (`readGeneratedValues`, `parseGeneratedValuesContent`, `parseAll`), `engine/latex/LaTeXValuePropagator.kt` (`readCurrentValues`)
- **Tests:** `LaTeXBindingParserTest` (`testGeneratedValuesFilePopulatesRenderedText`, `testGeneratedValuesFileFollowsTheConfiguredPath`, `testParseGeneratedValuesContentCsname`, `testParseGeneratedValuesContentNewcommand`)
- **Strings:** n/a
- **VS Code:** Same parser; the path comes from a workspace setting for the generated values file (defined in `settings.md`).
- **Acceptance:** With `acadus-values.tex` holding `\expandafter\def\csname acadus@acc\endcsname{92.40\%}`, the binding for `acc` has rendered text `92.40%`. After changing the generated values path setting to `paper/vals.tex`, the same binding reads from the new file.
- **Owner:** C3
- **Plan status:** Same

### MAN-07 Paragraph around a binding and sibling ids
- **Feature:** For a rewrite, the passage around a value binding is the paragraph containing it: from the character after the previous blank line (`\n\n`, leading whitespace trimmed) to the next blank line or end of file. A blank line is the only boundary; `\begin`/`\end` lines do not split. Offsets outside the file or an empty span give no paragraph. `valueMacroIdsIn(text)` returns the distinct `\acadusvalue` ids in a text, in order of appearance, which feeds the "value context" given to the rewrite (`- id: was A, now B` or `- id: V (unchanged)`).
- **Kotlin:** `engine/latex/LaTeXBindingParser.kt` (`paragraphAround`, `valueMacroIdsIn`), `engine/PropagationService.kt` (`rewritesForChangedValues`)
- **Tests:** `PropagationRewriteTest.testRegenerateProposesRewriteWhenBoundValueChanges`
- **Strings:** n/a
- **VS Code:** Same logic in core. Blank lines containing only spaces do not count as boundaries in Kotlin (only an exact `\n\n`); keep that, and test CRLF files explicitly (a `\r\n\r\n` boundary is not recognised by the Kotlin rule; see Unclear behaviour).
- **Acceptance:** Unit tests: a macro in the middle of a three-paragraph text yields exactly its paragraph; a macro in the first paragraph starts at offset 0; a macro in the last paragraph ends at the end of the text.
- **Owner:** C3
- **Plan status:** Same

### MAN-08 Figure file resolution and vector formats
- **Feature:** A figure path from `\includegraphics` resolves against a base folder: the exact relative path if it names a file; otherwise, when the path has no supported extension, the first existing file of `<path>.pdf`, `.png`, `.jpg`, `.jpeg`, `.eps` in that order. Supported extensions: pdf, png, jpg, jpeg, eps, pgf, svg, tikz. Vector: pdf, eps, pgf, svg, tikz. Raster: png, jpg, jpeg. A path with a supported extension that does not exist resolves to nothing (no search for alternatives). Vector figures are hashed and checked for staleness like raster ones.
- **Kotlin:** `engine/latex/LaTeXFigureResolver.kt`
- **Tests:** `VectorFigureTest` (`testFigureResolverSearchOrder`, `testFigureResolverDirectPath`, `testFigureResolverMissing`, `testSupportedExtensions`, `testVectorVsRaster`, `testPdfFigureHashing`, `testEpsFigureHashing`, `testPgfFigureHashing`, `testVectorFigureStaleness`, `testVectorFigurePropagation`, `testExtensionlessIncludegraphicsBinding`)
- **Strings:** n/a
- **VS Code:** Same helper in core (`ProjectTree` instead of `VirtualFile`).
- **Acceptance:** `figures/loss` with only `figures/loss.png` and `figures/loss.pdf` present resolves to the PDF; with only the PNG it resolves to the PNG; `figures/loss.pdf` that does not exist resolves to nothing even if `loss.png` exists.
- **Owner:** C3
- **Plan status:** Same

## Generated values file and companion package

### MAN-09 Writing the generated values file
- **Feature:** Propagation writes all VALUE artifacts of all producers whose current formatted value can be extracted into the generated values file (default `acadus-values.tex` in the project root; the path may be nested and missing folders are created). The whole file is rewritten each time: header `%% Generated by Acadus, do not edit manually`, `%% Last updated: <ISO-8601 instant>`, a blank line, then one line per value `\expandafter\def\csname acadus@<id>\endcsname{<escaped value>}` in producer then artifact order. When no value can be extracted nothing is written, and an existing file is left alone. The write is one undoable command on the IDE document (so unsaved editor text is replaced), then saved.
- **Kotlin:** `engine/latex/LaTeXValuePropagator.kt` (`writeGeneratedValuesFile`), `settings/AcadusProjectSettings.kt` (`generatedValuesPath`)
- **Tests:** `LaTeXPropagationTest` (`testGeneratedValuesFileWritten`, `testGeneratedValuesFileUpdatedOnRegeneration`), `LaTeXAcceptanceTest.testLaTeXGoldenPath`
- **Strings:** n/a (file content only)
- **VS Code:** Same content, written with `WorkspaceEdit` or `fs.writeFile`, atomically (temp file and rename, as for other shared files). The `Last updated` line is the only non-deterministic part; the compile-inputs hash (MAN-48) includes it, so every write counts as a change. Proposed: if the file is open and dirty in an editor, apply a `WorkspaceEdit` so the editor stays consistent.
- **Acceptance:** Run Regenerate on a project with value `acc = 0.924`: `acadus-values.tex` contains the header and `\expandafter\def\csname acadus@acc\endcsname{0.924}`. Changing the generated values path to `paper/gen/v.tex` and regenerating creates `paper/gen/` and the file. A project with only figure artifacts gets no values file.
- **Owner:** C3
- **Plan status:** Same

### MAN-10 LaTeX escaping of values
- **Feature:** Values are escaped for LaTeX before writing and unescaped after reading. Escapes, applied in this order: `\` to `\textbackslash{}`, `%` to `\%`, `$` to `\$`, `#` to `\#`, `&` to `\&`, `_` to `\_`, `{` to `\{`, `}` to `\}`, `~` to `\textasciitilde{}`, `^` to `\textasciicircum{}`, then `\textbackslash{}` to `\textbackslash ` (this last step never matches, because the braces were escaped in between; see below). Unescape reverses `\%`, `\$`, `\#`, `\&`, `\_`, `\{`, `\}`, `\textasciitilde{}`, `\textasciicircum{}` and `\textbackslash ` in that order.
- **Kotlin:** `engine/latex/LaTeXValuePropagator.kt` (`escapeForLaTeX`, `unescapeFromLaTeX`)
- **Tests:** `LaTeXPropagationTest.testLaTeXEscaping` (covers only `%`, `#`, `&`)
- **Strings:** n/a
- **VS Code:** Port exactly, using a replacer function for `String.prototype.replaceAll` (a string replacement with `$` is interpreted specially in JavaScript). Known defect to record in `PORT_NOTES.md`: a backslash in a value is written as `\textbackslash\{\}` (a backslash followed by literal `{}`), and `unescape` does not reverse it. Verified by simulation: `a\b` becomes `a\textbackslash\{\}b`; `x~y` becomes `x\textasciitilde{}y`; `{a}` becomes `\{a\}`. Keep byte compatibility with the Kotlin output.
- **Acceptance:** Table test with the inputs `93.85%`, `10#`, `a & b`, `1_0`, `{a}`, `x~y`, `x^2`, `a\b` and the exact outputs above (`93.85\%`, `10\#`, `a \& b`, `1\_0`, `\{a\}`, `x\textasciitilde{}y`, `x\textasciicircum{}2`, `a\textbackslash\{\}b`).
- **Owner:** C3
- **Plan status:** Same

### MAN-11 Values file ensured before a compile
- **Feature:** Before compiling, if there are `.tex` bindings and the generated values file does not exist, Acadus writes it from whatever artifact outputs already exist on disk (no producer runs). Nothing happens when the file exists, when there are no `.tex` bindings, or when no value can be extracted.
- **Kotlin:** `engine/PropagationService.kt` (`ensureValuesFileWritten`, `hasLaTeXBindings`), `engine/latex/LaTeXCompilationService.kt`
- **Tests:** `BibliographyCompileTest` (compile path with fakes), none that targets this method directly
- **Strings:** n/a
- **VS Code:** Same, called from the compile service.
- **Acceptance:** A project whose scripts already wrote `out/metrics.json` but never ran through Acadus: Compile writes `acadus-values.tex` first and the PDF shows the number instead of `[acadus:acc]`.
- **Owner:** C3
- **Plan status:** Same

### MAN-12 acadus.sty macros
- **Feature:** `acadus.sty` (bundled in `src/main/resources/latex/`, copied unmodified; `\ProvidesPackage{acadus}[2026/10/04 v0.1.4 ...]`) does the following. It loads `acadus-values.tex` from the document folder, else `../acadus-values.tex`, silently if neither exists. `\acadusvalue{id}` expands to the csname `acadus@<id>` when defined, else prints `[acadus:<id>]` so the document compiles; underscores in the id are accepted outside math mode by switching the catcode of `_` while the argument is read. It defines the graphicx key `acadus` (a no-op) so `\includegraphics[acadus=id]{...}` is not an "undefined key" error. `\acadusfigure{id}` is a no-op marker with the same catcode handling. The path setting `generatedValuesPath` is not read by the sty; with another name or place the user adds `\input{<path>}`.
- **Kotlin:** `engine/latex/LaTeXCompilationService.kt` (`ensureStyPresent`), `engine/ProjectScaffolder.kt` (`acadusStyContent`, copy into the manuscript root)
- **Tests:** `ProjectScaffolderTest` (copy on scaffold), no test of the sty content itself
- **Strings:** n/a
- **VS Code:** Same bundled file, copied byte for byte (rule 7 of the brief). Proposed: a test compiles a fixture with `latexmk` (opt-in `*.integration.test.ts`) and asserts the PDF text contains the value and not `[acadus:`.
- **Acceptance:** `main.tex` with `\usepackage{acadus}` and `\acadusvalue{eda_n_samples}` compiles with latexmk; the PDF text shows the value from the values file; deleting the values file makes it show `[acadus:eda_n_samples]`. `\includegraphics[acadus=fig_loss]{x.pdf}` compiles without `keyval Error`.
- **Owner:** C3
- **Plan status:** Same

### MAN-13 acadus-values.sty alias
- **Feature:** `acadus-values.sty` (v0.1.1) is a one-line shim that `\RequirePackage{acadus}`, so older projects that wrote `\usepackage{acadus-values}` still compile. Each compile also places it in the working directory.
- **Kotlin:** `engine/latex/LaTeXCompilationService.kt` (`ensureStyPresent`)
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Same file, bundled unchanged.
- **Acceptance:** A document with `\usepackage{acadus-values}` compiles after Acadus compiles it once.
- **Owner:** C3
- **Plan status:** Same

### MAN-14 Style files refreshed on compile
- **Feature:** Before running the engine, both style files are copied from the plugin resources into the working directory (the root document's folder) when missing or outdated. "Outdated" means the first of the first 10 lines containing `ProvidesPackage` or `Version` differs between the copy on disk and the bundled file; any difference in that line overwrites the file. Failures to copy are logged and do not stop the compile. Scaffolding a project copies `acadus.sty` next to `main.tex` as well.
- **Kotlin:** `engine/latex/LaTeXCompilationService.kt` (`ensureStyPresent`, `extractStyVersion`)
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Same rule. Note that the version line for `acadus.sty` is the `%% Version 0.1.0` header line in the first 10 lines (the first line containing "Version"), not the `\ProvidesPackage` line; port the selection rule literally (first matching line among the first 10).
- **Acceptance:** Put an older `acadus.sty` (different version line) in the manuscript folder; Compile replaces it with the bundled one. An up-to-date copy is not rewritten (its mtime is unchanged).
- **Owner:** C3
- **Plan status:** Same

## Propagation into the manuscript

### MAN-15 Propagation never edits the author's .tex files
- **Feature:** Regeneration and propagation change only: the artifact output files (written by the producer), the generated values file, `.acadus/` records, and (through a separate approval) rewrite edits to `.tex` prose. A producer that fails leaves the manuscript, values file and fingerprints untouched. The macros `\acadusvalue{...}` are never replaced by their value.
- **Kotlin:** `engine/PropagationService.kt`, `engine/latex/LaTeXValuePropagator.kt`
- **Tests:** `LaTeXPropagationTest.testLaTeXManuscriptNotModified`, `PropagationServiceTest` (`testFailedExecutionDoesNotModifyManuscript`, `testPropagationUpdatesValueBinding`), `PropagationRewriteTest.testGroundingStaysCleanAfterRewriteBecauseMacroIsUntouched`
- **Strings:** n/a
- **VS Code:** Same.
- **Acceptance:** Byte-compare `paper/main.tex` before and after regenerating a producer with changed outputs and no accepted rewrite: identical. After a failed producer run, `acadus-values.tex` is byte-identical too.
- **Owner:** C3
- **Plan status:** Same

### MAN-16 Manuscript steps inside a regeneration
- **Feature:** `regenerateProducer` (for a producer id, optional target, params, seed): (1) snapshot the current bindings; (2) run the producer; a failed run returns the result without touching anything else; (3) refresh output files and drop the fingerprint cache; (4) for each artifact compare the old recorded output hash with the new one and note changes; for VALUE artifacts collect the new formatted value, and for changed values that had a previously rendered text different from the new value, record old and new; (5) if values changed, ask for rewrites (MAN-17); (6) if there are `.tex` bindings, write the values file (MAN-09); (7) record the new fingerprint (inputs hash, output hashes, commit, ISO time, dirty flag, fingerprint version); (8) rebuild the graph, recompute staleness, publish `propagationCompleted`; (9) if there are `.tex` bindings, tell the PDF sync service the values were written (MAN-50), swallowing any error. `propagateOnly` does steps 3, 4, 6, 7, 8 without running the script and without rewrites. `regenerateAllStale` is specified in `running.md`.
- **Actions:** Acadus.RegenerateElement, Acadus.PropagateFromOutputs
- **Kotlin:** `engine/PropagationService.kt`
- **Tests:** `PropagationServiceTest` (`testPropagationRecordsFingerprint`, `testPropagationUpdatesArtifactHashes`, `testPropagationUpdatesValueBinding`), `LaTeXAcceptanceTest`
- **Strings:** progress text `Running {runSummary}...` and `Propagating from current outputs for {runSummary}...` (literals in `PropagationService.kt`); `Unknown producer: {id}` for an unknown id
- **VS Code:** Same order of steps, progress through the `Progress` seam. Cross-reference `running.md` for the run itself.
- **Acceptance:** Integration test with a fake runner: the sequence of observable effects (run, values file, fingerprint, `propagationCompleted`) occurs in the order above; `propagateOnly` runs no process.
- **Owner:** C3
- **Plan status:** Same

### MAN-17 Rewrite proposals after a value changes
- **Feature:** For each changed VALUE artifact (new output hash differs from the recorded one, a new formatted value exists, and the pre-run binding had a rendered text different from it), each `.tex` binding of that artifact is looked up in its file; the paragraph around it (MAN-07) is sent to the rewrite service together with old value, new value, `isLaTeX = true`, no separate paragraph context, and the value context of sibling macros in the paragraph. Two changed artifacts in one paragraph produce one proposal (deduplicated by file and paragraph start). A proposal whose text equals the original is dropped. The result carries `rewriteAttempts` (how many paragraphs were sent, whether or not they changed) so the UI can tell "backend ran, nothing to change" from "backend did not run". Bindings in non-`.tex` files are skipped. The rewrite call itself is specified in `rewrites.md`.
- **Kotlin:** `engine/PropagationService.kt` (`rewritesForChangedValues`), `model/PropagationResult.kt`
- **Tests:** `PropagationRewriteTest.testRegenerateProposesRewriteWhenBoundValueChanges`, `PropagationServiceTest.testPropagationProducesRewrite`
- **Strings:** n/a
- **VS Code:** Same logic in core; the review is the review editor (see `rewrites.md`).
- **Acceptance:** Two macros `\acadusvalue{a}` and `\acadusvalue{b}` in one paragraph, both changed: exactly one rewrite request, whose value context lists the sibling as `- b: was X, now Y`. A fake backend returning the unchanged paragraph yields no proposal and `rewriteAttempts == 1`.
- **Owner:** C3
- **Plan status:** Same

### MAN-18 Claim grounding
- **Feature:** `verifyValues()` compares, for every VALUE artifact with an extractable current formatted value, the text each of its bindings currently renders (from the values file) with that expected value, and returns one `GroundingProblem(binding, expected, actual)` per difference. A binding without a rendered text is skipped. Hand-editing the values file produces a mismatch. `checkCitations` delegates to ARS (see `references.md`).
- **Kotlin:** `engine/ClaimGroundingService.kt`, `model/GroundingProblem.kt`
- **Tests:** `ClaimGroundingTest` (`testValueMatchesSourceNoProblems`, `testValueMismatchDetected`, `testHandEditedValueDetected`, `testMultipleValuesVerified`), `LaTeXPropagationTest.testValueGroundingWithGeneratedFile`
- **Strings:** n/a
- **VS Code:** Same logic; surfaced as `value mismatch` diagnostics (MAN-25) and in the Issues view.
- **Acceptance:** Edit the generated file so `acc` reads `0.5` while the output says `0.924`: grounding reports one problem with expected `0.924` and actual `0.5`. After regeneration it reports none.
- **Owner:** C3
- **Plan status:** Same

## Rewrite protection

### MAN-19 LaTeX rewrite protection
- **Feature:** Before a sentence or paragraph goes to a model, spans that must not change are replaced by placeholders `«P1»`, `«P2»`, ... (counter starts at 1, in the order the patterns run, so numbering follows pattern order and not text order). Patterns, in this order: display math environments (`equation`, `align`, `gather`, `multline`, `displaymath`, with optional `*`), `\[...\]`, `\(...\)`, inline `$...$` (not `$$`, not an escaped dollar), citation commands (`\cite`, `\parencite`, `\textcite`, `\autocite`, `\citeauthor`, `\citeyear`, `\citealt`, `\citep`, `\citet`, with optional `[..]` and `{keys}`), reference commands (`\ref`, `\eqref`, `\cref`, `\Cref`, `\pageref`, `\autoref`, `\nameref`, `\label`), `\acadusvalue{...}`, and finally any other `\command[opt]{arg}` with a non-nested argument (so `\emph{text}` is masked including its text). A text that is entirely math (wrapped in `$...$` with no inner dollar, `\[..\]`, `\(..\)`, or one of the display environments) is not masked and is flagged `isFullyMath`; the rewrite is then a plain first-occurrence replacement of old by new value. `restore` puts the original spans back by string replacement of each placeholder.
- **Kotlin:** `engine/latex/LaTeXRewriteProtector.kt`, `adapters/AiRewriteService.kt`, `adapters/ai/RewriteReplyValidator.kt`
- **Tests:** `LaTeXRewriteProtectorTest` (17 tests: `testInlineMathProtected` through `testAiRewriteSkipsFullMathSentence`)
- **Strings:** n/a
- **VS Code:** Same regexes in core (`s` flag for the dotAll patterns; the lookbehind `(?<!\\)` is supported by Node).
- **Acceptance:** Port the 17 tests. In addition: `The \emph{key} result $x$ is \acadusvalue{acc} \cite{a}.` is masked to five placeholders and restored byte-identically.
- **Owner:** C3
- **Plan status:** Same

### MAN-20 Legacy HTML anchor protection
- **Feature:** `AnchorProtector` masks HTML comments of the form `<!--acadus:...-->` and `<!--/acadus:...-->` as `⟦A0⟧`, `⟦A1⟧`, ... and restores them. It is a leftover of the removed Markdown support, still called by the rewrite service after LaTeX masking; for LaTeX manuscripts it finds nothing to mask.
- **Kotlin:** `engine/AnchorProtector.kt`, `adapters/AiRewriteService.kt`
- **Tests:** none direct
- **Strings:** n/a
- **VS Code:** Port as is (small, keeps the sentinel validator in `rewrites.md` consistent). Record as dead code in `PORT_NOTES.md`.
- **Acceptance:** Unit test: `a <!--acadus:value id=x-->1<!--/acadus:value--> b` masks to `a ⟦A0⟧1⟦A1⟧ b` and restores.
- **Owner:** C4
- **Plan status:** Not in plan

## Editor features on .tex files

In the IDE, MAN-21, MAN-22, MAN-24, MAN-25, MAN-26 and MAN-27 are registered through `acadus-texify.xml`, which loads only when TeXiFy IDEA is installed (see MAN-32). MAN-23 (documentation hover) is also registered for plain text, so it works without TeXiFy.

### MAN-21 Gutter markers on bindings
- **Feature:** A marker appears in the gutter (left aligned) on each figure comment `% acadus:figure id=X` and on each `\acadusvalue{id}` whose artifact is declared in the manifest; an unknown id gets no marker. The icon is `gutterStale` when the artifact's staleness reason is anything but NONE, `gutterFresh` otherwise (dark variants exist). The tooltip, in order: for a VALUE artifact `<id> = <current formatted value>` and a blank line; `Produced by: <producer run summary>`; `Inputs: <inputs, comma separated>`; `Output: <artifact path>`; when a fingerprint exists `Last produced at commit: <commit or "unknown">` and `Timestamp: <iso>` when set; when stale a blank line then the reason text. The marker has no click handler. Possible Kotlin defect: the provider is leaf-based and `\acadusvalue{id}` is several tokens in TeXiFy's PSI (the inspections were rewritten for this reason), so markers for value macros may never appear in the IDE; see Unclear behaviour. The VS Code port implements the documented behaviour for both kinds.
- **Kotlin:** `ui/LaTeXProvenanceLineMarkerProvider.kt`, `AcadusIcons.kt`, `engine/StalenessDetector.kt`
- **Tests:** none
- **Strings:** `provenance.producedBy`, `provenance.inputs`, `provenance.output`, `provenance.commit`, `provenance.timestamp`, `stale.inputChanged`, `stale.outputMissing`, `stale.neverProduced`, `stale.valueMismatch`, `stale.outputDrifted`, `stale.fingerprintVersion`
- **VS Code:** A gutter decoration (fresh and stale icons, light, dark and high-contrast variants) plus a CodeLens above the binding with the actions (Regenerate and Propagate when stale, Explain Freshness, Go to producer); the hover shows the tooltip text. Plan: Changed, looks different.
- **Acceptance:** With `acc` fresh, the marker on `\acadusvalue{acc}` uses the fresh icon and the hover starts with `acc = 0.924`. Edit the producer script: within the debounce time the icon switches to stale and the hover ends with `Input changed`. A macro with an id not in the manifest has no marker.
- **Owner:** E2
- **Plan status:** Changed

### MAN-22 Value tooltip (annotator)
- **Feature:** Hovering a `\acadusvalue{id}` whose artifact is a declared VALUE shows an HTML tooltip `**id** = value` with the artifact path in small text below; when no value can be computed yet, the tooltip says `id: value not yet computed.` and `Run Regenerate All to compute it.` The status text for the range is `id = value` or `id (not yet computed)`. Severity is INFORMATION (no underline, no problem entry). Unknown ids and figure artifacts get nothing. Elements longer than 256 characters are skipped before text is built. Despite the plan's wording ("stale value highlighting"), this annotator does not look at staleness; staleness is reported by MAN-21 and MAN-25.
- **Kotlin:** `ui/LaTeXValueAnnotator.kt`
- **Tests:** none
- **Strings:** literals in `ui/LaTeXValueAnnotator.kt`
- **VS Code:** Merged into one hover provider with MAN-23 (VS Code shows one hover per position). Proposed: a decoration for stale value macros (background tint, theme colour `editorWarning.background`) in addition, because the plan lists "stale value highlighting".
- **Acceptance:** Hover over `\acadusvalue{acc}`: the popup shows `acc = 0.924` and `out/metrics.json`. Hover over a macro whose output is missing: it shows the "not yet computed" text.
- **Owner:** E2
- **Plan status:** Same

### MAN-23 Documentation hover for values
- **Feature:** The documentation popup (hover or quick doc) on a `\acadusvalue{id}` shows a definition block with `**id**` and, when computable, ` = <value>` in code style, and a content block: `Unknown artifact, check manifest.yaml` when the id is not a declared VALUE artifact; `Value from <artifact path>` when a value exists; `Not yet computed, run **Regenerate All Stale**` otherwise. The popup works on the cursor element inside a `.tex` file only (it checks the file extension), also when TeXiFy resolves the macro to its definition in `acadus.sty`, and it is registered for both plain text and LaTeX.
- **Kotlin:** `ui/LaTeXValueDocumentationProvider.kt`
- **Tests:** none
- **Strings:** literals in `ui/LaTeXValueDocumentationProvider.kt`
- **VS Code:** `vscode.languages.registerHoverProvider` for `latex` and `tex` language ids; works without any LaTeX extension. Same texts. Plan: Same.
- **Acceptance:** Hover each of: a known value macro (shows id, value, `Value from <path>`), an unknown id (`Unknown artifact, check manifest.yaml`), a value whose output file is missing (`Not yet computed, run Regenerate All Stale`).
- **Owner:** E2
- **Plan status:** Same

### MAN-24 Inlay hints with the bound value
- **Feature:** After each `\acadusvalue{id}` whose artifact is a declared VALUE with a computable current value, a rounded inline hint `= <value>` appears right after the closing brace. Nothing is shown for unknown ids, figures or values not yet computed. The hint list is registered as "Acadus: LaTeX value binding source" with the preview text `The accuracy was \acadusvalue{acc} on the test set.` and has no settings. Registered for LaTeX only. The same leaf-based caveat as MAN-21 applies.
- **Kotlin:** `ui/LaTeXValueInlayHintsProvider.kt`
- **Tests:** none
- **Strings:** `Acadus: LaTeX value binding source` (literal, the hints group name)
- **VS Code:** `InlayHintsProvider` for latex files, hint label `= value`, position after the closing brace; honour `editor.inlayHints.enabled`. Plan: Same.
- **Acceptance:** A line `Accuracy was \acadusvalue{acc}.` shows `= 0.924` after the brace. Changing the producer output and regenerating updates the hint without reopening the file.
- **Owner:** E2
- **Plan status:** Same

### MAN-25 Stale artifact inspection
- **Feature:** A warning is reported on each figure comment and each value macro (the whole macro text, by exact element match) in `.tex` files. Unknown id: `Unknown artifact id: {0}`. Reasons INPUT_CHANGED, FINGERPRINT_VERSION, OUTPUT_MISSING, NEVER_PRODUCED: `Artifact is out of date with its producing code`. VALUE_MISMATCH: `Value does not match its source artifact`. OUTPUT_DRIFTED: `Output changed outside Acadus`. NONE: no problem. All are warnings. Enabled by default, group "Acadus", display name "Acadus: stale or mismatched LaTeX managed element". The Alt+Enter fix is MAN-27. (The bundle key `inspection.unmatchedAnchor` is defined and unused.)
- **Kotlin:** `inspection/LaTeXStaleArtifactInspection.kt`, `engine/StalenessDetector.kt`
- **Tests:** `LaTeXStaleArtifactInspectionTest` (`testAnUnknownValueIdIsReportedOnTheWholeMacro`, `testAValueThatWasNeverProducedIsReportedAsOutOfDate`, `testAFigureCommentWithAnUnknownIdIsStillReported`, `testTextThatMerelyMentionsTheMacroIsLeftAlone`)
- **Strings:** `inspection.unknownArtifactId`, `inspection.staleArtifact`, `inspection.valueMismatch`, `stale.outputDrifted`
- **VS Code:** `DiagnosticCollection` named `acadus` with severity Warning, range over the whole macro or comment, diagnostic code equal to the staleness reason, updated on the staleness events. Also listed in the Problems panel. Plan: Same (diagnostics).
- **Acceptance:** The four test scenarios as extension tests: unknown id gives `Unknown artifact id: nope` on the whole `\acadusvalue{nope}`; a never-produced value gives `Artifact is out of date with its producing code`; a figure comment with an unknown id gives the unknown-id warning; prose that merely mentions `\acadusvalue` inside another word or a longer string gives nothing.
- **Owner:** E2
- **Plan status:** Same

### MAN-26 Superseded result inspection and fix
- **Feature:** For a `\acadusvalue{id}` whose artifact comes from an experiment (an aggregate statistic or a pinned run), a warning appears when newer finished runs of that configuration exist: `This value comes from experiment '<id>', configuration <cfg>, but <n> newer finished run(s) of that configuration exist(s) (the latest ended <time or "at an unknown time">).` The quick fix is named `Update to the latest result`: in a cancellable background task titled `Acadus: updating <id> to the latest result` it re-aggregates or re-points the artifact (`ExperimentPromotion.updateToLatest`) and ends with a notification titled `Experiment result` (information on success with the returned message, warning with the exception message or `The update failed.`). The supersession rule itself is specified in `ideation-experiments.md`.
- **Kotlin:** `inspection/LaTeXSupersededResultInspection.kt`, `engine/ExperimentValues.kt`, `engine/ExperimentPromotion.kt`
- **Tests:** `LaTeXSupersededResultInspectionTest` (`testAValueFromAnUpToDateAggregateHasNoWarning`, `testANewerFinishedRunGivesAWarningOnTheMacroWithAFixThatUpdatesIt`, `testTheFixAggregatesAgainAndTheWarningGoes`, `testAValueThatDoesNotComeFromAnExperimentIsLeftAlone`), `ExperimentSupersessionTest`
- **Strings:** literals in `inspection/LaTeXSupersededResultInspection.kt` and `engine/ExperimentValues.kt`
- **VS Code:** Diagnostic (warning, source `acadus`, code `superseded`) with a code action `Update to the latest result` (quick fix kind). Plan: Same.
- **Acceptance:** Promote an aggregate statistic, run another seed of the same configuration to completion: the macro gets the warning; the code action re-aggregates and the warning disappears; the notification text appears.
- **Owner:** E2
- **Plan status:** Same

### MAN-27 Regenerate quick fix (intention)
- **Feature:** An intention named `Regenerate and Propagate` (family "Acadus", `action.regenerateElement`) is offered on a `.tex` line (not only at the caret token) that contains a figure comment or value macro whose artifact is known and whose staleness is anything but NONE; the first match on the caret's line is used. Running it queues a cancellable background task named `Regenerate and Propagate` that regenerates the owning producer and then opens the rewrite approval flow with the result.
- **Actions:** Acadus.RegenerateElement
- **Kotlin:** `intention/RegenerateIntention.kt`, `ui/RewriteApprovalFlow.kt`
- **Tests:** none
- **Strings:** `action.regenerateElement`
- **VS Code:** A code action (kind `quickfix`) attached to the diagnostics of MAN-25, invoking `acadus.regenerateElement` for that artifact. Plan: Same (code actions).
- **Acceptance:** On a stale macro line, the lightbulb offers `Regenerate and Propagate`; choosing it runs the producer with progress, then shows the rewrite review if a rewrite was proposed.
- **Owner:** E2
- **Plan status:** Same

### MAN-28 Bind as Figure (editor action)
- **Feature:** `Acadus: Bind as Figure` appears in the editor context menu and the Tools menu and is enabled only in a `.tex` editor whose caret line contains `\includegraphics` (regex `\\includegraphics(\[.*?])?\{.*?}`). It lists the declared FIGURE artifacts as `<id> (<path>)` in a popup titled `Bind Image to Figure Artifact`; picking one inserts `% acadus:figure id=<id>` followed by a newline at column 0 of the caret line (no indentation, no check for an existing binding) in one undoable command, then saves the document. With no figure artifacts declared it shows the message `No figure artifacts declared. Use Alt+Enter on a Python call to declare one first.` (title `Acadus`). The MCP tool `acadus_bind_figure` differs: it keeps the line's indentation and refuses a line that is already bound.
- **Actions:** Acadus.BindFigure
- **Kotlin:** `actions/BindFigureAction.kt`, `mcp/ManuscriptToolset.kt`
- **Tests:** none for the action
- **Strings:** `Acadus: Bind as Figure`, `Bind Image to Figure Artifact`, the info message above (literals in `BindFigureAction.kt`)
- **VS Code:** Command `acadus.bindFigure`, `editor/context` with `when: editorLangId == latex && acadus.caretOnIncludegraphics` (a context key set on selection changes) and a Quick Pick. Proposed: also insert the line's indentation and skip a line already preceded by a binding, matching the MCP tool, and record the difference in `PORT_NOTES.md`.
- **Acceptance:** Caret on `\includegraphics{figures/loss.pdf}`, run the command, pick `fig_loss`: the line above is `% acadus:figure id=fig_loss` and the file is saved; undo removes it in one step. On a line without `\includegraphics` the command is not offered. With no figure artifacts the info message appears.
- **Owner:** E2
- **Plan status:** Same

### MAN-29 Formatting toggles: wrap and unwrap semantics
- **Feature:** Bold (`\textbf`), italic (`\textit`) and underline (`\underline`) toggles share one algorithm for the selection `[start, end]` (equal to the caret offset when nothing is selected), with `prefix = \cmd{`. (1) When the selected text starts with the prefix, ends with `}` and is at least as long as prefix plus one, the selection is replaced by its inner text and stays selected. (2) Otherwise, find the innermost unmatched `{` before `start` (a backward scan counting braces; escaped braces and comments are not treated specially). When the text ending at that brace is exactly the prefix and the matching `}` (forward scan) lies at or after `end`, delete that closing brace and the prefix, and shift the selection or caret left by the prefix length; no nesting is ever added in this case. (3) With no selection, insert `\cmd{}` and put the caret between the braces. (4) Otherwise replace the selection by prefix, text and `}` and select the inner text. Each edit is one undoable command. Quirks to keep: rule (1) also fires for a selection like `\textbf{a} b \textbf{c}` (inner text `a} b \textbf{c`); and only the innermost brace group counts, so a caret inside `\emph{..}` inside `\textbf{..}` wraps again.
- **Actions:** Acadus.ToggleBold, Acadus.ToggleItalic, Acadus.ToggleUnderline
- **Kotlin:** `actions/LatexInlineStyleAction.kt`, `actions/LatexBraceUtils.kt`
- **Tests:** `LatexInlineStyleActionTest` (`testBoldWrapsSelection`, `testBoldUnwrapsInnerSelectionOfAlreadyBoldedText`, `testBoldUnwrapsWhenWholeMacroSelected`, `testItalicWrapsSelection`, `testUnderlineTogglesBackAndForth`, `testBoldUnwrapsWhenCaretInsideWithNoSelection`, `testBoldUnwrapsWhenSelectionIsSubsetOfInnerText`, `testBoldDoesNotNestWhenRetoggledWithoutSelection`)
- **Strings:** `Acadus: Toggle Bold`, `Acadus: Toggle Italic`, `Acadus: Toggle Underline` (literals)
- **VS Code:** Commands `acadus.toggleBold`, `acadus.toggleItalic`, `acadus.toggleUnderline` implemented as `TextEditor.edit` on all selections (the Kotlin action handles only the primary caret; keep the single-selection behaviour as the baseline and add multi-cursor as an extension). Plan: Changed (keybinding conflict, D10).
- **Acceptance:** Port the eight tests as extension tests with the exact input and output strings (for example `hello <selection>world</selection> end` becomes `hello \textbf{world} end`; `\textbf{<caret>}`-style caret cases per the tests). Undo after each toggle restores the text in one step.
- **Owner:** E2
- **Plan status:** Changed

### MAN-30 Link toggle
- **Feature:** `Acadus: Toggle Link` wraps the selection in `\href{<url>}{<selection>}`. Order of checks: (1) a selection that is a whole `\href{url}{text}` (regex `^\\href\{[^{}]*}\{(.*)}$`, dot matches newline) is replaced by `text`; (2) a selection or caret inside the text argument of an existing `\href{url}{...}` (looking back at most 2000 characters before the enclosing `{` for `\href{url}{`, closing brace at or after the selection end) is unwrapped, dropping the URL; (3) otherwise an input dialog titled `Acadus: Insert Link` with the prompt `Enter URL:` and initial value `https://` is shown, and cancelling aborts; with a selection it becomes `\href{url}{selection}` with the text selected, without a selection `\href{url}{}` is inserted and the caret placed before the final brace.
- **Actions:** Acadus.ToggleLink
- **Kotlin:** `actions/LinkToggleAction.kt`, `actions/LatexBraceUtils.kt`
- **Tests:** `LatexInlineStyleActionTest` (`testLinkWrapsSelectionWithGivenUrl`, `testLinkUnwrapsWhenCaretInsideWithNoSelection`)
- **Strings:** `Acadus: Toggle Link`, `Acadus: Insert Link`, `Enter URL:` (literals)
- **VS Code:** Command `acadus.toggleLink`, `window.showInputBox({ title: 'Acadus: Insert Link', prompt: 'Enter URL:', value: 'https://' })`. Plan: Changed.
- **Acceptance:** Select `world`, run, enter `https://example.com`: text becomes `\href{https://example.com}{world}` with `world` selected. Run again with the caret inside: back to `world`. Escape in the input box leaves the text unchanged.
- **Owner:** E2
- **Plan status:** Changed

### MAN-31 Formatting actions: availability, menus and shortcuts
- **Feature:** The four toggles are enabled and visible only when an editor is open on a file with extension `tex` (case-insensitive). They sit in the editor context menu group `Acadus.EditorPopupGroup` (after Bind as Figure and a separator). Default shortcuts: bold Ctrl+Shift+B (macOS Cmd+Shift+B), italic Ctrl+I (Cmd+I), underline Ctrl+U (Cmd+U), link Ctrl+Alt+Shift+R (Cmd+Alt+Shift+R). The reasons for these choices (collisions with Go to Declaration and others) are in `plugin.xml`.
- **Actions:** Acadus.ToggleBold, Acadus.ToggleItalic, Acadus.ToggleUnderline, Acadus.ToggleLink
- **Kotlin:** `actions/LatexInlineStyleAction.kt`, `actions/LinkToggleAction.kt`, `src/main/resources/META-INF/plugin.xml`
- **Tests:** none for availability
- **Strings:** n/a
- **VS Code:** Keybindings with `when: editorTextFocus && editorLangId == latex`. Cmd+Shift+B is VS Code's Run Build Task on macOS (Ctrl+Shift+B on Windows and Linux), so one binding must move (decision D10); details and the full conflict list are in `actions.md`. Plan: Changed.
- **Acceptance:** In a `.tex` file the toggles appear in the context menu and respond to their chords; in a `.py` file the chords keep their VS Code meaning and the commands are not offered in the menu.
- **Owner:** E1
- **Plan status:** Changed

### MAN-32 TeXiFy dependency and VS Code equivalent
- **Feature:** Without TeXiFy IDEA the IDE still provides: binding parsing and graph, propagation, compile, the split editor and PDF preview, SyncTeX, the PDF viewer, the formatting toggles, Bind as Figure, and the documentation popup (registered for plain text). Only with TeXiFy: gutter markers (MAN-21), value tooltip (MAN-22), documentation popup in LaTeX PSI, inlay hints (MAN-24), the two inspections (MAN-25, MAN-26) and the Regenerate intention (MAN-27).
- **Kotlin:** `src/main/resources/META-INF/acadus-texify.xml`, `src/main/resources/META-INF/plugin.xml`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** No prerequisite extension: all of the above are provided by the extension for files whose language id is `latex` or `tex` (VS Code's built-in LaTeX support is enough) and coexist with LaTeX Workshop. Plan: Changed, fewer prerequisites.
- **Acceptance:** In a clean VS Code profile with no LaTeX extension, a `.tex` file with a known stale macro shows the gutter marker, hover, inlay hint and warning.
- **Owner:** E2
- **Plan status:** Changed

### MAN-33 TeXiFy install suggestion
- **Feature:** At startup, in a project with a `.tex` file within four folder levels and without TeXiFy, a one-time notification titled `Install TeXiFy IDEA for full LaTeX support` says `TeXiFy adds gutter markers, inspections, and value hints in .tex editors. The PDF preview works without it.` with actions `Install TeXiFy IDEA` (opens the Marketplace page) and `Don't show again` (sets `texifySuggestionDismissed`).
- **Kotlin:** `startup/AcadusStartupActivity.kt` (`maybeSuggestTexify`), `settings/AcadusProjectSettings.kt`
- **Tests:** none
- **Strings:** literals in `startup/AcadusStartupActivity.kt`
- **VS Code:** Not supported: nothing to suggest, since no extra extension is needed.
- **Acceptance:** n/a (no notification appears on opening a LaTeX project in VS Code).
- **Owner:** E1
- **Plan status:** Not supported

### MAN-34 Missing values file hint
- **Feature:** On project open, when `.tex` bindings exist, the manifest has producers, the generated values file does not exist, and the hint was not dismissed, a warning notification titled `Acadus values file not generated yet` says `Your manuscript references \acadusvalue{...}, but <path> doesn't exist, so those references show as placeholders. Run propagation to generate it.` with actions `Generate Now` (performs `Acadus.RegenerateAllStale`) and `Don't ask for this project` (sets `missingValuesFileDismissed`). The notification is also listed in `cross-cutting.md`.
- **Actions:** Acadus.RegenerateAllStale
- **Kotlin:** `startup/AcadusStartupActivity.kt` (`maybePromptMissingValuesFile`), `settings/AcadusProjectSettings.kt`
- **Tests:** none
- **Strings:** literals in `startup/AcadusStartupActivity.kt`
- **VS Code:** Notification with the same text and actions; the dismissal is stored in workspace state (`acadus.missingValuesFileDismissed`), not in a shared file. Plan: Same.
- **Acceptance:** Open the iris example with the values file deleted: the notification appears once; `Generate Now` writes the file; `Don't ask for this project` suppresses it on the next open.
- **Owner:** E1
- **Plan status:** Same

## Root document detection

### MAN-35 Manuscript root document
- **Feature:** `findRootDocument()` (used for compile, citation checks and the `.bib` lookup) is project-wide and picks, in order: the configured root document setting when the file exists and is not a directory (path relative to the project root; a missing file falls through to detection); the first `.tex` file (walk order) that has a `% !TEX root = <path>` comment, resolved against that file's folder and then the project root (only that first file with a comment is consulted: when its target cannot be resolved the step yields nothing and detection continues with the next step); the first `.tex` file containing `\documentclass`. The magic comment is `%\s*!TEX\s+root\s*=\s*(.+)`, case-insensitive, the rest of the line trimmed.
- **Kotlin:** `engine/latex/LaTeXProjectService.kt` (`findRootDocument`, `configuredRootDocument`, `findByMagicComment`, `findByDocumentClass`)
- **Tests:** `engine/latex/LaTeXProjectServiceTest` (`testConfiguredRootDocumentWinsOverDetection`, `testMissingConfiguredRootFallsBackToDetection`)
- **Strings:** n/a
- **VS Code:** Same logic in core over `ProjectTree`.
- **Acceptance:** The two tests as vitest cases. Also: with no setting, two `.tex` files with `\documentclass`, the first in walk order wins; a first file with a magic comment pointing at a missing file is skipped and the first `\documentclass` file is used; a second file's magic comment is never consulted.
- **Owner:** C3
- **Plan status:** Same

### MAN-36 Root document for a given file
- **Feature:** `resolveRootFor(file)` is used by the preview and SyncTeX for the PDF a `.tex` file belongs to: (1) the file's own `% !TEX root` comment, resolved against the file's folder then the project root, when the target exists; (2) the configured root document setting when that file exists; (3) the first `.tex` file with `\documentclass` (other than the file itself) whose include closure contains the file; (4) the file itself when it has `\documentclass`; otherwise null. Callers fall back to `findRootDocument()`.
- **Kotlin:** `engine/latex/LaTeXProjectService.kt` (`resolveRootFor`, `findAllRootFiles`)
- **Tests:** `engine/latex/LaTeXProjectServiceTest.testFileMagicCommentStillWinsForThatFile`
- **Strings:** n/a
- **VS Code:** Same.
- **Acceptance:** The test as vitest. A chapter included from `book.tex` resolves to `book.tex` with no magic comment and no setting; a standalone file with `\documentclass` resolves to itself.
- **Owner:** C3
- **Plan status:** Same

### MAN-37 Include closure
- **Feature:** The closure of a root file follows `\input{p}`, `\include{p}`, `\subfile{p}` (regex `\\(?:input|include|subfile)\s*\{([^}]+)\}`) and `\import{dir}{file}`, `\subimport{dir}{file}`; `.tex` is appended when the path does not end in it; each path resolves against the including file's folder, then the project root; directories and missing files are ignored; cycles are cut by a visited set. Includes inside comments or conditionals are followed as written. The closure feeds the compile-inputs hash (MAN-48) and root resolution.
- **Kotlin:** `engine/latex/LaTeXProjectService.kt` (`resolveIncludedFiles`, `collectIncludes`)
- **Tests:** none direct
- **Strings:** n/a
- **VS Code:** Same. Add tests for a cycle, `\import` with an empty dir, and a path with spaces.
- **Acceptance:** A root with `\input{sections/intro}` and `\include{sections/results}` yields root, intro and results; a file including itself terminates.
- **Owner:** C3
- **Plan status:** Same

## Compiling

### MAN-38 Engine command lines
- **Feature:** The engine setting selects the command: `latexmk -pdf -interaction=nonstopmode -synctex=1 <root>.tex`; `pdflatex -interaction=nonstopmode -synctex=1 -file-line-error <root>.tex`; `xelatex` and `lualatex` the same with their names. The process runs in the root document's folder with the parent environment of a console (the user's shell PATH). No output directory option is used, so the PDF, `.log`, `.aux`, `.bbl`, `.blg` land next to the root file. pdflatex, xelatex and lualatex run once (no bibtex or rerun). If the engine executable is not found (`<exe> --version` probe), the compile fails with the stderr text `LaTeX engine not found`; if there is no root document, `No root document found`; with neither a root folder nor a project base, `No working directory`.
- **Kotlin:** `engine/latex/LaTeXCompilationService.kt` (`buildCommandLine`, `compile`)
- **Tests:** `LaTeXCompilationTest` (`testBuildCommandLineLatexmk`, `testBuildCommandLinePdflatex`, `testBuildCommandLineXelatex`, `testBuildCommandLineLualatex`)
- **Strings:** literals above
- **VS Code:** Same argument lists through the `ProcessRunner` seam; the shell environment is resolved as for other tools (risk R6 in the plan). Plan: Same.
- **Acceptance:** Unit tests assert the argument vectors and working directory per engine. An integration test (opt-in) compiles the iris example to a PDF.
- **Owner:** C3
- **Plan status:** Same

### MAN-39 Compile sequence and latexmk cache retry
- **Feature:** `compile` does: ensure style files (MAN-14), ensure the values file (MAN-11), set progress text `Compiling <root>.tex...`, with the latexmk engine on macOS use an existing thin biber copy from the start (MAN-44), run the process with the timeout `executionTimeoutSeconds` (default 300 s), and when the exit code is nonzero and the stdout contains `gave an error in previous invocation` delete `<root>.fdb_latexmk` and `<root>.fls`, set progress text `Clearing stale build cache and recompiling…` and run once more. Then diagnose the bibliography (MAN-43), read `<root>.log` (if present) through the log parser (MAN-41), refresh `pdf`, `aux`, `log`, `bbl`, `blg` in the file system, and prepend the bibliography failure message as the first ERROR entry. A process that throws yields exit code 1 with stderr `Compilation failed: <message>`. The progress indicator is used only for text; cancellation does not stop the process (it ends at the timeout), and the timeout is not reported as a distinct condition.
- **Kotlin:** `engine/latex/LaTeXCompilationService.kt`
- **Tests:** `BibliographyCompileTest`, `LaTeXCompilationTest`
- **Strings:** progress texts above (literals)
- **VS Code:** Same sequence. Proposed: honour the cancellation token by killing the process tree (a deliberate improvement, to be recorded in `PORT_NOTES.md`); report a timeout as `LaTeX timed out after N seconds`.
- **Acceptance:** With a fake runner returning stdout containing `gave an error in previous invocation` and exit 12 on the first call, the service deletes the two cache files and calls the runner again; the second result is the one returned.
- **Owner:** C3
- **Plan status:** Same

### MAN-40 Compile result and success rule
- **Feature:** `CompilationResult` holds exit code, parsed log entries, stdout, stderr, duration and an optional bibliography failure. `pdfProduced` is true when the exit code is 0 or the stdout contains `Output written on` (so a document with TeX errors that still wrote a PDF counts as produced). `success` is `pdfProduced` and no bibliography failure. `errors` and `warnings` are the entries by severity.
- **Kotlin:** `engine/latex/LaTeXCompilationService.kt` (`CompilationResult`)
- **Tests:** `BibliographyCompileTest` (`testUnaffectedCompilesBehaveAsBefore`, `testABibtexErrorIsACompileError`)
- **Strings:** n/a
- **VS Code:** Same type in core.
- **Acceptance:** Table test of (exit code, stdout, bibliography failure) combinations against `success`.
- **Owner:** C3
- **Plan status:** Same

### MAN-41 Log parsing
- **Feature:** The `.log` yields, in this order of kinds: ERROR for each line `! <message>` (message trimmed; the line number is the first later line starting `l.<n> `, which may belong to a later error); WARNING `Undefined reference: <key>` for `LaTeX Warning: Reference \`key' on page N undefined`; WARNING `Undefined citation: <key>` likewise for citations; WARNING `Overfull box (<size>)` with the line number for `Overfull \hbox|\vbox (<size>) ... at line(s) N`. Entries never carry a file name. Underfull boxes and other warnings are not reported. The MCP result lists at most 30 warnings and a count.
- **Kotlin:** `engine/latex/LaTeXLogParser.kt`, `mcp/ManuscriptToolset.kt`
- **Tests:** `LaTeXCompilationTest` (`testParseLatexError`, `testParseMultipleErrors`, `testParseUndefinedReference`, `testParseUndefinedCitation`, `testParseOverfullBox`, `testParseCleanLog`, `testParseMixedLog`)
- **Strings:** message formats above
- **VS Code:** Same parser in core; Proposed: surface errors as Problems-panel diagnostics on the file and line when a line is known (the root document when no file is known), source `acadus-latex`, so compile errors are navigable.
- **Acceptance:** The seven tests as vitest cases with the same log fixtures.
- **Owner:** C3
- **Plan status:** Same

### MAN-42 Compile failure summary
- **Feature:** The one line shown when a compile fails: the first parsed error as `Line <n>: <message>` (without the prefix when no line); otherwise the first `! ` line of stdout plus stderr with the line number from an `l.<n>` line within the next six lines; otherwise the first stderr line that mentions `error` or `failed` (case-insensitive) after dropping latexmk boilerplate (`Sometimes, the -f option`, `Use the -f option`, `Collected error summary`), else the first remaining stderr line; else `LaTeX did not produce a PDF; open the log for details.`
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt` (`failureSummary`)
- **Tests:** `engine/latex/CompileFailureSummaryTest` (`testAParsedErrorWins`, `testTheTexErrorLineAndItsLineNumberAreUsed`, `testLatexmkBoilerplateIsSkipped`, `testNothingUsefulFallsBackToTheLog`)
- **Strings:** literals above
- **VS Code:** Same function in core.
- **Acceptance:** The four tests as vitest cases.
- **Owner:** C3
- **Plan status:** Same

### MAN-43 Bibliography failure diagnosis
- **Feature:** latexmk exits with a PDF when only biber or bibtex fails. The compile reads latexmk's stdout plus stderr and this run's `<root>.blg` (only when the file's mtime is at most 1 s older than the run start, so a stale log is not blamed) to find the failing tool: `Latexmk: Error return from '<tool>...'` or the first tool named in the `Collected error summary` block, or biber when the lipo failure text is present. Tools: biber, bibtex8, bibtexu, upbibtex, pbibtex, bibtex. Detail: for biber the first `ERROR - <text>` in the `.blg` or output; for bibtex the first of `I couldn't open ...`, `I found no ...`, `...---line N of file ...`, `Repeated entry---...`, `Illegal, ...` in the `.blg` (warnings never count); else latexmk's summary line text. The message is `Biber failed, so citations in the PDF may be undefined: <detail>` (or `BibTeX failed, ...`; `.` without detail) and becomes the first ERROR of the result and the `bibliographyFailure` that makes `success` false. A missing `.bib` that latexmk itself vetoes is not a failure.
- **Kotlin:** `engine/latex/LaTeXBibliographyBackend.kt`, `engine/latex/LaTeXCompilationService.kt` (`diagnoseBibliography`)
- **Tests:** `engine/latex/BibliographyBackendDiagnosisTest` (7 tests), `engine/latex/BibliographyCompileTest` (`testABibtexErrorIsACompileError`, `testAStaleBlgFromAnEarlierRunIsNotBlamed`, `testUnaffectedCompilesBehaveAsBefore`)
- **Strings:** message formats above (literals)
- **VS Code:** Same diagnosis in core.
- **Acceptance:** The ten tests as vitest cases. Manual: a project citing a missing `.bib` with the biblatex backend yields a failed compile whose notification quotes biber's `Cannot find 'refs.bib'!` line.
- **Owner:** C3
- **Plan status:** Same

### MAN-44 Thin biber copy (macOS)
- **Feature:** On macOS with the latexmk engine, when the diagnosis reports that universal biber could not unpack itself (`biber: extracting <arch> binary with lipo failed`), Acadus makes a thin copy of the first executable `biber` on PATH (symlinks resolved, only when it is a Mach-O fat binary) with `/usr/bin/lipo <biber> -thin <arch> -output <tmp>` (arch from `os.arch`: arm64 or x86_64; unknown arch is unavailable), checks `<tmp> --version` prints `biber version`, moves it atomically to `~/Library/Caches/Acadus/biber/<16 hex of sha256(path|size|mtime|arch)>/biber`, puts that folder first on latexmk's PATH, clears the latexmk cache and compiles again with progress text `Biber could not start; compiling with a thin copy of it…`. A later compile uses an existing copy from the start without any process. Failure to prepare appends `Acadus could not work around it: <reason>.` to the message. A `.latexmkrc` that sets `$biber` still takes precedence. Does nothing off macOS, for other engines, or for a non-universal biber. The lipo explanation text is `TeX Live ships biber for macOS as a universal binary that unpacks its native slice on every run with \`lipo -extract_family\`, which the lipo in recent Xcode versions no longer accepts. A thin copy made with \`lipo <biber> -thin <arch> -output <file>\` runs normally.` and the failure message begins `Biber could not start, so every citation in the PDF is undefined.`
- **Kotlin:** `engine/latex/BiberThinCopy.kt`, `engine/latex/LaTeXCompilationService.kt`, `engine/latex/LaTeXBibliographyBackend.kt`
- **Tests:** `engine/latex/BiberThinCopyTest` (7 tests), `engine/latex/BibliographyCompileTest` (`testALipoFailureIsWorkedAroundWithAThinBiber`, `testLaterCompilesUseTheThinBiberFromTheStart`, `testALipoFailureWithoutAWorkaroundIsAReadableCompileError`, `testOtherEnginesNeverUseTheWorkaround`)
- **Strings:** literals above
- **VS Code:** Same, with the cache under the same `~/Library/Caches/Acadus/biber/` path (it is shared with the IDE plugin, which is safe because the key hashes the biber identity; the folder is not part of `.acadus/`). Plan: Same.
- **Acceptance:** The eleven tests as vitest cases with fake process runners. Manual on macOS with Xcode 27: a biblatex project compiles and the cache folder holds `biber`.
- **Owner:** C3
- **Plan status:** Same

### MAN-45 Toolchain checks and install pointers
- **Feature:** `validate(engine)` runs `<exe> --version` (5 s) and reports found with the first non-blank line (stdout, else stderr), or not found with `<exe> not found on PATH` or `<exe> did not respond`. `validateBibliographyBackend(tool)` runs `<tool> --version` (30 s): not found gives `<tool> not found on PATH; only projects using biblatex with backend=biber need it` (or `\bibliography with BibTeX` for bibtex); the lipo failure triggers the thin-copy path and reports found with the cache path, or not found with the reason; otherwise `<tool> --version failed: <line>` on a nonzero exit. `installUrl()` is `https://tug.org/mactex/` on macOS, `https://miktex.org/download` on Windows and `https://tug.org/texlive/` elsewhere. `resolveToolchainSignature()` returns `<engine lowercase>:<first version line | unknown | unavailable>` (5 s timeout) and is currently used only by tests. The Settings page and the setup wizard have `Validate` and `Download / Install` buttons beside the engine picker (info dialog `Found: <detail>` or warning `Not found on PATH. <detail>`, both titled `Acadus: LaTeX toolchain check`, with the comment `Validate checks that the selected engine is on PATH. Install opens the official download page for this platform if nothing is found.`).
- **Kotlin:** `engine/latex/LaTeXToolchainCheck.kt`, `settings/LaTeXEngineRow.kt`, `settings/AcadusConfigurable.kt`, `ui/AcadusSetupWizardDialog.kt`, `engine/latex/LaTeXCompilationService.kt` (`resolveToolchainSignature`)
- **Tests:** `LaTeXCompilationTest.testToolchainSignature`
- **Strings:** literals above
- **VS Code:** A `Validate` link in the settings webview section and the walkthrough step, plus the compile-time error. `acadus_check_environment` (see `agents.md`) reports the same. Plan: Same.
- **Acceptance:** With `latexmk` removed from PATH, Validate reports `latexmk not found on PATH` and Download opens the platform URL; with it present, the first version line is shown.
- **Owner:** C3
- **Plan status:** Same

### MAN-46 Bibliography declaration helper
- **Feature:** `LaTeXBibliographyCheck` reads sources for `\bibliography{a,b}` and `\addbibresource[opts]{file}`; `isDeclared(sources, "references.bib")` compares names with `.bib` stripped; `declaredBibFiles` returns the declared files in order with `.bib` appended where missing, duplicates removed. Used by reference management (see `references.md`) and the `.bib` lookup.
- **Kotlin:** `engine/latex/LaTeXBibliographyCheck.kt`
- **Tests:** `engine/latex/LaTeXBibliographyCheckTest`
- **Strings:** n/a
- **VS Code:** Same in core.
- **Acceptance:** `\bibliography{refs,extra}` gives `["refs.bib","extra.bib"]`; `\addbibresource[location=remote]{x.bib}` gives `["x.bib"]`.
- **Owner:** C3
- **Plan status:** Same

## Compile results, PDF currency and settings

### MAN-47 Compile result notifications
- **Feature:** After a compile started by Acadus the previous compile notification is expired and one new one is shown (group "Acadus"). Success with exit code 0: `LaTeX compiled successfully` (information) with action `Open PDF` when the PDF exists. PDF produced but errors logged (exit code nonzero): title `LaTeX compiled with errors, PDF updated` (with ` (<n> errors)` inserted before the comma when more than one), body the first error message or `LaTeX errors (PDF still produced)`, warning type, action `Open PDF`. Failure (no PDF, or a bibliography failure): title `LaTeX compilation failed`, body the failure summary (MAN-42), error type, action `Show log` which opens `<root>.log`; a failed compile with a PDF still refreshes the preview but leaves the compile state stale. On success the project's onboarding flag `onboardingCompiled` is set. Events published: `pdfStateChanged` on success, `compilationFailed(log)` on failure, where the log text is `Errors:` then `Line <n>: <message>` per error, a blank line, `--- stdout ---` plus stdout or `(empty)`, and `--- stderr ---` plus stderr when non-blank.
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt` (`compileAndRecord`, `notify*`, `postCompileResult`, `openCompileLog`, `formatFailureLog`), `engine/AcadusEvents.kt`
- **Tests:** `engine/latex/CompileFailureSummaryTest` (summary only)
- **Strings:** literals above (no bundle keys)
- **VS Code:** `window.showInformationMessage`, `showWarningMessage` and `showErrorMessage` with the same titles and actions (`Open PDF` opens the PDF in the Acadus viewer, `Show log` opens `<root>.log`); the "replace the previous notification" behaviour has no direct equivalent, so also write each result to the `Acadus` output channel and show at most one compile notification at a time (Proposed). The compile log is shown in the preview's error card (MAN-58).
- **Acceptance:** Compile a good document: the success message with `Open PDF`. Compile a document with an undefined control sequence: the warning message with the error count and `Open PDF`. Compile with a failing biber: the error message quoting biber's error and `Show log`.
- **Owner:** E1
- **Plan status:** Same

### MAN-48 PDF currency: compile-inputs hash and state file
- **Feature:** The PDF is current when `.acadus/latex-state.json` records the same `compile_inputs_hash` as the current one. The hash is `sha256:` plus the hex SHA-256 over the bytes of every file in the root document's include closure (MAN-37, in closure order) followed by the generated values file when it exists. Style files, figures and the `.bib` are not part of it, so changing them does not mark the PDF out of date (documented as an approximation that errs toward over-notifying only for `.tex` and values changes). The state file is pretty-printed JSON with keys `compile_inputs_hash`, `compiled_at_iso` (ISO instant of the save) and `pdf_path` (project-relative path of the root's PDF, empty when absent); unknown keys are ignored on read, a malformed file counts as absent. It is written only after a successful compile (MAN-40), with parent folders created. With no root document the PDF is reported current. The file is shared with the PyCharm plugin and must stay compatible; the VFS listener ignores changes to it.
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt` (`computeCompileInputsHash`, `loadState`, `saveState`, `isPdfCurrent`, `findPdfPath`), `startup/AcadusVfsListener.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Same file and rules (listed in `on-disk.md`), hash computed off the hot path. The pretty-printer should match `kotlinx.serialization` pretty print (4-space indent, `"key": value`); the PyCharm plugin reads either spelling because it parses JSON.
- **Acceptance:** Compile successfully: the state file exists with a `sha256:` hash. Edit an included chapter: the preview banner appears (MAN-55). Recompile: it disappears. Delete the file: the banner appears.
- **Owner:** C3
- **Plan status:** Same

### MAN-49 PDF sync modes
- **Feature:** `latexPdfSync` decides what happens when the compile inputs changed against the recorded state: OFF does nothing. NOTIFY (default) shows, once per distinct hash, an information notification titled `Manuscript PDF is out of date with propagated values` with body `Run LaTeX to get the updated numbers in the PDF.` and two actions: `Compile now` (compile if idle, expire the notification) and `Always compile automatically` (sets the project mode to AUTO, compiles, expires). AUTO compiles at once in a background task `Compiling LaTeX manuscript…`. Only one compile runs at a time: a trigger while one runs is dropped, and the MCP compile returns an error text in that case.
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt` (`checkAndAct`, `notifyOutOfDate`, `compileIfIdle`, `compileBlocking`), `settings/AcadusProjectSettings.kt` (`LatexPdfSync`)
- **Tests:** none
- **Strings:** literals above
- **VS Code:** A workspace setting for PDF sync (`off`, `notify`, `auto`, defined in `settings.md`), the same notification texts and buttons through `showInformationMessage`. Plan: Same.
- **Acceptance:** In NOTIFY mode, regenerate a value: the notification appears once; regenerating to the same value again does not repeat it. `Always compile automatically` flips the setting and compiles. In AUTO mode a regeneration compiles without a prompt and two rapid triggers produce one compile. In OFF mode nothing happens.
- **Owner:** E1
- **Plan status:** Same

### MAN-50 What triggers a compile or a currency check
- **Feature:** (a) After a propagation that touched `.tex` bindings: the currency check of MAN-49 runs on a pooled thread. (b) After a debounced (300 ms) batch of file changes that includes any path ending in `.tex` or `.sty`: the same check runs, so in AUTO mode every saved `.tex` or `.sty` change compiles (including the generated values file, whose name ends in `.tex`, which is why a propagation can trigger it twice; the second is stopped by the hash or the single-flight guard). Paths under `.acadus/graph.json`, `.acadus/latex-state.json`, `.acadus/runs/`, `.acadus/exports/` and `.acadus/agent-jobs/` are ignored, and nothing runs in a project without a manifest. (c) Project open: when a root document exists without a sibling PDF, a silent compile starts (skipped in headless and unit-test runs). (d) After Initialize Research Project and the New Project generator: the root document opens and a compile starts. (e) After a template migration is applied. (f) The `Compile` button of the stale banner (MAN-55). (g) The MCP tool `acadus_compile_manuscript`. There is no compile action in the Tools menu or command list.
- **Actions:** Acadus.InitializeProject, Acadus.MigrateTemplate
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt`, `startup/AcadusVfsListener.kt`, `startup/AcadusStartupActivity.kt` (`maybeCompileIfNoPdf`), `newproject/AcadusProjectGenerator.kt`, `actions/InitializeAcadusProjectAction.kt`, `engine/TemplateMigrationService.kt`, `mcp/ManuscriptToolset.kt`, `mcp/ProjectSetupToolset.kt`
- **Tests:** none for the triggers
- **Strings:** n/a
- **VS Code:** Same triggers from the file watcher, activation and commands. Proposed: also a command `acadus.compileManuscript` ("Acadus: Compile Manuscript", status bar item and editor title button), since the IDE offers compile only through the banner and notifications, and parity for users who disable the banner needs a direct way to compile; flag the addition in `PORT_NOTES.md`. When LaTeX Workshop's build-on-save is on, the extension setting that steps aside (decision D2) avoids two compiles.
- **Acceptance:** Open a project with `main.tex` and no PDF: a compile starts without a prompt and a PDF appears. In AUTO mode save a `.tex` file: one compile starts after the debounce. Saving `.acadus/latex-state.json` does not trigger anything.
- **Owner:** E1
- **Plan status:** Same

### MAN-51 Legacy compile-after-propagate setting
- **Feature:** `compileAfterPropagate` exists in `AcadusSettings.State` and `AcadusProjectSettings.State` (default false, seeded from the app copy), has a bundle label `settings.latex.compileAfterPropagate` ("Compile after propagation"), and appears in the MCP settings tool, but nothing in the code reads it: PDF sync mode (MAN-49) replaced it. The Settings page has no row for it.
- **Kotlin:** `settings/AcadusSettings.kt`, `settings/AcadusProjectSettings.kt`, `mcp/SettingsToolset.kt`
- **Tests:** none
- **Strings:** `settings.latex.compileAfterPropagate`
- **VS Code:** Do not add a VS Code setting; the MCP settings tool keeps accepting and reporting the field for schema compatibility (see `agents.md`). Record as dead in `PORT_NOTES.md`.
- **Acceptance:** `acadus_get_settings` still reports `compileAfterPropagate`; no setting of that name appears in VS Code Settings; setting it has no effect.
- **Owner:** E7
- **Plan status:** Not in plan

### MAN-52 LaTeX settings group
- **Feature:** Settings > Tools > Acadus > LaTeX holds: Engine (combo of LATEXMK, PDFLATEX, XELATEX, LUALATEX, with Validate and Download / Install buttons, MAN-45); Root document (`settings.latex.rootDocument`, empty means auto-detect, hint `Leave empty for auto-detection (% !TEX root or \documentclass)`); Generated values file path (`settings.latex.generatedValues`); PDF sync (combo OFF, NOTIFY, AUTO, comment `OFF: never, NOTIFY: show balloon, AUTO: compile automatically`). The execution timeout (seconds, default 300) lives in the Runner group and also bounds each compile. Changing the engine does not mark artifacts stale (CHANGELOG). The setup wizard shows only the engine row. Defaults and storage are in `settings.md`.
- **Kotlin:** `settings/AcadusConfigurable.kt`, `settings/LaTeXEngineRow.kt`, `settings/AcadusProjectSettings.kt`, `settings/AcadusSettings.kt`, `ui/AcadusSetupWizardDialog.kt`
- **Tests:** none for the page
- **Strings:** `settings.latex.group`, `settings.latex.engine`, `settings.latex.rootDocument`, `settings.latex.rootDocumentHint`, `settings.latex.generatedValues`, `settings.executionTimeout`
- **VS Code:** Settings contributions plus a "LaTeX" section in the Acadus settings webview; the engine setting is user scope, the root document, generated values path and PDF sync are workspace-folder scope (decision D1). Plan: Same.
- **Acceptance:** Each of the four settings is present in VS Code Settings with the defaults above; changing the root document makes the next compile use that file; changing the generated values path moves the next write.
- **Owner:** E1
- **Plan status:** Same

## PDF preview

### MAN-53 Split editor for .tex files
- **Feature:** Every `.tex` file opens in a split editor (type id `acadus-latex-preview`, tab title "LaTeX Preview") with the source on the left and the PDF preview on the right; the default text editor is hidden. A toolbar switches between editor only, split and preview only. Each open `.tex` file has its own preview panel, all resolving to the same root PDF.
- **Kotlin:** `ui/latex/LaTeXPreviewFileEditorProvider.kt`, `ui/latex/AcadusLaTeXEditorWithPreview.kt`, `ui/latex/AcadusPdfPreviewEditor.kt`
- **Tests:** none
- **Strings:** `LaTeX Preview`, `PDF Preview` (literals)
- **VS Code:** Command `acadus.openPreviewToSide` ("Acadus: Open PDF Preview to the Side"), an editor title button on `.tex` files (`editor/title`, `when: editorLangId == latex`), and a `WebviewPanel` in `ViewColumn.Beside` bound to the root PDF; the preview opens automatically beside the first `.tex` editor of a session when a setting asks for it. VS Code cannot hide the default editor, so the preview is a side panel, not a split custom editor. Plan: Same (D2, own pdf.js webview).
- **Acceptance:** Run the command from a chapter file: the preview shows the root's PDF. The editor title button toggles the preview. With two `.tex` files open, both previews show the same PDF at the same position (MAN-59).
- **Owner:** E3
- **Plan status:** Same

### MAN-54 PDF resolution and status texts
- **Feature:** On open, on a pooled thread, the preview resolves the root document for its `.tex` file (`resolveRootFor`, else `findRootDocument`) and then `<root folder>/<root base name>.pdf`. While resolving it shows `Resolving PDF…`. With no root: `No root document found. Add a % !TEX root comment or a \documentclass.` With no PDF: `No PDF yet. Compile to preview.` A load failure: `Failed to load PDF: <message>`. The default text of an empty panel is `Open a .tex file to preview its PDF`. After the load the zoom is set to fit width, then the last view position recorded for that PDF is restored (MAN-59). The editor is valid only while its PDF exists. When the first successful compile happens later (`pdfStateChanged` with no PDF loaded), the PDF is resolved and loaded then.
- **Kotlin:** `ui/latex/AcadusPdfPreviewEditor.kt`, `ui/latex/PdfPreviewPanel.kt`
- **Tests:** none
- **Strings:** literals above
- **VS Code:** Same states in the webview, with the same texts.
- **Acceptance:** Delete the PDF and open a `.tex` file: `No PDF yet. Compile to preview.`; after Compile the PDF appears without reopening. A project with no `\documentclass`: `No root document found. ...`. A corrupt PDF: `Failed to load PDF: ...`.
- **Owner:** E3
- **Plan status:** Same

### MAN-55 Out-of-date banner
- **Feature:** A banner above the PDF reads `PDF is out of date with propagated values` with a `Compile` button (hand cursor, link look) when `isPdfCurrent()` is false. It is updated on load, on `propagationCompleted`, on `pdfStateChanged` and when the PDF file changes on disk. The button starts a compile (MAN-49 single-flight). Background colour is a light yellow in light themes and a dark olive in dark themes. Note: the button picks the first open project (`ProjectManager.openProjects.firstOrNull()`), which is wrong with several projects open.
- **Kotlin:** `ui/latex/PdfPreviewPanel.kt` (`StaleBanner`), `ui/latex/AcadusPdfPreviewEditor.kt`
- **Tests:** none
- **Strings:** `PDF is out of date with propagated values`, `Compile` (literals)
- **VS Code:** A banner element in the webview using theme colours (`--vscode-inputValidation-warningBackground`), the button posting a `compile` message to the extension that compiles the workspace folder the preview belongs to (fixes the first-open-project quirk; record in `PORT_NOTES.md`).
- **Acceptance:** Edit an included chapter and save: the banner appears. Click `Compile`: compile runs, banner disappears when the PDF reloads.
- **Owner:** E3
- **Plan status:** Same

### MAN-56 Zoom and fit width
- **Feature:** Toolbar with `−`, a percent label, `+` and `Fit`. Zoom changes by 0.1 per click, clamped to 0.25 through 4.0 (25% to 400%); the label shows `<zoom*100>%` as an integer. `Fit` sets the zoom so the first page's width fills the viewport (minus 8 px margins each side, with the device scale factor taken into account); it is applied on first load. There is no keyboard zoom, no page navigation box and no search. Pages are centred, stacked vertically with an 8 px gap, with a drop shadow and a border.
- **Kotlin:** `ui/latex/PdfPreviewPanel.kt` (`ZoomToolbar`, `setZoom`, `fitWidth`, `PagePanel`)
- **Tests:** none
- **Strings:** `−`, `+`, `Fit` (literals)
- **VS Code:** Same controls in the pdf.js webview (buttons and `Ctrl/Cmd +/-` while the webview is focused as a bonus); the same limits.
- **Acceptance:** Click `+` five times: label reads 150%; click `−` repeatedly: stops at 25%; `Fit` makes the page width match the pane.
- **Owner:** E3
- **Plan status:** Same

### MAN-57 Rendering, caching and memory limits
- **Feature:** Parsing and rendering run off the UI thread: one render thread per panel; a document is loaded as a whole, the old one stays on screen until the new one is ready, and a load that a newer load overtook is discarded. Page sizes are read once per load. Pages render lazily when they intersect the visible clip, at `72 * zoom * deviceScale * 2.5` DPI; a grey placeholder shows until the image arrives. The page image cache holds at most 12 pages and 128 MB (at least the two newest pages are always kept), keyed by page and zoom bucket (zoom rounded down to 0.1); a reload or zoom change clears it and discards in-flight renders. When the preview has been hidden for 30 s its cache is dropped. Reloading the same unchanged file (same length and mtime) is a no-op.
- **Kotlin:** `ui/latex/PdfPreviewPanel.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** pdf.js renders in the webview; mirror the limits: render visible pages only, a bounded page cache, and release canvases when the webview is hidden (`onDidChangeViewState`), with a retain-context policy that does not keep hidden webviews alive. Verified by a manual memory check on a 100-page PDF.
- **Acceptance:** Open a 200-page PDF: first page appears quickly, scrolling stays smooth, memory does not grow with pages scrolled past; hiding the preview for 30 s and showing it again re-renders on demand.
- **Owner:** E3
- **Plan status:** Same

### MAN-58 Reload on change and compile error card
- **Feature:** When the PDF file changes on disk, or after a successful compile, the preview reloads keeping the scroll position and refreshes the banner. When a compile fails the panel shows an error card instead of the PDF: a bold red header `LaTeX compilation failed` and the scrollable monospaced log text (MAN-47); the card is replaced by the PDF at the next successful load.
- **Kotlin:** `ui/latex/AcadusPdfPreviewEditor.kt`, `ui/latex/PdfPreviewPanel.kt` (`reload`, `showCompileError`)
- **Tests:** none
- **Strings:** `LaTeX compilation failed` (literal)
- **VS Code:** A file watcher on the PDF plus an extension event after compile; the webview keeps `scrollTop` across reloads. The error card is a webview state with `<pre>` text.
- **Acceptance:** Scroll to page 5, recompile: the new PDF appears at page 5. Introduce a TeX error that stops output (compile fails): the card with the log appears; fix it and recompile: the PDF returns.
- **Owner:** E3
- **Plan status:** Same

### MAN-59 Shared view position across previews
- **Feature:** The last viewed page and offset for each root PDF (keyed by absolute path) are remembered in memory per project: on every forward-sync scroll and before an inverse-sync navigation. A new preview for another `.tex` file of the same project lands there instead of page 1. Not persisted across restarts.
- **Kotlin:** `engine/latex/LaTeXPdfViewStateService.kt`, `ui/latex/AcadusPdfPreviewEditor.kt`, `ui/latex/AcadusLaTeXEditorWithPreview.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** A per-workspace map in the extension host, with optional persistence in `workspaceState` (Proposed).
- **Acceptance:** Inverse-sync from page 7 into `chapter2.tex`: the preview that opens for `chapter2.tex` shows page 7.
- **Owner:** E3
- **Plan status:** Same

### MAN-60 Standalone PDF viewer
- **Feature:** Opening any `.pdf` file in the project opens it in an Acadus viewer (type id `acadus-pdf-viewer`, tab "PDF Viewer") placed before the default editor, with the same panel, zoom and fit but no banner, no sync and no live reload. It is not registered when the JetBrains Marketplace PDF Viewer plugin (`com.firsttimeinforever.intellij.pdf.viewer.intellij-pdf-viewer`) is installed.
- **Kotlin:** `ui/latex/AcadusPdfFileEditorProvider.kt`, `ui/latex/AcadusPdfFileEditor.kt`
- **Tests:** none
- **Strings:** `PDF Viewer` (literal)
- **VS Code:** A `CustomReadonlyEditorProvider` for `*.pdf` with priority `option` or `default` per a setting; steps aside when the setting says LaTeX Workshop's viewer is preferred (decision D2). Proposed: live reload when the file changes, since a viewer that never reloads is a trap in VS Code, where PDFs are often rebuilt externally.
- **Acceptance:** Open `paper/main.pdf` from the Explorer: it shows in the Acadus viewer; with the preference set to LaTeX Workshop, VS Code's default is used instead.
- **Owner:** E3
- **Plan status:** Same

### MAN-61 First-use preview hint
- **Feature:** The first time a preview editor's component is created in a session, a "Got It" tooltip (id `acadus.gotit.latexpreview`, shown once per user) appears at the top of the PDF pane: `Double-click the PDF to jump to the source line. The caret follows into the PDF automatically.`
- **Kotlin:** `ui/latex/AcadusPdfPreviewEditor.kt`
- **Tests:** none
- **Strings:** literal above
- **VS Code:** A one-time information message or a webview hint, remembered in `globalState`. Proposed; a walkthrough step covers the same text.
- **Acceptance:** The hint appears on the first preview and not on the second preview or after a restart.
- **Owner:** E3
- **Plan status:** Changed

## SyncTeX

### MAN-62 SyncTeX command wrapper
- **Feature:** `isAvailable()` runs `synctex help` once per session (5 s) and treats any exit code except 127 or a launch failure as available; the answer is cached for the session. Forward lookup (`forward(texFile, line, pdf)`): runs `synctex view -i <line>:0:<tex path relative to the PDF's folder> -o <pdf name>` in the PDF's folder (10 s), retries once with the absolute tex path, and accepts the output only when the exit code is 0 and stdout contains `Page:`; parsed fields `Page:`, `x:`, `y:` and `H:` (all four required) become `PdfLocation(page, x, y, height)`. Results are cached in an LRU of 512 keyed by (tex path, line, PDF mtime). Inverse lookup (`inverse(page, x, y, pdf)`): `synctex edit -o <page>:<x>:<y>:<pdf name>` in the PDF's folder (10 s); on exit code 0 the fields `Input:`, `Line:` and `Column:` are parsed (`Input` and `Line` required, column defaults to 0) and the path is made absolute against the project base when it exists there. Both lookups must run off the UI thread. The compile passes `-synctex=1` (MAN-38).
- **Kotlin:** `engine/latex/SyncTeXService.kt`
- **Tests:** none (the parse functions are `internal` and untested)
- **Strings:** n/a
- **VS Code:** Same through `ProcessRunner`; unit tests for `parseViewOutput` and `parseEditOutput` with real `synctex` output captured from a compiled fixture, including a path with spaces, a Windows-style path, and a missing `H:` field. Treat an unavailable `synctex` as a silent no-op (as in the IDE).
- **Acceptance:** With `synctex` on PATH and a compiled fixture, forward lookup for a known line returns a page and y; inverse for a known point returns the file and line. Without `synctex`, the preview works and sync does nothing without an error.
- **Owner:** C3
- **Plan status:** Same

### MAN-63 Forward sync (source to PDF)
- **Feature:** When the caret moves in a `.tex` editor, or the editor is scrolled (when the scroll was not caused by a caret move), the PDF scrolls to the matching place after a 200 ms debounce: the PDF position is looked up for the caret's line (1-based) in the root PDF of that file, the page is scrolled so the target sits one third down from the top of the pane, and when the trigger was a caret move a yellow band (height 2.5% of the page, at least 4 px, starting at alpha 0.35 and fading over about half a second) marks the line. Scroll-triggered syncs do not draw the band and are skipped when the same line, PDF and PDF mtime were already synced. The root document lookup is cached while the `.tex` structure and the two documents are unchanged. Docs say the PDF follows "the line at the middle of the view" while scrolling, but the code uses the caret line for both triggers (see Unclear behaviour); VS Code should follow the code. Nothing happens when `synctex` is unavailable, no root or PDF exists, or the lookup returns nothing.
- **Kotlin:** `ui/latex/AcadusLaTeXEditorWithPreview.kt` (`wireForwardSync`, `scheduleSync`, `performForwardSync`), `ui/latex/PdfPreviewPanel.kt` (`scrollTo`)
- **Tests:** none
- **Strings:** n/a
- **VS Code:** `onDidChangeTextEditorSelection` and `onDidChangeTextEditorVisibleRanges` on `.tex` editors, 200 ms debounce, `postMessage` to the preview. Proposed: a setting to turn caret-follow off, because following every caret move is disruptive when a PDF is read alone.
- **Acceptance:** Place the caret in a paragraph of `main.tex`: the PDF scrolls to it and a band fades out. Scroll the editor with the mouse wheel: the PDF follows without a band and without running `synctex` again for the same line.
- **Owner:** E3
- **Plan status:** Same

### MAN-64 Inverse sync (PDF to source)
- **Feature:** A double-click on a PDF page converts the point to PDF points (x, y from the page's top-left) and, on a pooled thread, asks `synctex edit`. On success the last view position is recorded (MAN-59), the source file opens at that line and column (column minus 1, at least 0) in the editor, whatever file of the project it is, and the target line is highlighted with a translucent band for 1 second (light theme `rgba(255,215,0,120/255)`, dark `rgba(150,120,30,140/255)`). A failed lookup does nothing. The yellow band in the PDF fades as in MAN-63 only for forward sync. SyncTeX highlights can be a line off because of rounding (known limitation).
- **Kotlin:** `ui/latex/AcadusLaTeXEditorWithPreview.kt` (`wireInverseSync`, `performInverseSync`), `ui/latex/PdfPreviewPanel.kt` (`handleDoubleClick`)
- **Tests:** none
- **Strings:** n/a
- **VS Code:** The webview posts the page and point on double-click (also `Ctrl/Cmd+click` as an alias, Proposed), the extension calls the wrapper and `vscode.window.showTextDocument` with a selection and a `TextEditorDecorationType` removed after one second.
- **Acceptance:** Double-click a sentence in the PDF: the right `.tex` file opens (also an `\input` chapter) at the right line with a flash. Double-click blank margin: nothing happens.
- **Owner:** E3
- **Plan status:** Same

## Unclear behaviour

- `engine/latex/LaTeXBindingParser.kt` `parseFigureCommentBindings`: whether the preference for option-less `\includegraphics` over the optioned form is intended (MAN-02). The code silently drops a comment binding in the case described; no test covers it.
- `ui/LaTeXProvenanceLineMarkerProvider.kt`, `ui/LaTeXValueInlayHintsProvider.kt`: both skip elements with children and search a single leaf for `\acadusvalue{id}`. The two inspections were rewritten because TeXiFy's PSI splits the macro over several tokens, so gutter markers and inlay hints for value macros may never fire in the IDE. This could not be verified without TeXiFy (no test covers either class). The documentation claims both work on value macros, and the checklist follows the documentation.
- `ui/LaTeXValueAnnotator.kt` versus `docs/port-plan.md`: the plan calls it "stale value highlighting"; the code shows a value tooltip only, and gives no staleness cue.
- `ui/latex/AcadusLaTeXEditorWithPreview.kt` `scheduleSync` versus `docs/manuscript.md`: the page says the PDF follows the line at the middle of the view when scrolling the source; the code always uses the caret line.
- `engine/latex/LaTeXCompilationService.kt` `ensureStyPresent` / `extractStyVersion`: the "version" compared is the first line among the first 10 that contains `ProvidesPackage` or `Version`. In `acadus.sty` that is the header line `%% Version 0.1.0, 2026-06-21`, while the package version lives on the `\ProvidesPackage` line at line 15, which is beyond the first 10 lines. A bump of only `\ProvidesPackage` (as for v0.1.4) would not refresh existing copies. Whether the refresh in the 0.2.0 changelog worked depends on the old file's header; this could not be checked.
- `engine/latex/LaTeXBindingParser.kt` `paragraphAround`: the paragraph boundary is an exact `\n\n`; a CRLF file or a "blank" line holding spaces has no boundary and the "paragraph" runs to the end of the file or the next exact blank line. Whether this is acceptable for CRLF manuscripts is unknown (the Overleaf pull may write CRLF on Windows).
- `engine/latex/LaTeXCompilationService.kt`: a process that times out is reported by `CapturingProcessHandler.runProcess` as a result with whatever exit code the killed process had; the code does not detect a timeout, and the exact exit code for a killed `latexmk` is unspecified.
- `engine/latex/LaTeXPdfSyncService.kt` `notifyOutOfDate`: `lastNotifiedHash` is remembered for the session only, so a restart shows the notification again for the same unchanged state; whether that is intended is unknown.
- `ui/latex/PdfPreviewPanel.kt` and `engine/latex/LaTeXPdfSyncService.kt` have uncommitted working-tree changes. The diff is performance and robustness only (page sizes read once, render epoch, render cache cap lowered from 192 MB to 128 MB, hidden-preview cache trim after 30 s, document closed on the render thread; and one compile notification at a time through `postCompileResult`). No behaviour in this checklist depends on the committed versions; the CHANGELOG still says 192 MB.
- `engine/latex/LaTeXValuePropagator.kt` `escapeForLaTeX`: the backslash escape defect in MAN-10 may be unintended; it is specified as is for byte compatibility.
