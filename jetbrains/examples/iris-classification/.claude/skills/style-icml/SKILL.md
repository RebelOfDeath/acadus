---
name: style-icml
description: Read this before editing an ICML (icml2026) manuscript's LaTeX source — covers the page limit, anonymization behavior, mandatory Impact Statement, and caption conventions so the paper doesn't get desk rejected.
---

# ICML style adherence

This project's manuscript uses ICML's yearly `icml2026` style. Re-verify the year and the current
call's rules before submission — venue instructions always override this file.

## Before you touch the manuscript

Run through this checklist whenever you add or edit content in `main.tex` (or any `.tex` file it
includes).

### Never do these (desk-rejection risk)
- Never edit `icml2026.sty`, `icml2026.bst`, or the bundled `algorithm.sty`/`algorithmic.sty`/
  `fancyhdr.sty`.
- Never exceed **8** main-body pages at submission (**9** for camera-ready) — references and
  appendices are unlimited but must be in the same PDF.
- Never leave acknowledgements, grant numbers, or identity-revealing links/URLs in a submission —
  full double-blind anonymity is required, and violations are rejected outright.
- Never remove or skip the mandatory Impact Statement (main track) — a short boilerplate is fine
  when there's nothing venue-specific to say, but the section must exist.
- Never leave an Acknowledgements section in the anonymized submission — it belongs only in the
  accepted/camera-ready version.
- Never omit `\printAffiliationsAndNotice{}` right after the `\twocolumn[...]` title block, even
  with empty braces — the style file itself warns if this is skipped, and the affiliation
  footnote/copyright notice breaks without it.
- Never put a title *inside* a figure — the caption is the only title element allowed.
- Never use A4 for the camera-ready PDF — US Letter only.

### Anonymization
- Put real author/affiliation info directly in `\icmlauthor{}`/`\icmlaffiliation{}` — the class
  automatically renders "Anonymous Authors"/"Anonymous Institution" unless the `accepted` package
  option is passed. Don't hand-anonymize this block; let the class do it, so camera-ready is just a
  one-option flip.
- Self-citations in the text must be third person ("Smith et al. [4]"). The reference *list* itself
  is not anonymized — only unpublished/under-review self-citations need an anonymous placeholder
  plus an anonymized copy in supplementary material.

### Tables
- Title goes **above** the table, 9pt, centered (flush left if 2+ lines).
- No vertical rules — use `booktabs` (`\toprule`/`\midrule`/`\bottomrule`).

### Figures
- Number/caption go **after** the graphics, 9pt, centered (flush left if 2+ lines).
- No title text inside the figure — the caption is the title.

### Algorithms
- Use the `algorithm`/`algorithmic` environments (bundled with this template) for pseudocode, not a
  generic verbatim/listing block.

### Citations
- APA style via `natbib`: `\citep{}` for parenthetical, `\citet{}`/`\yrcite{}` when the author name
  is already in the sentence. `et al.` only for 3+ authors.
- Protect capitals in `.bib` entry titles with `{}` (e.g. `{B}ayesian`).

## When something looks off

If a requested edit would violate one of the "never do" rules above, flag it to the user instead of
silently applying it.

Full research notes and sources are in this template's `guidelines.md` (kept alongside the template
source, not shipped into the scaffolded project).
