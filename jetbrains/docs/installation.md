---
title: Installation and Requirements
---

# Installation and Requirements

## Requirements

- **PyCharm Professional** 2025.3 through 2026.2 (builds 253 to 262.*, set by `ideaVersion` in `build.gradle.kts`)
- **Python** 3.8+
- For LaTeX features: **TeX Live** (2022+) or **MiKTeX** with:
  - `latexmk` (default engine) or a direct engine (`pdflatex`, `xelatex`, `lualatex`)
  - `synctex` (ships with TeX Live / MiKTeX)
- For AI rewrites and citation checking: the **Claude Code CLI** (`claude`), authenticated — both default to this backend

## Install from a GitHub release

Acadus is an internal tool and is not published on JetBrains Marketplace. Each release attaches
the plugin ZIP to its GitHub release instead.

1. Download the plugin ZIP from the latest release on the
   [JetBrains-Research/acadus releases page](https://github.com/JetBrains-Research/acadus/releases)
2. Open **Settings → Plugins**, click the gear icon, and choose **Install Plugin from Disk…**
3. Select the ZIP and restart PyCharm

To build it yourself instead, run `./gradlew buildPlugin` and install `build/distributions/*.zip` the same way.

## Verify installation

Open a project with Python and LaTeX files. The **Acadus** tool window should appear on the right side of the IDE.

## LaTeX feature verification

Run `synctex help` in a terminal. If it prints usage, SyncTeX is available and the PDF preview forward/inverse sync features will work.
