## Acadus

This project uses Acadus for provenance-tracked code-to-paper propagation. Always consult and
follow the `acadus` skill (`.claude/skills/acadus/SKILL.md`) when creating or editing
`.acadus/manifest.yaml`, producer scripts, or `\acadusvalue{}` / `% acadus:figure id=` bindings in
`.tex` files, so provenance tracking stays coherent.

## ICML manuscript style (icml2026)

This manuscript uses ICML's `icml2026` style. Always consult and follow the `style-icml` skill
(`.claude/skills/style-icml/SKILL.md`) before editing `main.tex`, tables, figures, or the
bibliography: never edit `icml2026.sty`, keep the 8-page submission / 9-page camera-ready limit
and full double-blind anonymity in mind (the class auto-anonymizes `\icmlauthor`/`\icmlaffiliation`
— don't fight it manually), always call `\printAffiliationsAndNotice{}` right after the title
block, table titles go above/figure captions go below with `booktabs` for tables, and don't forget
the mandatory Impact Statement (main track) or leave Acknowledgements in an anonymized submission.

## Literature knowledge base

This project has an acadus-kb knowledge base of the papers behind it, in `literature/`. When a question
touches what the literature says (claims, open challenges, disagreements, how ideas connect, what
to read next), or a manuscript sentence needs a citation, follow the `acadus-kb` skill
(`.claude/skills/acadus-kb/SKILL.md`) and use the `acadus-kb` MCP tools. Cite claims as
`[[<paper_id>#cN]]`. Never edit files in the knowledge base folder directly; adding papers and
syncing are the user's commands (the Acadus knowledge base actions, or `acadus-kb add` and `sync`).
