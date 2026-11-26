## AAAI manuscript style (aaai2026)

This manuscript uses AAAI's `aaai2026` style. Always consult and follow the `style-aaai` skill
(`.claude/skills/style-aaai/SKILL.md`) before editing `main.tex`, tables, figures, or the
bibliography: AAAI is unusually strict and maintains explicit forbidden-package and
forbidden-command lists (no `hyperref`, `geometry`, `float`, `setspace`, `\vspace{-...}`,
`\newpage`, `\input`-splitting, and more — see the skill for the full list), the source must stay a
**single** `.tex` file, and both table AND figure captions go **under** the illustration (unlike
most other venues). The `\author{}`/`\affiliations{}` blocks ARE auto-anonymized by the
`[submission]` package option (don't hand-blank them), but never add your own
`\bibliographystyle` — `aaai2026.sty` sets it for you.
