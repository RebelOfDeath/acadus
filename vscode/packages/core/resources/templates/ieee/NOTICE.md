# Licensing notes for the bundled IEEE files

- `IEEEtran.cls` and `IEEEtran.bst` come directly from the CTAN `IEEEtran` package
  (https://ctan.org/pkg/ieeetran, Michael Shell et al.), distributed under the LaTeX Project
  Public License (LPPL) 1.3. Unlike ACM's `acmart`, these are shipped as plain `.cls`/`.bst` files
  (not generated from a `.dtx`/`.ins` pair), so no separate source bundle is required — just don't
  hand-edit them.
- `main.tex` is adapted from IEEEtran's own `bare_conf.tex` sample (same package, same license):
  heavily trimmed of its explanatory prose, but its real formatting conventions (table/figure
  caption placement, acknowledgment section style) are preserved as comments. Per the LPPL,
  modified files must be renamed and clearly indicated as modified -- this file is a new filename
  (`main.tex`, distinct from `bare_conf.tex`) with attribution kept in its header comment.
