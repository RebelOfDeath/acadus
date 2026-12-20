# ACM (`acmart`) — style research notes

Internal research notes used to derive `claude-md-snippet.md` and `SKILL.md`. Not copied into a
user's scaffolded project.

**Template family**: ACM `acmart` document class. This template defaults to the `sigconf` style
option (the default ACM conference-proceedings format). Other options exist for journals
(`acmsmall`, `acmlarge`, `acmtog`) and other SIGs (`sigchi`, `sigplan`) — always confirm the exact
option your venue requires before submitting; venue instructions override this file.

## Sources
- `acmart.pdf` / `source/acmart.dtx` — the class's own user's guide, bundled with the CTAN `acmart`
  package (retrieved 2026-07-27 from `https://mirrors.ctan.org/macros/latex/contrib/acmart.zip`).
  This is the primary, most authoritative source used below (§2.9-2.10 for tables/figures, intro
  for font/margin rules, §2.13 for anonymous mode).
- ACM TAPS "Best Practices for Submitting the LaTeX Paper/Article" (May 2020):
  `https://www.acm.org/binaries/content/assets/publications/taps/latex-best_practices-06-may-2020.pdf`
  — summarized via web search; direct fetch to acm.org was blocked (Cloudflare, HTTP 403) for
  automated tools during this research pass. Re-verify against the live page before relying on it
  for a real submission.
- ACM TAPS accepted LaTeX packages list: `https://www.acm.org/publications/taps/accepted-latex-packages`
  (same fetch caveat as above).
- ACM proceedings template page: `https://www.acm.org/publications/proceedings-template` (same
  fetch caveat; not independently confirmed this pass).

## Hard rules (violating these risks desk rejection / return-for-revision)
1. Never modify `acmart.cls` or override its definitions.
2. Never change margins, column widths, font sizes, or line spacing. The class explicitly states
   "margin adjustments are not allowed" and fonts (Libertine family) "cannot be substituted."
3. Never use `\vspace` outside `wrapfigure`/`wraptable` — the class emits a warning if it detects
   `\baselinestretch`, `\section`, `\subsection`, `\subsubsection`, or `\paragraph` being redefined.
4. Per TAPS best practices: never use `\newcommand` for custom macros/shortcuts — TAPS's HTML
   conversion pipeline can't reliably handle author-defined macros.
5. Per TAPS best practices: only use packages from the TAPS accepted-package list; don't
   `\usepackage` something acmart already loads (conflicts).
6. Simulating a heading via bold/italic first words instead of `\section`/`\subsection` is
   explicitly called out as "not allowed" in the class's own sample document.
7. The LaTeX source must have a single "main" `.tex` file per TAPS (it may `\input` others).
8. Source must compile cleanly with zero errors — Overleaf tolerating an error and still producing
   a PDF is not sufficient for final submission.

## Structure & required elements
- Each author gets a separate `\author{}`/`\affiliation{}` — never group names or share a single
  `\email{}` across multiple authors (the class's sample document calls this out explicitly as
  unacceptable).
- `\renewcommand{\shortauthors}{...}` should be set once the author list is long enough to overlap
  the page header.
- CCS Concepts (`\ccsdesc`) + `\keywords{}` are required for articles over two pages; optional for
  1-2 page articles. Codes must be generated at `https://dl.acm.org/ccs.cfm`, never invented.
- Acknowledgments go in the `acks` environment, never a numbered/unnumbered `\section` — this is
  for ACM's automated metadata extraction, and the class explicitly disables/suppresses `acks` in
  anonymous mode (rule below).
- Bibliography: `\bibliographystyle{ACM-Reference-Format}` + a `.bib` file. Author names should be
  spelled out in full ("Donald E. Knuth", not "D. E. Knuth").
- ORCID identifiers (`\orcid{}`) are recommended per author.

## Tables (acmart.pdf §2.9)
- Caption goes **above** the table body.
- Follow `booktabs` typography: `\toprule`/`\midrule`/`\bottomrule` — "never, ever use vertical
  rules," "never use double rules," and don't overuse horizontal rules either.
- `table*` (not `table`) for a full-width table in two-column layouts.
- Table footnotes: use a `minipage` wrapper (see acmart.pdf for the exact pattern) rather than a
  bare `\footnote` inside a `tabular`.

## Figures (acmart.pdf §2.9-2.10)
- Caption goes **below** the figure.
- Every `figure`/`figure*`/`teaserfigure` needs a `\Description{...}` command — plain text, under
  2000 characters, and it must not just restate the caption. Required for accessibility (screen
  readers) even when a caption exists; this is a first-class ACM requirement, not a nice-to-have.
- Sizing convention: `\textwidth` for `teaserfigure`, one-column `figure`, or two-column `figure*`;
  `\columnwidth` for a `figure` in two-column mode.

## Anonymous / double-anonymous review mode
- Controlled by the `anonymous` (and usually `review`) class options, e.g.
  `\documentclass[sigconf,anonymous,review]{acmart}`. In anonymous mode the class automatically
  suppresses author names/affiliations and the `acks` environment content — but check the venue's
  own call for the exact option combination, since these are not standardized ACM-wide.
- This scaffolded template intentionally ships as the **non-anonymous base version** — the
  researcher switches on review/anonymous options for that submission stage and switches back for
  camera-ready, per the venue's current call.

## Rights & metadata placeholders
`\setcopyright`, `\copyrightyear`, `\acmYear`, `\acmDOI`, `\acmConference`, `\acmISBN` all ship with
placeholder values in `main.tex`. These must be replaced with the values ACM emails after rights
confirmation — not invented ahead of time.
