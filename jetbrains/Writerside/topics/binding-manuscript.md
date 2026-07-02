---
title: Binding the Manuscript
---

# Binding the Manuscript

## Markdown

Use the **Acadus: Bind as Value** context menu action to insert an anchor at the cursor position. Acadus inserts:

```markdown
<!-- acadus:value id=accuracy -->0.9234<!-- /acadus:value -->
```

The text between the anchor tags is the rendered value. Acadus updates it when the artifact changes.

### Live templates

Type `av` and press Tab to expand the anchor template. Fill in the artifact id.

### Completion

Inside `<!-- acadus:value id=` Acadus provides completions for all declared artifact ids.

## LaTeX

In `.tex` files, Acadus generates a values file (default: `acadus-values.tex`) with `\newcommand` definitions:

```latex
\newcommand{\AcadusAccuracy}{0.9234}
```

Include it in your preamble:

```latex
\input{acadus-values}
```

Then reference values with:

```latex
The model achieved accuracy of \AcadusAccuracy{}.
```

LaTeX bindings are updated by rewriting the generated file; the manuscript source itself is not modified.
