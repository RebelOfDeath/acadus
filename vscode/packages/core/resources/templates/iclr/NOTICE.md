# Licensing/provenance notes for the bundled ICLR files

- `iclr2026_conference.sty`, `iclr2026_conference.bst`, `fancyhdr.sty`, and `natbib.sty` come
  directly from the official ICLR 2026 Master Template repository,
  `https://github.com/ICLR/Master-Template/raw/master/iclr2026.zip` (retrieved 2026-07-27).
  `fancyhdr.sty`/`natbib.sty` are bundled by ICLR itself (both are hard `\RequirePackage`
  dependencies of `iclr2026_conference.sty`) -- kept as shipped rather than substituted with a
  system copy.
- `main.tex` is adapted from ICLR's own `iclr2026_conference.tex` shell (same zip): heavily
  trimmed of its explanatory prose, but its real formatting conventions (table/figure caption
  placement, the manual anonymization requirement, `\iclrfinalcopy`) are preserved as comments.
  The official shell also `\input{math_commands.tex}`, a bundled notation cheat-sheet from
  `https://github.com/goodfeli/dlbook_notation` -- omitted here to keep the base template minimal;
  add it back from the official zip if you want the shared notation macros.
- Do not hand-edit `iclr2026_conference.sty`, `iclr2026_conference.bst`, `fancyhdr.sty`, or
  `natbib.sty`.
