---
name: style-aaai
description: Read this before editing an AAAI (aaai2026) manuscript's LaTeX source — AAAI maintains an explicit forbidden-package/forbidden-command list and unusually strict formatting rules; violating them gets a paper returned uncorrected.
---

# AAAI style adherence

This project's manuscript uses AAAI's yearly `aaai2026` style. Re-verify the year and the current
Author Kit before submission — venue instructions always override this file. AAAI is stricter than
the other venues Acadus bundles: it names specific forbidden packages and commands rather than
general prose, and says explicitly that violations get a paper "returned to you to correct the
deficiencies," not just a stylistic note.

## Before you touch the manuscript

Run through this checklist whenever you add or edit content in `main.tex`.

### Never do these
- Never edit `aaai2026.sty` or `aaai2026.bst`.
- Never split the source with `\input` — AAAI requires a **single** `.tex` file (only the `.bib`
  file may be separate).
- Never add your own `\bibliographystyle` — `aaai2026.sty` already sets it; adding one risks
  conflicting with the class and the sty is explicitly incompatible with `hyperref`/`navigator`.
- Never `\usepackage` any of: `authblk`, `balance`, `CJK`/`cjk`, `float`, `flushend`, `fontenc`,
  `fullpage`, `geometry`, `grffile`, `hyperref`, `navigator`, `indentfirst`, `layout`, `multicol`,
  `nameref`, `savetrees`, `setspace`, `stfloats`, `tabu`, `titlesec`, `tocbibind`, `ulem`,
  `wrapfig`, `babel`, `dvips`, `epsf`, `epsfig`, `euler`, `lmodern`, `maltepaper`, `pdfcomment`,
  `pgfplots`, `psfig`, `pstricks`, `t1enc`. General rule: if a package touches floats, margins,
  fonts, sizing, line spacing, or citation/reference presentation, don't add it — ask the user
  first if a paper genuinely needs something from that space.
- Never use: `\nocopyright`, `\addtolength`, `\balance`, `\baselinestretch`, `\clearpage`,
  `\columnsep`, `\newpage`, `\pagebreak`, `\pagestyle`, `\tiny`, negative `\vspace{-...}` or
  `\vskip{-...}` (especially near captions/figures/tables/sections/references), `\renewcommand` on
  the class's own commands, `\setlength` on layout dimensions, `\linespread`, or `clip`/`trim` on
  `\includegraphics`.
- Never resize an entire table with `\resizebox` — reduce column width (`\tabcolsep`) or content
  instead.
- Never use `.eps`/`.ps`/`.gif` figures — only `.jpg`/`.png`/`.pdf`.
- Never insert a page break of any kind in the final version.

### Anonymization
- Keep real author/affiliation info in `\author{}`/`\affiliations{}` — `aaai2026.sty`'s
  `[submission]` package option automatically renders "Anonymous submission" and blanks the
  affiliations, and suppresses the copyright footer. Don't hand-write "Anonymous Submission" as
  the author, and don't manually strip the affiliations block; removing `[submission]` for
  camera-ready is the only change needed, and it also adds the copyright notice automatically.
- The `Acknowledgments` section (if present) is a plain `\section*` — not auto-hidden. Remove it by
  hand pre-submission if it would reveal funders/collaborators that deanonymize the paper.
- Don't include de-anonymizing links in an optional `links` environment during submission.

### Captions — different from most other bundled venues
- **Both** table captions and figure captions go **under** the illustration (AAAI does not split
  table-above/figure-below). Caption font/size must stay 10pt roman — never smaller, bold, or
  italic (individual emphasized words are fine).

### Structure
- Title must be Title Case per the Chicago Manual of Style (verbs, nouns, adverbs, adjectives,
  pronouns capitalized; articles/conjunctions/prepositions lower case unless after a colon/dash) —
  not sentence case.
- Section order: main sections → Appendices (optional, `\appendix` + lettered) → Ethical Statement
  (optional, unnumbered) → Acknowledgments (optional, unnumbered, ≤~3 sentences) → References
  (unnumbered, last, no page break before it).
- Multiple authors/affiliations: `\author{}` + `\affiliations{}` with `\textsuperscript{\rm N}` to
  match names to affiliations, `\equalcontrib` for equal-contribution markers — never a table or
  the `authblk` package.

## When something looks off

If a requested edit would violate one of the "never do" rules above, flag it to the user instead of
silently applying it — AAAI treats these as return-for-correction triggers, not style preferences.

Full research notes and sources are in this template's `guidelines.md` (kept alongside the template
source, not shipped into the scaffolded project).
