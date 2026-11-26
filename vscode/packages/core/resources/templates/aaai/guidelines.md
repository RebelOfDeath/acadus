# AAAI (`aaai2026`) — style research notes

Internal research notes used to derive `claude-md-snippet.md` and `SKILL.md`. Not copied into a
user's scaffolded project.

**Template family**: AAAI's own yearly LaTeX style (`aaai2026.sty`), two-column `article`-based
format. AAAI is notably the strictest venue of the six templates bundled so far — it publishes an
explicit list of forbidden commands and packages rather than just prose guidance. Re-check every
year: the year is baked into the filename and AAAI reissues a new Author Kit each cycle.

## Sources
- Official AAAI-26 Author Kit, retrieved 2026-07-27 from `https://aaai.org/authorkit26-1/` — note
  this URL serves the zip archive directly, not an HTML page. The kit contains parallel
  `AnonymousSubmission/LaTeX/` and `CameraReady/LaTeX/` folders; their `.sty`/`.bst` files are
  byte-identical (diffed), and the only difference between the two example shells is
  `\usepackage[submission]{aaai2026}` vs `\usepackage{aaai2026}`.
- Verified locally by test-compiling the cleaned `main.tex` end-to-end (pdflatex + bibtex), in both
  anonymous/submission mode and camera-ready mode (option removed).

## Anonymization behavior (verified by compiling — corrects a literal reading of the instructions)
- The venue's own prose says: "Anonymous submissions must not include the author names and
  affiliations. Write 'Anonymous Submission' as the 'sole author' and leave the affiliations
  empty" — worded as a manual author responsibility.
- **That's not what's needed.** Compiling this template's `main.tex` (which has "John Doe" /
  "Example University" in `\author{}`/`\affiliations{}`) with `\usepackage[submission]{aaai2026}`
  renders "Anonymous submission" automatically and blanks the affiliations block — confirmed by
  grepping `aaai2026.sty` for `\showauthors@on` (set false by the `submission` package option),
  which gates both `\theauthors` (falls back to the literal string "Anonymous submission") and the
  `\affiliations{}` macro's content. Removing `[submission]` and recompiling shows "John Doe" and
  adds the AAAI copyright footer automatically.
- Don't hand-write "Anonymous Submission" as the `\author{}` content — keep the real info there and
  let the `[submission]` option hide it, exactly like the NeurIPS/ICML/ICLR templates.
- The copyright notice is similarly automatic: it never appears under `[submission]` and always
  appears (hardcoded, cannot be disabled) without it.

## Hard rules (AAAI enforces these unusually literally — "will be returned to you")
1. Never edit `aaai2026.sty`. Never use `\input` to split the source across files — AAAI requires a
   **single** `.tex` file (the `.bib` file is the only allowed exception).
2. Never add a `\bibliographystyle` command — `aaai2026.sty` sets it (`aaai2026`) for you; adding
   your own is redundant at best, and the sty is "incompatible with hyperref and navigator" if
   either sneaks in via another package.
3. **Forbidden packages** (from the kit's own preamble comments and Table 2 in the instructions):
   `authblk`, `balance`, `CJK`, `float`, `flushend`, `fontenc`, `fullpage`, `geometry`, `grffile`,
   `hyperref`, `navigator`, `indentfirst`, `layout`, `multicol`, `nameref`, `savetrees`, `setspace`,
   `stfloats`, `tabu`, `titlesec`, `tocbibind`, `ulem`, `wrapfig`, plus (per the in-document table)
   `babel`, `cjk`, `dvips`, `epsf`, `epsfig`, `euler`, `lmodern`, `maltepaper`, `pdfcomment`,
   `pgfplots`, `psfig`, `pstricks`, `t1enc`. General rule: any package that touches floats,
   margins, fonts, sizing, line spacing, or reference/citation presentation is unacceptable.
4. **Forbidden commands**: `\nocopyright`, `\addtolength`, `\balance`, `\baselinestretch`,
   `\clearpage`, `\columnsep`, `\newpage`, `\pagebreak`, `\pagestyle`, `\tiny`, negative
   `\vspace{-...}`/`\vskip{-...}` (especially near captions/figures/tables/sections/references),
   `\renewcommand` (of the class's own commands), `\setlength` (of layout dimensions),
   `\input` (to split files), `\linespread`, `\float`, `clip`/`trim` on `\includegraphics`.
5. Two-column format is required; margins are fixed by the class (top 1.25in first page / .75in
   others, left/right .75in, bottom 1.25in, 3.3in columns with .375in gutter) — never override with
   `geometry` or manual `\setlength`.
6. US Letter paper only; PDF must be generated via pdflatex; all fonts (including in figures) must
   be embedded, and Type 3 fonts are rejected outright, even inside graphics.
7. Title must use Title Case per the Chicago Manual of Style, not sentence case.
8. Body text: 10pt Times/Nimbus with 12pt leading; sans serif (if used) is Courier; math may use
   Computer Modern/Symbol/Lucida but not for body text. No color in text — color is figures-only,
   must be CMYK (not RGB) and WCAG 2.0 contrast-compliant (≥4.5:1).
9. No page breaks of any kind in the final version — references flow directly after the text.
10. Figures/tables must use real formats (`.jpg`/`.png`/`.pdf`, never `.eps`/`.ps`/`.gif`), must be
    cropped outside LaTeX (never `clip`/`trim` on `\includegraphics`), and must not use
    `\resizebox` to shrink an entire table.

## Captions — a notably different convention from the other bundled templates
- **Both** the figure caption AND the table caption go **under** the illustration — AAAI does not
  split table-above/figure-below like ACM, IEEE, NeurIPS, or ICML. Caption font must stay 10pt
  roman; never smaller, bold, or italic (individual words may be italicized for emphasis only).
- Tables/figures should be placed where first discussed, not grouped at the end. Full-width
  illustrations may span both columns at the top of the page.

## Structure
- `\author{}` + `\affiliations{}` (not a table, not the `authblk` package). Multiple authors from
  different institutions are matched to affiliations via `\textsuperscript{\rm N}`. Use
  `\equalcontrib` to mark equal contribution (adds a footnote automatically).
- Section order convention: main content sections → Appendices (optional, lettered not numbered,
  via `\appendix`) → Ethical Statement (optional, unnumbered) → Acknowledgments (optional,
  unnumbered, ≤~3 sentences, right before references) → References (unnumbered, last).
- Section numbering is optional (`\setcounter{secnumdepth}{0}` by default in the kit); if enabled,
  don't go past subsection depth (2) — subsubsection numbering isn't supported by the style.
- Citations: `\cite`, `\shortcite`, `\citeauthor`, `\citeyear` (AAAI's own commands) or any natbib
  command — author-year style, e.g. "(Newell 1980)", "(Ford et al. 1997)" for 4+ authors.
- An optional `links` environment (`\begin{links}\link{Code}{url}...\end{links}`) is available for
  code/dataset/extended-version links — never put a de-anonymizing link there in the submission.
