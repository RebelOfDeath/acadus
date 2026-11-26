---
name: latex-advice
description: Read this before writing or editing LaTeX prose, tables, math, figures, bibliography entries, or the document build/CI setup — a curated checklist of LaTeX and academic-writing best practices, adapted with attribution from Diomidis Spinellis's latex-advice guide.
---

# LaTeX writing advice

Source: [dspinellis/latex-advice](https://github.com/dspinellis/latex-advice) by Diomidis Spinellis,
distributed under the [Creative Commons Attribution-ShareAlike 4.0 International License
(CC BY-SA 4.0)](http://creativecommons.org/licenses/by-sa/4.0/). This file is a condensed,
reorganized adaptation of that guide for use by coding agents inside Acadus projects, shared here
under the same CC BY-SA 4.0 license. See the upstream repository for the full, unabridged advice
and for contributing improvements back.

Apply this checklist whenever you write or edit a `.tex` file, a `.bib` entry, or the document's
build/CI setup in this project.

## Version control and build

- Keep the document's source under version control; never commit generated files (PDF, compiled
  bibliographies, PDF charts) — add build rules to create them instead.
- Commit in logical chunks with meaningful messages. Don't mix heavy formatting changes (e.g. a
  new venue style) with semantic changes (e.g. addressing a reviewer comment) in the same commit.
- When removing text, delete it outright rather than commenting it out — version control already
  remembers it.
- Ensure the document builds with a single command (`latexmk` is the most common choice; also
  acceptable: `make`, BSD Owl, SCons) so out-of-date outputs are always rebuilt automatically.
- If CI is available, run the build on every commit to catch missing files/broken builds early, and
  integrate LaTeX linters (see "Linting" below) into that same build.

## Source hygiene

- Treat the `.tex` source with the same care as software source code.
- Avoid long lines; wrap around column 60-70.
- Use [semantic line breaks](https://sembr.org/): start each phrase on its own line, split further
  by logical structure. This makes diffs meaningful instead of full-paragraph rewrites.

## Bibliography management

- Maintain one or more centrally-managed `.bib` files; reference them via `\bibliography`.
- Use `\cite` (or `\citet`/`\citep`/`\citeauthor` with `natbib`/`biblatex` for author-year styles).
  Combine multiple keys in one `\cite{a,b}` rather than `\cite{a} \cite{b}`.
- Add a page/chapter locator in brackets before the key when citing a specific part:
  `\cite[p.~8]{LR89}`.
- Include all required and as many optional BibTeX fields as possible.
- Prefer [doi2bib](https://www.doi2bib.org/) over publisher-supplied BibTeX for a DOI.
- When cleaning up a pasted BibTeX entry:
  - Use title capitalization for the title field; wrap characters that must stay capitalized in
    braces (e.g. `The {C} Programming Language`).
  - Use a consistent conference-name format across all entries.
  - Don't include a URL when a DOI is present; store the DOI bare (`10.1145/...`), not prefixed
    with `https://doi.org/`.
  - Use an em dash (`---`) or en dash (`--`) where the title requires one, and LaTeX-escape
    non-ASCII author names unless using Biber with Unicode input.
- Use short, derivable citation keys: single author's first three surname letters + two-digit year
  (`Ker08`); up to four authors' initials + two-digit year (`DMG07`); append `a`, `b`, ... on clash.
  Never treat a bibliographic reference as a noun in prose — write "reference [12]" or
  "Smith [12]"/"Smith (2020)", not a bare "[12]" or "(Smith 2020)" as the subject of a sentence.

## Style files and packages

- Always use the venue/institution-supplied style files rather than reinventing formatting.
- Reach for well-known packages instead of ad hoc formatting: `booktabs` (tables), `siunitx`
  (numbers/units), `cleveref` (cross-references), `hyperref`, `amsmath`/`amssymb`/`amsthm` (math),
  `algorithmicx` (pseudocode), `listings`/`minted` (code), `xcolor`, `enumitem`, `glossaries`.

## Avoid explicit formatting

- Use semantic commands (`\section`, `\emph`) instead of manual font/size directives. If a document
  needs a recurring special format, define a command or environment for it rather than repeating
  raw formatting inline.

## Symbolic references

- Label everything you reference (`\label`) and reference it with `cleveref`'s `\Cref` rather than
  writing `Figure~\ref{...}` by hand.
- Use self-descriptive label names with a kind prefix: `tab:`, `fig:`, `sec:` (e.g.
  `tab:statResults`, not `table1`).

## Mathematics

- Set all math, including stand-alone symbols, in math mode — never fake it with text formatting.
- Use `\left`/`\right` for bracketing elements that must scale with their contents.
- For character-sequence operators: use the built-in command if one exists (`\max`, `\sin`, `\mod`);
  otherwise declare one with `\DeclareMathOperator`. Use `\mathit`/`\mathrm` for multi-character
  variable names, and roman (not italic) for non-index descriptive subscripts (`x_{\mathrm{max}}`).
- Break and indent long formulas along their logical structure, keeping operators as the first
  character on a continuation line.
- Prefer `\(` ... `\)` over `$` ... `$` for inline math.
- Punctuate equations as part of the surrounding sentence (period/comma as needed), spaced with
  `\,` before the punctuation mark.

## Number and unit formatting

- Use `siunitx` (`\qty`, `\num`, `\SI`, `\SIrange`, `\SIlist`) for numbers with units: a thin
  non-breaking space between number and unit, a thin-space thousands separator, and a proper
  negative sign rather than a hyphen.

## Tables

- Avoid `\hline` and vertical rules (`|`); use `booktabs`'s `\toprule`/`\midrule`/`\bottomrule` if
  horizontal rules are needed at all.
- Align numbers right, text left, single symbols centered; align decimal numbers on the decimal
  point (`siunitx` can do this automatically).
- Use hard tabs before each `&` so columns line up in the source, not just the rendered output.

## Figures

- Use vector graphics (PDF from Inkscape/GraphViz/SVG), not raster (`.jpeg`/`.png`), unless the
  source is inherently raster.
- Use one consistent font across all figures, scaled to match the document's font size.
- Don't add a redundant title inside a floating figure — the caption already serves that purpose.
- Always label figure axes. Avoid common charting mistakes (see [Friends Don't Let Friends](
  https://github.com/cxli233/FriendsDontLetFriends)).

## Floats

- Let figures/tables/listings float (`figure`/`table` environments); reference every float in the
  text, and place it in the source before its first reference.
- Use `\centering` inside the float, not the `center` environment (which adds extra vertical space).
- Don't fight float placement while drafting — let the class/venue and, if applicable, the
  production process handle it. Unless the venue says otherwise: table captions go above the table,
  figure captions go below the figure.

## Typography

- Be consistent about contested style choices (footnote-before/after punctuation, title case vs.
  sentence case, em-dash spacing) — pick a rule (the venue's, if it has one) and apply it uniformly.
- Em dash: three dashes (`---`), no surrounding spaces (Chicago Manual of Style). En dash: two
  dashes (`--`), used for ranges (`2009--2015`).
- Separate a number from its unit with a non-breaking space (`12~kB`); no space for percentages or
  degrees; use `\,` as a thousands separator, or better, `siunitx` throughout.
- Use `\dots` for an ellipsis, never three literal periods.
- Put footnote markers after punctuation unless the venue's style says otherwise.
- Never underline text for emphasis — use `\emph`/bold/italic instead. Never set runs of text in
  all-uppercase.
- Prefer the `description` environment with the term as the optional `\item[]` argument over
  `itemize` with a bolded lead-in.
- Use `\textsc{}` for abbreviations instead of a manually capitalized acronym, unless the venue's
  style forbids small caps in the camera-ready version.

## LaTeX formatting

- Don't over-invest time in formatting; prioritize content and maintainability over visual tweaks.
- Prefix `~` before `\cite`/`\ref` to avoid an orphaned reference at a line break (
  `logging statements~\cite{Spi06e}`).
- Escape a non-sentence-ending period with a trailing backslash-space so LaTeX doesn't apply
  sentence spacing after it (`Watson et al.\ famously found`).
- Never fake a subscript/superscript in math mode for plain text — use `\textsubscript`/
  `\textsuperscript`.
- Use proper curly quotes (`` ` ``/`'` or `` `` ``/`''`), or the `csquotes` package's `\enquote{}` —
  never the straight keyboard double-quote (`"`).
- Use the modern local font commands (`\texttt{}`, `\textbf{}`) instead of the old TeX switches
  (`{\tt }`, `{\bf }`).

### Linting

- Run `lacheck` and/or `chktex` on the document to catch LaTeX anti-patterns (e.g. `...` instead of
  `\dots`) before treating a document as done.

## Writing

- Express one idea per paragraph; open each paragraph with a sentence that summarizes or
  transitions into it.
- Write the abstract as a self-contained, structured summary of the actual findings — never as a
  restatement of the table of contents ("In this paper we outline... describe... present...
  discuss...").
- Don't present related work as a list of "X did A. Y did B." Analyze and synthesize the work along
  the axes that matter for this paper instead.
- Avoid subjective adjectives about your own work ("innovative", "remarkable", "outstanding") —
  present objective figures that make the case instead.
- Round reported numbers to the number of significant digits/decimal places the measurement
  actually supports.
- Treat software/system names as proper nouns ("We used Git..."), but keep literal command
  invocations in lowercase code font ("`git log HEAD`").
- Don't capitalize the words introducing an abbreviation unless they're a proper noun themselves
  ("a large language model (LLM)" but "the American Psychological Association (APA)").
- Don't open a section/subsection immediately with a lower-level heading — give the parent element
  introductory text first. Avoid a lone subsection inside a section, and keep sibling divisions
  reasonably balanced in size.
- Spell out numbers below 13 in prose, except when used as a proper noun ("Section 2") or inside an
  arithmetic construct ("element a[6]").

## When something looks off

If a requested edit would contradict one of the rules above and there isn't an obvious venue-style
reason for the exception, flag it to the user instead of silently applying it.
