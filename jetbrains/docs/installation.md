---
title: Installation and Requirements
---

# Installation and Requirements

## Requirements

- **PyCharm Professional** 2025.3 through 2026.2 (builds 253 to 262.*, set by `ideaVersion` in `build.gradle.kts`)
- **Python** 3.9+ (the version the optional `acadus-provenance` helper requires)
- For LaTeX features: **TeX Live** (2022+) or **MiKTeX** with:
  - `latexmk` (default engine) or a direct engine (`pdflatex`, `xelatex`, `lualatex`)
  - `synctex` (ships with TeX Live / MiKTeX)
- For AI rewrites, citation checking and **Change Paper Template…**: the **Claude Code CLI** (`claude`), authenticated; rewrites and citation checks default to it
- Optional: the **TeXiFy IDEA** plugin, for gutter markers, inspections, hover values and the Regenerate intention in `.tex` files
- Optional: the bundled **MCP Server** plugin, enabled, so AI agents can drive Acadus through `acadus_*` tools (see [Driving Acadus from AI Agents](agent-mcp.md))

## Install from a GitHub release

Acadus is an internal tool and is not published on JetBrains Marketplace. Each release attaches
the plugin ZIP to its GitHub release instead.

1. Download the plugin ZIP from the latest release on the
   [JetBrains-Research/acadus releases page](https://github.com/JetBrains-Research/acadus/releases)
2. Open **Settings → Plugins**, click the gear icon, and choose **Install Plugin from Disk…**
3. Select the ZIP and restart PyCharm

To build it yourself instead, run `./gradlew buildPlugin` and install `build/distributions/*.zip` the same way.

## Verify installation

Open any project. The **Acadus** tool window is available on the right side of the IDE, and the
first time after installing, the **Welcome to Acadus** setup wizard opens to configure the AI
backend, the LaTeX engine and an Overleaf token. If the project has no `.acadus/` folder yet, use
**Initialize Research Project…** to scaffold one (see [Quickstart](quickstart.md)).

## LaTeX feature verification

Run `synctex help` in a terminal. If it prints usage, SyncTeX is available and the PDF preview forward/inverse sync features will work.
