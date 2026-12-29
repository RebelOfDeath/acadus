---
title: LaTeX and templates
order: 170
description: The acadus.sty package, root documents, compiling, the PDF preview, SyncTeX, latex-state.json, the bundled venue templates and the template migration review.
section: Manuscript
---

This page covers the LaTeX side of a manuscript: the companion package, how a root document is found, how Acadus compiles and previews the PDF, and how venue templates are scaffolded and swapped. The binding syntax is in [Artifacts and bindings](artifacts-and-bindings.md), and the propagation that writes the values file is in [Regeneration and propagation](regeneration-and-propagation.md). The settings named here are listed in [Settings](../ide/settings.md).

## The companion package

Initialize copies `acadus.sty` into the manuscript folder. A manuscript loads it with `\usepackage{acadus}`. The current version is 0.1.4 (2026/10/04).

| Macro or key | Effect |
|---|---|
| `\acadusvalue{id}` | Prints the value recorded for artifact `id`. When no value is defined it prints `[acadus:id]` |
| `\acadusfigure{id}` | Does nothing in the output. It is a marker for the binding scanner |
| `\includegraphics[acadus=id]{path}` | A `graphicx` key that binds a figure to artifact `id` without a comment line |

The package reads the generated values file, `acadus-values.tex` by default (setting `acadus.latex.generatedValuesPath` in VS Code, **Generated values file path** in PyCharm), from the document's folder or one level up. Each entry has the form:

```
\expandafter\def\csname acadus@<id>\endcsname{<value>}
```

With a different path set, add `\input{<path>}` to the preamble yourself, since the package only looks for the default name.

Acadus also keeps `acadus-values.sty` next to `acadus.sty` when it compiles. It is a shim that requires `acadus`, so a manuscript from an earlier version that used the old package name keeps working. Both files are refreshed when the version line in the file differs from the bundled copy (the compile checks the `\ProvidesPackage` or version line within the first 10 lines). The compile also writes the values file first when it is missing, so a fresh clone compiles before any regeneration.

A backslash in a value is written as `\textbackslash ` by both IDEs. A values file written by an earlier plugin version, which wrote `\textbackslash\{\}`, stays readable.

## Root documents

The PDF a `.tex` file belongs to is found in this order:

1. The file's own `% !TEX root = ../main.tex` comment.
2. The root document setting (`acadus.latex.rootDocument`, **Root document**), when that file exists.
3. The root whose `\include{}` and `\input{}` closure contains the file.
4. The file itself, if it has a `\documentclass`.

The manuscript's own root document, which Acadus compiles and uses to find the `.bib` file, is found project-wide: the setting when that file exists, then the first `% !TEX root` comment in the project, then the first `.tex` file with a `\documentclass`. A Beamer deck (`\documentclass{beamer}`) is taken only when the project has no other document, so a talk in `slides/talk.tex` does not replace the paper, and a deck is always its own root. The values and figures of a deck are bound like those of the paper. The setting is a project-relative path and empty means detection.

Includes (`\include{}`, `\input{}`, `\subfile{}`, `\import{}`) are followed as written. A computed path or an include inside a complex conditional can be missed, and the check for whether a recompile is needed leans toward compiling too often. The VS Code file walk skips what `files.exclude` and `search.exclude` hide, plus `node_modules`, virtual environments and `.git`.

## Compiling

| | PyCharm | VS Code |
|---|---|---|
| Start | The out-of-date banner, the PDF sync notification, and the automatic cases below | **Acadus: Compile Manuscript** (`acadus.compile`) from the Command Palette, the editor title bar of LaTeX files and the Acadus menu, and the same automatic cases |
| Agents | `acadus_compile_manuscript` returns errors and warnings with file and line | Same |
| Progress | A background task | A progress notification with a **Cancel** button. Cancelling stops the engine and the programs it started |

The engine is the LaTeX engine setting (`latexmk` by default, or `pdflatex`, `xelatex`, `lualatex`). The compile runs in the root document's folder, and one compile runs at a time per folder (a second request says so and does nothing). The execution timeout setting (default 300 seconds) bounds it. In PyCharm a cancelled compile lets the process run on until the timeout. In VS Code a time limit and a cancellation are results of their own.

Commands:

| Engine | Command |
|---|---|
| `latexmk` | `latexmk -pdf -interaction=nonstopmode -synctex=1 <root>` |
| `pdflatex`, `xelatex`, `lualatex` | `<engine> -interaction=nonstopmode -synctex=1 -file-line-error <root>` |

Two workarounds are built in:

- When `latexmk` prints "gave an error in previous invocation", Acadus removes the `.fdb_latexmk` and `.fls` files and runs it once more.
- On macOS, TeX Live's universal `biber` unpacks itself with `lipo -extract_family`, which the lipo of Xcode 27 rejects. With the `latexmk` engine Acadus makes a thin copy of `biber` once under `~/Library/Caches/Acadus/biber/`, checks that it runs and compiles with it. A `.latexmkrc` that sets `$biber` takes precedence. If the workaround fails, the notification "Biber could not start" gives the reason.

A compile counts as successful when a PDF exists, the bibliography step did not fail, and the run neither timed out nor was cancelled.

### Results

| Result | Notification |
|---|---|
| PDF written, exit code 0 | `LaTeX compiled successfully`, with **Open PDF** (VS Code) |
| PDF written, but TeX reported errors | A warning `LaTeX compiled with errors, PDF updated`, or `LaTeX compiled with errors (N errors), PDF updated`, naming the first error, with **Open PDF** |
| No PDF, or a failed bibliography step | An error `LaTeX compilation failed` with a one-line reason and **Show log**, which opens `<root>.log`. **Open PDF** is added when a PDF exists |
| Other messages | `LaTeX engine not found`, `No root document found`, `LaTeX timed out after N seconds`, `LaTeX compilation was cancelled`, `LaTeX did not produce a PDF; open the log for details.`, `LaTeX could not start: <reason>`, `Biber failed` and `BibTeX failed` (the bibliography step failed, so the citations are undefined; the message quotes the tool's error and `<root>.blg` has the details) |

In VS Code, LaTeX errors and warnings with a known line also appear in the Problems panel under the source `Acadus LaTeX`, on the file TeX was reading (the root document when the log names no project file). They cover TeX errors, undefined references and citations, and overfull boxes. Each compile replaces the entries of the previous one. The plugin has no problem list for LaTeX.

Acadus also compiles by itself when a project opens and the root document has no PDF (unless PDF sync is `off` or no LaTeX engine is installed), after Initialize Research Project, after a template change is applied, and in `auto` PDF sync mode.

## Keeping the PDF current

The PDF sync setting (`acadus.latex.pdfSync`, **PDF sync**; project scope, default `notify`) decides what happens after a propagation, and in VS Code also after a change to a `.tex` or `.sty` file:

| PDF sync | Effect |
|---|---|
| `off` | Nothing |
| `notify` | A notification with **Compile now**, shown once per distinct state of the sources. In VS Code no second one is shown while the first is still open |
| `auto` | Compiles automatically |

**Always compile automatically** in the notification sets the project to `auto`.

Acadus decides that the PDF is current by comparing a hash with the one recorded after the last successful compile in `.acadus/latex-state.json`. Both IDEs read and write this file. It is git-ignored and can be deleted (the next compile recreates it).

```json
{
    "compile_inputs_hash": "sha256:...",
    "compiled_at_iso": "2026-12-20T09:41:07Z",
    "pdf_path": "paper/main.pdf"
}
```

| Field | Meaning |
|---|---|
| `compile_inputs_hash` | `sha256:` over the bytes of every file in the root document's include closure, in order, then the generated values file. Style files, figures and `.bib` files are not part of it |
| `compiled_at_iso` | UTC time of the last successful compile |
| `pdf_path` | Project-relative path of the PDF |

The file is written pretty-printed with four-space indentation and no final newline, in the same shape by both IDEs. An unsaved edit does not mark the PDF out of date until it is saved.

## The PDF preview

| | PyCharm | VS Code |
|---|---|---|
| Layout | Opening a `.tex` file shows a split editor with the source left and the PDF right. A toolbar switches between editor only, split and preview only. This works without TeXiFy. A standalone viewer for `.pdf` files exists too, and it steps aside when the Marketplace PDF Viewer plugin is installed | **Acadus: Open PDF Preview** (`acadus.openPdfPreview`) or the preview button in the title bar of a `.tex` file opens the PDF in Acadus's own viewer beside the source. `acadus.pdfViewer` is a custom editor for `*.pdf` with option priority. **Acadus: Use Acadus PDF Viewer for PDF Files** (`acadus.pdf.useAsDefaultViewer`) and **Acadus: Use VS Code's Default for PDF Files** (`acadus.pdf.resetDefaultViewer`) set that choice, and **Acadus: Open in Acadus PDF Viewer** (`acadus.pdf.open`) opens one file |
| Without a PDF | "No PDF yet. Compile to preview." | "No PDF yet. Compile to preview." |
| Out of date | A bar at the top says the PDF is out of date with the propagated values, with a **Compile** button | Same bar |
| Failed compile | The log in the notification | The viewer shows the log in place of the PDF |

![The PDF preview in VS Code](../../images/vscode/pdf/light-preview.png)

The VS Code viewer has zoom out and zoom in buttons and a zoom list (25, 50, 75, 100, 125, 150, 200, 300 and 400 percent, **Fit width** and **Fit page**), and reloads when the PDF changes on disk. Other commands: `acadus.pdf.find`, `acadus.pdf.zoomIn`, `acadus.pdf.zoomOut`, `acadus.pdf.fitWidth`, `acadus.pdf.toggleFollowCaret`, `acadus.pdf.showCompileLog` and `acadus.pdf.sessions`. The settings `acadus.pdf.followCaret` (default on) and `acadus.pdf.openPreviewAutomatically` (default off) belong to the viewer.

## SyncTeX

Both directions need `synctex` on `PATH` (TeX Live and MiKTeX include it), and Acadus compiles with `-synctex=1`.

| Direction | PyCharm | VS Code |
|---|---|---|
| Source to PDF | Moving the caret scrolls the PDF to the matching place and marks it with a yellow band. While you scroll the source, the PDF follows the line at the middle of the view | Moving the caret (after a 200 ms pause) does the same when follow caret is on, and the band fades after about a second. **Acadus: SyncTeX Forward Search** (`acadus.syncTexForward`) runs the direction on demand |
| PDF to source | Double-click in the PDF | Double-click in the PDF, or Ctrl or Cmd+click |

A jump to a line in an included chapter file opens that file. PyCharm uses `synctex edit` for the PDF-to-source direction and `synctex view` for the other. The highlight can sit a line or so from the text you expect, because SyncTeX reports the box of the line and rounds PDF coordinates.

## Editing shortcuts and editor features

The four formatting toggles (bold, italic, underline, link) and their keys are listed in [PyCharm and VS Code](../ide/pycharm-and-vscode.md#formatting-keys).

In `.tex` files both IDEs show gutter markers on bindings that say fresh or stale, a hover with each bound value and where it comes from, inlay hints that show the value after `\acadusvalue{id}`, warnings for stale or unknown artifacts, and the **Regenerate and Propagate** quick fix. In VS Code these are part of the extension (for files whose language is LaTeX). In PyCharm they need TeXiFy IDEA, which adds:

- line markers and an annotator hover on bindings, a documentation provider, and an inlay provider;
- the inspections "Acadus: stale or mismatched LaTeX managed element" and "Acadus: value from a superseded experiment result";
- the **Regenerate and Propagate** intention on Alt+Enter.

Without TeXiFy, PyCharm still shows a simpler hover in plain-text editors and offers a suggestion to install it.

## Bundled templates

A manuscript can start from a venue template instead of a bare `article` skeleton, and move to another venue later.

| Template id | Name | Class or style | Manuscript files | Notes |
|---|---|---|---|---|
| `plain` | Plain | `article` | `main.tex` | A minimal skeleton with no venue conventions |
| `acm` | ACM | `acmart` (`sigconf`) | `main.tex`, `acmart.cls`, `ACM-Reference-Format.bst`, `references.bib` | ACM conference proceedings |
| `ieee` | IEEE | `IEEEtran` (`conference`) | `main.tex`, `IEEEtran.cls`, `IEEEtran.bst`, `references.bib` | IEEE conferences |
| `neurips` | NeurIPS | `neurips_2026` | `main.tex`, `neurips_2026.sty`, `checklist.tex`, `references.bib` | Includes the mandatory paper checklist |
| `icml` | ICML | `icml2026` | `main.tex`, `icml2026.sty`, `icml2026.bst`, `algorithm.sty`, `algorithmic.sty`, `fancyhdr.sty`, `references.bib` | With `algorithm` and `algorithmic` support |
| `iclr` | ICLR | `iclr2026_conference` | `main.tex`, `iclr2026_conference.sty`, `iclr2026_conference.bst`, `fancyhdr.sty`, `natbib.sty`, `references.bib` | In the NeurIPS lineage |
| `aaai` | AAAI | `aaai2026` | `main.tex`, `aaai2026.sty`, `aaai2026.bst`, `references.bib` | Strict about packages and commands. Its style skill lists the forbidden ones |

Each template's class, style and bibliography files come unmodified from the venue's official author kit, and each was compiled in its anonymous and camera-ready modes before it was bundled. Every template directory (`vscode/packages/core/resources/templates/<id>/` and `jetbrains/src/main/resources/templates/<id>/`) holds `SKILL.md`, `claude-md-snippet.md`, `guidelines.md` (research notes, including places where a venue's instructions disagree with what its class file does) and `NOTICE.md` (provenance and license of the venue files). The sources are at `https://github.com/RebelOfDeath/acadus/blob/main/vscode/packages/core/resources/templates/`.

### Picking one

Choose a template in the Initialize Research Project dialog (VS Code and the PyCharm dialog) or in the PyCharm **New Project** wizard. A venue template also scaffolds:

- A style-adherence skill at `.claude/skills/style-<id>/SKILL.md`, a checklist of the venue's formatting rules (caption placement, forbidden packages and commands, anonymization, page limits) that agents follow before they edit the manuscript.
- A short section in `CLAUDE.md` pointing at that skill.

The project remembers its template. It is not an ordinary setting. PyCharm records it as `paperTemplate` in `.idea/acadus.xml` and VS Code in workspace state `acadus.paperTemplate`. A folder that has none recorded, such as a fresh clone, uses the template whose marker file (the second entry of its manuscript files, for example `neurips_2026.sty`) sits in the manuscript folder. Change it with **Change Paper Template...**.

## Changing the template

**Change Paper Template...** (`acadus.migrateTemplate`, **Tools > Acadus > Change Paper Template...** in PyCharm) migrates the manuscript to another bundled template. In VS Code it is in the Command Palette once the folder has an `.acadus/` folder. Agents use `acadus_prepare_template_migration`, then `acadus_apply_template_migration` (all content changes, or a chosen subset) or `acadus_discard_template_migration`.

1. **Uncommitted changes.** With a dirty git working tree Acadus asks you to commit first or proceed anyway, since an agent is about to rewrite manuscript content and a clean tree keeps the change easy to review and revert. In VS Code this is a modal whose default button is **Cancel** and whose other button is **Proceed Anyway**. A pick list then shows every template except the current one.
2. **Preparation.** Acadus copies the manuscript to a shadow folder, `.acadus/migration-shadow/manuscript` (git-ignored), swaps the old venue's infrastructure files (class, style and bibliography style files, and `checklist.tex`; `main.tex` and `references.bib` count as content) for the new venue's, and runs a `template-migration` agent job with the Edit workspace profile and a limit of 5 minutes that reconciles `main.tex` and the files it includes with the new venue. The engine and model come from the `template-migration` role (see [Settings](../ide/settings.md#agents)), and it needs an agentic engine (`claude-cli` or `codex-cli`). Your content (title, abstract, sections, tables, figures, citations) is kept, and only what the venue requires changes (the preamble, caption placement, author macros, anonymization, bibliography commands). The result is compiled as a check, with `main.tex` as the root. Moving to Plain skips the agent step.
3. **Review.** The header says whether the migrated manuscript compiles, lists the venue files that are applied as they are, and shows the summary the agent wrote. Each changed content file (`main.tex`, included `.tex` files, `references.bib`) lists its changes, and you accept or reject each one. You can accept none, all or any mix.
4. **Apply or discard.** **Apply Selected Changes** writes the infrastructure files and the reviewed content, swaps the style skill and the `CLAUDE.md` section for the new venue's (it removes the other `style-*` skills), records the new template, deletes the shadow copy and recompiles. **Discard** deletes the shadow copy and leaves the project as it was. In VS Code closing the review tab counts as Discard.

Pending reviews live in memory. A migration an agent prepared is lost when the IDE restarts, and preparing it again recreates it.

### The review

In PyCharm each changed file gets an interactive diff in which the current content is an editable side, the reconciled content is a read-only reference, and the diff viewer's transfer arrows pull in the hunks you want. In VS Code the review editor is an Acadus tab with the changed files in a list on the left and the changes of the selected file in the middle, side by side or inline. Each change has **Accept** and **Reject**, each file has **Accept all in file** and **Reject all in file**, and the toolbar has **Accept All** and **Reject All**. A file added or removed as a whole has one **Add this file** or **Delete this file** control, off by default. Changes you do not accept stay as they are. The keys are J and K (next and previous change), A and R (accept and reject), I (switch layout) and Ctrl+Enter (apply). **Apply Selected Changes** and **Discard** are also in the editor title bar. A file with binary content is listed and never changed. The same review is used for Overleaf pull conflicts (see [Overleaf git sync](overleaf-git-sync.md)).

![The review editor in VS Code](../../images/vscode/review/review-side-by-side-light.png)

Style skills and `CLAUDE.md` are the same in both IDEs, so a project can move between them after a migration. Importing PyCharm settings copies the recorded template once (see [PyCharm and VS Code](../ide/pycharm-and-vscode.md#importing-settings-from-pycharm)).
