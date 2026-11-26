# Acadus for VS Code

Acadus keeps a LaTeX research manuscript in step with the Python code that produced its results: it records which script produced which figure or value, marks results that went stale, re-runs producers, and carries new values into the manuscript. This repository is a TypeScript port of the Acadus plugin for PyCharm. Both IDEs read and write the same `.acadus/` folder and `acadus.conf`.

The port is at the scaffold stage. The extension activates in a folder that contains `.acadus/manifest.yaml` and offers one command, **Acadus: Show Version**. The plan is in `docs/port-plan.md`.

## Requirements

- Node 22 or newer (CI and development use Node 24) and npm.
- To run the extension: VS Code 1.101 or newer.

The minimum VS Code version is 1.101. It is the first release whose API contains `vscode.lm.registerMcpServerDefinitionProvider` and `McpHttpServerDefinition`, which the extension will use to hand its MCP server to VS Code's agents. This was checked against the `@types/vscode` declarations: 1.100.0 has neither, 1.101.0 has both. Inlay hints (`InlayHintsProvider`) are in the API since before 1.99. The extension's `engines.vscode`, the `@types/vscode` version, and a unit test all hold this value, so changing it means changing all three.

## Layout

| Folder                   | Contents                                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `packages/core`          | Engine, adapters, agents and tool logic in plain TypeScript on Node. It never imports `vscode`. Also holds the test harness. |
| `packages/extension`     | The VS Code extension (publisher `JetBrains-Research`, name `acadus`). Bundled by esbuild into one file.                     |
| `packages/webview-ui`    | Webview apps. Built by esbuild into `packages/extension/media/webview`.                                                      |
| `packages/test-fixtures` | Fixture projects that tests copy into temporary folders.                                                                     |

## Build, test, package

```bash
npm install
npm run build          # all packages: extension bundle, test bundles, webview app
npm run typecheck
npm run lint
npm run format:check
npm test               # vitest: core, extension manifest checks, webview-ui
npm run test:integration   # downloads VS Code 1.101 once, then runs the extension tests in it
npm run package        # production build and artifacts/acadus-<version>.vsix
```

`npm run check` runs typecheck, lint, format check, unit tests and build in one go.

The integration tests start a real VS Code. On Linux without a display, run them as `xvfb-run -a npm run test:integration`. To use the VS Code you already have, or another version:

```bash
ACADUS_VSCODE_PATH="/Applications/Visual Studio Code.app/Contents/MacOS/Code" npm run test:integration
ACADUS_VSCODE_VERSION=stable npm run test:integration
```

## Run the extension in VS Code

1. Open this folder in VS Code and run `npm install`.
2. Press F5 and pick a launch configuration:
   - **Run Extension (empty window)** starts an Extension Development Host. The extension stays inactive until you open a folder with `.acadus/manifest.yaml` or run an Acadus command.
   - **Run Extension (copy of the tiny project)** copies `packages/test-fixtures/fixtures/tiny-project` to `.vscode-test/dev-project` and opens it, so the extension activates at once.
3. In the host, open the Command Palette and run **Acadus: Show Version**. The `Acadus` output channel shows the activation time.

Run `npm run watch` in a terminal (or the `watch` task) to rebuild on save. Reload the host window to pick up changes.

## Continuous integration

`.github/workflows/ci.yml` runs on pull requests and on pushes to `main`, and skips changes that only touch docs. One ubuntu job runs typecheck, lint, unit tests, build and a trial package. The extension tests run in a second job, only on pushes to `main`. `manual.yml` runs the checks on Linux, macOS or Windows on request. `release.yml` packages the VSIX and attaches it to a GitHub release when a `v*` tag is pushed.

## Further reading

- `CONTRIBUTING.md`: commands, conventions, guard rails.
- `PORT_NOTES.md`: differences from the Kotlin plugin and Kotlin behaviour that looks wrong.
- `docs/agent-brief.md`: rules for everyone working on the port.

## License

Apache License 2.0, see `LICENSE`.
