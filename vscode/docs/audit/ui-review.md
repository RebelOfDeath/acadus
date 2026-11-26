# UI and performance review (U1)

Reviewed on branch `ws/u1-ui-review` (main at 0880139 for the screenshots; main at e2f7dd2 for the performance runs). Screenshots are in `docs/screenshots/current/` (240 images, index in `docs/screenshots/current/index.md`); file names below are given without the theme suffix, so `iris-editor-problems` means `iris-editor-problems-light.png`, `-dark.png` and `-hc.png`. Screenshot paths are relative to `docs/screenshots/current/`; the file names carry a session prefix (`iris-`, `pdf-`, `kb-`, `empty-`, `demo-`).

The capture tooling is new and lives in `scripts/capture-current/` (`run.mjs` drives VS Code through Playwright, `driver.ts` is a dev extension that performs the scenarios inside the extension host, including the performance sessions). No product code was changed.

## Overall

The extension looks native. Every webview uses theme variables, codicons and the VS Code font, the tree views and quick picks are VS Code's own, and the three themes work on all surfaces I looked at. High contrast is handled with outlines and dotted borders (stale tint, buttons, focus), and the PDF viewer, review editor and forms stay readable. The one surface that is not native is the knowledge base tab, which is acadus-kb's own web page. Compared with the PyCharm plugin (`acadus-plugin/docs/images/`), the Overview and Provenance content matches; the PyCharm Provenance list colours the state words red, while the VS Code tree shows them in grey and truncates them.

The findings below are mostly about text and small layout choices, not styling. The two performance findings that matter are the 480 MB cost of opening the sidebar (four webview processes) and the markdown conversion in the binding decorations on every keystroke.

## Findings, most visible first

### 1. Problems panel lists ten identical rows

Files: `iris-editor-problems`, `iris-editor-manuscript`, `pdf-compile-error` (Problems count).
Every stale binding gets the message "Artifact is out of date with its producing code" and the code `Acadus(input_changed)`. With ten stale values the Problems panel has ten rows that differ only by line number, and a squiggle hover does not say which artifact it is. `packages/extension/src/editor/model.ts` (`staleMessage`) has the reason but not the id.
Suggestion: put the id and the reason into the message ("eda_n_samples is out of date: input changed"), and use the code field for the reason only. The hover can then drop the repeated sentence.

### 2. The welcome view of a folder without a manifest has three equal blue buttons

Files: `empty-view-welcome-no-manifest`.
"Initialize Research Project", "Open the Get Started walkthrough" and "Read the documentation" are each a full-width primary button, because each is a link alone on its line in `viewsWelcome`. One of them is the action; the other two are help.
Suggestion: keep the Initialize line as the only standalone link. Turn the other two into inline links inside a sentence ("New here? Open the [walkthrough](...) or read the [documentation](...)."). The sidebar header of that state reads "Acadus: Provenance", which is the name of the one view that has welcome content; consider adding the same text to the Explorer through a `viewsWelcome` entry only if the team wants discovery there (not done today).

### 3. Notifications are glued together and cut off

Files: `iris-notify-zotero-connection`, `iris-notify-validate-toolchain`, `iris-notify-detect-acadus-exp`, `empty-notify-command-without-project`, `empty-after-initialize`.

- Title and body are joined with a space and no punctuation: "Zotero connection Could not reach Zotero at ...", "LaTeX toolchain check Found: Latexmk, John Collins, 9 March 202...".
- Info toasts collapse to one line, so the useful half is hidden: "No Acadus project is open. Open a folder with .acadus/manifest.ya...", "Found 1 acadus-exp executable /Users/<name>/.local/bin...". The last one also puts a home directory path into the toast.
- After Initialize, two sentences say the same thing: "Initialized the Acadus project: 13 items created. Created 13 item(s)...".
  Suggestion: one short sentence per toast (put the long detail in the output channel behind a Show Log button), say "Zotero connection failed. Start Zotero and enable Allow other applications.", and drop the second Initialize sentence. `VsCodeWindowPort.showMessage` receives only `message`, so the join happens in the callers; a `title` field on `MessageRequest` would let the port format it once.

### 4. A compile failure is shown three times

Files: `pdf-compile-error`, `pdf-compile-error-problems`.
The PDF panel shows the error with the whole log, a toast repeats the first error line, and the Problems panel lists it as two errors on line 5 ("File ... not found" and "Emergency stop."). The orange "PDF is out of date with propagated values" banner stays on top of the error state.
Suggestion: keep the Problems entry and the panel; make the toast fire only when no PDF viewer is visible; hide the stale banner while the compile error is shown (the cause is already on screen).

### 5. Forms disagree with each other and with the commands that open them

Files: `iris-form-initialize`, `iris-form-register-producer`, `iris-form-declare-artifact`, `iris-form-feedback`, `iris-form-record-result`, `iris-form-explain-freshness`, `iris-form-skill-registry`, `iris-review-side-by-side`.

- Content width: Initialize, Declare and Record Result use a 680 px column; Register Producer, Feedback, Freshness and Skill Registry use 980 px. Switching between them shifts the layout.
- Button case: "Register Producer", "Declare Artifact" (title case), "Record result", "Initialize" (sentence case), "File selected", "Apply Selected Changes", "Remove from Project".
- Names: the command is "Register as Producer", the form is "Register Script as Producer"; the command "Feedback" opens "Feed what was learned back to the idea"; "Explain Freshness…" opens "Freshness for 'train'". The tab title repeats the heading.
- The Register Producer table shows the placeholders `$.accuracy` and `.2%` in the Selector and Format cells of figure rows, where they do not apply.
- Initialize at 860 px high shows the options and cuts the file preview ("Files that will be created or skipped") at the sticky footer; the user has to scroll to see what will be written.
- Record Result: the label "Tests" does not say what to enter.
  Suggestion: one width token for forms (680 px, 980 px only for tables), sentence case for all buttons, and one name per flow. Make the form heading equal the command title without the category. Disable or hide Selector and Format for the `figure` kind. Show the Initialize preview beside the options when the editor is wider than about 1100 px.

### 6. The walkthrough shows literal backticks

Files: `empty-walkthrough`.
The step card reads "Create the `.acadus` folder, the manuscript folder ...", with the backticks visible, while the right-hand pane renders code properly. VS Code renders only links and a few styles in the card text.
Suggestion: remove the backticks in `src/contributes/walkthrough.ts` step descriptions.

### 7. The Provenance tree truncates the state it already shows with an icon

Files: `iris-view-provenance`, `iris-workbench`.
At 430 px the description column cuts to "input ch…" and "inp…". The warning icon already says stale, and the Issues view lists the reason.
Suggestion: drop the reason from the description (`figure, figures/eda_pairplot.pdf`) and put it in the tooltip; the PyCharm plugin colours the state red, which a tree description cannot do, so the icon colour (`list.warningForeground`) is the equivalent.

### 8. Zotero error state repeats itself and the icon is misaligned

Files: `iris-view-zotero`.
Heading "Zotero isn't reachable", then a sentence about turning on Allow other applications, then "Could not reach Zotero at ... Make sure Zotero is running and 'Allow other applications' is enabled". The first two lines and the last paragraph say the same. The small plug icon sits above the heading and is left of the text column.
Suggestion: heading, one instruction sentence, Retry and Connection settings; show the URL only as secondary detail.

### 9. The knowledge base tab is a different design system

Files: `kb-tab`, `kb-trajectory` (for contrast).
The tab is acadus-kb's page: all-caps display type (about 64 px headline), beige in the light theme, near black in dark, a footer that prints `claude -p /private/var/folders/...`, and no change at all in high contrast (`kb-tab-hc` looks like `kb-tab-dark`, without focus outlines or contrast borders). The first screen is a headline and four numbers. The trajectory panel next to it is native. The tab title "Knowledge Base: Hyperparameter optimization" and the toolbar (Sync, Plan from idea, Trajectory, Reload, Open in Browser, Help) are native and fine.
Suggestion: this is mostly upstream. Ask acadus-kb for a compact embedded mode (system font, theme colours passed as CSS variables, high contrast flag, no path footer) and keep the current page for the browser.

### 10. Command titles repeat the category and mix patterns

Files: `iris-palette-acadus`, `iris-palette-show-views`, `empty-palette-acadus`.
All 111 commands are in the category Acadus, so the palette shows "Acadus: Zotero: Refresh", "Acadus: Experiments: Run", "Acadus: Trajectory: Open Target" (17 titles carry a second prefix), "Acadus: Open in Acadus PDF Viewer", "Acadus: Check Citations (ARS)", "Acadus: About Acadus…". The ellipsis rule is not uniform ("Zotero Library…" opens a picker, "Show Overview" does not, "Approve Plan…" confirms).
Suggestion: drop the inner prefix where the verb is clear ("Acadus: Refresh Zotero", "Acadus: Run Experiment"), drop the second "Acadus" ("Acadus: Open in PDF Viewer"), and spell out ARS once in the setting text.

### 11. Settings names come from the keys

Files: `iris-settings-acadus`.
The Settings editor shows "Acadus › Implementation › Mcp: Exp", "Max Cost Usd", "Mcp: Ide", "Mcp: Kb". The 45 settings are grouped in 14 categories, which works.
Suggestion: rename keys that auto-title badly (`maxCostUsd` to `maxCost`, `mcp.exp` to `acadusExp`, `mcp.ide` to `ideTools`, `mcp.kb` to `knowledgeBase`) before the first release, since renaming later needs a migration.

### 12. Plan and record status lines look like plain text

Files: `kb-plan-codelens-draft`, `kb-plan-codelens-approved`, `kb-record-codelens`.
The banner is one CodeLens line in the small lens font: "Draft plan for idea-...@2. Edit it, then approve it. | Approve plan | Idea trajectory". The sentence and the two actions look alike, and the idea id with a random suffix is the first thing read.
Suggestion: prefix actions with codicons (`$(check) Approve plan`, `$(history) Idea trajectory`) and shorten the sentence ("Draft plan. Edit it, then approve it."). Keep the id in the hover.

### 13. Experiments toolbar and tables

Files: `demo-experiments-detail`, `demo-experiments-compare`, `kb-view-experiments`, `kb-view-runs`.

- Eight icon-only buttons (run, cancel, aggregate, open file, ...) with no labels and no group separation except one thin line.
- The Problems column is cut to "producer train ..." and "unknown produ...", and the full text is only in the detail line below.
- The Runs view with no runs shows the table header above the empty message.
- An invalid experiment shows the reason but offers no action (open the file).
  Suggestion: give the toolbar the standard `.codicon` buttons with `aria-label` and tooltips as now, but group them (run | inspect | promote); let the Problems cell wrap; hide the header when there are no rows; add an Open file link to the invalid state.

### 14. Quick pick wording

Files: `kb-pick-plan-from-idea`, `iris-pick-connect-agents`, `iris-form-explain-freshness-real`.
"Plan from idea" has no placeholder or title explaining the choice; "Connect Agents" descriptions truncate at "...your private configuration for this folder, ne..."; Explain Freshness asked "Choose a producer" in my run, with the caret on a binding that names one.
Suggestion: set `placeHolder` text on every pick, shorten the agent descriptions to one clause and move the detail into the detail line, and let Explain Freshness use the producer of the binding under the caret if it does not already.

### 15. Smaller items

- Hover on a binding prints an ISO timestamp (`2026-11-26T21:39:05.411Z`), "Last produced at commit: unknown" when git is absent, and the raw code `Acadus(input_changed)` (`iris-editor-hover-stale`). Show a local relative time and omit the commit line when unknown.
- The first-run banner "Double-click the PDF, or Cmd/Ctrl+click, to jump to the source line. The caret follows into the PDF automatically." takes two lines and sits under the stale banner (`pdf-preview`). It is dismissible; showing it once per profile is what the code does, but it never appears together with another banner in a polished state. Consider a one-line text.
- The PDF toolbar's right-hand icons (search, follow caret, preview mode, compile) have no labels (`pdf-preview`). Tooltips exist; fine for VS Code, but check `aria-label`s.
- The review editor footer says "Ctrl + Enter apply" on macOS, where Cmd+Enter also works (`iris-review-side-by-side`, handler in `ReviewApp.tsx:147`). Show the platform key.
- `kit.css` and `overview.css` use fixed `font-size: 11px` in places (`kit.css:200,307,361`); `var(--vscode-font-size)` with a calc keeps them in step with the user's setting.
- A manifest whose script does not exist produces no problem (`iris-manifest-problems`), same as the Kotlin plugin. A missing script is the most likely typo in that file; consider a warning at the `script:` line.
- The status bar item is good: "Acadus" with a check when fresh, "Acadus: 10 stale" with a warning when not (`iris-workbench`, `iris-status-bar-hover`).
- Positive: gutter markers, inlay values, CodeLens and the stale tint are quiet and readable in all three themes; high contrast replaces the tint with a dotted outline (`iris-editor-manuscript-hc`). The review editor and the Zotero view are the most polished webviews.

## Performance

Environment: macOS arm64, VS Code 1.146, Node 24 tooling, extension built with `npm run package` (minified) unless "dev" is stated. Each run used a fresh profile; "warm" repeats the launch on the same profile and folder. All numbers come from `scripts/capture-current/run.mjs` sessions (`--sessions perf-activate,perf-empty,perf-typing,perf-latency,perf-memory`); the drivers measure inside the extension host with `process.cpuUsage`, `monitorEventLoopDelay` and the V8 sampling profiler (`node:inspector`) at 250 µs.

### Summary table

| Measure                                                                            | Result                                                                                                                                        |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `activate()` on the iris project, cold profile                                     | 6.8 ms (commands 2.4, features 3.2); folder scan 9.2 ms                                                                                       |
| `activate()` on iris, warm (2 runs)                                                | 6.9 and 7.5 ms; scan 9.4 and 10.0 ms                                                                                                          |
| Same, dev (unminified) bundle                                                      | 5.6 to 5.8 ms; scan 9.9 to 15 ms                                                                                                              |
| Extension host start to end of `activate()` on iris                                | 510 to 564 ms (mostly host boot)                                                                                                              |
| Folder without a manifest                                                          | the extension is not loaded; 0 ms, no process memory                                                                                          |
| Explicit activation in that folder (first Acadus command), cold / warm             | 77 ms / 67 to 81 ms wall, of which `activate()` is 5.5 to 6.8 ms (the rest is loading the 2.05 MB bundle)                                     |
| Idle extension host, 15 s                                                          | 7.6% CPU of one core (includes about 116 ms of profiler overhead and built-in extensions); event loop lag p50 2.4 ms, p99 4.9 ms              |
| Typing 400 keys, 40 ms apart, 2077 line file with 396 bindings and 140 diagnostics | host CPU 11.4%; Acadus 117 ms inclusive in 17.1 s (scanBindings 34, inlay hints 25); lag p99 6.7 ms, max 21.7 ms                              |
| Typing 400 keys, 120 ms apart, same file                                           | host CPU 11.1%; Acadus 1519 ms inclusive in 50.3 s, of which `BindingDecorations.apply` 1367 ms (3.4 ms per key); lag p99 6.5 ms, max 18.7 ms |
| Same with the PDF preview open and following the caret                             | Acadus 1543 ms inclusive in 66.4 s (`apply` 1342 ms); lag p99 6.6 ms, max 28.2 ms                                                             |
| Moving the caret down 300 lines, 30 ms per line, PDF preview open                  | Acadus 23 ms inclusive in 9.3 s; lag p99 5.1 ms, max 10.5 ms                                                                                  |
| `scanBindings` on the 2077 line file                                               | 0.1 ms per call                                                                                                                               |
| Save of `eda.py` in the editor to status bar showing stale                         | 390 to 434 ms                                                                                                                                 |
| Same, written by another program                                                   | 386 ms                                                                                                                                        |
| ... to Problems entries (diagnostics)                                              | 580 to 632 ms                                                                                                                                 |
| ... to Overview webview text updated                                               | 546 to 633 ms                                                                                                                                 |
| Regenerate All Stale (stand-in scripts) until the Overview is fresh                | 0.4 to 1.6 s (includes running the scripts)                                                                                                   |
| VSIX                                                                               | 2.28 MB, 117 files (limit 6 MB)                                                                                                               |

### Bundle sizes (production)

| File                                                         | Size                         | In the VSIX (deflated) |
| ------------------------------------------------------------ | ---------------------------- | ---------------------- |
| `dist/extension.js`                                          | 2.14 MB (dev build: 4.34 MB) | 607 KB                 |
| `dist/resources/` (templates 1.4 MB, python wasm 0.7 MB)     | 1.84 MB                      | n/a                    |
| `media/webview/pdf/pdf.worker.js`                            | 1.33 MB                      | 397 KB                 |
| `media/webview/pdf/viewer.js`                                | 644 KB                       | 195 KB                 |
| `media/webview/pdf/wasm/` (openjpeg, jbig2, qcms)            | 0.42 MB                      | 149 KB                 |
| `forms.entry.js` / `zotero.entry.js` / `trajectory.entry.js` | 147 / 133 / 128 KB           | 39 / 38 / 36 KB        |
| `review.entry.js`                                            | 68 KB                        | 23 KB                  |
| `kbtab.entry.js` / `overview.entry.js`                       | 56 / 55 KB                   | 20 / 19 KB             |
| `experiments.entry.js` / `runs.entry.js`                     | 41 / 30 KB                   | 15 / 12 KB             |
| Each of the nine webview `*.entry.css`                       | 41 to 51 KB                  | 8 to 10 KB             |
| `codicon.ttf` (twice: `webview/` and `webview/pdf/`)         | 126 KB each                  | 61 KB each             |

The nine entry stylesheets each carry the same kit CSS (about 41 KB, so roughly 400 KB of duplicate text, 70 KB in the VSIX); a shared `kit.css` linked by every page would remove it. The font is shipped twice.

### Memory of the webviews

Resident size of the process tree of the window, taken after each surface settled (dev profile, extension from source, so the three extension host processes include other dev tooling):

| Step                                      | Total RSS       | New renderer processes         | JS heap, DOM nodes of the page |
| ----------------------------------------- | --------------- | ------------------------------ | ------------------------------ |
| Baseline, main.tex open                   | 1743 MB         | 0                              | n/a                            |
| Acadus sidebar opened (Overview)          | 2269 MB         | 4 (121, 116, 120, 118 MB)      | Overview 3 MB, 127 nodes       |
| Runs, Experiments, Zotero focused in turn | 2030 to 2051 MB | 0                              | 4 to 5 MB, 22 to 83 nodes      |
| Initialize form                           | 2124 MB         | 1 (about 126 MB)               | 3 MB                           |
| Review editor, 4 files                    | 2185 MB         | 1 (about 127 MB)               | 3 MB, 329 nodes                |
| PDF preview of the 3 page paper           | 2486 MB         | 1 (280 MB), GPU process +33 MB | not read                       |
| Knowledge base tab                        | 2726 MB         | 2 (121, 115 MB)                | 4 MB                           |
| Trajectory panel                          | 2855 MB         | 1 (about 124 MB)               | 3 MB, 150 nodes                |
| Every tab closed                          | 2732 MB         | processes stay                 | n/a                            |

Opening the sidebar creates four renderer processes at once, because the Overview, Runs, Experiments and Zotero views are all expanded when it first opens, although the content of each page is 3 to 5 MB of JS heap and under 130 DOM nodes. A webview renderer costs about 120 MB in VS Code; the pages do not add to it. The four processes and the form's process stay alive after the sidebar and the tabs are closed (the "closed" row is within 4% of the peak). The PDF viewer is the largest single page (253 to 280 MB, which is the pdf.js page cache within the 96 MB budget plus the renderer). `retainContextWhenHidden` is true for forms, review and the knowledge base tab and false for the views, PDF and trajectory.

Suggestions: (a) set `"visibility": "collapsed"` for Runs, Experiments and Zotero in the `views` contribution so only Overview resolves on first open (saves about 360 MB until the user expands them); (b) consider making Runs a native tree view (it is a four column table) which costs no process; (c) leave the PDF as is, since the budget is documented in L18.

### Code reading: synchronous work, polling and per keystroke work

- No `fs.*Sync`, `execSync` or `spawnSync` call exists in `packages/extension/src` or in `packages/core/src` outside `testing/` (grep, in addition to the ESLint guard). No `setInterval` exists in either package.
- Polling exists only for runs in flight: `RunWatcher` starts at 500 ms and backs off by 1.6 to 5 s (`core/src/exp/RunWatcher.ts`), and stops when the run ends.
- Per keystroke work in `.tex` files, from the profile above: the caret context check (one regular expression over one line), the decoration debounce (120 ms), the diagnostics debounce (250 ms), the editor model refresh (150 ms, only on workspace events), and one `scanBindings` per document version shared by all providers (0.1 ms). Only the decoration pass shows up in the profile (next finding).
- `fileHash` reads the whole input file into memory and hashes it in one synchronous `update` call on the extension host thread (`core/src/node/FileSystemTree.ts:31`, `InputsHash.ts:66` with 16 files in parallel). Measured here: 512 MB takes 353 ms of one blocked event loop turn, and 16 such files would hold 8 GB. Results are cached by mtime and size, so the cost falls on the first hash of a large data input (a dataset in `inputs:`). Suggestion: hash with `createReadStream` in 1 MB chunks and yield between chunks, or hash in a worker thread.
- The Python parser (tree-sitter wasm) runs on the host thread, but only when a script is registered. `provideCodeLenses` walks all lines with `document.lineAt` for every document version (6.9 ms across the whole 66 s typing run); fine.
- The bundle is loaded in full at activation (2.1 MB minified, about 60 to 70 ms). The test budget of 50 ms measures `activate()` after the module is loaded, so the visible cost is larger than the 6 to 7 ms reported. Lazy `import()` of the heavy areas (kb, implementation, overleaf, mcp) would shrink it; measure the bundle split before doing it.

### Finding: the decoration pass converts markdown for every binding line on every keystroke

`packages/extension/src/editor/decorations.ts:apply` builds one `MarkdownString` per binding line as `hoverMessage` and calls `setDecorations` after each 120 ms pause. VS Code converts every hover message in the extension host (markdown lexing: `inlineText`, `walkTokens`, `paragraph` in `extensionHostProcess.js`). With 396 bindings on about 300 lines that costs 3.4 ms per call, 1.37 s over 400 keystrokes at normal typing speed, and it runs on the host thread that all extensions share. At fast typing it is skipped by the debounce, which is why the 40 ms run shows only 117 ms. Event loop lag stays low (p99 6.5 ms, max 28 ms), so the user does not feel it, but it is the only Acadus work that scales with file size and typing.
Suggestion: drop `hoverMessage` from the decoration options (the extension already has a hover provider that shows the same provenance text for a position), or build the `MarkdownString` lazily only for the lines in the visible range. Also skip `setDecorations` when the new ranges equal the previous ones (a keystroke that does not touch a binding line leaves the ranges unchanged after offset shifts only if you map them through the edit; comparing the serialised ranges is cheap).

## What was not measured

- Memory of the PDF viewer's JS heap (the frame has no title for the reader) and of the knowledge base page itself (it is an iframe to the acadus-kb server; the acadus-kb process was not sampled).
- Time to first paint of the knowledge base tab (the acadus-kb server start): the capture waits 9 s; a loading state was not captured.
- Windows and Linux rendering of any surface.
- A real agent run: no engine was started, by instruction.
