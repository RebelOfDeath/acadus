---
title: Installation and Requirements
---

# Installation and Requirements

## Requirements

- **PyCharm** 2024.2 or later (Community or Professional)
- **Python** 3.8+
- For LaTeX features: **TeX Live** (2022+) or **MiKTeX** with:
  - `latexmk` or a direct engine (`pdflatex`, `xelatex`, `lualatex`)
  - `synctex` (ships with TeX Live / MiKTeX)

## Install from the Marketplace

1. Open **Settings → Plugins → Marketplace**
2. Search for **Acadus**
3. Click **Install** and restart PyCharm

## Verify installation

Open a project with Python and Markdown or LaTeX files. The **Acadus** tool window should appear on the right side of the IDE.

## LaTeX feature verification

Run `synctex help` in a terminal. If it prints usage, SyncTeX is available and the PDF preview forward/inverse sync features will work.
