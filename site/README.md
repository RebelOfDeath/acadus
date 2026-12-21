# The Acadus site

Source of https://acadus.io: the landing page and the two documentation sets, built by one script
and published with GitHub Pages.

| Path | What it is |
|---|---|
| `index.html`, `site.css`, `site.js` | The landing page. Plain HTML, CSS and JavaScript with no build step. It follows the system's light or dark setting and turns its motion off for `prefers-reduced-motion`. Without JavaScript every section is still readable text. `?at=0.4` jumps to that fraction of the page, which helps with screenshots. |
| `docs.css` | The style of every documentation page. |
| `fonts/` | Archivo, Source Serif 4 and JetBrains Mono under the SIL Open Font License (`fonts/OFL.txt`). |
| `og.png`, `og.html` | The 1200x630 image that link previews show, and the page it is a screenshot of. To remake it, take a 1200x630 screenshot of `og.html` in a headless browser. |
| `build.py` | The generator. |

## Build

```sh
pip install markdown pyyaml
python3 site/build.py --check      # writes site/_build/ and fails on broken links
python3 -m http.server 8765 -d site/_build
```

The build reads `docs/guide/*.md` (the human guide, published at `/docs/<slug>.html`),
`docs/agents/**/*.md` (the agent reference, at `/docs/agents/<slug>.html`) and `docs/images/`. It also
writes a Markdown copy of every page next to its HTML (`install.md` beside `install.html`), `llms.txt`,
`llms-full.txt`, `404.html`, `robots.txt`, `sitemap.xml` (with each page's last commit date) and `CNAME`.
Every docs page gets Open Graph tags, a `TechArticle` JSON-LD block and a link to its Markdown copy; the
landing page's JSON-LD takes its `softwareVersion` from `kb/pyproject.toml`.
`--docs DIR` reads the pages from another folder that has `guide/`, `agents/` and `images/`.

## Writing a page

Every page starts with front matter.

```yaml
---
title: Install               # sidebar and page title
order: 20                    # a number; pages sort by it
description: One sentence.   # search results, llms.txt
section: Getting started     # optional sidebar group
---
```

Link to other pages with relative `.md` links (`../agents/mcp.md#tools`); they become `.html` links.
A link to a file elsewhere in the repository (`../../kb/src/acadus_kb/cli.py`) becomes a GitHub link.
Put images in `docs/images/<package>/` and reference them relatively.

CI runs `python3 site/build.py --check` on every pull request and deploys on every push to `main`
that touches `docs/`, `site/` or the workflow.
