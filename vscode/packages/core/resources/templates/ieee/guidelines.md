# IEEE (`IEEEtran`) — style research notes

Internal research notes used to derive `claude-md-snippet.md` and `SKILL.md`. Not copied into a
user's scaffolded project.

**Template family**: IEEE `IEEEtran` document class. This template defaults to the `conference`
style option. IEEE journals/transactions use the `journal` option instead (see `bare_jrnl.tex` in
the CTAN package for its conventions: `\IEEEpeerreviewmaketitle`, `\IEEEPARstart` drop caps,
`\begin{IEEEkeywords}`, footnote-style author affiliations via `\thanks`), and some IEEE Computer
Society conferences additionally need the `compsoc` class option. Always confirm the exact option
your venue requires — the IEEE Template Selector
(`https://template-selector.ieee.org/secure/templateSelector/publicationType`) is the authoritative
source per publication.

## Sources
- `IEEEtran.cls` header and `bare_conf.tex` / `bare_jrnl.tex` sample files, bundled with the CTAN
  `IEEEtran` package (retrieved 2026-07-27 from `https://mirrors.ctan.org/macros/latex/contrib/IEEEtran.zip`).
  These samples are extensively commented by the class maintainer (Michael Shell) with the actual
  do's/don'ts, and are the primary source below.
- IEEE Editorial Style Manual for Authors, fetched and text-extracted 2026-07-27 from
  `https://journals.ieeeauthorcenter.ieee.org/wp-content/uploads/sites/7/IEEE-Editorial-Style-Manual-for-Authors.pdf`
  (this one *did* fetch successfully, unlike acm.org). Used for the figure/table caption rules and
  title capitalization rules below.

## Hard rules / strong conventions
1. Never adjust margins, column widths, or other lengths controlled by the class. Never use
   packages that alter fonts (e.g. `pslatex`) — not needed with `IEEEtran.cls` V1.6+.
2. Prefer vector graphics (`.eps`/`.pdf`) for line art/diagrams; IEEE "frowns on bitmapped formats"
   (`.jpeg`/`.png`) for non-photo figures — they render "jaggedy"/blurry and bloat file size.
3. Do not use the `algorithm`/`algorithm2e` floating environments for algorithms — IEEE does not
   use dedicated algorithm float types, and these packages won't produce correct IEEE-style
   captions. Use `algorithmic`/`algorithmicx` instead (in-text or inside a `figure`).
4. If using `subfig.sty` for sub-figures, always pass the `caption=false` option — otherwise it
   loads `caption.sty` and overrides `IEEEtran.cls`'s IEEE-style caption formatting.
5. Do not use `stfloats`/`cuted`/`midfloat` tricks (bottom double-column floats, mixed floats) —
   IEEE does not format its papers that way. Do not let `\baselineskip` stretch.
6. As of 1 April 2024, IEEE will not accept papers containing the "Lena image" (test image of Lena
   Forsén), per IEEE's diversity/ethics policy — an easy one for an agent to reintroduce
   unknowingly from an old example/tutorial source.
7. No math or special symbols in the title.
8. Citation cross-references: rewrite phrases like "in Fig. 2 of reference [1]" as the IEEE
   cross-reference notation "in [1, Fig. 2]" (similarly for equations: "[1, eq. (8)]").
9. Footnotes are numbered consecutively — never use asterisks or daggers.
10. In running text, capitalize "Section" and always use "Section" (never abbreviate to "Sec." or
    use "Subsection") when cross-referencing, with the complete citation spelled out.

## Structure
- Conference papers use `\IEEEauthorblockN{}`/`\IEEEauthorblockA{}` pairs joined by `\and` — never
  a comma-separated author list. For >3 affiliations, use the `\IEEEauthorrefmark` superscript-index
  variant shown in `bare_conf.tex` instead of repeating full affiliations per author.
- Conference papers do not typically use `\thanks`; it is locked out in `conference` mode. If truly
  needed (e.g. to acknowledge a grant), issue `\IEEEoverridecommandlockouts` right after
  `\documentclass`.
- Title capitalization: capitalize all nouns, pronouns, adjectives, verbs, adverbs, and
  subordinating conjunctions ("If", "Because", "That", ...); lowercase articles, coordinating
  conjunctions, and most prepositions unless they're the first/last word.
- Acknowledgments use an unnumbered `\section*{Acknowledgment}` — not a special environment, unlike
  ACM's `acks`.

## Tables (IEEE Editorial Style Manual + `bare_conf.tex`)
- Caption goes **before** the table (`\caption{}` comes before `\begin{tabular}` — the reverse of
  where `\label` goes for figures).
- IEEEtran's `\caption` automatically renders the "TABLE" label + Roman numeral (e.g. "TABLE I") —
  never hardcode the numbering.
- Descriptive caption text is capitalized like a title, centered, and has **no trailing period**
  (punctuation inside the caption itself is fine). In general, don't start a table (or figure)
  caption with "A", "An", or "The".
- `\renewcommand{\arraystretch}{1.3}` (or similar) is commonly used to loosen row spacing — do this
  per-table, not globally.

## Figures (IEEE Editorial Style Manual + `bare_conf.tex`)
- Caption goes **after** `\includegraphics` (i.e. below the figure), and `\label` must come after
  (or within) `\caption` — not before it, unlike some other classes.
- Caption format: "Fig. N." followed by an em space then the caption text; the first word after
  "Fig. N." is always capitalized. Use "Fig." (not "Figure") even at the start of a sentence, and
  even when citing a lettered sub-part like "Fig. 1(a)".
- For multi-part figures ((a), (b), ...), the part label/citation always appears before its
  corresponding caption text; be consistent about the listing style within one article.
- IEEE typically places floats only at the top of columns/pages (top floats), rarely bottom floats,
  and does not put floats in the very first column.

## Bibliography
- `\bibliographystyle{IEEEtran}` with a `.bib` file (numbered, unsorted citation style) — or a
  manually-authored `thebibliography` environment / `.bbl` file are both acceptable per the class
  docs, but bibtex is the maintained path and what this template uses.
