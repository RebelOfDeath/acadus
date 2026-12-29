---
title: Slide editor development
order: 301
description: How to build and test the slide editor and how to change its engine, its templates and its tools.
section: Slide editor
---

## Build

From `vscode/`, `npm run build` builds the packages. `packages/webview-ui/esbuild.slides.mjs` writes the page to `packages/extension/media/webview/slides`, and `node esbuild.slides.mjs` in that package builds the page alone. The JetBrains build takes the page from there through the Gradle task `slidesPage`. `-Pacadus.tikzPage=auto|require|prebuilt|skip` chooses how for this page and the one of the diagram editor. The task `slidesPageJar` packs it into the plugin as `lib/acadus-slides-page.jar`, and a plugin built without the page says so when the editor is opened.

## Tests

| Tests | Run |
|---|---|
| Engine: parsing, operations, PowerPoint | `npx vitest run --project slides` |
| Page logic | `npx vitest run --project webview-ui` |
| Services and agent tools | `npx vitest run --project core` |
| VS Code host | `npx vitest run --project extension` |
| Tests that compile with a real TeX | `npm run test:tools` |
| The page in headless Chromium with a real TeX, on a deck of 100 slides | `node test/slides/perf.mjs` in `packages/webview-ui`, after a build |
| The editor in a real PyCharm in a Linux container, with screenshots | `jetbrains/scripts/ui-screenshots.sh slides` from the repository |
| JetBrains | `./gradlew test` in `jetbrains/`, packages `io.acadus.engine.slides` and `io.acadus.ui.slides` |

The commands run from `vscode/` unless the table names another folder. Tests that need TeX or poppler skip when the program is missing. No test uses the network or a model.

## Rules for the engine

- `packages/slides` is plain TypeScript without Node or browser APIs, since the page, the extension and the CLI all run it.
- `parseDeck` never throws. Code it does not know becomes a `raw` element.
- An operation changes the smallest part of the source and keeps comments, indentation and line breaks elsewhere. It throws `SlideEditRefused` with a sentence for the person when it cannot do that.
- A mark must not move anything on the page.
- An operation for agents also needs its arguments in `vscode/tools/parity/mcp-tools-vscode.json`. Run `npm run generate` in `vscode/` after a change there.

## Templates

The built-in templates are in `vscode/packages/core/resources/slide-templates`, and `python3 scripts/sync-slide-templates.py` copies them to the JetBrains plugin. Each has a `main.tex` with the theme part between `% acadus:theme begin` and `% acadus:theme end`, a `template.json` and a `preview.png` 480 pixels wide. An integration test compiles each template whose packages are installed.
