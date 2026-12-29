# AGENTS.md

Instructions for coding agents working in this repository. People should read
[CONTRIBUTING.md](CONTRIBUTING.md), which covers the same ground with less detail on conventions.
The detailed documentation of every feature is the agent reference in `docs/agents/`, published at
https://acadus.io/docs/agents/ (also as https://acadus.io/llms-full.txt).

Acadus connects a research project's literature, ideas, code, experiment runs and LaTeX manuscript,
and keeps each number and figure in the paper tied to the run that produced it. It is one monorepo,
Apache-2.0, owned by Roham Koohestani.

## Layout

```
kb/          acadus-kb: knowledge base of papers (Python 3.12+, uv). CLI, web UI, MCP server, org server
exp/         acadus-exp: experiment runner (Python 3.12+, uv). CLI, MCP server, run format
vscode/      VS Code extension (TypeScript, npm workspaces): packages/core, slides, tikz-engine, extension,
             webview-ui, cli, test-fixtures
jetbrains/   JetBrains plugin (Kotlin, IntelliJ Platform, Gradle)
claude/      Claude Code plugins and the marketplace (marketplace name `acadus`)
codex/       Codex plugins, generated from claude/ (marketplace .agents/plugins/marketplace.json)
examples/    demo projects (iris)
docs/        guide/ (human, short), agents/ (detailed), images/<package>/
site/        acadus.io landing page and build.py, the only docs generator
```

The root `pyproject.toml` is a uv workspace with members `kb` and `exp`. The npm workspace is in
`vscode/`. Gradle is in `jetbrains/`. Each package builds and tests from its own folder.

## Commands

Python (from the repository root, then in the package folder):

```sh
uv sync --all-packages --all-extras
cd kb && uv run pytest -n auto            # exp: the same
uv run ruff check kb exp                  # from the root; CI selects F and E9
uv lock                                   # after changing dependencies; commit uv.lock
```

VS Code extension (`cd vscode`):

```sh
npm install
npm run check        # typecheck, lint, format check, unit tests, build
npm test             # vitest only
npm run package      # the VSIX
```

JetBrains plugin (`cd jetbrains`, one Gradle build at a time on a small machine, it needs about 3 GB):

```sh
./gradlew build            # compile and test
./gradlew test --tests "io.acadus.ManifestParserTest"
./gradlew verifyPlugin
./gradlew buildPlugin
```

Site and docs:

```sh
pip install markdown pyyaml
python3 site/build.py --check       # writes site/_build; fails on broken links, images or front matter
```

Run only what your change touches, then the package's full test run before you finish.

Do not launch GUI applications on a developer's machine as part of checking work: the VS Code
integration tests (`npm run test:integration` and the screenshot suites) and `./gradlew runIde` open
windows that take the focus. Run them in a Linux container with Xvfb on the same machine, not in CI,
which costs minutes: `npm run test:integration:docker` in `vscode/` (see `vscode/DEVELOPMENT.md`), and
`jetbrains/scripts/ui-screenshots.sh` for the JetBrains plugin. The Gradle test tasks set `apple.awt.UIElement` and run headless, so `./gradlew test`
stays in the background.

## Conventions that apply everywhere

- **Compatibility.** Several packages read and write the same files: `.acadus/`, `acadus.conf`, the
  manifest, run records, the `acadus-run/2` export and `acadus-kb.toml`. Never rename a file, key or id in
  these formats. A change to one needs a version bump, an update in every reader, and the shared
  fixtures regenerated (`exp/fixtures/run-format/generate.py` for the run format; the on-disk contract is
  described in `vscode/CONTRACTS.md` and `docs/agents/project/`).
- **Tests.** Write a test for every change. Tests never call a real model, `claude`, `codex`, a cluster
  or the network. Fake the tool (the TypeScript core has `writeFakeCli`, the Kotlin tests have
  `FakeAgentEngine` and a fake `acadus-exp`, the Python tests have scripted providers and fake hosts).
  Tests that need a real tool are opt-in and named for it (`*.integration.test.ts`,
  `*IntegrationTest`, pytest markers `ssh`, `live`, `mlflow`).
- **Docs move with the code.** A feature changes `docs/guide/` if people see it and `docs/agents/` for
  the details, and adds a line to the package's `CHANGELOG.md` under Unreleased. Document only what
  exists. Planned work is marked as planned in the agent reference.
- **One way to call a model.** In TypeScript and Kotlin, code that needs a model or an agent builds an
  agent job and submits it to the agent service. Only `vscode/packages/core/src/agents/claudecli/` and
  the Kotlin `agents/claudecli/` build a `claude` command line, and guard tests fail otherwise.
- **Approvals stay with the user.** Agents prepare plans, branches and drafts. Nothing in Acadus pushes,
  merges, accepts a rewrite or changes an idea's status without the user's approval.
- **Commits.** Small, logical, imperative messages. Never add `Co-Authored-By` or any AI attribution to
  commits, pull requests or files. Do not push to `main` or rewrite history unless asked.
- **Releases.** Every package has one version, and one tag `vX.Y.Z` releases all of them. A version bump
  changes every place `python3 scripts/check-versions.py` lists. Do not tag.

## Package notes

### kb/ and exp/ (Python)

- Every write in acadus-kb goes through the `Store` and a writer in `records.py` and lands only after
  the validation gate passes. A change to how a stage builds its prompt or applies its output bumps the
  stage's entry in `llm.CODE_VERSIONS`. A change to a packaged schema stays additive.
- Every acadus-exp command prints one JSON line last, with a `status`, and exits 0 only for
  `success`, `ok`, `no-op` or `nothing-to-do`. Failures are `ExpError` and print
  `{"status": "failure", "reason": ...}`. A new subcommand gets `-q` and `--project` from the shared
  parent parser in `cli.py`.
- `acadus_exp.artifact` and `helper/acadus_helper.py` run inside users' scripts and on remote hosts.
  They use only the standard library, and the helper stays compatible with Python 3.8.
- The run format (record v2, fingerprint rules, export) is specified once. Change a rule in the
  specification, the code and the fixtures together. Fingerprints carry `fingerprintVersion`, and a rule
  changes only by bumping it.
- The page with the SQL reference and the agent skill's copy of it are identical, and a test checks it.

### vscode/ (TypeScript)

- `packages/core` never imports `vscode`. ESLint and a guard test check it. Reach the editor through
  the interfaces in `packages/core/src/contracts/`.
- The extension's activation event is exactly `workspaceContains:.acadus/manifest.yaml`. No
  synchronous file system or process calls in `packages/extension/src`. `packages/extension/package.json`
  is partly generated (`npm run generate -w packages/extension`), and a test fails when it is stale.
- `packages/slides` is the engine of the slide editor: it parses a Beamer deck, applies operations to the source and writes
  the PowerPoint file. It uses no Node and no browser API, because the page, the extension and the CLI run it. The page and
  the agent tools edit through its operations. Read `docs/agents/slides/` before you change it.
- After a change in `packages/core/resources/slide-templates`, run `python3 scripts/sync-slide-templates.py`.
- `npm run package` fails when the VSIX has a file that is not on its allow list or grows past 9 MB, or lacks a license notice of the diagram engine.
- Tests that need a project on disk use `useTempProjects()` from `@acadus/core/testing/vitest`. Fixtures
  in `packages/test-fixtures` that came from acadus-exp or acadus-kb are never edited by hand.
- The Kotlin plugin is the reference for behavior. Record a deliberate difference in
  `docs/agents/ide/pycharm-and-vscode.md`.

### jetbrains/ (Kotlin)

- Layers: platform integration (`ui/`, `inspection/`, `intention/`, `actions/`, `startup/`), the engine
  (`engine/`, plain services: provenance graph, manifest parsing, bindings, staleness, propagation),
  agent jobs (`agents/`), adapters (`adapters/`: runners, Git, Overleaf, rewrite) and the agent tools
  (`mcp/`). The package root is `io.acadus` under `src/main/kotlin/`.
- Services are `@Service(Service.Level.PROJECT)`, retrieved with `project.service<T>()`. Strings live in
  `messages/AcadusBundle.properties`. File reads run in `ReadAction` and document changes in
  `WriteCommandAction`. Hashing, scripts and network calls run on background threads.
- Agent jobs are the one way to call a model: a caller builds an `AgentJob` and submits it to
  `AgentService`, which picks the engine from settings, applies the timeout, validates structured
  output and writes `.acadus/agent-jobs/<id>.json`. Engines register under the extension point
  `io.acadus.agentEngine`. Never run a model process from other code.
- MCP tools (`acadus_*`) are thin `*Toolset` wrappers over plain `*Ops` classes. Tool results are
  `@Serializable` objects, since a bare `List` makes the server drop the toolset. `@McpDescription`
  text uses concatenated string constants. A new user-facing feature gets a tool.
- Tests extend `BasePlatformTestCase` (JUnit3 style: method names start with `test`, no annotations).
  Agent tests extend `AgentTestCase`. Classes named `*IntegrationTest` are excluded from `check`.
- Test data copied from acadus-exp or acadus-kb (`src/test/testData/run-format/`, `implementation/`,
  `trajectory/`) is never edited here.
- Keep `org.jetbrains.*` Gradle plugins, `com.jetbrains.python` and IntelliJ Platform APIs as they are.
  They are platform names.

### claude/ (Claude Code plugins)

- The marketplace is named `acadus`. Its plugins are `acadus`, `acadus-pane`, `acadus-kb`, `acadus-exp`
  and `overleaf`. Skills and commands are Markdown with front matter. `acadus-pane` is a hooks module
  (TypeScript, a pane for the Claude desktop app) that runs `acadus tool`; check it with
  `claude plugin validate claude/acadus-pane` and `claude plugin test claude/acadus-pane`. The MCP servers are the ones the packages ship
  (`acadus mcp`, `acadus-kb serve mcp`, `acadus-exp serve mcp`) and Overleaf's own server.

- The features that every surface lists (the first screen of both IDEs, the VS Code walkthrough, `acadus setup`
  and `/acadus:setup`) are in one file, `jetbrains/src/main/resources/setup/features.json`. After an edit run
  `python3 scripts/sync-setup-catalogue.py`, then `npm run generate -w packages/extension` in `vscode/` and
  `python3 scripts/sync-codex-plugins.py`. CI and the tests of each surface fail when one is stale.

- The Skill Registry of both editors offers copies of the skills in `claude/acadus/skills/` (all but `acadus`). After a
  change to one, run `python3 scripts/sync-registry-skills.py`. A new skill also needs an entry in `SkillRegistry.kt`,
  `SkillRegistry.ts` and the script's list, and a test fails without them.

### codex/ (Codex plugins)

- Generated. `python3 scripts/sync-codex-plugins.py` writes `codex/*/plugin.json`, `mcp.json`, `skills/`,
  `bin/`, `assets/` and `.agents/plugins/marketplace.json` from `claude/`, and `--check` fails in CI when they
  are stale. Edit the source in `claude/` (or the substitutions in the script), then rerun it. Only the
  `README.md` files in `codex/` are written by hand.
- The plugins are `acadus`, `acadus-kb`, `acadus-exp` and `overleaf`, in the Agent Plugins 1.0.0 layout. Codex
  starts a plugin's stdio server in the plugin's folder without the session's folder, so the `acadus` launcher
  runs with `ACADUS_MCP_CLIENT=codex` and requires `projectPath` on each call, and the `acadus-kb` and
  `acadus-exp` servers are registered by the user with `codex mcp add`. See
  `docs/agents/integrations/codex-plugin.md`.
- Never run `codex` itself in a test or a check. `codex plugin` and `codex mcp` commands are safe with a
  scratch `CODEX_HOME`.

### docs/ and site/

- Pages start with front matter: `title`, `order` (a number), `description` (one sentence) and an optional
  `section`. Link to pages with relative `.md` links and to code with relative paths. `site/build.py
  --check` verifies them.
- `docs/guide/` is short and plain, for people. `docs/agents/` is detailed and exact, for agents and
  contributors: every command, tool, option, file format and failure mode.
- Images go in `docs/images/<package>/`.

## Writing rules

These apply to docs, README files, changelogs, code comments, UI strings and commit messages.

- No em dashes or en dashes, and no `--` used as a dash. Use a comma, a colon, parentheses or a new
  sentence. Write ranges as "3 to 7".
- No "not X but Y", "not only X but also Y" or "X rather than Y". State the claim directly.
- No editorializing openers such as "Notably," or "Importantly,".
- No middle dot `·` as a separator.
- Avoid the "statement: elaboration" pattern in prose sentences. Colons are fine in headings, lists,
  labels and code.
- No marketing words ("powerful", "seamless", "blazing") and no claim without a source or a result.
  Say what the thing does, in plain direct sentences. Headings are in sentence case.
