# Contributing to Acadus

Thank you for helping. This file covers how the repository is laid out, how to build and test each
package, and how changes and releases work. [AGENTS.md](AGENTS.md) has the same information in the
form coding agents need, plus the conventions in more detail. Please read the
[Code of Conduct](CODE_OF_CONDUCT.md) before taking part, and report security problems through
[SECURITY.md](SECURITY.md), not as issues.

## Layout

| Folder | What it is | Stack |
|---|---|---|
| `kb/` | acadus-kb, the literature knowledge base (CLI, web UI, MCP server, org server) | Python 3.12+, uv |
| `exp/` | acadus-exp, the experiment runner (CLI, MCP server) | Python 3.12+, uv |
| `vscode/` | The VS Code extension, its webviews, the shared TypeScript core and the `acadus` CLI | TypeScript, npm workspaces |
| `jetbrains/` | The PyCharm plugin | Kotlin, IntelliJ Platform, Gradle |
| `claude/` | The Claude Code plugins and the marketplace | Markdown, JSON |
| `spec/` | On-disk contracts, schemas and fixtures that more than one package reads | |
| `examples/` | Demo projects | |
| `docs/guide/`, `docs/agents/` | The human guide and the agent reference | Markdown |
| `site/` | acadus.io: the landing page and the generator for `docs/` | Python, static |

The four packages are independent. Each builds and passes its tests from its own folder, and none
needs another package's source to do so. They agree on file formats (`.acadus/`, `acadus.conf`, the
manifest, run records, the `acadus-run/2` export, `acadus-kb.toml`), and those formats do not change
without a version bump and a change in every reader.

## Set up and test

### Python (`kb/`, `exp/`)

A uv workspace at the repository root has both packages as members.

```sh
uv sync --all-packages --all-extras
cd kb && uv run pytest -n auto        # or: cd exp
uv run ruff check kb exp              # from the root
```

Tests never reach a real model, a real cluster or the network. Each test works in its own `tmp_path`,
so keep new tests free of fixed ports and fixed file names. Useful variations:

| Command | When |
|---|---|
| `pytest --testmon` | Fast local iteration. It repeats only the tests that your edits affect. Never use it in CI. |
| `pytest -n auto --dist loadgroup` | A full run before you push (kb). |
| `pytest -m "not slow"` | Skips the tests that take more than 10 seconds. |
| `ACADUS_TEST_PG_URL=postgresql://... pytest` | Also runs the org server tests on Postgres (kb). They skip without it. |
| `pytest -n auto -m mlflow` | The MLflow tracker tests (exp). They need `uv sync --extra mlflow`. |
| `tests/sshd/run.sh`, then `ACADUS_EXP_SSH_ALIAS=acadus-test-sshd pytest -n0 -m ssh` | The ssh tests against an sshd in Docker (exp). |
| `ACADUS_EXP_LIVE_HOST=ALIAS pytest -n0 -m live` | Live tests against a host you can reach without a password (exp). Never run in CI. |

### VS Code extension (`vscode/`)

Node 22 or newer.

```sh
cd vscode
npm install
npm run check          # typecheck, lint, format check, unit tests, build
npm run test:integration   # runs the extension in a real VS Code
npm run package        # builds artifacts/acadus-<version>.vsix
```

`npm test` runs vitest in every package, and `npm run test:tools` runs the opt-in tests that need real
external tools. Press F5 in VS Code with `vscode/` open to start an Extension Development Host.

### PyCharm plugin (`jetbrains/`)

JDK 21 and the Gradle wrapper. A full build needs about 3 GB of memory, so run one Gradle build at a time.

```sh
cd jetbrains
./gradlew build            # compile and test
./gradlew check            # tests and checks
./gradlew runIde           # a sandboxed PyCharm with the plugin
./gradlew verifyPlugin     # plugin.xml and compatibility checks
./gradlew buildPlugin      # the distributable zip
```

The opt-in `expIntegrationTest` and `agentIntegrationTest` tasks use real `acadus-exp` and `claude`
programs and stay out of `check`.

### Documentation and the site

```sh
pip install markdown pyyaml
python3 site/build.py --check     # builds site/_build and fails on broken links
python3 -m http.server 8765 -d site/_build
```

Every page in `docs/guide/` and `docs/agents/` starts with front matter (`title`, `order`,
`description`, optional `section`). See [site/README.md](site/README.md).

## Continuous integration

There is one workflow per package in `.github/workflows/`, and each runs only when that package, the
shared files it depends on, or the workflow itself changes. Documentation-only changes skip the
package tests. `site.yml` builds and checks the site on every change under `docs/` or `site/`, and
deploys it to GitHub Pages from `main`. A pull request should be green in the workflows that apply to
the folders it touches.

## Changes

- Keep a change small and say why in the commit message. Messages are imperative and descriptive
  ("Fix the staleness check for renamed figures"), in the style of the existing history.
- Add or update a test for every change. Update the docs in the same change, and add a line to the
  package's `CHANGELOG.md` under Unreleased.
- Do not add `Co-Authored-By` trailers or other attribution to tools in commits or pull requests.
- Prose in docs, comments and UI strings follows the rules in [AGENTS.md](AGENTS.md): no em or en
  dashes, no "not X but Y" constructions, plain and factual wording.
- Open an issue before a large change, so the direction can be agreed first.

## Releases

Each package has its own version and its own tag, `<package>-vX.Y.Z`:

| Tag | Publishes |
|---|---|
| `kb-vX.Y.Z` | acadus-kb to PyPI (the tag must match `kb/pyproject.toml`) |
| `exp-vX.Y.Z` | acadus-exp to PyPI (the tag must match `exp/pyproject.toml`) |
| `vscode-vX.Y.Z` | A GitHub release with the VSIX |
| `jetbrains-vX.Y.Z` | A GitHub release with the plugin zip |

To release, bump the version where the package keeps it (`pyproject.toml` and `__init__.py` for the
Python packages, `package.json` for vscode, `gradle.properties` for jetbrains), move the Unreleased
notes of the package's `CHANGELOG.md` under the new version, merge, and push the tag. The
repository-level [CHANGELOG.md](CHANGELOG.md) only points at the package changelogs.

## License

By contributing you agree that your contribution is licensed under the Apache License 2.0, the
license of the project.
