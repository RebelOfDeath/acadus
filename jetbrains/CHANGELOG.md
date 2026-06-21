# Acadus Changelog

## [Unreleased]

## [0.2.0] - 2026-06-21

### Added — LaTeX Support (P0)

- LaTeX binding parser: `% acadus:figure id=X` comments, `\includegraphics[acadus=X]` optional-arg keys, `\acadusvalue{id}` macros
- Generated values file: `acadus-values.tex` with `\def\csname acadus@id\endcsname{value}` — propagation rewrites only this file, never the author's `.tex`
- `acadus.sty` companion package: `\acadusvalue`, `\acadusfigure` macros; documents compile with or without the plugin
- Multi-file support: `\input`/`\include` resolution with cycle detection
- Root document detection: `% !TEX root` magic comment and `\documentclass` search
- Vector figure support: PDF, PGF, EPS content hashing and staleness detection alongside PNG
- LaTeX compilation integration: latexmk/pdflatex/xelatex/lualatex via configurable engine
- LaTeX log parser: extracts errors, undefined references/citations, overfull boxes
- Compile-after-propagate option
- LaTeX toolchain in provenance fingerprint
- AI rewrite LaTeX protection: masks math (`$...$`, `\(...\)`, `\[...\]`, environments), commands, citations (`\cite`, `\parencite`, `\textcite`), references (`\ref`, `\cref`), and `\acadusvalue` macros before sending to AI; restores verbatim after
- Math-mode exclusion: never requests rewrite of fully-math sentences
- LaTeX gutter markers and stale artifact inspection (requires TeXiFy IDEA)
- Optional TeXiFy IDEA dependency with split config (`acadus-texify.xml`)
- LaTeX settings: engine selection, root document, generated values path, compile-after-propagate toggle
- Mixed-format support: same provenance graph backs both `.md` and `.tex` manuscripts
- Example LaTeX project (`acadus-demo-latex`)
- LaTeX golden path acceptance test
- 113 total tests (64 new for LaTeX)

## [0.1.0] - 2026-06-21

### Added

- Provenance graph: links data to scripts to artifacts to manuscript elements
- Artifact manifest (`manifest.yaml`) with YAML-based producer/artifact declarations
- Manuscript binding syntax: `<!-- acadus:figure id=X -->` and `<!--acadus:value id=X-->...<!--/acadus:value-->`
- SHA-256 fingerprinting of producer inputs and artifact outputs
- Staleness detection: INPUT_CHANGED, OUTPUT_MISSING, NEVER_PRODUCED, VALUE_MISMATCH
- Provenance graph cache (`.acadus/graph.json`) surviving IDE restarts
- Tool window with provenance tree, stale artifact list, and runs log
- Gutter markers (green/yellow) on manuscript bindings with provenance tooltips
- Stale artifact inspection with VALUE_MISMATCH quick fix (resync from source)
- Regenerate intention (Alt+Enter on stale bindings)
- VFS listener with 300ms debouncing for live staleness updates
- Script execution via project Python interpreter with captured stdout/stderr
- Git commit tracking for provenance (via Git4Idea)
- Deterministic value propagation: replaces bound numbers in manuscript on regeneration
- AI rewrite service with three pluggable backends (no-op, HTTP, JetBrains AI)
- Rewrite approval dialog: two-column diff with Approve/Reject (prose rewrite never auto-applied)
- Claim grounding: deterministic verification that inline numbers match source artifacts
- Optional ARS citation checking (user-installed external tool, not bundled)
- Settings configurable under Tools > Acadus
- Python helper package (`acadus-provenance`) for inline artifact declarations
- Example project (`acadus-demo`) for development and pitch demos
- 49 functional tests including golden path integration test

[Unreleased]: https://github.com/RebelOfDeath/acadus-plugin/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/RebelOfDeath/acadus-plugin/commits/v0.1.0
