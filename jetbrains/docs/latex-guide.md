---
title: LaTeX Guide
---

# LaTeX Guide

## acadus.sty and the generated values file

Acadus generates `acadus-values.tex`, or the project-relative path set as **Generated values file
path** in **Settings → Tools → Acadus**. Each bound value becomes a `\csname` definition, not a `\newcommand`:

```latex
\expandafter\def\csname acadus@accuracy\endcsname{92.34\%}
\expandafter\def\csname acadus@f1_score\endcsname{0.891}
```

Add `\usepackage{acadus}` to your preamble. It automatically loads `acadus-values.tex` if present (from the document's directory, or one level up, covering the common `paper/` subdirectory layout) and defines `\acadusvalue{id}`, which looks up `\acadus@<id>` and falls back to printing `[acadus:id]` if the values file hasn't been generated yet. With a custom values path, `acadus.sty` won't find the file by itself, so add `\input{<path>}` to
the preamble. See [Binding the Manuscript](binding-manuscript.md) for the reference syntax.

## Root document resolution

When you open `chapters/ch3.tex`, Acadus resolves which PDF to show by:

1. The file's own `% !TEX root = ../main.tex` magic comment (highest priority)
2. The project setting **LaTeX → Root document** in **Settings → Tools → Acadus**, when that file exists
3. Reverse include-closure: find the root whose `\include{}` / `\input{}` closure contains this file
4. The file itself if it contains `\documentclass`

The manuscript's own root document, which Acadus compiles, checks citations against, and uses to
find the `.bib` file, is resolved project-wide instead:

1. The **Root document** setting, when that file exists
2. The first `% !TEX root` magic comment found in the project
3. The first `.tex` file containing `\documentclass`

## PDF preview

Opening any `.tex` file shows a split editor: text on the left, PDF preview on the right. Use the layout toggle in the editor toolbar to switch between editor-only, split, and preview-only modes.

The preview requires a compiled PDF. When a project opens without one, Acadus compiles it
automatically; until then the panel reads "No PDF yet. Compile to preview." After that, compile
from the out-of-date notification or banner, or set PDF sync to AUTO.

### Stale banner

A thin bar at the top of the preview reads "PDF is out of date with propagated values" when the compiled PDF does not reflect the latest `acadus-values.tex`. Click **Compile** or switch the sync mode to **AUTO** in settings.

## SyncTeX: forward sync (editor → PDF)

Moving the caret in the `.tex` file scrolls the PDF to the corresponding location, highlighted with a yellow band.

Scroll-follow tracks the line at the viewport midpoint continuously (no highlight band).

Requires `synctex` on PATH (ships with TeX Live and MiKTeX).

## SyncTeX: inverse sync (PDF → source)

Double-click anywhere in the rendered PDF to jump to the corresponding source line. If the line is in a chapter file, that file opens automatically.

## PDF sync modes

Configure under **LaTeX → PDF sync** in **Settings → Tools → Acadus**:

| Mode | Behaviour |
|------|-----------|
| OFF | No automatic action after propagation |
| NOTIFY | Show a balloon notification; click to compile |
| AUTO | Compile automatically after every propagation |

## Editing shortcuts

In `.tex` files (also in the editor's context menu):

| Action | Shortcut |
|---|---|
| Toggle Bold (`\textbf`) | Ctrl/Cmd+Shift+B |
| Toggle Italic (`\textit`) | Ctrl/Cmd+I |
| Toggle Underline (`\underline`) | Ctrl/Cmd+U |
| Toggle Link (`\href`) | Ctrl/Cmd+Alt+Shift+R |

## For AI agents

`acadus_compile_manuscript` compiles the root document and returns errors and warnings with file
and line (see [Driving Acadus from AI Agents](agent-mcp.md)).
