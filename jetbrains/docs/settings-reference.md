---
title: Settings Reference
---

# Settings Reference

Open **Settings → Tools → Acadus** to configure the plugin.

## Application-level settings

These apply to all projects (stored in the IDE's own `acadus.xml`, not per-project).

| Setting | Description |
|---------|-------------|
| **Execution timeout** | Maximum seconds a producer script may run (default 300) |
| **Auto-regen on save** | Regenerate fast producers when their inputs are saved (opt-in, default off) |
| **Auto-regen max seconds** | Only auto-regen producers whose last run took under this threshold |
| **AI rewrite backend** | `None` (textual substitution), **Claude Code CLI** (default), or `HTTP` (OpenAI-compatible endpoint) |
| **Claude CLI path** | Path to the `claude` executable, or just `claude` to resolve it from PATH (default) |
| **Claude CLI model** | Model name passed to `claude --model` (default `claude-sonnet-5`) |
| **HTTP endpoint** | Base URL for the OpenAI-compatible API (only used when the backend is `HTTP`) |
| **Model** | Model name passed to the HTTP API |
| **API key** | Stored in the IDE password safe; never written to disk |
| **LaTeX engine** | `LATEXMK` (default), `PDFLATEX`, `XELATEX`, or `LUALATEX`, with **Validate** (checks the engine is on PATH) and **Install** (opens the official TeX distribution page) buttons |
| **Citation checking (ARS) mode** | `CLAUDE_CLI` (default), `LOCAL_SCRIPTS`, or `OFF`. See [Citations via ARS](citations.md) |
| **ARS executable path** / **ARS checkout path** | Only used when the ARS mode requires them |

## Project-level settings (`.idea/acadus.xml`)

| Setting | Description |
|---------|-------------|
| **Manuscript root** | Directory containing the manuscript files (default `paper/`) |
| **Paper template** | Which bundled venue template (see [Paper Templates](paper-templates.md)) this project was scaffolded with, or last migrated to — set via the wizard/migration action, not a Settings field |
| **LaTeX root document** | Project-relative root `.tex` file. When set (and the file exists) it is the document Acadus compiles and checks, ahead of any detected one; a file's own `% !TEX root` comment still decides which root that file belongs to |
| **Generated values path** | Project-relative path of the generated values file, default `acadus-values.tex`. `acadus.sty` only loads a file of that name, from the document's folder or one level up, so with any other path add `\input{<path>}` to the preamble yourself |
| **LaTeX PDF sync** | `OFF`, `NOTIFY` (default), or `AUTO` |
| **Overleaf remote URL** | The connected Overleaf project's git URL, normalized to `https://git.overleaf.com/<project id>` |
| **Overleaf git token** | Stored in the system keychain, never written to a project file |
| **Overleaf auto-pull minutes** | 0–1440; 0 disables periodic background pulling |
| **Zotero local API base URL** | Base URL of the desktop client's local API (default `http://127.0.0.1:23119`) |
| **Zotero additional group ids** | Comma-separated fallback for a group library that doesn't show up via automatic discovery; usually left blank |
| **Zotero .bib file path** | Where tracked references are propagated, relative to the LaTeX root document's directory (falling back to the manuscript root, then the project root, if no root document exists yet); default `references.bib` |

See [Overleaf Sync](overleaf-sync.md) for the Overleaf settings, [Zotero Integration](zotero-integration.md)
for the Zotero settings, and [AI Configuration](ai-configuration.md) for the HOCON layer that can override
the AI backend settings above.
