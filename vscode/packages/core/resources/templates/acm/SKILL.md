---
name: style-acm
description: Read this before editing an ACM acmart (sigconf) manuscript's LaTeX source — covers ACM's formatting rules, required accessibility/metadata elements, and TAPS package restrictions so the paper stays desk-reject-safe.
---

# ACM (acmart) style adherence

This project's manuscript uses the ACM `acmart` document class (`sigconf` style by default —
verify this is still the venue's required style option before submission; the venue's current
author instructions always override this file).

## Before you touch the manuscript

Run through this checklist whenever you add or edit content in `main.tex` (or any `.tex` file it
includes).

### Never do these (desk-rejection / return-for-revision risk)
- Never edit `acmart.cls`, or add code that overrides its definitions.
- Never change margins, column widths, font sizes, or line spacing — no `\usepackage{geometry}`,
  no `\setlength` on layout dimensions.
- Never substitute the Libertine font family for another.
- Never use `\vspace` outside a `wrapfigure`/`wraptable` environment.
- Never define custom macros with `\newcommand` — write LaTeX inline instead; TAPS's HTML
  conversion cannot reliably handle author-defined macros.
- Never `\usepackage` something outside ACM TAPS's accepted-package list
  (`https://www.acm.org/publications/taps/accepted-latex-packages`), and never re-`\usepackage`
  something `acmart` already loads.
- Never fake a section heading with bold/italic text instead of `\section`/`\subsection`.
- Keep everything in one main `.tex` file (using `\input` for sub-files is fine; splitting into
  multiple independently-compiled top-level files is not).

### Tables
- Caption goes **above** the table (`\caption{}` before `\begin{tabular}`).
- Use `booktabs` rules only: `\toprule`, `\midrule`, `\bottomrule`. No vertical rules (`|`), no
  double rules.
- Use `table*` for a full-width table in two-column mode, not `table`.

### Figures
- Caption goes **below** the figure.
- Every figure/teaserfigure must have a `\Description{...}` command — plain text, under 2000
  characters, and it must not just repeat the caption. Required for accessibility even when a
  caption exists.
- Image width: `\textwidth` for one-column figures/teaser figures/`figure*`; `\columnwidth` for a
  `figure` in two-column mode.

### Structure
- Each author gets their own `\author{}`/`\affiliation{}` block — never group names or share one
  `\email{}`.
- Add/update `\renewcommand{\shortauthors}{...}` once the author list is long enough to overlap
  the page header.
- CCS Concepts + `\keywords{}` are required once the paper exceeds two pages — generate CCS codes
  at `https://dl.acm.org/ccs.cfm`, never invent them.
- Acknowledgments belong in the `acks` environment, never a numbered/unnumbered `\section`.
- Bibliography: `\bibliographystyle{ACM-Reference-Format}`; spell out author names in full in the
  `.bib` entries (e.g. "Donald E. Knuth", not "D. E. Knuth").

### Review vs. camera-ready
- This scaffolded template ships as the non-anonymous base. If the venue requires anonymous /
  double-anonymous review, switch the class options (e.g.
  `\documentclass[sigconf,anonymous,review]{acmart}`) for that submission, and switch back for
  camera-ready — check the venue's current call for the exact options; they are not interchangeable
  across venues.

## When something looks off

If a requested edit would violate one of the "never do" rules above, flag it to the user instead of
silently applying it — these are rules ACM/TAPS treats as return-for-revision or desk-reject
triggers, not style preferences.

Full research notes and sources are in this template's `guidelines.md` (kept alongside the template
source, not shipped into the scaffolded project).
