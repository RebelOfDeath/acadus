# Acadus

[![Docs](https://img.shields.io/badge/docs-published-blue)](https://jetbrains.github.io/acadus)

A PyCharm plugin for provenance-tracked code-to-paper artifact propagation in research projects.

**[Documentation](https://jetbrains.github.io/acadus)** · **[Quickstart](https://jetbrains.github.io/acadus/quickstart.html)** · **[Changelog](CHANGELOG.md)**

Acadus ensures that figures and numeric results in a manuscript can never silently go stale. It knows which code produced each artifact, detects when that code or its inputs change, regenerates the artifact, propagates it into the manuscript, and proposes an approved prose rewrite — with every element traceable back to the exact code and data version that produced it.

## What it does

1. **Provenance tracking** — Links data files to scripts to artifacts (figures and numbers) to manuscript elements in a navigable graph.
2. **Staleness detection** — When you edit a script or data file, Acadus marks dependent figures and numbers as stale, with gutter markers in the manuscript editor and entries in the tool window.
3. **Regeneration and propagation** — One click re-runs the producing script, updates the figure on disk, replaces the inline number in the manuscript, and records the producing git commit.
4. **Reviewable prose rewrite** — When a number changes, Acadus proposes a prose rewrite for the surrounding sentence, presented as an approve/reject diff. The number is always synced deterministically; only the wording is optional.
5. **Claim grounding** — Verifies that every inline number in the manuscript matches the source artifact. If you hand-edit a number, an inspection warns and offers a quick fix to resync.
6. **Citation checking (optional)** — If you have the [ARS](https://github.com/RebelOfDeath/academic-research-skills) Claude Code plugin installed, Acadus can check citation existence against bibliographic indexes.

## Supported manuscript formats

### Markdown (`.md`, `.qmd`)
Values are bound inline with HTML comment anchors: `<!--acadus:value id=acc-->92.40%<!--/acadus:value-->`. Propagation replaces the text between anchors directly.

### LaTeX (`.tex`)
Values live in a generated `acadus-values.tex` file and are referenced by `\acadusvalue{acc}` macros. Propagation rewrites only the generated file — the author's `.tex` is never modified. Figures bind via `% acadus:figure id=X` comments before `\includegraphics`. Requires the `acadus.sty` companion package (shipped with the plugin). LaTeX IDE integration (gutter markers, inspections) requires [TeXiFy IDEA](https://plugins.jetbrains.com/plugin/9473-texify-idea).

Vector figures (PDF, PGF, EPS) are first-class. AI rewrites in LaTeX protect math, commands, citations, and references — the model only touches prose.

## Requirements

- **PyCharm** Community or Professional, 2024.2 or newer
- **Python** interpreter configured in your project (for running producing scripts)
- **Git** (for provenance commit tracking)
- **TeXiFy IDEA** (optional, for LaTeX IDE integration)
- **TeX distribution** (optional, for LaTeX compilation — TeX Live, MacTeX, or MiKTeX with latexmk)

## Installation

### From archive

1. Download `Acadus-0.1.0.zip` from the [Releases](https://github.com/RebelOfDeath/acadus-plugin/releases) page
2. In PyCharm: **Settings > Plugins > Gear icon > Install Plugin from Disk...**
3. Select the zip file and restart

### From source

```bash
git clone https://github.com/RebelOfDeath/acadus-plugin.git
cd acadus-plugin
./gradlew buildPlugin
# Install build/distributions/Acadus-0.1.0.zip via PyCharm settings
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

### 2. Add anchors to your manuscript

In your Markdown manuscript, bind figures and values with HTML comment anchors:

```markdown
<!-- acadus:figure id=fig_loss -->
![Training loss over epochs](../figures/loss.png)

The model reached an accuracy of <!--acadus:value id=acc-->92.40%<!--/acadus:value--> on the held-out set.
```

### 3. Open the project in PyCharm

Acadus indexes the manifest and bindings automatically. The Acadus tool window (right sidebar) shows the provenance graph and any stale artifacts.

### 4. Edit and regenerate

Change a script or data file. Acadus marks dependent artifacts as stale. Click **Regenerate All Stale** in the tool window or use **Alt+Enter** on a stale gutter marker.

### LaTeX quick start

For LaTeX projects, use `\acadusvalue{}` macros instead of inline anchors:

```latex
\documentclass{article}
\usepackage{graphicx}
\usepackage{acadus}   % provides \acadusvalue, loads acadus-values.tex

\begin{document}
% acadus:figure id=fig_loss
\includegraphics{figures/loss.pdf}

The accuracy is \acadusvalue{acc} on the held-out set.
\end{document}
```

When you regenerate, Acadus writes `acadus-values.tex` with the current values. Your `.tex` files are never modified. Configure the LaTeX engine under **Settings > Tools > Acadus**.

## Project structure

```
your-project/
├── .acadus/
│   ├── manifest.yaml     # Artifact declarations
│   ├── graph.json         # Provenance cache (auto-generated)
│   └── runs/              # Execution logs
├── data/                  # Input data
├── scripts/               # Producing scripts
├── results/               # Output artifacts (JSON, etc.)
├── figures/               # Output figures
└── paper/
    └── manuscript.md      # Manuscript with acadus anchors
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

- **Manuscript root** — Directory to scan for Markdown files (default: `paper/`)
- **Execution timeout** — Max seconds per script run (default: 300)
- **AI rewrite backend** — None (textual substitution), HTTP endpoint, or JetBrains AI Assistant
- **Citation checking (ARS)** — Optional, requires user-installed ARS. ARS is a separate tool under a noncommercial license; Acadus does not include it.

## Architecture

Three layers:

- **Platform integration** — Tool window, gutter markers, inspection, intentions, actions, VFS listener, startup activity
- **Engine** — Provenance graph, manifest parsing, manuscript bindings, fingerprinting, staleness detection, propagation, claim grounding
- **Adapters** — Python interpreter execution, Git VCS, AI rewrite (pluggable), ARS citation checking (external)

## Development

```bash
./gradlew runIde          # Launch PyCharm with the plugin
./gradlew test            # Run all tests (49 tests)
./gradlew buildPlugin     # Build distributable zip
./gradlew verifyPlugin    # Verify against multiple PyCharm versions
```

## License

See [LICENSE](LICENSE) for details.
