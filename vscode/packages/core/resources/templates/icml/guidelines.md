# ICML (`icml2026`) — style research notes

Internal research notes used to derive `claude-md-snippet.md` and `SKILL.md`. Not copied into a
user's scaffolded project.

**Template family**: ICML's own yearly LaTeX style (`icml2026.sty`), two-column, `article` class
base. Re-check every year: the year is baked into the filename/package name and ICML reissues a
new zip annually.

## Sources
- Official style zip, retrieved 2026-07-27 from
  `https://media.icml.cc/Conferences/ICML2026/Styles/icml2026.zip` (`icml2026.sty`, `icml2026.bst`,
  `algorithm.sty`, `algorithmic.sty`, `fancyhdr.sty`, `example_paper.tex`), found via the ICML 2026
  Author Instructions page (`https://icml.cc/Conferences/2026/AuthorInstructions`), which also gave
  the page-limit/anonymity/checklist summary below.
- Verified locally by test-compiling the cleaned `main.tex` end-to-end (pdflatex + bibtex), in both
  anonymous/review mode and `[accepted]` camera-ready mode.

## Hard rules (violating these risks desk rejection)
1. Never edit `icml2026.sty`, `icml2026.bst`, or the bundled `algorithm.sty`/`algorithmic.sty`/
   `fancyhdr.sty`.
2. Page limit: **8** main-body pages at submission (references/appendices unlimited, all in one
   PDF); camera-ready gets **9** body pages, followed by acknowledgements, impact statement,
   references, appendices. Papers over the limit are automatically rejected.
3. Full double-blind anonymity: no acknowledgements, grant numbers, or identifying links/URLs in
   the submission. Self-citations must be third person. Papers that "explicitly or implicitly"
   reveal author identity are rejected outright.
4. LaTeX only — "no support for any typesetting software other than LaTeX."
5. Camera-ready must use US Letter (not A4); submission file size max 50MB, camera-ready max 20MB.
6. Camera-ready submissions must pass the automated format checker at `papercheck.icml.cc` before
   final upload.
7. `\printAffiliationsAndNotice{}` must be called right after the `\twocolumn[...]` title block,
   even with empty braces — omitting it is flagged by the style file itself (it warns if this call
   never happens) and breaks the affiliation footnote / copyright notice.
8. Author list can be reordered for camera-ready, but no additions or deletions.

## Anonymization behavior (verified by compiling)
- It is fine — expected, even — to put real author/affiliation info in `\icmlauthor{}`/
  `\icmlaffiliation{}` in the submission source. `icml2026.sty` **automatically** strips it to
  "Anonymous Authors" / "Anonymous Institution" / "Anonymous Author <anon.email@domain.com>" unless
  the `accepted` package option is passed — verified by compiling this template's `main.tex` (which
  has "John Doe" in the source) in both modes.
- Don't hand-anonymize the author block; let the class do it. Doing it manually just means you have
  to re-enter the real info later for camera-ready.

## Structure
- Title block uses `\twocolumn[ \icmltitle{...} ... \vskip 0.3in ]`, followed immediately by
  `\printAffiliationsAndNotice{}` — this ordering is required, not stylistic.
- Multiple affiliations: `\icmlsetsymbol{equal}{*}` for equal-contribution markers,
  `\icmlauthorlist`/`\icmlauthor{name}{affiliation-key}` pairs, then one `\icmlaffiliation{key}{...}`
  per distinct affiliation (numbered in order of appearance), then optional
  `\icmlcorrespondingauthor{name}{email}` lines (ideally 1-2 people).
- Title: capitalize the first letter of content words, rest lower case; math is allowed in the
  title sparingly, but no custom macros/images.
- Headings: numbered, flush left, content words capitalized; no more than three heading levels.
- `\icmlkeywords{}` only populates PDF metadata — it is not rendered in the paper body.

## Tables and figures
- Table title goes **above** the table, 9pt, centered (flush left if 2+ lines); no vertical rules —
  use `booktabs`.
- Figure number/caption go **after** the graphics, 9pt, centered (flush left if 2+ lines); no title
  text inside the figure itself — the caption serves that role.
- Use the `algorithm`/`algorithmic` environments (bundled) for pseudocode — not a generic
  verbatim/listing block.

## Citations & references (APA via natbib)
- `\citep{}` for parenthetical, `\citet{}`/`\yrcite{}` when the author name is already in the
  sentence. Use `et al.` only for 3+ authors or after the first full listing.
- References: unnumbered heading, hanging indent, alphabetized by first-author surname, single-
  author entries before multi-author, chronological within the same author(s). Protect capitals in
  `.bib` titles with `{}` (e.g. `{B}ayesian`).
- Do not anonymize the reference *list* itself — only in-text self-citations need third-person
  phrasing. Exception: citing your own unpublished/under-review work needs an anonymous placeholder
  and the anonymized copy uploaded as supplementary material.

## Mandatory unnumbered sections (after main body, before/around references)
- **Impact Statement** — required for main-track papers (not required for the Position track). A
  short boilerplate ("This paper presents work whose goal is to advance the field of Machine
  Learning...") is acceptable when there's nothing venue-specific to flag.
- **Acknowledgements** — omit entirely from the anonymized submission; include only in the
  accepted/camera-ready version.
- **Accessibility** / **Software and Data** — encouraged; do not put identity-revealing URLs in the
  submission version, use anonymous links or Supplementary Material instead.
- A **Conflict of Interest Disclosure** paragraph is required at the end of the Introduction if
  applicable (e.g. evaluating a product from an author's employer).
