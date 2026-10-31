# Iris classification: the Acadus example project

A small but complete research project that uses every part of Acadus. Open
this folder as a project in PyCharm with the plugin installed.

| Feature | Where it is here |
|---|---|
| Producers and artifacts | `.acadus/manifest.yaml`: `eda` (a figure and nine values through the `kind: values` shorthand) and `train` (three figures and thirteen values, declared in full) |
| Bindings | `paper/main.tex`: `\acadusvalue{...}` throughout, `% acadus:figure id=...` before every figure |
| Generated values | `acadus-values.tex`, rewritten on every propagation; the `.tex` files are never edited |
| A venue template | ICML (`icml2026`), scaffolded by **Initialize Research Project…**, with its style skill in `.claude/skills/style-icml/` |
| Agent setup | `CLAUDE.md`, `.claude/skills/acadus/` and `.claude/skills/acadus-kb/`, and the ARS citation-check plugin in `.claude/settings.json` |
| References | `paper/references.bib`, added from a Zotero collection through the Zotero tab and tracked in `.acadus/zotero-references.json`, cited with `\citep{}`; **Check Citations (ARS)** checks them |
| A knowledge base | `literature/`: an acadus-kb knowledge base of six papers on optimization and hyperparameter search, the same ones the paper cites. One of them (Hyperband) has no card yet, to show the repair view |
| Project configuration | `.acadus/acadus.conf` |

## Trying it

1. Make sure the project's interpreter has `numpy` and `matplotlib`
   (`pip install numpy matplotlib`).
2. A fresh clone has no run history, so every artifact starts as never
   produced: click **Regenerate All Stale Artifacts**, the play button in the
   Acadus tool window's header.
3. Change something in `scripts/train.py`, such as `MAX_EPOCHS`, and watch the
   artifacts that depend on it turn stale; regenerate again to see the values
   and the prose rewrite.
4. Open the knowledge base with **Tools > Acadus > Open Knowledge Base**
   (needs acadus-kb 1.1.0 or later; see `docs/knowledge-base.md`).
