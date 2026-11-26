# The manuscript

Acadus works with LaTeX manuscripts. Values reach the document through a
generated file and a macro, figures through a comment or an
`\includegraphics` option, so propagation never edits the `.tex` files you
write. This page covers bindings, the companion package, how the root
document is found, compiling, and the PDF preview.

## Values

Load the companion package in the preamble:

```latex
\usepackage{acadus}
```

and reference a value by its artifact id:

```latex
The model achieved an accuracy of \acadusvalue{accuracy}.
```

Propagation writes every bound value into the generated values file,
`acadus-values.tex` by default, as a `\csname` definition:

```latex
\expandafter\def\csname acadus@accuracy\endcsname{92.34\%}
\expandafter\def\csname acadus@f1_score\endcsname{0.891}
```

`acadus.sty` loads `acadus-values.tex` when it exists, from the document's
folder or one level up (which covers the `paper/` layout the templates use),
and defines `\acadusvalue{id}`. Before the file exists, the macro prints
`[acadus:id]`, so the document still compiles. The path is the
`acadus.latex.generatedValuesPath` setting (workspace folder scope); with any
other name or place, add `\input{<path>}` to the preamble yourself.

### Values from experiments

A number from an [experiment](experiments.md) is promoted from the Experiments
view: Acadus declares a value artifact that reads
`.acadus/experiments/<id>/aggregate.json` (selector
`$.by_id.<configuration>.<metric>.<statistic>`) or a pinned run, and inserts
`\acadusvalue{id}` at the caret. When more runs of that configuration finish
later, the macro gets a warning with the quick fix **Update to the latest
result**; see [the superseded warning](experiments.md#the-superseded-warning).

<!-- verify: E4 -->

## Figures

**Acadus: Bind as Figure**, in the editor's context menu when the caret is on
an `\includegraphics` line, lists the declared figure artifacts in a quick
pick and adds a binding comment above the line:

```latex
% acadus:figure id=fig_loss
\includegraphics{figures/loss.pdf}
```

or bind it with an option, which `acadus.sty` defines:

```latex
\includegraphics[width=\linewidth,acadus=fig_loss]{figures/loss.pdf}
```

Regeneration replaces the figure file on disk. Vector figures (PDF, PGF, EPS)
work like any other. Agents bind figures with `acadus_bind_figure` and values
by writing the macro.

<!-- verify: E7 -->

## AI rewrites and LaTeX

When a rewrite is proposed, math, commands, citations, and references are
protected: the model only changes prose. See [AI rewrites](ai-rewrites.md).

## Root documents

The PDF a `.tex` file belongs to is found in this order:

1. the file's own `% !TEX root = ../main.tex` comment;
2. the `acadus.latex.rootDocument` setting, when that file exists;
3. the root whose `\include{}` and `\input{}` closure contains the file;
4. the file itself, if it has a `\documentclass`.

The manuscript's own root document, which Acadus compiles, checks citations
against, and uses to find the `.bib` file, is found project-wide: the
`acadus.latex.rootDocument` setting when that file exists, then the first
`% !TEX root` comment in the project, then the first `.tex` file with a
`\documentclass`. The setting is a project-relative path, and an empty value
means detection. The file walk skips what `files.exclude` and `search.exclude`
hide.

## Compiling

**Acadus: Compile Manuscript** compiles the root document. In a project with
a manifest it is in the Command Palette, in the editor title bar of LaTeX
files, and in the Acadus menu. The engine is `acadus.latex.engine` (`latexmk`
by default, or `pdflatex`, `xelatex`, `lualatex`), a user setting. The compile runs in the
root document's folder under a progress notification with a Cancel button.
Cancelling stops the engine and the programs it started.
`acadus.execution.timeoutSeconds` (default 300) bounds a compile, and one
that hits the limit reports `LaTeX timed out after N seconds`. One compile
runs at a time per folder; a second request says so and does nothing.

When the compile ends, a notification reports it:

| Result | Notification |
|---|---|
| PDF written, exit code 0 | `LaTeX compiled successfully`, with **Open PDF** |
| PDF written, but TeX reported errors | A warning, `LaTeX compiled with errors, PDF updated` (`LaTeX compiled with errors (N errors), PDF updated` when there are several), naming the first error, with **Open PDF** |
| No PDF, or a failed bibliography step | An error, `LaTeX compilation failed`, with a one-line reason and **Show log**, which opens `<root>.log`; **Open PDF** is added when a PDF exists, for example after a failed bibliography step |

LaTeX errors and warnings with a known line also appear in the Problems panel
under the source `Acadus LaTeX`, on the file TeX was reading (the root document
when the log names no file of the project). They cover TeX errors, undefined
references and citations, and overfull boxes. Each compile replaces the
entries of the one before.

Acadus also compiles by itself in a few cases: when a project opens without a
PDF (unless PDF sync is `off` or no LaTeX engine is installed), after Initialize
Research Project, after a template change is applied, and in `auto` PDF sync
mode (see below).

## The PDF preview

**Acadus: Open PDF Preview**, or the preview button in the editor title bar of
a `.tex` file, opens the root document's PDF in Acadus's own viewer beside the
source. Until a PDF exists, the preview reads "No PDF yet. Compile to
preview." A bar at the top says when the PDF is out of date with the
propagated values, with a **Compile** button. The viewer has zoom out and zoom in buttons and a zoom
list (25% to 400%, **Fit width**, **Fit page**), and reloads when the PDF changes on disk. A failed
compile shows its log in place of the PDF.

| PDF sync | After a propagation, or a change to a `.tex` or `.sty` file |
|---|---|
| `off` | Nothing |
| `notify` (default) | A notification with **Compile now**, shown once per distinct state of the sources |
| `auto` | Compiles automatically |

The setting is `acadus.latex.pdfSync` (workspace folder scope). **Always
compile automatically** in the notification switches the workspace to `auto`.
Acadus decides that the PDF is current by comparing a hash of the root
document's `.tex` files and the generated values file with the one recorded in
`.acadus/latex-state.json` after the last successful compile. Agents compile
with `acadus_compile_manuscript`, which returns errors and warnings with file
and line.

<!-- verify: E7 -->

## SyncTeX

Moving the caret in a `.tex` file scrolls the PDF to the matching place and
marks it with a yellow band that fades after about a second. Double-click in the PDF, or Ctrl or Cmd+click, to
jump to the source line, opening a chapter file if that is where it is. Both
need `synctex` on PATH, which TeX Live and MiKTeX include; Acadus compiles with
`-synctex=1`. **Acadus: SyncTeX Forward Search** runs the source-to-PDF
direction on demand.

## Editing shortcuts

In LaTeX editors, and in the editor's context menu:

| Action | Shortcut |
|---|---|
| Toggle Bold (`\textbf`) | Ctrl/Cmd+Shift+B |
| Toggle Italic (`\textit`) | Ctrl/Cmd+I |
| Toggle Underline (`\underline`) | Ctrl/Cmd+U |
| Toggle Link (`\href`) | Ctrl/Cmd+Alt+Shift+R |

Ctrl or Cmd+Shift+B is also VS Code's **Run Build Task** key. In a LaTeX editor
the bold toggle takes it, and it keeps its usual meaning in other editors.
Rebind any of the four in the Keyboard Shortcuts editor (search "Acadus:
Toggle"). Toggle Link asks for the URL in an input box.

## Editor features

No other extension is needed. For files whose language is LaTeX, Acadus adds
gutter markers on bindings that show fresh or stale, a hover with each bound
value and where it comes from, inlay hints that show the value after
`\acadusvalue{id}`, warnings in the Problems panel for stale or unknown
artifacts, and the **Regenerate and Propagate** quick fix on a stale binding.

## Differences from PyCharm

- **Compile Manuscript** is new. The plugin compiles only from the banner,
  notifications and the automatic modes, and shows no errors in a problem list.
- The PDF preview is a viewer in a side panel that you open. VS Code cannot hide
  its text editor, so the plugin's split editor has no equivalent.
- No other extension is needed for the editor features. The plugin needs TeXiFy
  IDEA for markers, hints and inspections, so the install suggestion is gone.
- On open, a missing PDF is compiled only when PDF sync is not `off` and a LaTeX
  engine is installed.
- Cancelling a compile stops it, and a timeout is its own result. In the plugin
  the process runs on until the timeout.
- A comment `% acadus:figure id=...` binds the next `\includegraphics` whether
  or not it has options. The plugin lost the binding when an `\includegraphics`
  without options came later in the file.
- A backslash in a value is written as `\textbackslash `. The plugin wrote
  `\textbackslash\{\}`, which printed as `\{}`. Values files from the plugin stay
  readable.
- Paragraph boundaries for rewrites accept CRLF line breaks and blank lines that
  hold spaces.
- The PDF is current when the hash of the saved files matches
  `.acadus/latex-state.json`, a file shared with PyCharm. An unsaved edit does not
  mark it out of date until you save.
- Cmd or Ctrl+Shift+B collides with VS Code's build task, as described above.
- In an untrusted workspace Acadus starts no programs, so nothing compiles until
  you trust the workspace. With remote development (SSH, WSL, containers) the
  engine and `synctex` run on the remote machine and must be installed there.
