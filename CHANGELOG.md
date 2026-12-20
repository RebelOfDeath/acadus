# Changelog

Each package keeps its own changelog and its own version. This file points at them and records
changes that belong to the repository as a whole.

| Package | Changelog | Tags |
|---|---|---|
| acadus-kb | [kb/CHANGELOG.md](kb/CHANGELOG.md) | `kb-v*` |
| acadus-exp | [exp/CHANGELOG.md](exp/CHANGELOG.md) | `exp-v*` |
| VS Code extension | [vscode/CHANGELOG.md](vscode/CHANGELOG.md) | `vscode-v*` |
| PyCharm plugin | [jetbrains/CHANGELOG.md](jetbrains/CHANGELOG.md) | `jetbrains-v*` |

## Unreleased

### Added

- One repository for the whole project. The PyCharm plugin, the VS Code extension, acadus-kb and
  acadus-exp moved into `jetbrains/`, `vscode/`, `kb/` and `exp/`, with their commit history and
  their tags (prefixed with the package name).
- A Claude Code plugin marketplace in `claude/`: `acadus`, `acadus-kb`, `acadus-exp` and `overleaf`.
- The `acadus` command line (`@acadus/cli`): `init`, `status`, `regenerate` and an MCP server.
- `acadus-kb cite-check`, which resolves the entries of a `.bib` file against Crossref, OpenAlex and
  arXiv and says whether each paper is in the knowledge base.
- Two documentation sets built from `docs/`: a short guide for people and a detailed reference for
  coding agents, with `llms.txt` and `llms-full.txt`.
- One site generator (`site/build.py`) and one workflow that publishes https://acadus.io.

### Changed

- Everything is licensed under Apache-2.0, with one `LICENSE` and a `NOTICE` at the root.
- The maintainer and publisher identity is Roham Koohestani. The Kotlin package and the plugin id are
  now `io.acadus`, and the VS Code publisher is `acadus`.
- Documentation links point to https://acadus.io and repository links to
  https://github.com/RebelOfDeath/acadus.
- Contributor documents are at the root and cover all packages.

### Removed

- The ARS citation check, which was under a license that did not allow commercial use. It is
  replaced by `acadus-kb cite-check`.
- The four separate documentation generators and their workflows.
