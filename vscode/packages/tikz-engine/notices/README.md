# Notices for the TikZ engine

The engine's build (`../dist`) strips source comments. Anything that ships the build (the extension, the CLI,
the JetBrains plugin) ships this folder and `../vendor/LICENSE` with it.

| File | Covers |
|---|---|
| `../vendor/LICENSE` | TikZ Editor by Dominik Peters (MIT), the vendored engine |
| `pgf.txt`, `lppl-1.3c.txt` | Code that follows PGF/TikZ (LPPL 1.3c) |
| `hyphenation.txt`, `lppl-1.3c.txt` | English and Russian hyphenation patterns |
| `amsfonts-OFL.txt` | Computer Modern, AMS and Euler glyph outlines |
| `fonts-renamed.txt` | The names of the converted AMS and RSFS fonts |
| `pgfplots.txt` | What the support for pgfplots charts is based on |
| `cm-unicode-OFL.txt` | Computer Modern Unicode outlines (T1, T2A, LGR, T5 text) |
| `latin-modern-GUST-FONT-LICENSE.txt`, `lppl-1.3c.txt` | Latin Modern outlines |
| `fira-OFL.txt` | Fira Sans outlines |
| `rsfs-README.txt` | RSFS script outlines |
| `npm-dependencies.txt` | npm libraries bundled into the build |
| `beamer-icons.txt` | Beamer bibliography icons. In `vendor/` only; the build does not include them |
