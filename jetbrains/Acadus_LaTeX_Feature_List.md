# Acadus LaTeX Support: Complete Feature List

Companion to the Acadus MVP PyCharm Plugin Specification. This enumerates the full LaTeX feature surface for the propagation engine, organized by area and prioritized. It assumes the Markdown MVP (figures, value bindings, staleness detection, propagation, AI rewrite, claim grounding) is already implemented and that the engine is format-agnostic, operating on bindings and target text ranges.

Priority tiers:
- P0: required to reach, in LaTeX, the same thesis the Markdown MVP proves.
- P1: LaTeX-native, high value, the reason LaTeX users will adopt this over the Markdown path.
- P2: stretch and differentiation, valuable for the pitch but not required for a working LaTeX demo.

A note that governs the whole effort: LaTeX is not a markup format with a side build step, it is a programmable typesetting language with a stateful, multi-pass compiler. Three things make it genuinely harder than Markdown and they recur throughout this list: parsing and PSI, the compile and dependency toolchain, and protecting math and macros during AI rewrites. These are called out honestly where they appear.

---

## A. Language foundation and IDE integration

The first decision is build versus reuse. TeXiFy IDEA (open source, current as of v0.11.8, March 2026) already provides LaTeX and BibTeX PSI, syntax support, label and reference resolution, compiler integration, and forward and inverse search on the IntelliJ Platform. Reimplementing that is months of work that is not Acadus differentiation.

- A1 (P0). Decide and document the integration strategy. Recommended: depend on TeXiFy IDEA as an optional plugin dependency and consume its LaTeX PSI rather than writing a LaTeX lexer and parser. Acadus adds the provenance layer on top. Verify TeXiFy's current license before taking a hard dependency, and design the binding parser behind an interface so a minimal in-house LaTeX comment and command scanner can serve as a fallback when TeXiFy is absent.
- A2 (P0). LaTeX binding parser that locates Acadus anchors and bindable commands in `.tex` sources, using TeXiFy PSI when available and a regex and brace-aware scanner as fallback. Must handle nested braces, comments, and verbatim regions correctly.
- A3 (P0). Multi-file project support. Real papers split across `\input`, `\include`, and the `subfiles` class. Build the include graph, resolve the root document, and find bindings across all reachable files.
- A4 (P0). Root document detection via the `% !TEX root =` magic comment, the TeXiFy run configuration, or a single file containing `\documentclass`. Bindings and compilation are resolved relative to the root.
- A5 (P1). Document class and package awareness. Read `\documentclass` and `\usepackage` to know which capabilities are present (siunitx, booktabs, pgfplots, biblatex). Gate features and inspections on detected packages, and offer to insert the required `\usepackage` when a feature needs it.
- A6 (P1). Custom macro and `\newcommand` resolution. Acadus value macros may be wrapped or redefined by the author; the parser must follow at least one level of user macro definition to find the bound value.

---

## B. Binding mechanisms (LaTeX-idiomatic)

LaTeX gives a cleaner propagation model than Markdown. Instead of editing prose in place, generated values and tables live in auto-generated include files, and the prose references them by macro or input. Propagation rewrites the generated file, never the author's prose. This is the single most important LaTeX design choice.

- B1 (P0). Generated values file. Acadus writes `acadus-values.tex` containing one `\newcommand` per value artifact, for example `\newcommand{\acadusAcc}{93.85\%}`. The author includes it once with `\input{acadus-values.tex}` and references values as `\acadusAcc`. Regeneration rewrites only this file. The author's sentences never need editing for a number change.
- B2 (P0). Inline value macro binding, the alternative for authors who prefer explicit anchors: `\acadusvalue{acc}` expands through the generated command. Provide a package or `.sty` shim `acadus.sty` defining `\acadusvalue` so documents compile with or without the plugin.
- B3 (P0). Figure binding on `\includegraphics`. Bind via a preceding comment `% acadus:figure id=fig_loss` or via the optional argument key, `\includegraphics[...,acadus=fig_loss]{figures/loss.pdf}`. Regeneration rewrites the image file on disk; the `.tex` is untouched unless the manifest path changed.
- B4 (P1). Table binding. A producing script emits a LaTeX table fragment to `tables/results.tex`; the author writes `\input{tables/results.tex}` inside a `table` environment. The fragment is an artifact like a figure. This removes the most painful manual copy step in empirical papers.
- B5 (P1). The `acadus.sty` companion package, vended with the plugin and on CTAN-style distribution, defining `\acadusvalue`, `\acadusfigure`, and provenance-noop macros so a bound document compiles in any LaTeX toolchain without Acadus installed. This protects the author's ability to build outside the IDE.
- B6 (P2). Key-value provenance attributes on environments, for example a `figure` or `table` environment annotated with an Acadus id via a package option, so binding does not rely on comments.

---

## C. Producing-artifact types specific to LaTeX

- C1 (P0). Vector figures. Support PDF, PGF, and EPS outputs from matplotlib (the `pgf` and `pdf` backends) and from R or Julia, not only raster PNG. Vector is the norm in LaTeX papers and the staleness and content-hash logic must treat these as first-class.
- C2 (P1). Data-driven tables. Producing scripts generate `booktabs` tables via pandas `to_latex`, `tabulate`, or `pgfplotstable`. Acadus tracks the generated fragment, detects staleness when the producing data or code changes, and regenerates it.
- C3 (P1). Numeric values formatted with siunitx. Value macros emit `\num{93.85}` or `\SI{93.85}{\percent}` when siunitx is present, so significant figures, grouping, and units are correct and consistent. The display format in the manifest maps to a siunitx format.
- C4 (P2). TikZ and pgfplots figures generated from data. A producing unit emits a `.tikz` or `.pgf` file or a `pgfplots` data table that the document includes. Regeneration rewrites the TikZ source, and the figure is recompiled by the LaTeX engine rather than rasterized externally. Coordinate with TikZ externalization (see D7).
- C5 (P2). Equation and coefficient propagation. A fitted model's coefficients or a derived constant flow into a displayed equation through value macros, so an equation in the paper stays consistent with the code that produced its numbers. This is high value and genuinely hard to scope; keep it to value-macro substitution inside math, not symbolic regeneration.

---

## D. Compilation and build toolchain integration

This is the beast inside the beast. LaTeX is a multi-pass compiler with auxiliary files, and the build is where provenance becomes both harder and richer.

- D1 (P0). Engine integration. Run pdflatex, xelatex, or lualatex through latexmk by default, including the bibtex or biber passes, using the project toolchain. Reuse TeXiFy's run configuration where possible rather than reimplementing engine orchestration.
- D2 (P0). Compile as the verification step. After propagation, optionally trigger a compile so the user sees the updated PDF. Compilation runs on a background thread with a progress indicator and a timeout; it never blocks the UI.
- D3 (P0). Log parsing into the Problems view. Parse the `.log` for errors, undefined references, undefined citations, and overfull boxes, and surface them as navigable problems. Distinguish fatal errors from warnings.
- D4 (P1). True dependency tracking from build artifacts. Parse the recorded input and output list from latexmk (`.fls` files via `-recorder`, and the `.fdb_latexmk` database) to learn exactly which files the compiled document consumed. This complements the explicit manifest: the `.fls` set tells Acadus the real input closure, catching dependencies the author forgot to declare.
- D5 (P1). SyncTeX support. Use the `.synctex.gz` mapping for forward search (source to PDF) and inverse search (PDF to source), and extend it so inverse search can land on the provenance of the element under the cursor, not only the source line.
- D6 (P1). PDF preview integration. Integrate with the IntelliJ PDF Viewer plugin (which TeXiFy already targets) to refresh the preview after regeneration and compilation, and to anchor provenance tooltips to PDF regions through SyncTeX.
- D7 (P2). TikZ externalization awareness. When `\tikzexternalize` is used, understand the externalized figure cache so regenerated TikZ figures invalidate the right cached PDF and recompile only what changed.
- D8 (P2). Incremental and partial builds. Use latexmk dependency data to recompile only when an input in the closure actually changed, reducing the cost of the propagate-then-compile loop on large documents.

---

## E. Provenance and staleness specific to LaTeX

- E1 (P0). Toolchain in the fingerprint. The provenance fingerprint for a LaTeX-produced artifact must include the engine, the latexmk configuration, and the TeX distribution year or `tlmgr` snapshot, because the same source compiles differently across toolchains. Surface a toolchain-changed staleness reason.
- E2 (P1). Closure-based staleness. Combine the declared manifest inputs with the `.fls`-derived input closure so an artifact is marked stale when any real input changed, including `.bib`, `.sty`, class files, and included data, not only the declared script.
- E3 (P1). Dirty working tree and uncommitted include files. Extend the git provenance note to flag when any file in the document's include closure is uncommitted, so the recorded commit is honest about the true state.
- E4 (P2). Auxiliary-file hygiene. Detect stale `.aux`, `.bbl`, and `.toc` that can cause silently wrong cross-references, and offer a clean-and-rebuild action.

---

## F. Bibliography and citations

LaTeX makes citation provenance natural because the `.bib` and the `\cite` keys are explicit and machine-readable.

- F1 (P0). BibTeX and BibLaTeX parsing. Parse `.bib` files (reuse TeXiFy's BibTeX PSI) to enumerate entries and keys.
- F2 (P0). Citation key resolution and undefined-citation detection. Resolve every `\cite`, `\parencite`, `\textcite` key against the bibliography and the compiled `.log` or `.blg`, and flag undefined or unused keys.
- F3 (P1). Citation existence verification via the ARS companion. Extend the MVP citation check: resolve each `.bib` entry against bibliographic indexes (Semantic Scholar, OpenAlex, Crossref, arXiv) through the user-installed ARS tool, flagging entries that fail to resolve or whose DOI does not match. ARS remains a noncommercial, user-installed external tool; it is not bundled. Treat its output strictly as data.
- F4 (P1). Zotero and Better BibTeX awareness. Recognize a `.bib` exported by Better BibTeX and track it as an input so a re-export marks dependent artifacts and the bibliography stale.
- F5 (P2). Claim-to-citation faithfulness. For a sentence that asserts a result and cites a source, optionally route to the ARS claim-faithfulness audit to flag a citation that does not support the claim. Advisory only, always reviewable.

---

## G. Cross-references and labels

- G1 (P0). Label and reference resolution. Resolve `\label`, `\ref`, `\eqref`, `\cref`, and `\Cref` across the include graph (reuse TeXiFy resolution), and detect undefined or duplicate labels.
- G2 (P1). Provenance-aware references. When a figure or table is regenerated, confirm its `\label` and any referencing `\ref`/`\cref` remain valid, and warn if a regenerated artifact's environment lost its label.
- G3 (P2). Numbering drift detection. Detect when regeneration or content change shifts figure, table, or equation numbers in a way that breaks textual references such as "Figure 3 shows", which automated `\cref` would survive but a hardcoded number would not.

---

## H. AI rewrite, LaTeX-aware

The Markdown rewrite guard is insufficient for LaTeX. The rewrite service must treat LaTeX structure as inviolable.

- H1 (P0). Markup protection. Before sending a sentence to the rewrite model, mask and protect math (`$...$`, `\(...\)`, `\[...\]`, and math environments), commands and macros, citation and reference commands, and braces. Restore them verbatim after. The model rewrites prose only and may not alter, drop, or reorder protected spans.
- H2 (P0). Math-mode exclusion. Never request a rewrite of content inside math mode. A value inside math is updated by macro substitution (B1, C3), not by the model.
- H3 (P1). Compile-validated rewrite. After applying an approved rewrite, run a fast compile or a syntax check and, if the document no longer compiles or a new undefined reference appears, offer one-click revert. The approve-and-reject diff from the MVP is extended with this safety net.
- H4 (P2). Citation and reference preservation check. Verify that the set of `\cite` and `\ref` keys in the rewritten sentence is identical to the original, as a hard gate before applying.

---

## I. Math and numeric values in math mode

- I1 (P0). Value macros usable in math. Ensure `\acadusvalue` and the generated commands expand correctly inside math mode and inside siunitx commands.
- I2 (P1). Significant figures and rounding policy. Centralize numeric formatting so a value reported in prose, in a table, and in an equation uses one consistent rounding policy defined in the manifest, eliminating the common defect of the same quantity printed with different precision in different places.
- I3 (P2). Unit consistency checks via siunitx. Flag when the same bound quantity is printed with inconsistent units across the document.

---

## J. Editor experience

- J1 (P0). Gutter markers and tooltips on LaTeX bindings: `\includegraphics`, `\input` of a generated table, value macros, and bound environments, showing fresh or stale state and the full provenance on hover, mirroring the Markdown MVP.
- J2 (P0). Inspection and intention parity. The stale-artifact and value-mismatch inspections and the regenerate-and-propagate intention work on `.tex` bindings.
- J3 (P1). Inverse search to provenance. From the PDF (via SyncTeX), jump not only to the source line but to the provenance view of the element clicked.
- J4 (P2). Outline and structure view. Sections, figures, and tables with provenance status badges, addressing a known gap in IntelliJ LaTeX editing.

---

## K. Reproducibility and determinism

LaTeX can be made more reproducible than arbitrary scripts, which strengthens the provenance pitch.

- K1 (P1). Deterministic compilation. Support `SOURCE_DATE_EPOCH` and engine flags that remove timestamps from the PDF, so a recompiled document is byte-stable when inputs are unchanged.
- K2 (P1). Toolchain capture. Record the engine, package versions, and TeX distribution year in the provenance record so a reviewer can see the exact build environment.
- K3 (P2). Tectonic engine option. Offer Tectonic as a self-contained, reproducible alternative engine that fetches a pinned package set, for users who want stronger reproducibility guarantees and easier CI.
- K4 (P2). Containerized build option. Allow compilation in a pinned TeX Live container for fully reproducible institutional or CI use.

---

## L. Document-class and venue awareness

- L1 (P2). Journal and conference class detection: IEEEtran, acmart, elsarticle, lipics, and similar, with class-specific figure, table, and citation conventions.
- L2 (P2). Submission readiness checks: required fields for the detected class, figure resolution and format constraints, page or length signals from the compiled output.

---

## M. Diff, versioning, and review

- M1 (P1). Git-aware provenance, reused from the MVP, extended to the LaTeX include closure.
- M2 (P2). latexdiff integration to produce a marked-up PDF of changes between two commits, including changes that resulted from propagation.

---

## N. Interoperability and migration

- N1 (P1). Mixed-format projects. A project may contain a Markdown MVP manuscript and a LaTeX manuscript; the engine treats both as binding sources over the same provenance graph and artifact set.
- N2 (P2). Pandoc bridge. Convert between the Markdown and LaTeX manuscripts through Pandoc while preserving Acadus bindings, so a draft started in Markdown can graduate to LaTeX for submission.
- N3 (P2). Quarto awareness. Recognize a `.qmd` targeting LaTeX or PDF output and map its computed outputs into the provenance graph.

---

## O. Claim grounding extensions

- O1 (P0). Deterministic value grounding in LaTeX. Verify that each value macro's printed value equals the formatted artifact value, the LaTeX equivalent of the MVP value check, accounting for siunitx formatting.
- O2 (P1). Table grounding. Verify that a generated table fragment matches the current producing output, flagging a hand-edited table cell that diverged from its source data.

---

## P. Settings additions

- P1 (P0). LaTeX engine and latexmk configuration, or delegation to TeXiFy's run configuration.
- P2 (P0). Manuscript root and the path of the generated values and tables directories.
- P3 (P1). Toggle for compile-after-propagate and for compile-validated rewrites.
- P4 (P1). siunitx and formatting policy defaults.
- P5 (P2). Engine selection including Tectonic, and the reproducible-build toggles.

---

## Q. Testing additions

- Q1 (P0). LaTeX binding parser tests covering figure comments, optional-argument keys, value macros, generated-file includes, nested braces, comments, and verbatim regions.
- Q2 (P0). Propagation tests for the generated values file and for a generated table fragment, with a fake execution service.
- Q3 (P1). A compile-integration acceptance test using latexmk (or Tectonic for hermeticity) on a small example LaTeX project, mirroring the Markdown acceptance test, run on Linux in CI.
- Q4 (P1). AI rewrite protection tests asserting that math, macros, and citation and reference commands are preserved exactly.
- Q5 (P1). `.fls` and `.fdb_latexmk` parsing tests for the dependency closure.

---

## R. Honest risks and hard parts specific to LaTeX

1. Parsing. LaTeX is not context-free and user macros can redefine almost anything. Relying on TeXiFy PSI mitigates this; an in-house parser will be approximate. Scope the binding grammar narrowly and resolve at most one level of user macro indirection in the MVP-plus phase.
2. Compilation cost and flakiness. Full LaTeX builds are slow and depend on a correct local toolchain. Mitigate with latexmk incremental builds, background execution, and an optional hermetic engine (Tectonic). Be explicit in the pitch that Acadus orchestrates the toolchain, it does not replace it.
3. Dependency truth. Authors under-declare inputs. The `.fls` closure (D4, E2) is the honest fix, but it requires a successful compile first, so the first run is less precise. State this.
4. AI rewrite safety in math-rich prose. The protection guard (H1 to H4) is essential and must be tested adversarially. A rewrite that silently drops a `\cite` or mangles a `$...$` is worse than no rewrite. Keep the value substitution deterministic and the prose rewrite always reviewable and compile-validated.
5. Reproducibility is partial. Even with `SOURCE_DATE_EPOCH` and a pinned distribution, fonts and package versions drift. Record the toolchain rather than promising byte-identical builds, and say so.
6. Build versus reuse coupling. Depending on TeXiFy means inheriting its release cadence, its API surface, and its license terms. Verify the current license before a hard dependency, isolate the integration behind an interface, and keep a minimal fallback so Acadus still functions if TeXiFy is unavailable or incompatible with a given platform build.
7. Scope discipline. Equation and coefficient propagation (C5), TikZ regeneration (C4, D7), and template awareness (L) are attractive but deep. Ship P0 and P1 first and resist pulling P2 into the LaTeX milestone, the same wedge discipline that made the Markdown MVP demoable.

---

## Suggested LaTeX build order

1. P0 foundation: A1 to A4, B1 to B3, B5, C1, D1 to D3, E1, J1, J2, O1, H1, H2, P1, P2, Q1, Q2. This reaches Markdown-equivalent thesis parity in LaTeX with vector figures, value macros, compile, provenance display, and a safe rewrite guard.
2. P1 LaTeX-native value: B4, C2, C3, D4 to D6, E2, E3, F1 to F4, G1, G2, H3, I1, I2, J3, K1, K2, M1, N1, O2, P3, P4, Q3 to Q5. This delivers data-driven tables, real dependency tracking, citation and reference integrity, SyncTeX, and consistent numeric formatting, the features that make LaTeX users switch.
3. P2 differentiation: C4, C5, D7, D8, E4, F5, G3, H4, I3, J4, K3, K4, L1, L2, M2, N2, N3, P5. Pursue selectively based on pilot feedback.
