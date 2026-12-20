# Licensing/provenance notes for the bundled AAAI files

- `aaai2026.sty` and `aaai2026.bst` come directly from the official AAAI-26 Author Kit,
  `https://aaai.org/authorkit26-1/` (retrieved 2026-07-27; that URL serves the AuthorKit26.zip
  directly rather than an HTML page). The kit ships two parallel LaTeX folders,
  `AnonymousSubmission/LaTeX/` and `CameraReady/LaTeX/` -- their `.sty`/`.bst` files are byte-for-byte
  identical (verified with `diff`); the only difference between the two example `.tex` shells is
  `\usepackage[submission]{aaai2026}` vs `\usepackage{aaai2026}`. This template bundles the single
  shared `.sty`/`.bst` and uses the `[submission]` (anonymized) form in `main.tex` as the base.
- `main.tex` is adapted from AAAI's own `anonymous-submission-latex-2026.tex` shell (same kit):
  heavily trimmed of its explanatory prose, but its real formatting conventions (both table AND
  figure captions go under the illustration, the forbidden-packages/commands list, the "don't add
  `\bibliographystyle`" rule) are preserved as comments. AAAI does not bundle its own
  `algorithm`/`algorithmic` style files (unlike ICML) -- this template relies on the standard CTAN
  versions already present in any TeX Live install.
- Do not hand-edit `aaai2026.sty` or `aaai2026.bst`.
- The AuthorKit also includes a `ReproducibilityChecklist/` and `Copyright/` folder (copyright
  form, photo release, video distribution forms) not relevant to LaTeX scaffolding -- not bundled
  here; see the official kit if you need them for actual submission.
