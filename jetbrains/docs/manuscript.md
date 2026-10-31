# The manuscript

Acadus works with LaTeX manuscripts. Values reach the document through a
generated file and a macro, figures through a comment or an
`\includegraphics` option, so propagation never edits the `.tex` files you
write. This page covers bindings, the companion package, how the root
document is found, and the PDF preview.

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
`[acadus:id]`, so the document still compiles. The path is the **Generated
values file path** setting; with any other name or place, add
`\input{<path>}` to the preamble yourself.

### Values from experiments

A number from an [experiment](experiments.md) is promoted from the Experiments tab: the plugin declares a value
artifact that reads `.acadus/experiments/<id>/aggregate.json` (selector `$.by_id.<configuration>.<metric>.<statistic>`)
or a pinned run, and inserts `\acadusvalue{id}` at the caret. When more runs of that configuration finish later, the
macro gets a warning with the fix **Update to the latest result**; see [the superseded warning](experiments.md#the-superseded-warning).

## Figures

**Acadus: Bind as Figure**, in the editor's context menu on an
`\includegraphics`, adds a binding comment above it:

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

## AI rewrites and LaTeX

When a rewrite is proposed, math, commands, citations, and references are
protected: the model only changes prose. See [AI rewrites](ai-rewrites.md).

## Root documents

The PDF a `.tex` file belongs to is found in this order:

1. the file's own `% !TEX root = ../main.tex` comment;
2. the **Root document** setting, when that file exists;
3. the root whose `\include{}` and `\input{}` closure contains the file;
4. the file itself, if it has a `\documentclass`.

The manuscript's own root document, which Acadus compiles, checks citations
against, and uses to find the `.bib` file, is found project-wide: the
**Root document** setting when that file exists, then the first
`% !TEX root` comment in the project, then the first `.tex` file with a
`\documentclass`.

## The PDF preview

Opening a `.tex` file shows a split editor: the source on the left, the PDF
on the right. The toolbar switches between editor only, split, and preview
only. When a project opens without a PDF, Acadus compiles one; until then the
preview reads "No PDF yet. Compile to preview." A bar at the top says when the
PDF is out of date with the propagated values, with a **Compile** button.

| PDF sync | After a propagation |
|---|---|
| OFF | Nothing |
| NOTIFY (default) | A notification with **Compile now** |
| AUTO | Compiles automatically |

Set it in **Settings > Tools > Acadus > LaTeX**. Agents compile with
`acadus_compile_manuscript`, which returns errors and warnings with file and
line.

## SyncTeX

Moving the caret in a `.tex` file scrolls the PDF to the matching place and
marks it with a yellow band; while you scroll the source, the PDF follows the
line at the middle of the view. Double-click in the PDF to jump to the source
line, opening a chapter file if that is where it is. Both need `synctex` on
PATH, which TeX Live and MiKTeX include; Acadus compiles with `-synctex=1`.

## Editing shortcuts

In `.tex` files, and in the editor's context menu:

| Action | Shortcut |
|---|---|
| Toggle Bold (`\textbf`) | Ctrl/Cmd+Shift+B |
| Toggle Italic (`\textit`) | Ctrl/Cmd+I |
| Toggle Underline (`\underline`) | Ctrl/Cmd+U |
| Toggle Link (`\href`) | Ctrl/Cmd+Alt+Shift+R |

## TeXiFy

With [TeXiFy IDEA](https://plugins.jetbrains.com/plugin/9473-texify-idea)
installed, `.tex` files also get gutter markers on bindings, hover
documentation and inlay hints with each bound value, a staleness inspection,
and the **Regenerate and Propagate** intention on Alt+Enter.
