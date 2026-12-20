# Spike: PDF viewer with SyncTeX in a VS Code webview (D2)

## Recommendation

Build the viewer on pdf.js (`pdfjs-dist` 6.5.438) in a webview, as the spike in `spikes/pdf-viewer/` does. Every goal of the spike was met on VS Code 1.146 on macOS (Apple silicon, 120 Hz display, device pixel ratio 2), and D2 (own viewer, not LaTeX Workshop) is feasible. Take these decisions from the measurements:

1. **Hidden state**: use `retainContextWhenHidden: false` and restore from `getState`/`setState` (the viewer already saves page, fraction of page and zoom, 120 ms after the last scroll or zoom). Restoring costs 193 ms when the tab is shown again and releases the renderer's memory while hidden (398 MB down to 158 to 174 MB). Keep the retain mode as a setting only if users ask for instant switching: it shows in 19 ms but keeps the full 396 MB while hidden, and 239 MB if the viewer drops rendered pages after 30 s hidden (25 ms to show again).
2. **Page cache budget**: 96 MB of canvases per viewer (48 MB also scrolled without blank frames in the tests; 192 MB raised the webview peak from 462 MB to 662 MB with no visible gain). The plugin's constant is 128 MB (see PORT_NOTES entry 1 below).
3. **What to ship**: `viewer.js` (458 KB, 139 KB gzipped), `pdf.worker.min.mjs` (1.27 MB, 378 KB gzipped) and the three wasm files (421 KB). Leave out `cmaps/` (1.17 MB) and `standard_fonts/` (0.80 MB) for the first release: LaTeX output embeds its fonts, and the spike opened and rendered both test documents with those two folders deleted and no errors. Put them in a second download or a later release if non-embedded or CJK fonts matter. The packaged VSIX of the spike, with everything, is 2.27 MB; without the two folders it would be about 0.7 MB.
4. **Inverse SyncTeX**: Cmd/Ctrl+click, not the plugin's double-click (double-click selects a word in a viewer with a text layer). Record it in `PORT_NOTES.md` as a deliberate difference.
5. **Custom editor priority**: the spike registers `priority: default` for `*.pdf`. The product should use `option`, so a user's other PDF viewer keeps working, and open the Acadus viewer explicitly for the manuscript PDF.
6. **Not yet built**: search in the PDF, outline, text selection copy tested only by eye, a stale banner like the plugin's, and the LaTeX Workshop step-aside setting. None of these changed the architecture; they are E3 work.

The numbers behind these are below. Most measurements come from a synthetic scroll driven by `requestAnimationFrame` and from the Chrome DevTools protocol, not from a person scrolling, and all runs are on one machine.

## What was built and verified

`spikes/pdf-viewer/` is a VS Code extension (TypeScript, esbuild). Last commit before this document: `0e9b85b`. Typecheck, `npm test` (26 vitest tests: SyncTeX output parsing, path resolution, root detection, cache) and `npm run build` pass.

| Goal | What the spike does | How it was checked |
|---|---|---|
| Custom editor for `.pdf` | `CustomReadonlyEditorProvider` (`acadusSpike.pdfViewer`) | opened in every run with `--open` or a scenario |
| Preview beside the `.tex` editor | `createWebviewPanel` in `ViewColumn.Beside`, root document from a `% !TEX root` comment, `\documentclass`, or an `\input` scan; `WebviewPanelSerializer` for restart | screenshots below |
| Lazy, virtualised pages | One placeholder per page with its size, a binary search for visible slots, a render window of one viewport above and below, two concurrent renders ordered by distance from the centre, canvas byte budget with eviction of the farthest pages | 608-page, 19 MB book scrolled at 2400 and 9000 px/s |
| Zoom | Fit width, fit page, 25 to 400 percent (presets and a custom value), Ctrl or Cmd with the wheel, Cmd or Ctrl with plus, minus and 0, anchor kept at the viewport centre | zoom scenario at 400, 25 and fit page |
| Navigation | Page box with Enter and Escape, previous and next, Home and End | by hand and in code review |
| HiDPI | Canvas sized at `devicePixelRatio`, reduced only when a page would exceed 16.7 M pixels | runs at ratio 2 |
| Chrome in theme colours | Toolbar, select, inputs, status and toast use `--vscode-*` variables (25 distinct variables in `viewer.css`) | light, dark and high contrast screenshots |
| Strict CSP | `default-src 'none'`; `script-src 'nonce-...' 'wasm-unsafe-eval'` (pdf.js decodes JBIG2, JPEG 2000 and ICC profiles with wasm); `worker-src blob:`; `style-src` with the nonce and the resource origin; no inline style attributes; a `securitypolicyviolation` listener reports any block | no violations or errors in any run |
| Worker under the CSP | The webview origin differs from the resource origin, so `new Worker(url)` is cross-origin. The viewer fetches the worker script (in parallel with the PDF) and starts it from a blob URL | every run |
| Reload on change without flicker | A file watcher on the PDF, 150 ms debounce, a stability wait (size and mtime unchanged and `%%EOF` in the last kilobyte; skipped when the file is more than 2 s old), then a `reload` message. The new document replaces the old one slot by slot; old canvases stay visible until each page is repainted; scroll anchor and zoom are kept | three recompiles of a 112-page document at page 50, zoom 150 percent: 0 blank frames, scroll position and zoom unchanged, 19 to 28 ms until repainted |
| Inverse SyncTeX | Cmd (macOS) or Ctrl (others) held, click: page and point in PDF points go to `synctex edit -o page:x:y:file`; the result is resolved against the compile directory, matched to an already open document by real path (macOS `/tmp` is `/private/tmp`), opened, centred, and its line flashes for 1 s | iris paper, click on the title: `synctex edit` took 7 to 8 ms, 240 to 284 ms from click to editor |
| Forward SyncTeX | `synctex view -i line:col:file -o pdf`; scroll so the line sits a third from the top, and a band of the box's height and width fades after 2 s; results cached by (file, line, column, PDF mtime) | iris paper line 99: `synctex view` 5 to 17 ms; screenshots show the band on the right line |
| Follow the cursor | Setting `acadusSpike.followCursor`: caret moves and scrolling schedule a sync after 200 ms of rest, skip a line just synced, and ignore the caret move that an inverse jump causes (700 ms window) | follow scenario: five lines on two pages, one repeated line (0 ms, cached), setting turned off stops it |
| Hide and show | Both modes, with memory samples every 500 ms from `ps` | table below |
| Compile | `latexmk -pdf -synctex=1`, failure log shown in the viewer in place of the pages | wired to the toolbar; failure display checked in code, not in a run |

The plugin's behaviour was read from `ui/latex/*`, `engine/latex/SyncTeXService.kt`, `LaTeXPdfSyncService.kt` and the unreleased notes in `CHANGELOG.md`. The `synctex` calls, output parsing, and the LRU cache of forward results are ported from `SyncTeXService.kt`. Where the spike differs from the plugin:

| Plugin | Spike | Note |
|---|---|---|
| Double-click for inverse sync | Cmd or Ctrl and click | Deliberate, see recommendation 4 |
| Fixed zoom steps of 10 percent, a Fit button | Presets, fit width and fit page, wheel and keyboard zoom | Superset |
| One-second line highlight after inverse sync, fading band after forward sync | Same | |
| Forward sync always uses the caret line, even for scrolling | Same (the plugin's `docs/manuscript.md` says scrolling follows the middle line; the code does not) | Ported as the code behaves; worth a `PORT_NOTES.md` entry |
| Page cache 128 MB per panel, at most 12 pages, hidden trim after 30 s | 96 MB, no page limit, hidden trim after 30 s when retained | |
| Rendering supersampled 2.5 times | Native device pixels | pdf.js text is crisp at ratio 2; not compared at other ratios |

## PORT_NOTES candidates

1. The CHANGELOG (unreleased) says the PDF page cache is capped at 192 MB; `PdfPreviewPanel.kt` line 107 has `RENDER_CACHE_BYTES = 128L * 1024 * 1024`. One of the two is stale.
2. Inverse sync gesture: double-click in the plugin, Cmd or Ctrl and click in VS Code.
3. `docs/manuscript.md` and `AcadusLaTeXEditorWithPreview.scheduleSync` disagree on what scrolling syncs (see the table).

## Measurements

Machine: macOS, VS Code 1.146.0, display at 120 Hz, device pixel ratio 2, Node 24 for the harness. Documents: the iris paper (3 pages, 224 KB, with figures), `fixtures/long` compiled to 112 pages (467 KB), and a 608-page, 19 MB book (`/tmp/f4spike/big/book.pdf`, made by the previous agent; its source is not in the repository). The iris and long documents have SyncTeX data; the SyncTeX runs used the iris paper. `scripts/make-long-pdf.sh` rebuilds the long one.

### Open time

Three cold launches each, from the open command to the first painted page (`scripts/open-matrix.sh`), in milliseconds:

| Document | Pages | Open (3 runs) | Webview script start after HTML set | PDF fetch | Document ready | First render |
|---|---|---|---|---|---|---|
| iris paper | 3 | 306, 337, 336 | 143 to 174 | 8 to 9 | 32 to 33 | 103 to 105 |
| long | 112 | 241, 248, 250 | 142 to 153 | 8 to 9 | 33 to 34 | 34 to 37 |
| book | 608 | 255, 266, 274 | 145 to 164 | 37 to 38 | 8 to 9 | 46 to 47 |

About half of the open time is the webview booting before its script runs. The iris first render is slower because page 1 holds a raster figure.

Two traps found on the way, both fixed in the spike:

- Scanning every page's size in parallel on the 608-page book took 30 s and delayed the first page by as long. Page sizes are now scanned sequentially in the background for documents up to 200 pages; larger documents learn sizes as pages render.
- pdf.js's worker fetches wasm and font data from `vscode-resource` URLs without going through the webview's service worker, and a wasm request took 30 s and returned an error body. `useWorkerFetch: false` makes the main thread fetch them.

### Scroll frame rate

Synthetic scroll by `requestAnimationFrame`, text layer on, dpr 2. The frame rate is capped at the display's 120 Hz.

| Run | Zoom | Speed (px/s) | fps | Frame p95 (ms) | Worst frame (ms) | Frames over 33 ms | Blank frames | Pages rendered | Render p50 / p95 (ms) |
|---|---|---|---|---|---|---|---|---|---|
| 112 pages | fit width | 2400 | 120.1 | 8.9 | 9.4 | 0 | 0 | 26 | 9.9 / 14.0 |
| 112 pages | 200 percent | 2400 | 119.7 | 8.9 | 25.0 | 0 | 0 | 17 | 11.1 / 19.1 |
| 112 pages | fit width | 9000 | 120.1 | 9.1 | 9.5 | 0 | 0 | 98 | 9.5 / 10.8 |
| 112 pages | 400 percent | 2400 | 120.1 | 9.0 | 16.3 | 0 | 0 | 4 | 9.6 / 10.3 |
| 112 pages | 25 percent | 2400 | 120.1 | 9.0 | 9.4 | 0 | 0 | 67 | 9.2 / 11.2 |
| 112 pages | fit page | 2400 | 120.1 | 9.0 | 16.8 | 0 | 0 | 27 | 9.2 / 10.8 |
| 608 pages | fit width | 2400 | 120.1 | 9.1 | 9.4 | 0 | 0 | 23 | 11.2 / 23.1 |
| 608 pages | fit width | 9000 | 119.7 | 9.2 | 37.7 | 1 | 0 | 85 | 10.8 / 18.7 |

With the text layer off (`long-notext`), render p95 falls to 10 ms and peak memory from 679 MB to 634 MB, so the text layer raises render p95 from 10.6 to 14.0 ms at fit width and from 10.3 to 19.1 ms at 200 percent, and the peak by 45 MB. Blank frames count frames in which a visible page had no canvas; none occurred, so pages rendered ahead of the scroll.

### Webview memory

The webview is the renderer process whose resident size grew most (`scripts/summarize-samples.mjs`, from `ps` every 500 ms). Values in MB.

| Scenario | Webview resident size |
|---|---|
| 112 pages just opened | 257 |
| 112 pages after a fit-width scroll | 595 |
| 112 pages peak (zoom 200, fast scroll) | 679 |
| 608-page book peak, 96 MB budget (earlier runs with a 192 MB budget peaked at 1074 and 1098) | 824 |
| Canvas bytes alive at the end of a run (budget 192 / 96 / 48 MB) | 174 / 87 / 44 to 65 |
| Peak with budget 192 / 96 / 48 MB | 662 / 462 / 431 |

Most of the peak is not canvas memory: the 96 MB budget run peaks at 462 MB. The rest is pdf.js's parsed document, fonts, the worker, and the renderer's own baseline. The book result (824 MB) is the number to watch for large documents.

### Hide and show (112 pages, page 50, hidden for 45 s)

| Mode | Before hide | While hidden | Show again | Resident 3 s after show |
|---|---|---|---|---|
| `retainContextWhenHidden: true` | 396 | 391 to 396 | 19 ms | 392 |
| retain with a 30 s page trim | 397 | 239 after the trim | 25 ms | 310 |
| `false`, `getState`/`setState` | 398 | 158 to 174 | 193 ms (page and zoom restored, pages re-rendered) | 315 |

In the last row the renderer process is still there while the tab is hidden (158 to 174 MB); why it keeps that much was not investigated.

### Bundle size

`npm run build` output (bytes), and gzip of the two code files:

| File | Size | Gzipped | Needed |
|---|---|---|---|
| `extension.js` (host, unminified) | 41,414 | | yes |
| `webview/viewer.js` (our code plus `pdf.min.mjs`, minified) | 458,256 | 138,850 | yes |
| `webview/pdf.worker.min.mjs` | 1,271,915 | 378,396 | yes |
| `webview/wasm/` (jbig2, openjpeg, qcms) | 421,077 | 147,741 zipped | yes, for JBIG2, JPEG 2000 and ICC images |
| `webview/cmaps/` (packed) | 1,167,747 | 1,013,355 zipped | only for CJK and non-embedded CID fonts |
| `webview/standard_fonts/` | 798,046 | 548,928 zipped | only for non-embedded base-14 fonts |
| Everything in `dist/` | 4,249,436 | VSIX 2,272,048 | |

Ways to keep it small, in order of effect:

- Drop `cmaps/` and `standard_fonts/` (together 1.97 MB, 1.56 MB zipped). Checked: both test documents render with no error without them.
- Use the minified pdf.js build (`pdfjs-dist/build/pdf.min.mjs`, aliased in `esbuild.mjs`). The bundle is 458 KB; bundling the unminified build and minifying it with esbuild gives a larger file.
- Ship wasm files only if image decoders are needed; `wasm/` is 0.42 MB and is fetched on demand, so it costs size, not load time.
- Keep the worker as a separate file (it is 1.27 MB and is loaded in parallel with the PDF). Do not inline it.
- Load `pdfjs-dist` only inside the webview bundle; the extension host never imports it, so activation is not slowed. The host bundle is 41 KB.

## Screenshots

`docs/spikes/images/` has `pdf-viewer-{light,dark,hc}-{forward,inverse}.png`: the iris paper in a preview beside `main.tex`, after a forward sync from line 99 (the highlighted line in both panes) and after a Cmd+click on the title that jumped to the source (line 44 highlighted). The viewer follows each theme: toolbar, select, scroll bar and status colours come from the theme variables; the page itself stays white.

### How a later agent automates screenshots in light and dark themes

`spikes/pdf-viewer/scripts/run-vscode.mjs` does it; it needs `npm run build`, the `code` binary (`VSCODE_BIN` overrides the macOS default path) and `playwright-core` (a dev dependency of the spike):

```bash
cd spikes/pdf-viewer && npm install && npm run build
sed 's/__THEME__/dark/g' scripts/scenarios/preview.json > .bench/preview-dark.json
node scripts/run-vscode.mjs --scenario .bench/preview-dark.json --theme dark --retain 0 \
  --out .bench/run-dark --shots .bench/shots --folder <project> --open <project>/paper/main.tex
```

How it works:

1. It starts VS Code with `--extensionDevelopmentPath`, a fresh `--user-data-dir` and `--extensions-dir` under a short temp path (the IPC socket path limit is about 100 characters), `--remote-debugging-port=<free port>`, and a `settings.json` that sets `workbench.colorTheme` (`Default Light Modern`, `Default Dark Modern`, or `Default High Contrast` for `--theme light|dark|hc`), turns off the welcome page, tips, update checks, telemetry, workspace trust and AI features, and fixes the zoom level.
2. It attaches Playwright to the window over the DevTools protocol (`chromium.connectOverCDP`).
3. The extension, started with `ACADUS_SPIKE_SCENARIO=<file>`, runs a list of steps (`src/bench.ts`: `open`, `scroll`, `goto`, `forward`, `recompile`, `hideShow`, `setting`, `sleep`, `waitFor`, `marker`). A `marker` step writes a line to `events.jsonl`. The harness polls that file; on `shot:<name>` it calls `page.screenshot({ scale: 'device' })`, so the PNG is at full device resolution (2880 by 1734 here), and on `click:<meta|ctrl>:<text>` it clicks the first text-layer span containing the text inside the viewer iframe, which gives a trusted Cmd+click that the webview treats as real input.
4. The harness also samples process memory every 500 ms and kills the window when the scenario ends.

To capture a new view, add a scenario with a `marker` named `shot:<name>`, run it once per theme (`--theme light`, `dark`, `hc`), and read the PNGs from `--shots`. `scripts/scenarios/preview.json` uses `__THEME__` in the shot names so one file serves all three. A run takes about 11 s. Re-running it on this branch reproduced the dark and light images and the SyncTeX timings above.

## Limits and open questions

- Only macOS was run. Windows and Linux differences to check: `norm()` lower-cases paths on macOS and Windows only, `synctex` paths with drive letters, `execFile` on Windows (`windowsHide` is set), and Ctrl as the sync modifier.
- Frame rate was measured at 120 Hz with a synthetic scroll. Wheel and trackpad scrolling by a person, and a 60 Hz display, were not measured.
- Remote development, SSH and dev containers were not run. The webview loads the PDF through `asWebviewUri`, which the remote host serves, so it should work; the 19 MB book is the case to try.
- Documents with non-embedded fonts were not tried; they are the reason to keep `cmaps/` and `standard_fonts/` in a later download.
- Absolute memory figures include the renderer's own baseline in an Extension Development Host (89 MB at the start of the runs), so a figure for the viewer alone is lower.
- The `synctex` binary must be on the extension host's `PATH`. When it is missing the spike shows a status bar message; risk R6 in the port plan covers the macOS Dock case.

## Findings of the product build (E3)

- The spike ran on VS Code 1.146 only. On VS Code 1.101.0, the minimum of decision L4, the modern build of pdf.js 6.5 fails with `a.toHex is not a function`: it uses `Uint8Array.prototype.toHex`, which Chromium 134 (Electron 35) does not have. The product bundles the legacy build (`pdfjs-dist/legacy/build/pdf.min.mjs` and its worker), which carries the polyfills. The minified viewer is 574 KB with the modern build and 644 KB (195 KB gzipped) with the legacy build (including Preact, the UI kit and the vscode-elements controls), and the worker grows from 1.27 MB to 1.33 MB. The integration suite passes on 1.101.0 and on 1.146.0.
- The kit loads the codicon font with the stylesheet, so the page needs `font-src` for the extension's own origin and nothing else new. The policy is still `default-src 'none'`, scripts by nonce and `wasm-unsafe-eval`, workers from `blob:`; the integration suite fails when the webview reports a violation.
- In a browser pdf.js uses system fonts for the standard 14 fonts, so a document with a non-embedded Helvetica renders without `standard_fonts/`. The viewer needs the font files only for Symbol and ZapfDingbats, and the character maps only for predefined CJK encodings; both cases show the banner of decision L18.
- A reload that arrives before the page has subscribed to the host is lost. The viewer subscribes while the page renders, before the kit sends `ready`.
- Measured on macOS with VS Code 1.146, the 112-page document (`test/pdf/scenarios/memory.json`): the webview process is 214 MB just after opening and 402 MB after scrolling through the whole document at up to 9000 px/s, with at most 6 canvases alive and a 95th percentile frame time of 10 ms. Open time to the first painted page is 380 to 510 ms for the 3-page paper and about 220 ms for the 112-page document (the first number includes the editor opening).
