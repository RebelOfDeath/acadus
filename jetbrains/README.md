# Acadus

[![Docs](https://img.shields.io/badge/docs-published-blue)](docs/README.md)

A PyCharm plugin for provenance-tracked code-to-paper artifact propagation in research projects.

**[Documentation](docs/README.md)** · **[Quickstart](docs/quickstart.md)** · **[Changelog](CHANGELOG.md)**

Acadus ensures that figures and numeric results in a manuscript can never silently go stale. It knows which code produced each artifact, detects when that code or its inputs change, regenerates the artifact, propagates it into the manuscript, and proposes an approved prose rewrite — with every element traceable back to the exact code and data version that produced it.

## What it does

1. **Provenance tracking**: links data files to scripts to artifacts (figures and numbers) to manuscript elements in a navigable graph.
2. **Staleness detection**: when you edit a script or data file, Acadus marks dependent figures and numbers as stale, with gutter markers in the manuscript editor and entries in the tool window.
3. **Regeneration and propagation**: one click re-runs the producing script, updates the figure on disk, replaces the inline number in the manuscript, and records the producing git commit.
4. **Reviewable prose rewrite**: when a number changes, Acadus proposes a prose rewrite for the surrounding sentence, presented as an approve/reject diff. The number is always synced deterministically; only the wording is optional.
5. **Claim grounding**: verifies that every inline number in the manuscript matches the source artifact. If a number goes stale, an inspection (with TeXiFy) warns; press Alt+Enter on the binding and choose **Regenerate and Propagate**, or use **Propagate from Current Outputs** in the tool window, to resync.
6. **Citation checking**: bundled out of the box via the [academic-research-skills](https://github.com/Imbad0202/academic-research-skills) (ARS) Claude Code plugin (CC-BY-NC-4.0, noncommercial use only), which Acadus registers automatically when you initialize a project.
7. **Overleaf sync**: optional git-based sync (pull/push) between the manuscript root and an Overleaf project's git remote, with conflict resolution.
8. **Paper templates**: start from a real, unmodified venue template (ACM, IEEE, NeurIPS, ICML, ICLR, AAAI) instead of a bare skeleton, each with its own style-adherence skill for AI coding agents. Resubmitting elsewhere later? **Change Paper Template…** migrates the manuscript to a different venue with an AI-reconciled, hunk-by-hunk reviewable diff. See [Paper Templates](docs/paper-templates.md).
9. **Literature**: search and browse your Zotero libraries and add references to the `.bib` file, with edits made outside Acadus detected and reviewable. See [Zotero Integration](docs/zotero-integration.md).
10. **PDF preview**: a split `.tex` editor with a live PDF preview and SyncTeX navigation, recompiled when propagated values change. See [LaTeX Guide](docs/latex-guide.md).
11. **AI agent access (MCP)**: with the IDE's bundled MCP Server plugin enabled, Acadus exposes its actions as `acadus_*` tools, so an agent such as Claude Code can inspect provenance, regenerate, review rewrites, compile, sync and change settings. See [Driving Acadus from AI Agents](docs/agent-mcp.md).

## Supported manuscript format

### LaTeX (`.tex`)
Values live in a generated values file (`acadus-values.tex` by default) and are referenced by `\acadusvalue{acc}` macros. Propagation rewrites only the generated file; the author's `.tex` is never modified. Figures bind via `% acadus:figure id=X` comments before `\includegraphics`. Requires the `acadus.sty` companion package (shipped with the plugin). LaTeX IDE integration (gutter markers, inspections) requires [TeXiFy IDEA](https://plugins.jetbrains.com/plugin/9473-texify-idea).

Vector figures (PDF, PGF, EPS) are first-class. AI rewrites in LaTeX protect math, commands, citations, and references — the model only touches prose.

## Requirements

- **PyCharm** Professional 2025.3 through 2026.2 (builds 253 to 262.*, set by `ideaVersion` in `build.gradle.kts`)
- **Python** interpreter configured in your project (for running producing scripts)
- **Git** (for provenance commit tracking)
- **TeXiFy IDEA** (optional, for LaTeX IDE integration)
- **TeX distribution** (optional, for LaTeX compilation — TeX Live, MacTeX, or MiKTeX with latexmk)
- **Claude Code CLI** (optional, for AI prose rewrites, ARS citation checking and **Change Paper Template…**; see [AI Configuration](docs/ai-configuration.md))
- **MCP Server** plugin (optional, bundled with the IDE; enable it to expose the `acadus_*` tools to AI agents, see [agent MCP docs](docs/agent-mcp.md))

## Installation

### From archive

1. Download the latest `Acadus-*.zip` from the [Releases](https://github.com/JetBrains-Research/acadus/releases) page
2. In PyCharm: **Settings > Plugins > Gear icon > Install Plugin from Disk...**
3. Select the zip file and restart

### From source

```bash
git clone https://github.com/JetBrains-Research/acadus.git
cd acadus
./gradlew buildPlugin
# Install build/distributions/Acadus-<version>.zip via PyCharm settings
```

## Quick start

### 1. Set up your project

Create a `.acadus/manifest.yaml` in your project root:

```yaml
version: 1
producers:
  - id: train
    script: scripts/train.py
    inputs: [data/raw.csv, scripts/train.py]
    artifacts:
      - id: fig_loss
        kind: figure
        path: figures/loss.png
      - id: acc
        kind: value
        path: results/metrics.json
        selector: $.accuracy
        format: ".2%"
```

### 2. Add bindings to your manuscript

In your LaTeX manuscript, bind figures with `% acadus:figure` comments and values with `\acadusvalue{}` macros:

```latex
% acadus:figure id=fig_loss
\includegraphics{figures/loss.pdf}

The model reached an accuracy of \acadusvalue{acc} on the held-out set.
```

### 3. Open the project in PyCharm

Acadus indexes the manifest and bindings automatically. The Acadus tool window (right sidebar) shows the provenance graph and any stale artifacts.

### 4. Edit and regenerate

Change a script or data file. Acadus marks dependent artifacts as stale. Click **Regenerate All Stale Artifacts** in the tool window or, with TeXiFy installed, press **Alt+Enter** on a stale binding.

When you regenerate, Acadus writes the generated values file (`acadus-values.tex` by default; the path is a per-project setting, see [Settings Reference](docs/settings-reference.md)) with the current values. Your `.tex` files are never modified. Configure the LaTeX engine under **Settings > Tools > Acadus**.

## Project structure

```
your-project/
├── .acadus/
│   ├── manifest.yaml           # Artifact declarations
│   ├── acadus.conf             # Project AI configuration (HOCON)
│   ├── graph.json              # Provenance cache (auto-generated)
│   ├── runs/                   # Execution logs
│   ├── latex-state.json        # Last compile state (auto-generated)
│   ├── zotero-references.json  # Tracked Zotero references
│   ├── overleaf-shadow/        # Overleaf sync clone (gitignored)
│   └── migration-shadow/       # Template migration workspace (gitignored)
├── .claude/                    # Agent skills and settings (scaffolded)
├── CLAUDE.md                   # Agent instructions (scaffolded section)
├── acadus-values.tex           # Generated values (auto-generated)
├── data/                       # Input data
├── scripts/                    # Producing scripts
├── results/                    # Output artifacts (JSON, etc.)
├── figures/                    # Output figures
└── paper/
    ├── acadus.sty              # Companion LaTeX package
    └── main.tex                # Manuscript with acadus bindings
```

## Python helper (optional)

The `acadus-provenance` Python package lets you declare artifacts inline in your scripts instead of maintaining `manifest.yaml` manually:

```python
import acadus

@acadus.run_context(producer_id="train", inputs=["data/raw.csv"])
def main():
    # ... training code ...
    acadus.figure(id="fig_loss", path="figures/loss.png")
    acadus.value(id="acc", path="results/metrics.json",
                 selector="$.accuracy", format=".2%")
```

Install from the `python/` directory in this repository:

```bash
pip install ./python
```

## Settings

**Settings > Tools > Acadus**

- **Manuscript root**: folder holding the manuscript (default `paper/`); used for Overleaf sync, template migration and the manuscript folder's context menu. Bindings are found in every `.tex` file in the project.
- **Execution timeout**: max seconds per producer run or LaTeX compile (default 300)
- **AI rewrite backend**: None (textual substitution), Claude Code CLI (default), or an OpenAI-compatible HTTP endpoint (e.g. OpenRouter)
- **Citation checking (ARS)**: bundled by default via the Claude Code CLI; see [Citations via ARS](docs/citations.md)

All settings are listed in the [Settings Reference](docs/settings-reference.md). Agents can read and change them through the `acadus_get_settings` and `acadus_update_setting` tools.

## Architecture

Four layers:

- **Platform integration**: tool window, gutter markers, inspection, intentions, actions, VFS listener, startup activity
- **Engine**: provenance graph, manifest parsing, manuscript bindings, fingerprinting, staleness detection, propagation, claim grounding
- **Adapters**: Python interpreter execution, Git VCS, Overleaf sync, Zotero, AI rewrite (pluggable), ARS citation checking (external)
- **Agent tools** (optional): `acadus_*` MCP toolsets on the IDE's built-in MCP server, thin wrappers over the engine and adapters

## Development

```bash
./gradlew runIde              # Launch PyCharm with the plugin
./gradlew test                # Run all tests
./gradlew buildPlugin         # Build distributable zip
./gradlew verifyPlugin        # Verify plugin structure and API compatibility
./gradlew agentIntegrationTest # Opt-in: real end-to-end Claude Code agent test (see CLAUDE.md)
```

## License

See [LICENSE](LICENSE) for details.
