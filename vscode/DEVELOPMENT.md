# Developing the VS Code extension

This is the guide for the `vscode/` package of the [Acadus monorepo](https://github.com/RebelOfDeath/acadus).
Contribution rules that apply to the whole repository are in the root `CONTRIBUTING.md`. Run every command
below from the `vscode/` folder.

## Setup

```bash
npm ci
```

Node 22 or newer (the integration tests, which use `@vscode/test-electron` 4, need Node 24.5 or newer). npm workspaces are used; pnpm is not.

## Commands

| Command                                  | What it does                                                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run build`                          | Bundles the extension, the integration test files, and the webview app                                                                                                         |
| `npm run build:prod`                     | Same, minified, without the test files                                                                                                                                         |
| `npm run watch`                          | Rebuilds the extension and the webview app on change                                                                                                                           |
| `npm run typecheck`                      | `tsc` in every package, strict mode                                                                                                                                            |
| `npm run lint`                           | ESLint (flat config, type-aware)                                                                                                                                               |
| `npm run format`                         | Prettier, writes changes                                                                                                                                                       |
| `npm run format:check`                   | Prettier, fails on differences                                                                                                                                                 |
| `npm test`                               | vitest in `core`, `extension` (manifest checks) and `webview-ui`                                                                                                               |
| `npm run test:watch`                     | vitest in watch mode                                                                                                                                                           |
| `npm run test:tools`                     | Opt-in tests that need real external tools, named `*.integration.test.ts`; they skip when a tool is missing                                                                    |
| `npm run test:forms`                     | Drives every form in a real VS Code window through the DevTools protocol and checks each control's value in the result (needs `playwright-core`, installed with the workspace) |
| `npm run test:integration`               | Builds, then runs the extension tests in a real VS Code (see "Repository layout" below for xvfb and version overrides)                                                         |
| `npm run generate -w packages/extension` | Rewrites the generated parts of the extension's `package.json` (see "The extension shell")                                                                                     |
| `npm run generate:check`                 | Fails when the generated `package.json` or `toolSpecs.ts` is out of date                                                                                                       |
| `npm run package`                        | Production build and `artifacts/acadus-<version>.vsix`; checks the file list and the size                                                                                      |
| `npm run check`                          | typecheck, lint, format check, unit tests, build                                                                                                                               |

Run one test file: `npx vitest run packages/core/test/testing/tempProject.test.ts`.

## Tests

- Many tests keep the name of the JetBrains plugin test they were ported from, so the two stay comparable.
- Tests that need a project on disk use `useTempProjects()` from `@acadus/core/testing/vitest`. It copies a fixture folder into a temporary directory (pass `{ hostileName: true }` for a path with spaces and unicode) and removes it after the test. Fixtures live in `packages/test-fixtures/fixtures`; never edit a fixture copied from acadus-exp or acadus-kb.
- Tests that need an external tool use `writeFakeCli` and `runFakeCli` from `@acadus/core/testing`. No test calls a real `claude`, `codex`, or model endpoint.
- Tests that need a real external tool are named `*.integration.test.ts` and skip when the tool is missing.
- Extension tests that need the editor go in `packages/extension/test/suite` (mocha, run inside VS Code). Pure checks of the extension's files go in `packages/extension/test/unit` (vitest).
- The PDF viewer has two more kinds of checks, both needing `latexmk` and `synctex`: the `pdf` suite (`test/suites/pdf.ts`) (the viewer inside the real extension, on the iris example), and `packages/extension/test/pdf`, which runs the viewer alone in a small test extension (`node packages/extension/test/pdf/runPdfTests.mjs`) and takes the screenshots in the light, dark and high contrast themes (`node packages/extension/test/pdf/screenshots.mjs --out ../docs/images/vscode/pdf`; `--scenario memory` measures memory on a long document).

## Guard rails

These fail the build when broken.

- `packages/core` never imports `vscode`. ESLint (`no-restricted-imports`) and `packages/core/test/guards/noVscodeImport.test.ts` both check it. Reach the editor through the interfaces in `packages/core/src/contracts/`.
- Only `packages/core/src/agents/claudecli/` builds a `claude` command line (`packages/core/test/guards/claudeCliGuard.test.ts`, the counterpart of the plugin's `ClaudeCliGuardTest`). Everything else submits an agent job.
- The extension's activation events are exactly `workspaceContains:.acadus/manifest.yaml`; its commands activate it through their contribution (`packages/extension/test/unit/packageJson.test.ts`).
- No synchronous file system or process calls in `packages/extension/src` (ESLint and `packages/extension/test/unit/guards.test.ts`).
- Nothing outside `packages/extension/src/import/` mentions `.idea`, and nothing writes the runner setting except the Use the Built-in Runner command (`guards.test.ts`).
- `packages/extension/package.json` is current: `contributes` and the untrusted workspace capability are generated, and `packageJson.test.ts` fails when the file differs from the generator's output.
- `activate()` takes under 50 ms on the tiny fixture (the `active` integration suite).
- `npm run package` fails when the VSIX contains a file that is not on its allow list, or grows past 9 MB, or when a license notice of the diagram engine is missing.

## The extension shell

`packages/extension/src` is built so that each workstream plugs in at one named place. Handlers, features and integration suites are collected from files of their own, so adding one edits no shared list and two workstreams do not conflict there.

| You add                                               | Where                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The `ServiceRegistration` of a core area              | One entry in `src/shell/registrations.ts` (`CORE_REGISTRATIONS`). Every folder with Acadus gets it; factories run on first `get`.                                                                                                                                                                                                                                     |
| A handler for a command                               | A table `{ [commandId]: (shell, ...args) => unknown }` in your folder, and one `lazyHandlers([...ids], async () => (await import(...)).table)` in the `handlers` of your area file `src/areas/<area>.ts` (see below). `package.json` already declares every command of `tools/parity/actions.md`; a command without a handler tells the user it is not available yet. |
| A feature (providers, code lenses, webview panels)    | One activator in the `features` of your area file `src/areas/<area>.ts`, called after the shell is up with the `AcadusShell` (`shell.workspaces`, `shell.platform`, `shell.notifications`, `shell.contextKeys`, `shell.commands`).                                                                                                                                    |
| A sidebar view                                        | `shell.claimView('acadus.<view>')` and your own provider. Unclaimed views get a placeholder.                                                                                                                                                                                                                                                                          |
| A step that starts work when a folder gets a manifest | One entry in `STARTUP_TASKS` (`src/shell/startup.ts`), which is a list because the steps run in order. Never start work in a service constructor.                                                                                                                                                                                                                     |
| Menus, `when` clauses, keybindings, settings, editors | A fragment `packages/extension/contributions/<area>.json` (see its README), then `npm run generate -w packages/extension`.                                                                                                                                                                                                                                            |
| A context key                                         | `shell.contextKeys.set(key, value)`. Keys used in `when` clauses are listed in `packageJson.test.ts`; add yours there.                                                                                                                                                                                                                                                |

### Areas and integration suites

An area is one file `src/areas/<area>.ts` that exports `area` (the `Area` interface of `src/shell/areas.ts`): the feature activators and the command handler sources of one part of the extension.

```ts
export const area: Area = {
  features: [activateEditor],
  handlers: [
    lazyHandlers<AcadusShell>(
      ['acadus.bindFigure', 'acadus.toggleBold'],
      async () => (await import('../editor/handlers')).editorHandlers,
    ),
  ],
};
```

The esbuild bundle and vitest build the virtual module `virtual:acadus-areas` from every file of `src/areas/` (`scripts/areas-module.mjs`), in file name order, and `FEATURE_ACTIVATORS` and `HANDLER_SOURCES` are derived from it. A new file is picked up by the next build or test run. Tests fail when two areas claim one command or an area names a command that `package.json` does not declare.

An integration suite is one file `packages/extension/test/suites/<name>.ts` that exports `suite = defineSuite({ name, testFile, open, userSettings?, env?, harness? })` (see `test/support/definition.ts`). `open()` builds the folder or workspace the window opens (`test/support/projects.ts` has `irisProject()`, `withPdf()` and the fixture paths) and returns `undefined` to skip the suite when a tool is missing. `testFile` names the mocha file in `test/suite/` without extension (`editor.test`). `runTest.ts` runs every compiled file of `test/suites/` in name order, unless its name starts with `_`. Two suites with one name fail the run. `ACADUS_SUITES=name,name` selects some.

### Forms and the review editor (E5)

The review editor and the forms are reached through functions, never through UI code of your own. Import them from `../forms` and `../review`.

| You want                                                                                        | You call                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A review of files with per-change accept (Overleaf, `.bib`, template migration, implementation) | `workspace.platform.prompts.review(request)`. It opens the review editor and resolves with the `ReviewResult`, or `undefined` on discard. Nothing is written by it.                      |
| The same diff for reading, without accept controls                                              | `reviewOf(shell).review(request, { readOnly: true })` (`src/review`). Always resolves `undefined`.                                                                                       |
| A target for a run (Regenerate Element, experiments)                                            | `pickTarget({ producerId, list, initial, check })` and `preselectTarget`, `shouldAskForTarget` (`src/forms`). A quick pick with a Check target button; `undefined` means cancel the run. |
| Record Result or Feedback                                                                       | `formsOf(shell).recordResult(data)` and `formsOf(shell).feedback(data)`. Both resolve with the values or `undefined`.                                                                    |
| Promote to manuscript                                                                           | `askPromote(prompts, { label, withStat, hasTexFile })` resolves `{ stat, format }` or `undefined`.                                                                                       |
| The question before an experiment starts (IDX-08)                                               | `confirmExperimentStart(prompts, { experimentId, plan, warnings, everyRunFinished })` resolves `{ start, rerun }`; `rerun` means pass `--rerun`.                                         |
| Search the Zotero library as you type                                                           | `searchZotero({ search })` resolves the picked items. The command `acadus.searchZoteroLibrary` uses it.                                                                                  |
| Any other form (Initialize, Explain Freshness, skills)                                          | `formsOf(shell)` returns the `FormsService`. The command handlers in `src/forms/handlers.ts` show how each is fed from the services.                                                     |

A new form is a component in `packages/webview-ui/src/forms/`, an entry in `FormInit` and `FormsProtocol`, and a method of `FormsService`. Webviews use the kit (`src/kit/`) and the shared protocol; the review editor and the forms are built that way.

The folder scan is the only awaited work in `activate()`; everything else is created on demand. Folders without `.acadus/manifest.yaml` get no watcher beyond two that notice the manifest appearing. The seams the services see (`prompts`, `settings`, `state`, `secrets`, `documents`, `resources`, `env`, `mcp`) are implemented in `src/platform/` over small ports, so their logic runs under vitest; the glue to `vscode` is a thin file next to each.

## Repository layout and running the extension

| Folder                   | Contents                                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `packages/core`          | Engine, adapters, agents and tool logic in plain TypeScript on Node. It never imports `vscode`. Also holds the test harness. |
| `packages/extension`     | The VS Code extension (publisher `acadus`, name `acadus`). Bundled by esbuild into one file.                                 |
| `packages/webview-ui`    | Webview apps. Built by esbuild into `packages/extension/media/webview`.                                                      |
| `packages/test-fixtures` | Fixture projects that tests copy into temporary folders.                                                                     |
| `tools/parity`           | Reference tables that tests and code generation read (MCP tool catalog, settings and command tables).                        |
| `scripts`                | Build, packaging and screenshot scripts, and the cross-IDE check (`scripts/crosside`).                                       |

Node 22 or newer (CI and development use Node 24) and npm are needed to build. The extension itself needs VS Code 1.101 or newer. That is the first release whose API contains `vscode.lm.registerMcpServerDefinitionProvider` and `McpHttpServerDefinition`, which the extension uses to hand its MCP server to VS Code's agents (1.100.0 has neither, 1.101.0 has both, checked against `@types/vscode`). The extension's `engines.vscode`, the `@types/vscode` version, and a unit test all hold this value, so changing it means changing all three.

The integration tests start a real VS Code. `npm run test:integration` on a Mac or Windows machine opens real windows that take the focus, so use the Docker route below for everyday runs.

### Integration tests in Docker

`npm run test:integration:docker` runs the same tests in a Linux container with Xvfb: no window opens on your machine, and no CI minutes are used. It needs Docker only.

```bash
npm run test:integration:docker                                   # build, then all suites
ACADUS_SUITES=active,compile npm run test:integration:docker      # only some suites
npm run test:integration:docker -- bash                           # a shell in the container
npm run test:integration:docker -- node packages/extension/test/screenshots/run.mjs --theme dark
```

Every command after `--` runs in the container on the virtual display with `VSCODE_BIN` set to the VS Code the tests downloaded. Checked there: `screenshots/capture.mjs` (about 1 minute per theme), `screenshots/run.mjs` (about 40 s per theme), `scripts/screenshot-views.mjs` in both modes, `screenshots/study/study.mjs` and `screenshots/forms-e2e.mjs` (20 s). When `capture.mjs` times out it prints the scenario's last steps. Every one of them opens a window, so do not run them on a host where someone is working. `pdf/runPdfTests.mjs` and `pdf/screenshots.mjs` were not tried. Their images land in the usual folders of the repository, because the repository is mounted. Run the command once without arguments first, so the VS Code download exists.

- The image (`docker/integration.Dockerfile`, Node 24 on Debian) holds Xvfb, the libraries of Electron, git, Python 3 (the `exp` suite) and latexmk with TeX Live (the `pdf` and `compile` suites), so no suite is skipped. It is built for the architecture of your machine (linux/arm64 on Apple silicon); set `ACADUS_DOCKER_PLATFORM=linux/amd64` to emulate x86.
- `node_modules` and the downloaded VS Code live in the Docker volumes `acadus-vscode-node-modules` and `acadus-vscode-test-cache`, so the macOS binaries in your own `node_modules` are not touched. `node_modules` are installed again when `package-lock.json` differs from the one they were installed from. Checkouts with different lock files can each name a volume with `ACADUS_DOCKER_MODULES_VOLUME`. `docker volume rm` them to start clean.
- First run: about 3 minutes (image build, `npm ci`, VS Code download). Later runs: about 2 minutes for all 17 suites.

To run them directly (on Linux without a display: `xvfb-run -a npm run test:integration`), with the VS Code you already have, or another version:

```bash
ACADUS_VSCODE_PATH="/Applications/Visual Studio Code.app/Contents/MacOS/Code" npm run test:integration
ACADUS_VSCODE_VERSION=stable npm run test:integration
ACADUS_SUITES=active,compile npm run test:integration   # only some suites
```

To run the extension while developing, open the folder in VS Code, run `npm install`, press F5 and pick a launch configuration: **Run Extension (empty window)** stays inactive until you open a folder with `.acadus/manifest.yaml` or run an Acadus command, and **Run Extension (copy of the tiny project)** copies `packages/test-fixtures/fixtures/tiny-project` to `.vscode-test/dev-project` and opens it. Run `npm run watch` to rebuild on save, and reload the host window to pick up changes. **Acadus: Show Log** opens the `Acadus` output channel, which shows the activation time and the startup steps.

## Continuous integration

`.github/workflows/vscode.yml` at the repository root runs on pull requests and on pushes to `main` that touch `vscode/`, `spec/` or the workflow file. One ubuntu job installs the workspace and runs lint, typecheck, build, the unit tests, the opt-in tool tests and the generated-file check. The extension tests in a real VS Code do not run in CI. Run them before a release: `xvfb-run -a npm run test:integration` on Linux, `npm run test:integration` on macOS and Windows.

`.github/workflows/release.yml` runs when a tag `v<version>` is pushed, for every Acadus package. It checks that the tag matches the version of every package (`scripts/check-versions.py`), builds the VSIX with the lint, typecheck, unit and extension tests, attaches it to a GitHub release, and publishes it to the VS Code Marketplace through trusted publishing when the repository variable `VSCODE_TRUSTED_PUBLISHING` is `true` and to Open VSX when the repository variable `OPENVSX_PUBLISHING` is `true`.

## Documentation

The user documentation is the guide at <https://acadus.io/docs/>, whose sources are in the root `docs/` folder, and the agent reference at <https://acadus.io/docs/agents/>. The in-editor help links (`packages/extension/src/help/docs.ts`) open the guide pages, and a unit test checks that every topic names a page of the guide. When a command title, setting key or view changes, update the guide in the same pull request.

This package keeps three plain files next to the code. `CONTRACTS.md` explains the seams of `packages/core`. `KNOWN_ISSUES.md` lists open problems and follow-up work. `tools/parity/` holds the tables that tests read.

## Never reach a real model

No test may call a real model. Every vitest config and every launcher of VS Code sets `ACADUS_FORBID_REAL_ENGINES=1`, and the agent service then refuses every real engine. A guard test (`packages/core/test/guards/forbidRealEngines.test.ts`) fails when a new config or launcher omits the variable.

## Bundling and the VSIX

The extension is bundled to `packages/extension/dist/extension.js` with `vscode` external. All other code is inlined, so the extension has no runtime `dependencies` and the VSIX holds no `node_modules`. `packages/extension/.vscodeignore` is an allow list. vsce applies `!` lines after the ignore lines, so new asset types under `media/` must be added to that list by extension. The build copies `packages/core/resources/` to `dist/resources`, which the extension sets as the root of the `Resources` seam.

## Commits

Small logical steps, imperative mood, no co-author trailers.

## Prose

No em dashes or en dashes, no "not X but Y" or "X rather than Y", no promotional words.

## Regenerating the tool catalog

`tools/parity/mcp-tools.json` is the catalog of `acadus_*` tools. It was extracted from the Kotlin toolsets with `node tools/parity/extract-mcp-tools.mjs ../jetbrains`. After a change to the catalog, run `node packages/core/scripts/generate-tool-specs.mjs` and format the result with `npx prettier --write packages/core/src/ops/toolSpecs.ts`. A unit test fails when `toolSpecs.ts` is out of date.
