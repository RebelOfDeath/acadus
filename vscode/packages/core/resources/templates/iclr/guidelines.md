# ICLR (`iclr2026_conference`) — style research notes

Internal research notes used to derive `claude-md-snippet.md` and `SKILL.md`. Not copied into a
user's scaffolded project.

**Template family**: ICLR's own yearly LaTeX style (`iclr2026_conference.sty`), a NeurIPS-lineage
single-column `article`-based style ("a variant of the NeurIPS format," per the venue's own
instructions, adapted by Hugo Larochelle from the original NIPS style file). Re-check every year:
the year is baked into the filename and ICLR reissues a new zip/repo each cycle.

## Sources
- Official ICLR 2026 Master Template, retrieved 2026-07-27 from
  `https://github.com/ICLR/Master-Template/raw/master/iclr2026.zip` (`iclr2026_conference.sty`,
  `iclr2026_conference.bst`, `fancyhdr.sty`, `natbib.sty`, `iclr2026_conference.tex`,
  `math_commands.tex`) — this is the URL you gave for ICLR and it worked directly; the ICLR site's
  own AuthorGuide page was not fetched (a WebFetch to it was declined mid-session), so the page
  count / anonymity summary below comes from the template's own bundled instructions instead.
- Verified locally by test-compiling the cleaned `main.tex` end-to-end (pdflatex + bibtex), in both
  anonymous/review mode (`\iclrfinalcopy` commented out) and camera-ready mode
  (`\iclrfinalcopy` uncommented).

## Anonymization behavior (verified by compiling — corrects a wrong first guess)
- The venue's own instructional prose in `iclr2026_conference.tex` reads: "Authors must not appear
  in the submitted version. They should be hidden as long as the `\iclrfinalcopy` macro remains
  commented out below" — worded as if this were a manual author responsibility.
- **That reading is wrong.** Compiling this template's `main.tex` (which has "John Doe" in the
  `\author{}` source) with `\iclrfinalcopy` commented out renders "Anonymous authors / Paper under
  double-blind review" in the PDF automatically — `iclr2026_conference.sty`'s `\maketitle`
  implementation does the substitution itself (confirmed by grepping the `.sty` for the literal
  "Anonymous authors" string at the point gated by `\ificlrfinal`). Uncommenting `\iclrfinalcopy`
  and recompiling shows the real "John Doe" info and switches the header from "Under review as a
  conference paper at ICLR 2026" to "Published as a conference paper at ICLR 2026."
- Don't hand-blank the `\author{}` block for review — let the class do it, exactly like
  NeurIPS/ICML in the other bundled templates.
- **What is NOT auto-hidden**: the `\subsubsection*{Acknowledgments}` section is a plain heading,
  not a special auto-hiding environment (unlike NeurIPS's `ack` environment). If it names funders
  or collaborators that could deanonymize the paper, remove it by hand for the submission and
  restore it for camera-ready — verified by grepping the `.sty` for any acknowledgment-specific
  conditional (there is none).

## Hard rules
1. Never edit `iclr2026_conference.sty`, `iclr2026_conference.bst`, `fancyhdr.sty`, or
   `natbib.sty`. "Tweaking the style files may be grounds for rejection."
2. Non-anonymous submissions are rejected without review — but per above, this mainly means: don't
   force real info to display by manually working around the class's auto-anonymization (e.g. by
   hardcoding "John Doe" outside `\author{}` in a way that bypasses `\maketitle`).
3. Page limit: **9 pages** for the main text at initial submission (unlimited additional pages for
   citations/references); expands to **10 pages** for rebuttal/camera-ready.
4. Never change margins, text-rectangle dimensions, or font sizes (an exception is allowed for the
   References section font size).
5. US Letter paper size for the final PDF, not A4. Generate PDF directly with `pdflatex` where
   possible.
6. Always specify figure width as a multiple of `\linewidth`, never a fixed physical unit — a
   common cause of margin-violation issues, per the template's own "Margins in LaTeX" section.

## Tables and figures
- Table number/title go **before** the table, lower case except the first word and proper nouns.
- Figure number/caption go **after** the figure, lower case except the first word and proper
  nouns. Leave enough space around a figure that its caption doesn't get separated from it across
  a page break.
- The official example table uses a plain `\hline` rule (not `booktabs`) — this template mirrors
  that convention rather than introducing an unrequested style choice; `booktabs` is not
  prohibited if you prefer it, but isn't the venue's own convention either.

## Citations
- `natbib`-based: `\citet{}` when the author/publication is named in the sentence, `\citep{}`
  otherwise. References listed alphabetically by author in an unnumbered "References" section; any
  consistent citation style is acceptable.

## Structure
- Multiple authors: comma/`\&`-joined within one affiliation block, or separated across blocks with
  `\And` (lets LaTeX choose the line break) / `\AND` (forces one) — mirrors NeurIPS's convention
  exactly, since this style is derived from it.
- `\subsubsection*{Author Contributions}` is optional, at the authors' discretion.
- Default Notation: the official template offers a bundled `math_commands.tex` (from
  `https://github.com/goodfeli/dlbook_notation`) with standardized ML notation macros, `\input` at
  the top of the shell. This Acadus template omits it to stay minimal — pull it from the official
  zip if you want the shared notation macros.
