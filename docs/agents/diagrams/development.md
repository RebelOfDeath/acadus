---
title: Diagram editor development
order: 297
description: How to build and test the diagram editor and how to update the engine copied from TikZ Editor.
section: Diagram editor
---

## Build

From `vscode/`, `npm run build` builds the packages. `packages/webview-ui/esbuild.tikz.mjs` writes the page and the engine to `packages/extension/media/webview/tikz`, with the license of the copied code. `npm run package` fails when the VSIX grows past 9 MB or lacks a license notice of the engine.

The JetBrains build takes the page from the VS Code package through the Gradle task `tikzPage`. `-Pacadus.tikzPage=auto|require|prebuilt|skip` chooses how, and publishing requires the page. Building it needs Node.js 22 or later. A plugin built without the page says so when the editor is opened.

## Tests

| Tests | Run |
|---|---|
| Engine | `npx vitest run --project tikz-engine` |
| Page logic and panels | `npx vitest run --project webview-ui` |
| Services and agent tools | `npx vitest run --project core` |
| VS Code host | `npx vitest run --project extension` |
| Tests that compile with a real TeX, and the built page under its Content Security Policy | `npm run test:tools` |
| The page in headless Chromium | `node test/tikz/e2e.mjs` in `packages/webview-ui`, after a build |
| Screenshots from the same harness | `node test/tikz/shots.mjs <folder>` |
| A real VS Code window, in Docker | `npm run test:integration:docker` |
| JetBrains | `./gradlew test` in `jetbrains/`, packages `io.acadus.engine.tikz` and `io.acadus.ui.tikz` |

The commands run from `vscode/` unless the table names another folder. Tests that need TeX skip when it is missing. No test uses the network or a model. The window test opens a window, so run it only in the container.

## Update the engine

`vscode/packages/tikz-engine/vendor` holds copies of `packages/core`, `packages/lezer-tex` and `packages/lezer-tikz` of [TikZ Editor](https://github.com/DominikPeters/tikz-editor) (MIT). `vendor/UPSTREAM.md` records the version, the commit and the local changes. Keep Acadus code in `tikz-engine/src`, and list any unavoidable change to `vendor` in `UPSTREAM.md`.

1. Clone TikZ Editor and run `npm ci --ignore-scripts && npm run build` there.
2. Copy the `src` folders and `package.json` files of the three packages into `vendor`.
3. Apply the local changes listed in `UPSTREAM.md` again.
4. Update the version, commit and date in `UPSTREAM.md`, and `NOTICE` when the licenses of the parts changed.
5. From `vscode/`, run `npm run types -w packages/tikz-engine`, `npm run typecheck` and `npx vitest run --project tikz-engine`.

Everything outside the package imports from `@acadus/tikz-engine`, so an update touches this package only.
