---
title: LaTeX Guide
---

# LaTeX Guide

## acadus.sty and the generated values file

Acadus generates `acadus-values.tex` (path configurable in **Settings → Tools → Acadus**). Each bound value becomes a `\newcommand`:

```latex
\newcommand{\AcadusAccuracy}{0.9234}
\newcommand{\AcadusF1Score}{0.891}
```

Add `\input{acadus-values}` to your preamble before first use.

## Root document resolution

When you open `chapters/ch3.tex`, Acadus resolves which PDF to show by:

1. The file's own `% !TEX root = ../main.tex` magic comment (highest priority)
2. The project setting **LaTeX root document** in **Settings → Tools → Acadus**
3. Reverse include-closure: find the root whose `\include{}` / `\input{}` closure contains this file
4. The file itself if it contains `\documentclass`

## PDF preview

Opening any `.tex` file shows a split editor: text on the left, PDF preview on the right. Use the layout toggle in the editor toolbar to switch between editor-only, split, and preview-only modes.

The preview requires a compiled PDF. Click **Compile to preview** in the preview panel if no PDF exists yet.

### Stale banner

A thin bar at the top of the preview reads "PDF is out of date with propagated values" when the compiled PDF does not reflect the latest `acadus-values.tex`. Click **Compile** or switch the sync mode to **AUTO** in settings.

## SyncTeX: forward sync (editor → PDF)

Moving the caret in the `.tex` file scrolls the PDF to the corresponding location, highlighted with a yellow band.

Scroll-follow tracks the line at the viewport midpoint continuously (no highlight band).

Requires `synctex` on PATH (ships with TeX Live and MiKTeX).

## SyncTeX: inverse sync (PDF → source)

Double-click anywhere in the rendered PDF to jump to the corresponding source line. If the line is in a chapter file, that file opens automatically.

Right-click the PDF for a **Go to Source** context menu option.

## PDF sync modes

Configure in **Settings → Tools → Acadus → LaTeX PDF sync**:

| Mode | Behaviour |
|------|-----------|
| OFF | No automatic action after propagation |
| NOTIFY | Show a balloon notification; click to compile |
| AUTO | Compile automatically after every propagation |
