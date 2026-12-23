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
| `jetbrains/` | The JetBrains plugin | Kotlin, IntelliJ Platform, Gradle |
| `claude/` | The Claude Code plugins and the marketplace | Markdown, JSON |
| `codex/` | The Codex plugins, generated from `claude/` (marketplace in `.agents/plugins/`) | Markdown, JSON |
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

### JetBrains plugin (`jetbrains/`)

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

`./gradlew runIde` opens a PyCharm window on your machine. To see the plugin without one, run it in a
Linux container on Xvfb:

```sh
jetbrains/scripts/ui-screenshots.sh                 # builds the plugin, runs both walks, writes jetbrains/build/ui-screenshots/*-after.png
jetbrains/scripts/ui-screenshots.sh --keep iris     # one walk, and the container stays up
docker exec -it acadus-jb-ui bash                    # then: shot NAME saves the screen, xdotool drives the IDE
```

The image (`jetbrains/docker/ui.Dockerfile`) holds PyCharm 2025.3 (the line the plugin builds against)
without a subscription, TeXiFy IDEA, LaTeX, Python with numpy and matplotlib, and a stand-in `claude` that
answers rewrite requests with a fixed change. `jetbrains/docker/ui/scenario.sh` is the walk itself: xdotool
clicks at positions on a 1600 by 1000 screen, so a layout change can need new coordinates. The container
has a memory limit of 6 GB. Docker's first build downloads PyCharm (about 1.2 GB).

The screenshots in `docs/images/jetbrains/` come from the `docs` walk, which draws the IDE at twice its size
on a 2160 by 1302 screen and keeps the full PNGs. The image also holds acadus-kb from this checkout for
the knowledge base tab, and a stand-in Zotero serves the example's references:

```sh
jetbrains/scripts/ui-screenshots.sh --zip jetbrains/build/distributions/Acadus-*.zip --out /tmp/shots docs
cp /tmp/shots/*.png docs/images/jetbrains/       # after looking at each one
```

### Plugins (`claude/`, `codex/`)

Edit the skills, commands and the MCP launcher in `claude/`. `codex/` is generated from them, so rewrite it
after each change and commit both:

```sh
python3 scripts/sync-codex-plugins.py           # writes codex/ and .agents/plugins/marketplace.json
python3 scripts/sync-codex-plugins.py --check   # what CI runs
claude plugin validate claude/acadus            # and the other plugins
```

[Codex plugin](docs/agents/integrations/codex-plugin.md) explains what the script changes for Codex.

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
deploys it to GitHub Pages from `main`. `versions.yml` runs on every push and pull request and checks
that the packages have one version and that `codex/` matches `claude/`. A pull request should be green in the workflows that apply to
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

All packages share one version, and one tag `vX.Y.Z` releases all of them from the same commit.
The packages are acadus-kb, acadus-exp, the VS Code extension, the CLI (`@acadus-io/cli` on npm) with its diagram engine (`@acadus-io/tikz`), the JetBrains plugin,
the Claude Code plugins and the Codex plugins. The tag triggers `.github/workflows/release.yml`, which checks that the tag
is `v` plus the version of every package and then publishes:

| Target | What is published | Needs |
|---|---|---|
| PyPI | acadus-kb and acadus-exp | trusted publishing, environments `pypi-kb` and `pypi-exp` |
| VS Code Marketplace | the VSIX | trusted publishing policy on the publisher `acadus`, and the repository variable `VSCODE_TRUSTED_PUBLISHING` set to `true` |
| Open VSX | the VSIX | trusted publishing for the namespace `acadus` with the environment `open-vsx`, and the variable `OPENVSX_PUBLISHING` set to `true` |
| npm | `@acadus-io/cli` (the CLI; the workspace is `@acadus/cli`) and `@acadus-io/tikz` (the diagram engine; the workspace is `@acadus/tikz-engine`), both packed by `packages/cli/scripts/pack-npm.mjs` | trusted publishing; the owner publishes the first version of each by hand, then adds the trusted publisher on npmjs.com |
| JetBrains Marketplace (vendor `acadus`) | the plugin | secret `JETBRAINS_MARKETPLACE_TOKEN` in the environment `jetbrains-marketplace`, and the variable `JETBRAINS_PUBLISHING` set to `true`; the first version is uploaded by hand |
| GitHub release | every artifact, with the changelog sections of the version | none |

A publish job whose repository variable is not `true` is skipped, and the npm, VS Code Marketplace and Open VSX jobs skip a version that is already published. Nothing is published unless every package builds.
Run the workflow by hand (workflow_dispatch) to build everything without publishing.

To release, raise the version in every place that records it (`kb` and `exp`: `pyproject.toml`,
`__init__.py` and `uv.lock` through `uv lock`; `vscode`: the root, `packages/extension` and
`packages/cli` and `packages/tikz-engine` `package.json` and `package-lock.json` through `npm install`; `jetbrains/gradle.properties`;
the `plugin.json` of each plugin in `claude/`, then `python3 scripts/sync-codex-plugins.py` for `codex/`), give each `CHANGELOG.md` a section for the new version
and move the Unreleased notes under it, merge, and push the tag.

`python3 scripts/check-versions.py` reads every one of those places and exits 1 when they differ or a
changelog has no section for the version. The `versions` workflow runs it on every push and pull
request, and the release workflow runs it first with the tag (`--tag vX.Y.Z`). Versions before 3.0.0
were tagged per package (`kb-v*`, `exp-v*`, `vscode-v*`, `jetbrains-v*`); those tags stay in the history.
The repository-level [CHANGELOG.md](CHANGELOG.md) has an entry for each release and points at the
package changelogs.

## License

By contributing you agree that your contribution is licensed under the Apache License 2.0, the
license of the project.
