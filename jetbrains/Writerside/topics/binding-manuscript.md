---
title: Binding the Manuscript
---

# Binding the Manuscript

## Values

Acadus generates a values file (default: `acadus-values.tex`) with `\acadusvalue{}` entries. Load it through the `acadus` package in your preamble:

```latex
\usepackage{acadus}
```

The package automatically loads `acadus-values.tex` if it exists. Reference a value with:

```latex
The model achieved accuracy of \acadusvalue{accuracy}.
```

Value bindings are updated by rewriting the generated `acadus-values.tex` file; the manuscript source itself is not modified. If the generated file is absent, `\acadusvalue{accuracy}` falls back to printing `[acadus:accuracy]` so the document still compiles.

### Completion

Inside `\acadusvalue{` Acadus provides completions for all declared artifact ids.

## Figures

Use the **Acadus: Bind as Figure** context menu action on an `\includegraphics` call to insert a binding comment above it:

```latex
% acadus:figure id=fig_loss
\includegraphics{figures/loss.pdf}
```

Acadus tracks the figure through the `% acadus:figure id=` comment; regeneration replaces the target file on disk without modifying the `.tex` source.
