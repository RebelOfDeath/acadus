---
title: Compatibility guarantees
order: 620
description: Which on-disk formats and identifiers are shared between the IDEs, the CLI, acadus-exp and acadus-kb, and the rules that keep them compatible.
section: Project
---

A project made with one part of Acadus opens in every other part. This page lists the contracts that make that true and the rules for changing them.

## Shared formats

| Format | Identifier | Owner | Read by | Version rules |
|---|---|---|---|---|
| Manifest | `.acadus/manifest.yaml`, key `version` | Version 1: Acadus. Version 2: acadus-exp | IDEs, CLI, acadus-exp | Version 2 is a superset of version 1. A reader ignores keys it does not know and keeps them when it writes. |
| Run record | `.acadus/runs/<run id>.json`, key `schema_version` | acadus-exp | IDEs, CLI, acadus-exp, acadus-kb | A record without `schema_version` is version 1. Version 1 records are read with documented defaults and never rewritten. Unknown keys are kept. |
| Fingerprint | `fingerprint_version` in a record, `fingerprintVersion` in `graph.json` | acadus-exp | IDEs, CLI | Versions 1 and 2 coexist. A fingerprint is verified under the rules that wrote it. |
| Run export | `acadus-run/2` (`acadus-run/1` is still read) | acadus-exp | acadus-kb, IDEs | An export names its version. |
| Experiment bundle | `acadus-experiment-bundle/1` | acadus-exp | acadus-kb | |
| Implementation record | `acadus-implementation/1` | acadus-exp | IDEs | |
| Agent job record | `acadus-agent-job/1` | IDEs | IDEs | |
| Knowledge base | `acadus-kb.toml`, `papers/`, `ideas/`, `results/`, `sessions/`, `.acadus-kb/` | acadus-kb | acadus-kb, IDEs, agents | The index is rebuilt from the files, so the Markdown is the source of truth. |
| Settings | `.acadus/acadus.conf`, `~/.acadus/acadus.conf` (HOCON) | Acadus | IDEs, CLI | Edited as text by line replacement, never reformatted. |
| Values file | `acadus-values.tex` (path from `acadus.latex.generatedValuesPath`) | Acadus | LaTeX | The escaping and line format are meant to be the same in both IDEs and the CLI (see [Known issues](known-issues.md)). |
| Package | `acadus.sty`, `acadus-values.sty` | Acadus | LaTeX | Copied unchanged. |

JSON Schemas for the formats ship with the packages (`acadus_exp/schema/*.schema.json`, the IDE manifest schema) and are copied byte for byte where another part bundles them.

## What is not shared

IDE settings stay in the IDE. PyCharm keeps them in `options/acadus*.xml` and `.idea/acadus*.xml`, VS Code in `acadus.*` settings and workspace state. Secrets stay in the IDE credential store or the VS Code secret store, and the CLI keeps its own in `~/.acadus/secrets.json`. The VS Code command **Acadus: Import Settings from PyCharm** copies project settings once ([PyCharm and VS Code](../ide/pycharm-and-vscode.md#importing-settings-from-pycharm)).

## Rules

- A file, key or id of a shared format is not renamed. A new key is optional, and readers ignore keys they do not know.
- A reader accepts every earlier version of a format it supports. A writer writes the newest version.
- A change that an older reader cannot accept raises the version number of the format, and the old version stays readable.
- Writers that rewrite a file keep keys they do not know. The IDEs rewrite the manifest as a whole document, which keeps unknown keys but not YAML comments or quoting.
- Writes to shared state files are atomic: write a temporary file next to the target and move it over.
- Every part has the same version, and one tag `vX.Y.Z` releases them together: acadus-kb and acadus-exp on PyPI, the VS Code extension and the JetBrains plugin on their marketplaces, the CLI as `@acadus-io/cli` and its diagram engine as `@acadus-io/tikz` on npm. The CLI works with an engine of the same major and minor version. Each CLI reports its version with `--version`.
- Tests in each package guard the contracts: the shared fixtures for run records (`exp/fixtures/run-format/`), the manifest fixtures, and the documentation consistency tests in `kb/tests/test_docs.py` and `exp/tests/test_docs.py`.

See [The .acadus folder](acadus-folder.md) for every path, and [How the parts exchange data](../integrations/data-exchange.md) for who reads what.
