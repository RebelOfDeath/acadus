<p align="center">
  <a href="https://acadus.io">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png">
      <source media="(prefers-color-scheme: light)" srcset="docs/images/banner-light.png">
      <img alt="Acadus" src="docs/images/banner-light.png" width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <b>Keep the papers, ideas, code, experiment runs and manuscript of a research project from drifting apart.</b>
</p>

<p align="center">
  <a href="https://acadus.io">Website</a> |
  <a href="https://acadus.io/docs/">Documentation</a> |
  <a href="https://acadus.io/docs/quickstart.html">Quickstart</a> |
  <a href="https://acadus.io/docs/agents/">Agent reference</a> |
  <a href="examples/iris-classification">Example project</a> |
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="https://github.com/RebelOfDeath/acadus/actions/workflows/kb.yml"><img alt="kb CI" src="https://img.shields.io/github/actions/workflow/status/RebelOfDeath/acadus/kb.yml?branch=main&label=kb"></a>
  <a href="https://github.com/RebelOfDeath/acadus/actions/workflows/exp.yml"><img alt="exp CI" src="https://img.shields.io/github/actions/workflow/status/RebelOfDeath/acadus/exp.yml?branch=main&label=exp"></a>
  <a href="https://github.com/RebelOfDeath/acadus/actions/workflows/vscode.yml"><img alt="vscode CI" src="https://img.shields.io/github/actions/workflow/status/RebelOfDeath/acadus/vscode.yml?branch=main&label=vscode"></a>
  <a href="https://github.com/RebelOfDeath/acadus/actions/workflows/jetbrains.yml"><img alt="jetbrains CI" src="https://img.shields.io/github/actions/workflow/status/RebelOfDeath/acadus/jetbrains.yml?branch=main&label=jetbrains"></a>
  <a href="https://github.com/RebelOfDeath/acadus/actions/workflows/site.yml"><img alt="site CI" src="https://img.shields.io/github/actions/workflow/status/RebelOfDeath/acadus/site.yml?branch=main&label=site"></a>
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/github/license/RebelOfDeath/acadus"></a>
</p>

<p align="center">
  <a href="https://pypi.org/project/acadus-kb/"><img alt="acadus-kb on PyPI" src="https://img.shields.io/pypi/v/acadus-kb?label=acadus-kb&cacheSeconds=3600"></a>
  <a href="https://pypi.org/project/acadus-exp/"><img alt="acadus-exp on PyPI" src="https://img.shields.io/pypi/v/acadus-exp?label=acadus-exp&cacheSeconds=3600"></a>
  <a href="https://pypi.org/project/acadus-kb/"><img alt="Python versions" src="https://img.shields.io/pypi/pyversions/acadus-kb?cacheSeconds=3600"></a>
  <a href="https://www.npmjs.com/package/@acadus-io/cli"><img alt="@acadus-io/cli on npm" src="https://img.shields.io/npm/v/%40acadus-io%2Fcli?label=npm"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=acadus.acadus"><img alt="VS Code Marketplace" src="https://img.shields.io/badge/VS%20Code-Marketplace-007ACC"></a>
  <a href="https://open-vsx.org/extension/acadus/acadus"><img alt="Open VSX" src="https://img.shields.io/open-vsx/v/acadus/acadus?label=Open%20VSX&cacheSeconds=3601"></a>
  <a href="https://plugins.jetbrains.com/plugin/37586-acadus"><img alt="JetBrains Marketplace" src="https://img.shields.io/badge/JetBrains-Marketplace-21D789"></a>
</p>

Acadus keeps the parts of a research project from drifting apart: the papers you read, the ideas they lead to, the code and experiment runs that test those ideas, and the LaTeX manuscript that reports the results. Each number and figure in the paper is bound to the run that produced it. When an input changes, Acadus marks the affected values as stale, regenerates them on request, and proposes a rewrite of the sentence around a changed number for you to accept or reject. It works from Claude Code, Codex, VS Code and JetBrains IDEs, and everything it writes is plain files in your git repository. The code behind the results can be Python, R, Julia, MATLAB, Octave or Stata scripts, or programs in C, C++, Fortran, Rust, Java and other compiled languages that Acadus builds first.

<p align="center">
  <img alt="The Acadus panel in PyCharm next to a LaTeX manuscript and its PDF" src="docs/images/jetbrains/overview.png" width="900">
</p>

The screenshot shows the JetBrains plugin in PyCharm: the manuscript with bound values on the left, its PDF in the middle and the Acadus panel on the right.

## Install

Claude Code:

```
/plugin marketplace add RebelOfDeath/acadus
/plugin install acadus@acadus
```

The literature and experiment plugins are `acadus-kb@acadus` and `acadus-exp@acadus`, and `overleaf@acadus` connects Overleaf's own MCP server.

Codex: `codex plugin marketplace add RebelOfDeath/acadus`, then `codex plugin add acadus@acadus`. The same four plugins are there, and the [Codex plugin](docs/agents/integrations/codex-plugin.md) page lists what to set up by hand.

VS Code: `code --install-extension acadus.acadus`, or search for Acadus in the Extensions view.

JetBrains IDEs (PyCharm, IntelliJ IDEA, CLion, RustRover and other IntelliJ-based IDEs): Settings, Plugins, Marketplace, then search for Acadus.

Command line and Python tools:

```sh
npm install -g @acadus-io/cli
pipx install acadus-kb acadus-exp
```

To run the current `main` or a change of your own, see [Install from source](docs/agents/project/build-from-source.md).

In Claude Code, `/plugin marketplace add ./` adds the clone as the marketplace. [Install from source](https://acadus.io/docs/agents/project/build-from-source.html) lists the steps and the limits.

The [install guide](https://acadus.io/docs/install.html) covers requirements, and the [quickstart](https://acadus.io/docs/quickstart.html) walks through a first project. The [iris example](examples/iris-classification) is a small Python project to try things on. [`r-regression`](examples/r-regression) has an R producer and [`rust-simulation`](examples/rust-simulation) a Rust one that is built before it runs.

## Draw TikZ figures

The VS Code extension and the JetBrains plugin have a diagram editor. It shows a `tikzpicture` on a canvas and writes every change back into the TikZ source. The canvas approximates TeX, and a preview compiled with your TeX installation shows the exact result. See [Diagrams](https://acadus.io/docs/diagrams.html).

<p align="center">
  <img alt="The diagram editor with a node selected and its properties in the side panel" src="docs/images/vscode/diagrams/diagram-editor.png" width="900">
</p>

The engine of the editor comes from [TikZ Editor](https://github.com/DominikPeters/tikz-editor) by Dominik Peters, used under the MIT license (see [NOTICE](NOTICE)).

## Make slides

The slide editor shows a Beamer deck as slides. You drag and type on the slide, and the change goes into the LaTeX source. TeX draws every slide, so what you see is the PDF. A deck shows the numbers and figures of the paper and follows them when a run changes them. It has templates, speaker notes, a presentation view in the browser, and an export to PowerPoint in which text stays editable. See [Slides](https://acadus.io/docs/slides.html).

## The research loop

```mermaid
flowchart LR
    L[Literature] --> I[Ideas] --> C[Code] --> E[Experiments] --> A[Analysis] --> W[Manuscript]
    C -. what was hard to build .-> I
    E -. what the runs showed .-> I
    A -. what the analysis revealed .-> I
    W -. new questions .-> L
```

Each stage hands its output to the next, and each hand-off is recorded. A finished paper usually leads to a new question, so the loop closes at the start.

## The pieces

Each piece works alone. They share one on-disk format, so a project can be opened from any of them.

| Piece | Folder | What it does | Read more |
|---|---|---|---|
| Claude Code plugins | `claude/` | Skills, commands and MCP servers that let Claude Code work on the manuscript, the literature and the experiments | [AI agents](https://acadus.io/docs/ai-agents.html) |
| Codex plugins | `codex/` | The same skills and servers for Codex, generated from `claude/` | [Codex plugin](docs/agents/integrations/codex-plugin.md) |
| VS Code extension | `vscode/` | Manuscript provenance, staleness, regeneration, rewrites, experiments, the PDF viewer, the diagram editor | [Manuscript](https://acadus.io/docs/manuscript.html) |
| JetBrains plugin | `jetbrains/` | The same features inside PyCharm, IntelliJ IDEA, CLion, RustRover and other IntelliJ-based IDEs | [Manuscript](https://acadus.io/docs/manuscript.html) |
| acadus-kb | `kb/` | A knowledge base of the papers you have read: concepts, claims and open challenges with quotes, ideation, a citation check | [Literature](https://acadus.io/docs/literature.html) |
| acadus-exp | `exp/` | Runs and sweeps on a laptop, over SSH or on Slurm, with a record of every run. Runs Python, R, Julia, MATLAB, Octave and Stata scripts and compiled programs | [Languages](https://acadus.io/docs/languages.html) |
| `acadus` command line | `vscode/packages/cli/` | `init`, `status`, `regenerate` and an MCP server, without an IDE | [Install](https://acadus.io/docs/install.html) |

## Documentation

- [The guide](https://acadus.io/docs/) is short and written for people who use Acadus.
- [The agent reference](https://acadus.io/docs/agents/) is detailed and written for coding agents and for contributors. It is also available as [llms.txt](https://acadus.io/llms.txt) and as one file, [llms-full.txt](https://acadus.io/llms-full.txt).

Both are built from `docs/` by `site/build.py`.

## Repository layout

```
kb/  exp/  vscode/  jetbrains/   the four packages, each buildable on its own
claude/                          Claude Code plugins and the marketplace
codex/                           Codex plugins, generated from claude/ (marketplace in .agents/plugins/)
examples/                        demo projects
docs/guide/  docs/agents/        the two documentation sets
site/                            acadus.io: landing page and docs generator
```

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to build and test each package, and [AGENTS.md](AGENTS.md) is the same for coding agents.

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Bug reports and ideas are welcome as [issues](https://github.com/RebelOfDeath/acadus/issues).
