---
name: style-iclr
description: Read this before editing an ICLR (iclr2026_conference) manuscript's LaTeX source — covers the page limit, the split anonymization behavior (auto for authors, manual for acknowledgments), and caption conventions so the paper doesn't get rejected without review.
---

# ICLR style adherence

This project's manuscript uses ICLR's yearly `iclr2026_conference` style, a NeurIPS-lineage format.
Re-verify the year and the current call's rules before submission — venue instructions always
override this file.

## Before you touch the manuscript

Run through this checklist whenever you add or edit content in `main.tex` (or any `.tex` file it
includes).

### Never do these
- Never edit `iclr2026_conference.sty`, `iclr2026_conference.bst`, `fancyhdr.sty`, or `natbib.sty`
  — "tweaking the style files may be grounds for rejection."
- Never exceed **9** main-text pages at submission (**10** for rebuttal/camera-ready); citations
  and references are unlimited.
- Never change margins, the text-rectangle dimensions, or font sizes (references may use a smaller
  font, everything else must not change).
- Never use a fixed physical unit for figure width — always a multiple of `\linewidth`.
- Never use A4 for the final PDF — US Letter only.

### Anonymization — important split behavior (verified by compiling)
- The `\author{}` block **is** automatically anonymized by the class: with `\iclrfinalcopy`
  commented out, `\maketitle` renders "Anonymous authors / Paper under double-blind review"
  regardless of what's in `\author{}`. **Don't hand-blank this block** — put the real info in and
  let the class hide it; this also means the camera-ready flip is just uncommenting
  `\iclrfinalcopy`.
- The `\subsubsection*{Acknowledgments}` section is a **plain heading, not auto-hidden**. If it
  would reveal funders, collaborators, or institution names that deanonymize the paper, remove it
  by hand for the submission and restore it for camera-ready — the class does nothing for you
  here, unlike the author block.
- `\iclrfinalcopy` also switches the running header from "Under review as a conference paper at
  ICLR 2026" to "Published as a conference paper at ICLR 2026" — don't hardcode either string
  yourself.

### Tables
- Number/title go **before** the table, lower case except the first word and proper nouns.

### Figures
- Number/caption go **after** the figure, lower case except the first word and proper nouns. Leave
  enough surrounding space that the caption can't get separated from the figure across a page
  break.

### Citations
- `natbib`-based: `\citet{}` when the author/publication is already named in the sentence,
  `\citep{}` otherwise.

## When something looks off

If a requested edit would violate one of the "never do" rules above, flag it to the user instead of
silently applying it.

Full research notes and sources are in this template's `guidelines.md` (kept alongside the template
source, not shipped into the scaffolded project).
