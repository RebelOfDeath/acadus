# NeurIPS (`neurips_2026`) — style research notes

Internal research notes used to derive `claude-md-snippet.md` and `SKILL.md`. Not copied into a
user's scaffolded project.

**Template family**: NeurIPS's own yearly LaTeX style (`neurips_2026.sty`), single-column, `article`
class base. Re-check every year: NeurIPS explicitly says "make sure you use the current files and
not previous versions," and the year is baked into the filename/package name.

## Sources
- Official formatting-instructions zip, retrieved 2026-07-27 from
  `https://media.neurips.cc/Conferences/NeurIPS2026/Formatting_Instructions_For_NeurIPS_2026.zip`
  (`neurips_2026.sty`, `neurips_2026.tex`, `checklist.tex`). Found via the NeurIPS 2026 Call for
  Papers page — the `media.neurips.cc/.../Styles/neurips_2026.sty` path some third-party sites
  reference returns 404; NeurIPS instead bundles the current year as one zip. An earlier attempt
  pulled a GitHub mirror (`lizhemin15/NeurIPS-2026-Latex-Unified`) that turned out to have
  third-party bilingual comments spliced into the `.sty` — discarded once the genuine official zip
  was located.
- NeurIPS 2026 Main Track Handbook: `https://neurips.cc/Conferences/2026/MainTrackHandbook`
  (fetched successfully — unlike acm.org, neurips.cc does not block automated fetches).
- Verified locally by test-compiling the cleaned `main.tex` end-to-end (pdflatex + bibtex), in both
  anonymous/review mode and `[main,final]` camera-ready mode.

## Hard rules (violating these risks desk rejection)
1. Never edit `neurips_2026.sty` or change margins/fonts/text-rectangle dimensions — "tweaking the
   style files may be grounds for desk rejection" (from the venue's own instructions).
2. Never remove or edit the mandatory paper checklist (`checklist.tex`) — it must be included via
   `\input{checklist.tex}` near the end of the document; it does not count toward the page limit.
3. Main text is limited to **nine content pages** (ten for the accepted camera-ready version),
   including figures and tables. Acknowledgments, references, checklist, and appendices do not
   count. Papers over the limit "will not be reviewed."
4. Submissions must be fully anonymized (main text and supplementary material) — no identifying
   information. Self-citations must be phrased in third person ("Smith et al. [4]", not "our
   previous work [4]"); an unpublished self-citation should use an anonymous placeholder author
   name and include the anonymized paper in supplementary material.
5. PDF must use US Letter paper size (not A4), and only Type 1 or embedded TrueType fonts — avoid
   packages that pull in bitmap fonts (e.g. `\bbold`; use `amsfonts`/`amssymb` instead). Generate
   the PDF directly with `pdflatex`.
6. **Gotcha discovered while test-compiling this template**: passing `[final]` alone (without also
   naming the track, e.g. `main`) breaks the class with `Undefined control sequence \@trackname`.
   Always pair them: `\usepackage[main,final]{neurips_2026}`, not `\usepackage[final]{neurips_2026}`.

## Track options
Exactly one track option selects the venue: `main` (default, double-blind Main Track), `position`
(Position Paper Track), `eandd` (Evaluations & Datasets Track), `creativeai` (Creative AI Track),
`sglblindworkshop` / `dblblindworkshop` (workshop, single/double-blind), `education` (Education
Track). Add `preprint` instead for arXiv/preprint posting (adds a "Preprint. Work in progress."
footer; never combine with `final`). Add `final` alongside the track name only after acceptance.

## Anonymization behavior (verified by compiling)
- With no `final`/`preprint` option, the class **automatically** replaces the real
  `\author{...}` block with "Anonymous Author(s)" and adds review line numbers — verified by
  compiling this template's `main.tex` (which has "John Doe" in the source) and seeing "Anonymous
  Author(s)" in the rendered PDF.
- The `ack` environment (used for acknowledgments) similarly auto-hides its content in anonymous
  mode and renders it (titled "Acknowledgments and Disclosure of Funding") only in `final` mode —
  do not manually comment it out for review; let the class handle it.
- Do not reference the automatically-added review line numbers in the paper text; they're removed
  for camera-ready.

## Tables
- Table number/title (`\caption{}`) go **before** the table body — the opposite convention from
  figures.
- Caption text is **lower case except the first word and proper nouns** (unlike ACM/IEEE's
  title-case table captions).
- Never use vertical rules; use `booktabs` (`\toprule`/`\midrule`/`\bottomrule`, `\cmidrule` for
  partial rules).

## Figures
- Figure number/caption go **after** the figure — opposite of tables.
- Caption text is lower case except the first word and proper nouns.
- Always specify figure width as a multiple of `\linewidth` (e.g. `width=0.5\linewidth`), never a
  fixed physical unit — fixed-unit widths are a common source of margin-violation rejections.

## Math
- Use proper LaTeX/AMSTeX display-math environments (`equation`, `align`, etc.), not bare `$$...$$`
  — the style file's line-numbering patches only work with real environments.

## Bibliography
- `natbib` is loaded automatically (suppress with the `nonatbib` option if it clashes with
  another package). Any citation style is acceptable as long as it's used consistently; this
  template uses `\bibliographystyle{plain}` with a `.bib` file via `\citep`/`\citet`.
