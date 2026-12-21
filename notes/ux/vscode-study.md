# VS Code extension: UX study

A study of the Acadus VS Code extension as a person meets it, then the fixes made on the branch
`oss/uxvsc`. The Kotlin plugin stays the reference for behaviour. Deliberate differences are recorded in
`docs/agents/ide/pycharm-and-vscode.md`.

## How the screenshots were taken

The scenario `vscode/packages/extension/test/screenshots/study/scenario.ts` runs inside the installed VS Code
(theme Default Dark Modern unless noted) with the extension loaded, driven by
`vscode/packages/extension/test/screenshots/study/study.mjs`:

```sh
cd vscode
npm run build
node packages/extension/test/screenshots/study/study.mjs --mode iris --suffix after
node packages/extension/test/screenshots/study/study.mjs --mode missing --suffix after
node packages/extension/test/screenshots/study/study.mjs --mode empty --suffix after
node packages/extension/test/screenshots/study/study.mjs --mode overview --themes light,dark,hc --suffix after
```

- `iris` copies `examples/iris-classification` (with stand-in scripts that write the results at once),
  opens the Acadus views, regenerates, edits `scripts/eda.py` so ten results go stale, walks through every
  view, the `.tex` editor, the notification center, Settings, the walkthrough, the knowledge base tab, the
  idea trajectory, a compile, the PDF preview, a failing producer, Connect to Overleaf and the Command
  Palette.
- `missing` is the same project with the acadus-exp runner and no acadus-exp on the PATH.
- `empty` is a folder with no project.
- `overview` is the Overview view alone, in the light, dark and high contrast themes.

Every message, quick pick, input and progress request the extension makes is logged to
`vscode-shots/messages-<mode>-<theme>-<before|after>.jsonl`. Non-modal messages are shown for real.
Modal ones are answered with their first button, so a modal never appears in a screenshot; the log has
them. The `before` shots come from commit `5d258786` (the branch point), the `after` shots from the end of
this branch. VS Code's own notice "All installed extensions are temporarily disabled" comes from the
test launch and is not part of Acadus.

## Findings, ranked

Severity: **blocks** a task, **slows** it, or **polish**. Status: **fixed** on this branch, or **left**
with the reason.

| # | Where | Severity | Status |
|---|---|---|---|
| 1 | Rewrite review behind a modal | blocks | fixed |
| 2 | Rewrite proposal with a leaked `«P16»` placeholder | blocks | fixed |
| 3 | Six views open at once in the sidebar | slows | fixed |
| 4 | Repeated and contradictory notifications | slows | fixed |
| 5 | Notification text runs two sentences together | slows | fixed |
| 6 | Status bar says up to date next to 26 stale | slows | fixed |
| 7 | Issues: one row per stale result with the same cause | slows | fixed |
| 8 | Overview: a wall of feature text | slows | fixed |
| 9 | Open PDF Preview with no `.tex` editor | slows | fixed |
| 10 | Experiments with acadus-exp missing | slows | fixed |
| 11 | Welcome view with three primary buttons | polish | fixed |
| 12 | Runs table scrolls sideways in the sidebar | polish | fixed |
| 13 | Experiments commands in the palette without acadus-exp | polish | fixed |
| 14 | Knowledge base toolbar duplicates the title bar | polish | fixed |
| 15 | Settings start with the advanced Implementation section | polish | fixed |
| 16 | Status and checklist icons separate from their text | polish | fixed |
| 17 | Walkthrough shows Initialize as not done | polish | left |
| 18 | Idea trajectory asks for an id it cannot list | polish | left |
| 19 | Four stale signals on one line of the `.tex` editor | polish | left |
| 20 | Review editor header for a one-change review | polish | left |
| 21 | PDF toolbar wraps in a narrow panel | polish | left |
| 22 | The knowledge base page has its own visual style | polish | left |

### 1. Rewrite review behind a modal (blocks, fixed)

- Before: `vscode-shots/rewrite-review-dark-before.png` and the log `messages-iris-dark-before.jsonl`
  (`modal: true`, "Review rewrite in paper/main.tex").
- After: `vscode-shots/rewrite-review-dark-after.png`.

Regenerating proposed a rewrite, opened a plain diff editor and then a modal dialog with Approve and
Reject. A VS Code modal blocks the whole window, so the person could not scroll or read the diff the
dialog asks them to judge, and in a long sentence the change was off screen. Fix: `approveDiff` opens the
review editor (the one Overleaf conflicts use) with the sentence as one change. Approve applies it only
when the change is accepted, Reject or closing the tab keeps the text. The whole-or-nothing rule of
decision L11 is kept.

### 2. A proposed rewrite contained `«P16»` (blocks, fixed)

- Before: `vscode-shots/rewrite-review-dark-before.png` (right side of the change) and
  `vscode-shots/pdf-dark-before.png`, whose compiled PDF reads "P16 configurations".
- After: `vscode-shots/rewrite-review-dark-after.png`.

`LaTeXRewriteProtector.restore` put the masked spans back in the order they were masked. When a later
pattern masks a command that already holds a placeholder (`\textbf{«P1»}`), the inner placeholder came
back after its turn and stayed in the text. Approving the rewrite wrote the placeholder into the paper.
Fix: restore last masked first, with a test. The Kotlin `LaTeXRewriteProtector.restore` has the same loop
and was not changed here (no Gradle run on this branch); it needs the same one-line change.

### 3. Six views open at once (slows, fixed)

- Before: `vscode-shots/sidebar-first-dark-before.png`, `vscode-shots/overview-stale-dark-before.png`.
- After: `vscode-shots/sidebar-first-dark-after.png`, `vscode-shots/overview-stale-dark-after.png`.

All six views started expanded in a sidebar about 850 pixels high. Each got 120 to 160 pixels: the
Overview cut its second status line in half, Provenance showed four rows, and Runs, Experiments and
Zotero showed headers and an empty state. Fix: Runs, Experiments and Zotero start folded
(`visibility: collapsed`), and Overview, Provenance and Issues get `initialSize` weights. VS Code keeps
whatever the person opens or folds afterwards.

### 4. Repeated and contradictory notifications (slows, fixed)

- Before: `vscode-shots/run-failed-dark-before.png`, `vscode-shots/missing-exp-dark-before.png`, logs
  `messages-iris-dark-before.jsonl` and `messages-missing-dark-before.jsonl`.
- After: `vscode-shots/run-failed-dark-after.png`, `vscode-shots/missing-exp-dark-after.png`.

In the iris walk the extension showed 9 messages (one modal). One regeneration raised "Manuscript PDF is
out of date" three times, because each write of the values file gave a new hash. A failing producer
showed "train failed" next to "Regenerated 1 producer, 0 artifacts updated", which reads as a success.
With acadus-exp missing, "acadus-exp is not installed" came once per producer, with three buttons cut off
to "Install acadus-e...", "Use the built-in run..." and "Open Acadus Settin...". After: 5 messages and
no modal in the same walk. The PDF notice is not repeated while one is still open, one notification is
shown per distinct failure, the summary is left out next to a failure when nothing changed, and the
acadus-exp buttons are **Install**, **Use built-in runner** and **Settings**.

### 5. Notification text runs two sentences together (slows, fixed)

- Before: `vscode-shots/compile-dark-before.png` ("PDF updated Line 117: ..."),
  `vscode-shots/run-failed-dark-before.png` ("values Run LaTeX").
- After: `vscode-shots/compile-dark-after.png`, `vscode-shots/run-failed-dark-after.png`.

Message and detail were joined with a line break, which a toast drops. Fix: `notificationText` joins them
as two sentences.

### 6. Status bar says up to date next to 26 stale (slows, fixed)

- Before: `vscode-shots/sidebar-first-dark-before.png` (status bar "Acadus" with a check, badge 26).
- After: `vscode-shots/sidebar-first-dark-after.png` ("Acadus: 26 stale").

A full staleness pass raises no `stalenessUpdated` event, so the item kept its initial zero until a file
changed. Fix: the status bar reads the detector's result after activation, a graph rebuild and a
propagation. An integration test checks it.

### 7. Issues: one row per stale result (slows, fixed)

- Before: `vscode-shots/issues-dark-before.png` (ten rows of "Input changed").
- After: `vscode-shots/issues-dark-after.png`, `vscode-shots/sidebar-first-dark-after.png`.

One edited script made ten rows that say the same thing. Fix: the stale results of a producer with two or
more fold into one expandable row, "eda: 10 results stale, input changed". The rows below keep their
menus. The one-time tip is shorter.

### 8. Overview: a wall of feature text (slows, fixed)

- Before: `vscode-shots/overview-only-dark-before.png` (light and high contrast as `-light-`, `-hc-`).
- After: `vscode-shots/overview-only-dark-after.png`, `vscode-shots/overview-only-light-after.png`,
  `vscode-shots/overview-only-hc-after.png`.

"What Acadus does" was eight paragraphs of two or three lines each, below the checklist, in a view that
also carries the status. Fix: one row per feature with its links and a short state (`Not connected`,
`6 papers`, the template name), the paragraph as the row's tooltip and screen reader description, and
**Learn more** as a `?` button that shows on hover and focus. The section is titled "Features", the
checklist "Get started" (sentence case), and so is the walkthrough title.

### 9. Open PDF Preview with no `.tex` editor (slows, fixed)

- Before: `vscode-shots/pdf-dark-before.png` ("Open a .tex file first.").
- After: `vscode-shots/pdf-dark-after.png`.

The project knows its root document, and the command still asked the person to open a file first. Fix:
with no `.tex` editor active, the command uses the last or a visible one, else opens the folder's root
document (a file with `\documentclass`, `main.tex` first) and its preview.

### 10. Experiments with acadus-exp missing (slows, fixed)

- Before: `vscode-shots/missing-first-open-dark-before.png` (a yellow banner that repeats "acadus-exp"
  four times above a disabled toolbar).
- After: `vscode-shots/missing-first-open-dark-after.png` shows the view folded; the empty state is covered
  by a webview test.

Fix: the view shows "acadus-exp is not installed" with **Install acadus-exp** and **Use the built-in
runner**, and no toolbar.

### 11. Welcome view with three primary buttons (polish, fixed)

- Before: `vscode-shots/empty-sidebar-dark-before.png`. After: `vscode-shots/empty-sidebar-dark-after.png`.

Initialize, the walkthrough and the documentation were three equal blue buttons. Fix: Initialize stays the
one button, the others are links in a sentence.

### 12. Runs table scrolls sideways (polish, fixed)

- Before: `vscode-shots/runs-failed-dark-before.png` ("Dec 21, 12:..." cut, Duration off screen).
- After: `vscode-shots/runs-failed-dark-after.png`.

Fix: a narrower Producer column, and Duration only from 380 pixels.

### 13. Experiments commands without acadus-exp (polish, fixed)

- Before: `vscode-shots/command-palette-dark-before.png` (Aggregate, Cancel and others listed in a
  project with the built-in runner). After: `vscode-shots/command-palette-dark-after.png`.

Fix: Refresh, Run, Cancel, Aggregate, Open Logs, Promote and Use the Built-in Runner show only with the
acadus-exp runner.

### 14. Knowledge base toolbar (polish, fixed)

- Before: `vscode-shots/knowledge-base-dark-before.png`. After: `vscode-shots/knowledge-base-dark-after.png`.

Reload and Open in Browser were both in the page toolbar and in the editor title bar, and labels wrapped
to two lines. Fix: the title bar keeps them, and toolbar labels stay on one line.

### 15. Settings order (polish, fixed)

- Before: `vscode-shots/settings-dark-before.png`. After: `vscode-shots/settings-dark-after.png`.

The second section was Implementation (agent worktrees, cost caps, MCP for the implementing agent).
Fix: Runner, Execution and LaTeX come first.

### 16. Icons separate from their text (polish, fixed)

- Before: `vscode-shots/overview-only-dark-before.png` and `after-regenerate-dark-before.png` (check
  icon on its own line). After: the `overview-only-*-after.png` shots.

Fix: the status lines and checklist steps put the icon in its own column, so wrapped text stays next to
it and a step's link follows its label.

### 17. Walkthrough shows Initialize as not done (polish, left)

- `vscode-shots/walkthrough-dark-before.png`.

In an initialized project the first step is unchecked, though its completion event is
`onContext:acadus.hasManifest`. The context key is set before the walkthrough first reads it, and VS Code
did not pick it up in this run. Left: it needs a look at how VS Code evaluates `onContext` events at
startup, and the Overview checklist shows the right state.

### 18. Idea trajectory asks for an id it cannot list (polish, left)

- `vscode-shots/trajectory-dark-before.png` and the log (`input`: "The knowledge base lists no ideas. Idea
  id ...").

With no ideas the command asks for a typed id such as `idea-<slug>-<six characters>`. Left: the input
lets a person reach an idea named only in the project's own files, which the Kotlin plugin also allows. A
better empty answer would say how to create an idea and offer to open the knowledge base.

### 19. Four stale signals on one line (polish, left)

- `vscode-shots/tex-editor-dark-after.png`.

A stale value has a gutter icon, a squiggle, a background tint, an overview ruler mark and a code lens.
Left: each has a setting or a purpose (Problems panel, scroll bar), and changing the default needs the
owner's call.

### 20. Review editor header for one change (polish, left)

- `vscode-shots/rewrite-review-dark-after.png`.

For a one-sentence rewrite the header shows Accept All, Reject All, Reject and Approve next to the
per-change Reject and Accept, and the review editor adds its general hint to the summary. Left: the
review editor is shared with Overleaf and template reviews, and a one-change mode is a larger change.

### 21. PDF toolbar wraps (polish, left)

- `vscode-shots/pdf-dark-after.png` ("of 2" on two lines).

Left: the PDF viewer has its own screenshot suite (`test/pdf/screenshots.mjs`) that should be updated with
any change to the toolbar.

### 22. The knowledge base page style (polish, left)

- `vscode-shots/knowledge-base-dark-after.png`.

The tab embeds the acadus-kb web UI, which uses its own large type and does not follow VS Code theme
tokens. Left: the page belongs to the `kb` package.

## What good extensions do, and where Acadus stands now

- Native tree views with codicons: Provenance and Issues are native trees. Overview, Runs, Experiments and
  Zotero are webviews that use theme tokens and codicons. The three themes look consistent
  (`overview-only-light-after.png`, `-dark-`, `-hc-`).
- Few notifications: 9 to 5 messages in the iris walk, no modal (logs).
- Progressive disclosure: folded views, one row per feature, grouped issues.
- Empty states that say what to do: welcome view, Experiments without acadus-exp, Runs with no runs.
- One primary action per view: the welcome view now has one button.
- Keyboard and screen readers: the feature help button is a real button with a label and shows on focus,
  feature descriptions are `aria-describedby` text, and grouped issue rows have an accessible label.
