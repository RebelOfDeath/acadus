---
name: style-ieee
description: Read this before editing an IEEE IEEEtran (conference) manuscript's LaTeX source — covers IEEE's caption/formatting conventions, figure/table rules, and common desk-reject triggers.
---

# IEEE (IEEEtran) style adherence

This project's manuscript uses the IEEE `IEEEtran` document class (`conference` style by default —
verify this is still the venue's required option; journals use `journal`, some Computer Society
conferences need `compsoc` too. Check the IEEE Template Selector or the venue's current call —
venue instructions always override this file).

## Before you touch the manuscript

Run through this checklist whenever you add or edit content in `main.tex` (or any `.tex` file it
includes).

### Never do these
- Never adjust margins, column widths, or other class-controlled lengths.
- Never use packages that alter fonts (e.g. `pslatex`) — unnecessary with modern `IEEEtran.cls`.
- Never use the `algorithm`/`algorithm2e` floating environments — IEEE doesn't use dedicated
  algorithm float types and these won't produce IEEE-style captions. Use `algorithmic`/
  `algorithmicx` instead.
- Never load `subfig.sty` without the `caption=false` option — otherwise it silently overrides
  `IEEEtran.cls`'s caption formatting.
- Never use `stfloats`/`cuted`/`midfloat` float tricks, and never let `\baselineskip` stretch —
  IEEE does not format papers that way.
- Never include the "Lena image" test image — IEEE has refused submissions containing it since
  1 April 2024 (diversity/ethics policy). Watch for it if adapting an old figure/example.
- Never put math or special symbols in the title.
- Never use asterisks/daggers for footnotes — they're numbered consecutively.

### Tables
- Caption goes **before** the table (`\caption{}` before `\begin{tabular}`).
- Let `IEEEtran`'s `\caption` generate the "TABLE I"/"TABLE II" label automatically — never
  hardcode the Roman numeral.
- Caption text: capitalized like a title, centered, **no trailing period**. Don't start it with
  "A", "An", or "The".
- Prefer vector formats for any diagrams; avoid bitmapped (`.jpeg`/`.png`) line art.

### Figures
- Caption goes **after** `\includegraphics` (below the figure).
- `\label` must come after (or within) `\caption` — putting it before breaks cross-references in
  some configurations.
- Caption format: `Fig. N.` followed by an em space and capitalized caption text — use "Fig."
  (never "Figure") even mid-sentence or for a specific sub-part like "Fig. 1(a)".
- Don't start the caption with "A", "An", or "The".
- IEEE places floats at the top of columns/pages almost exclusively — don't force `[!b]`/`[h]`
  placements that fight this convention.

### Cross-references and citations
- Rewrite "in Fig. 2 of reference [1]" as the IEEE notation "in [1, Fig. 2]" (same pattern for
  equations: "[1, eq. (8)]", sections: "[1, Sec. IV]").
- In running text, always write out "Section" (capitalized) — never "Sec." or "Subsection" — when
  cross-referencing a section, and cite it in full.

### Structure
- Multiple authors: `\IEEEauthorblockN{}`/`\IEEEauthorblockA{}` pairs joined by `\and` — never a
  comma-separated author list or a shared block for unrelated authors.
- `\thanks` is locked out in `conference` mode; if genuinely needed (e.g. grant acknowledgment),
  issue `\IEEEoverridecommandlockouts` right after `\documentclass`, don't fight the lockout another
  way.
- Acknowledgments: unnumbered `\section*{Acknowledgment}` — not a dedicated environment.

## When something looks off

If a requested edit would violate one of the "never do" rules above, flag it to the user instead of
silently applying it.

Full research notes and sources are in this template's `guidelines.md` (kept alongside the template
source, not shipped into the scaffolded project).
