---
title: Binding the Manuscript
---

# Binding the Manuscript

## Values

Acadus generates a values file (default: `acadus-values.tex`) with `\acadusvalue{}` entries. Load it through the `acadus` package in your preamble:

```latex
\usepackage{acadus}
```

The package automatically loads `acadus-values.tex` if it exists, from the document's folder or
one level up. The file is written at the **Generated values file path** setting (project-relative,
default `acadus-values.tex`); with any other name or location, add `\input{<path>}` to the
preamble yourself. Reference a value with:

```latex
The model achieved accuracy of \acadusvalue{accuracy}.
```

Value bindings are updated by rewriting the generated values file; the manuscript source itself is not modified. If the generated file is absent, `\acadusvalue{accuracy}` falls back to printing `[acadus:accuracy]` so the document still compiles.

## Figures

Use the **Acadus: Bind as Figure** context menu action on an `\includegraphics` call to insert a binding comment above it:

```latex
% acadus:figure id=fig_loss
\includegraphics{figures/loss.pdf}
```

Acadus tracks the figure through the `% acadus:figure id=` comment; regeneration replaces the target file on disk without modifying the `.tex` source.

Alternatively, bind it through an `\includegraphics` option:

```latex
\includegraphics[width=\linewidth,acadus=fig_loss]{figures/loss.pdf}
```

`acadus.sty` defines the `acadus` key, so this compiles; load `\usepackage{acadus}` as for values.

AI agents bind figures with the `acadus_bind_figure` MCP tool, and values by writing the macro
(see [Driving Acadus from AI Agents](agent-mcp.md)).
