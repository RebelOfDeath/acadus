# Contributing

Read `docs/agent-brief.md` and `docs/port-plan.md` first. They hold the rules of the port.

## Setup

```bash
npm install
```

Node 22 or newer. npm workspaces are used; pnpm is not.

## Commands

| Command                    | What it does                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `npm run build`            | Bundles the extension, the integration test files, and the webview app                                      |
| `npm run build:prod`       | Same, minified, without the test files                                                                      |
| `npm run watch`            | Rebuilds the extension and the webview app on change                                                        |
| `npm run typecheck`        | `tsc` in every package, strict mode                                                                         |
| `npm run lint`             | ESLint (flat config, type-aware)                                                                            |
| `npm run format`           | Prettier, writes changes                                                                                    |
| `npm run format:check`     | Prettier, fails on differences                                                                              |
| `npm test`                 | vitest in `core`, `extension` (manifest checks) and `webview-ui`                                            |
| `npm run test:watch`       | vitest in watch mode                                                                                        |
| `npm run test:tools`       | Opt-in tests that need real external tools, named `*.integration.test.ts`; they skip when a tool is missing |
| `npm run test:integration` | Builds, then runs the extension tests in a real VS Code (see `README.md` for xvfb and version overrides)    |
| `npm run package`          | Production build and `artifacts/acadus-<version>.vsix`; checks the file list and the size                   |
| `npm run check`            | typecheck, lint, format check, unit tests, build                                                            |

Run one test file: `npx vitest run packages/core/test/testing/tempProject.test.ts`.

## Tests

- Port the Kotlin test first, then the code. Keep test names recognisable.
- Tests that need a project on disk use `useTempProjects()` from `@acadus/core/testing/vitest`. It copies a fixture folder into a temporary directory (pass `{ hostileName: true }` for a path with spaces and unicode) and removes it after the test. Fixtures live in `packages/test-fixtures/fixtures`; never edit a fixture copied from acadus-exp or acadus-kb.
- Tests that need an external tool use `writeFakeCli` and `runFakeCli` from `@acadus/core/testing`. No test calls a real `claude`, `codex`, or model endpoint.
- Tests that need a real external tool are named `*.integration.test.ts` and skip when the tool is missing.
- Extension tests that need the editor go in `packages/extension/test/suite` (mocha, run inside VS Code). Pure checks of the extension's files go in `packages/extension/test/unit` (vitest).

## Guard rails

These fail the build when broken.

- `packages/core` never imports `vscode`. ESLint (`no-restricted-imports`) and `packages/core/test/guards/noVscodeImport.test.ts` both check it. Reach the editor through the interfaces in `packages/core/src/contracts/`.
- Only `packages/core/src/agents/claudecli/` builds a `claude` command line (`packages/core/test/guards/claudeCliGuard.test.ts`, the counterpart of the plugin's `ClaudeCliGuardTest`). Everything else submits an agent job.
- The extension's activation events are exactly `workspaceContains:.acadus/manifest.yaml`; its commands activate it through their contribution (`packages/extension/test/unit/manifest.test.ts`).
- No synchronous file system or process calls in `packages/extension/src` (ESLint).
- `npm run package` fails when the VSIX contains a file that is not on its allow list, or grows past 2 MB.

## Bundling and the VSIX

The extension is bundled to `packages/extension/dist/extension.js` with `vscode` external. All other code is inlined, so the extension has no runtime `dependencies` and the VSIX holds no `node_modules`. `packages/extension/.vscodeignore` is an allow list. vsce applies `!` lines after the ignore lines, so new asset types under `media/` must be added to that list by extension.

## Commits

Small logical steps, imperative mood, no co-author trailers.

## Prose

No em dashes or en dashes, no "not X but Y" or "X rather than Y", no promotional words. See the brief.

## Differences from the Kotlin plugin

Add an entry to `PORT_NOTES.md` for every deliberate difference and for every place where the Kotlin behaviour looks wrong.
