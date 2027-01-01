# Changelog

All Acadus packages share one version and are released together with one tag, `vX.Y.Z`. Each package
keeps its own changelog with the details. This file points at them and records changes that belong
to the repository as a whole.

| Package | Changelog |
|---|---|
| acadus-kb | [kb/CHANGELOG.md](kb/CHANGELOG.md) |
| acadus-exp | [exp/CHANGELOG.md](exp/CHANGELOG.md) |
| VS Code extension | [vscode/CHANGELOG.md](vscode/CHANGELOG.md) |
| The CLI, `@acadus-io/cli` on npm | [vscode/packages/cli/CHANGELOG.md](vscode/packages/cli/CHANGELOG.md) |
| JetBrains plugin | [jetbrains/CHANGELOG.md](jetbrains/CHANGELOG.md) |

Releases before 3.0.0 were tagged per package (`kb-v*`, `exp-v*`, `vscode-v*`, `jetbrains-v*`). Those
tags stay in the history.

## 3.4.0 (2027-01-01)

### Added

- A slide editor for Beamer decks in VS Code and the JetBrains IDEs. You drag and type on the slide, and the change is written into the `.tex` file. It has ten templates and your own, animation steps, speaker notes, values and figures of the paper, a presentation in the browser, and an export to PowerPoint and PDF.
- Seven tools `acadus_slides_*` with which agents make, edit, render and export a deck, in VS Code and in `acadus mcp`.
- The skill `slides` in the `acadus` plugin for Claude Code and Codex.
- A phone layout for the web UI of acadus-kb and the pages of its org server.
- The org server of acadus-kb can run jobs and Ask through Claude Code, signed in with a Claude subscription or an API key.

### Changed

- acadus-kb builds the index of a large knowledge base much faster, and acadus-exp starts a run sooner in a project with many producers.

## 3.3.0 (2026-12-27)

### Added

- The first screen of both IDEs, `acadus setup` in the terminal and `/acadus:setup` in Claude Code and Codex ask the same
  question and show the same list of features, from one shared file. Each feature can be used without the others.
- A check of a manuscript against a venue's rules before submitting: `acadus-kb submit-check`, **Check Before Submission** in both IDEs, `acadus submit-check` and the MCP tools `acadus_submission_check` and `submit_check`.
- The skill `figure-options` in the `acadus` plugin for Claude Code and Codex. It reads the implementation, draws several TikZ
  figures of it and shows them on one page at printed size, so that you can choose one.
- The skills `plain-writing` and `style-counts` in the `acadus` plugin for Claude Code and Codex. `plain-writing` reads a
  draft for generic and chatbot-like prose. `style-counts` counts style features in `.tex` files and compares the draft
  with published measurements. Both propose edits for you to accept.

## 3.2.0 (2026-12-23)

### Added

- A TikZ diagram editor in the VS Code extension and the JetBrains plugin, and five `acadus_tikz_*` tools in the VS Code
  extension and the CLI. See the package changelogs.
- The npm package `@acadus-io/tikz`, the diagram engine, which the CLI loads when it is installed. The release publishes it
  before `@acadus-io/cli`.
- The skill `tikz-diagrams` in the `acadus` plugin for Claude Code and Codex.

## 3.1.0 (2026-12-22)

### Added

- Codex plugins. The repository is a Codex plugin marketplace (`.agents/plugins/marketplace.json`) with the
  plugins `acadus`, `acadus-kb`, `acadus-exp` and `overleaf` in `codex/`. They carry the Claude Code skills, and
  the commands `init`, `status` and `regenerate` as skills. `scripts/sync-codex-plugins.py` writes them from
  `claude/`, and the `versions` workflow checks that they are current. In Codex the `acadus` server asks for
  `projectPath` on every call, and the `acadus-kb` and `acadus-exp` servers are added with `codex mcp add`.
  See [Codex plugin](docs/agents/integrations/codex-plugin.md).

## 3.0.0 (2026-12-21)

### Added

- One version for every package. acadus-kb, acadus-exp, the VS Code extension, the CLI (`@acadus-io/cli` on npm), the
  PyCharm plugin and the Claude Code plugins are all 3.0.0, and one tag `v3.0.0` releases them from the
  same commit. The previous versions were acadus-kb 2.1.0, acadus-exp 0.2.0, the PyCharm plugin 0.2.0
  and the VS Code extension 0.1.0. See the package changelogs for what changed in each.
- `scripts/check-versions.py` fails when the packages declare different versions or a changelog has no
  section for the version. It runs in CI on every push and pull request, and in the release workflow.
- One release workflow (`release.yml`) replaces the three per-package ones.
- One repository for the whole project. The PyCharm plugin, the VS Code extension, acadus-kb and
  acadus-exp moved into `jetbrains/`, `vscode/`, `kb/` and `exp/`, with their commit history and
  their tags (prefixed with the package name).
- A Claude Code plugin marketplace in `claude/`: `acadus`, `acadus-kb`, `acadus-exp` and `overleaf`.
  Add it with `/plugin marketplace add RebelOfDeath/acadus`.
- The `acadus` command line (the npm package `@acadus-io/cli`): `init`, `status`, `regenerate` and an MCP server.
- `acadus-kb cite-check`, which resolves the entries of a `.bib` file against Crossref, OpenAlex and
  arXiv and says whether each paper is in the knowledge base.
- Two documentation sets built from `docs/`: a short guide for people and a detailed reference for
  coding agents, with `llms.txt` and `llms-full.txt`.
- One site generator (`site/build.py`) and one workflow that publishes https://acadus.io.
- Monthly grouped Dependabot updates for GitHub Actions, npm, uv and Gradle, and an `.editorconfig`.

### Changed

- Everything is licensed under Apache-2.0, with one `LICENSE` and a `NOTICE` at the root.
- The maintainer and publisher identity is Roham Koohestani. The Kotlin package and the plugin id are
  now `io.acadus`, and the VS Code publisher is `acadus`.
- Documentation links point to https://acadus.io and repository links to
  https://github.com/RebelOfDeath/acadus.
- Contributor documents are at the root and cover all packages.
- Comments, scripts and fixtures that pointed at the old per-package `docs/` folders point at
  `docs/agents/` and the new `docs/images/` folders. The screenshot scripts write there.
- The sample knowledge base used in tests, deployment files and reference pages is named `hall`
  (it was a team name), and the remote test hosts are called `testbed`.

### Removed

- The ARS citation check, which was under a license that did not allow commercial use. It is
  replaced by `acadus-kb cite-check`.
- The four separate documentation generators and their workflows.
