---
name: style-neurips
description: Read this before editing a NeurIPS (neurips_2026) manuscript's LaTeX source — covers the page limit, mandatory checklist, anonymization behavior, and caption conventions so the paper doesn't get desk rejected.
---

# NeurIPS style adherence

This project's manuscript uses NeurIPS's yearly `neurips_2026` style. Re-verify the year and the
current call's rules before submission — venue instructions always override this file.

## Before you touch the manuscript

Run through this checklist whenever you add or edit content in `main.tex` (or any `.tex` file it
includes).

### Never do these (desk-rejection risk)
- Never edit `neurips_2026.sty` — "tweaking the style files may be grounds for desk rejection."
- Never remove, shorten, or edit the questions in `checklist.tex`. It's mandatory, included near
  the end via `\input{checklist.tex}`, and doesn't count toward the page limit.
- Never exceed **nine** main-text content pages (ten for camera-ready) — figures/tables count,
  but acknowledgments/references/checklist/appendices don't.
- Never leave identifying information in the main text or supplementary material for a submission
  — including in file names, embedded metadata, or code. Self-citations must be third-person
  ("Smith et al. [4]"), not "our previous work."
- Never use `[final]` without also naming the track, e.g. `\usepackage[main,final]{neurips_2026}`
  — `\usepackage[final]{neurips_2026}` alone throws `Undefined control sequence \@trackname`
  (verified by compiling).
- Never combine `preprint` with `final` — `preprint` is for arXiv-style posting only.
- Never use a fixed physical unit for figure width — always a multiple of `\linewidth`
  (`\includegraphics[width=0.5\linewidth]{...}`), not e.g. `width=3in`.
- Never use bitmap-font packages (e.g. `\bbold`) — use `amsfonts`/`amssymb` (`\mathbb{R}` etc.)
  instead, to keep the PDF Type-1/TrueType-only as required.

### Tables
- Caption goes **before** the table body.
- Caption text is lower case except the first word and proper nouns (not title case).
- No vertical rules — use `booktabs` (`\toprule`/`\midrule`/`\bottomrule`/`\cmidrule`).

### Figures
- Caption goes **after** the figure.
- Caption text is lower case except the first word and proper nouns.
- Width specified as a fraction of `\linewidth`, never a fixed unit.

### Anonymization
- Don't manually blank out the author block or acknowledgments for review — the class does this
  automatically: with no `final`/`preprint` option, `\author{}` renders as "Anonymous Author(s)"
  and the `ack` environment's content is hidden entirely. Fighting this by hand (e.g. deleting the
  real author info from the source) will break the camera-ready version later.
- Don't reference the automatically-inserted review line numbers anywhere in the paper text.

### Structure
- Multiple authors are separated with `\And` (lets LaTeX choose the line break) or `\AND` (forces
  one) — never a comma-separated list.
- Funding/competing-interest disclosure belongs inside the `ack` environment, required for the
  camera-ready version (see `https://neurips.cc/Conferences/2026/PaperInformation/FundingDisclosure`).

## When something looks off

If a requested edit would violate one of the "never do" rules above, flag it to the user instead of
silently applying it.

Full research notes and sources are in this template's `guidelines.md` (kept alongside the template
source, not shipped into the scaffolded project).
