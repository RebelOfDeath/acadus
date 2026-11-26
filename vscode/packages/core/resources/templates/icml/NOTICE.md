# Licensing/provenance notes for the bundled ICML files

- `icml2026.sty`, `icml2026.bst`, `algorithm.sty`, `algorithmic.sty`, and `fancyhdr.sty` come
  directly from the official ICML 2026 style zip,
  `https://media.icml.cc/Conferences/ICML2026/Styles/icml2026.zip` (retrieved 2026-07-27), found
  via the ICML 2026 Author Instructions page. `algorithm.sty`/`algorithmic.sty`/`fancyhdr.sty` are
  bundled by ICML itself (not just generic CTAN copies) because `icml2026.sty` depends on specific
  behavior from them (e.g. a newer `fancyhdr` for the running-title header) -- kept as shipped
  rather than substituted with a system copy.
- `main.tex` is adapted from ICML's own `example_paper.tex` (same zip): heavily trimmed of its
  explanatory prose, but its real formatting conventions (table/figure/algorithm caption placement,
  the mandatory Impact Statement, the `\printAffiliationsAndNotice{}` requirement) are preserved as
  comments.
- Do not hand-edit `icml2026.sty`, `icml2026.bst`, or the other bundled style files.
