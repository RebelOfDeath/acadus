# JetBrains plugin: UX study

A study of the Acadus plugin as a person meets it in PyCharm, then the fixes made on the branch `oss/uxjb`.
It follows the [VS Code study](vscode-study.md), and where both IDEs had the same problem the fix keeps them
alike. Deliberate differences are recorded in `docs/agents/ide/pycharm-and-vscode.md`.

## How the screenshots were taken

Nothing ran on the developer's machine. The plugin was built on the host with `./gradlew buildPlugin` and
run in PyCharm 2025.3.6.4 (the line the plugin builds against, arm64, without a subscription) inside a
Linux container on Xvfb, with TeXiFy IDEA 0.11.8, TeX Live, Python with numpy and matplotlib, and a stand-in
`claude` program that answers rewrite requests with a fixed wording change. xdotool drove the IDE and
ImageMagick took the screenshots. The container setup is in the repository:

```sh
jetbrains/scripts/ui-screenshots.sh                 # builds the plugin, runs both walks, writes *-after.png here
jetbrains/scripts/ui-screenshots.sh --keep iris     # one walk; the container stays up for docker exec
```

- `jetbrains/docker/ui.Dockerfile` and `jetbrains/docker/ui/` (the entry point, the IDE options that skip the
  consent and tour dialogs, the helpers `ide`, `shot`, `maximize`, `project`, and the stand-in `claude`).
- `jetbrains/docker/ui/scenario.sh` is the walk. `iris` copies `examples/iris-classification`, opens it,
  goes through the setup wizard and every tool window tab, regenerates with acadus-exp missing and then with
  the built-in runner, opens `paper/main.tex` with its PDF preview, edits `MAX_EPOCHS` in `scripts/train.py`,
  looks at the stale state in the tool window and the editor, regenerates again (rewrite review), compiles
  and opens Settings. `empty` opens an empty folder and runs Initialize Research Project.
- The IDE's own UI test tooling (Remote Robot, ide-starter) was not needed: xdotool with fixed coordinates on
  a 1600 by 1000 screen was enough, and the walk reads the stripe buttons' highlight to open and close tool
  windows. A layout change can need new coordinates.

The `before` shots come from the branch point (`968320c0`), the `after` shots from the end of this branch,
both in `jetbrains-shots/`. The tool window was widened in the walk so all six tabs are on screen; the
default width is finding 14. PyCharm's own dialogs (virtual environment, What's New, the free-mode notice)
are not part of Acadus.

## Findings, ranked

Severity: **blocks** a task, **slows** it, or **polish**. Status: **fixed** on this branch, or **left** with
the reason.

| # | Where | Severity | Status |
|---|---|---|---|
| 1 | Rewrite review: the change is off screen, no word of what changed | blocks | fixed |
| 2 | A failed AI rewrite reported as "no wording change needed" | blocks | fixed |
| 3 | "Failed to parse run record: null" after every regeneration | slows | fixed |
| 4 | Repeated notifications | slows | fixed |
| 5 | Setup wizard: modal in any project, serif text, half empty, raw names | slows | fixed |
| 6 | Overview: a wall of feature text, links on done steps, dead links before setup | slows | fixed |
| 7 | Issues: one row per stale result with the same cause | slows | fixed |
| 8 | A stale value says only "Artifact is out of date with its producing code" | slows | fixed |
| 9 | Experiments with acadus-exp missing: a cut-off line under a disabled toolbar | slows | fixed |
| 10 | Settings: order, raw enum names, repeated comments, Validate checks the saved engine | polish | fixed |
| 11 | Initialize ends with a modal and "Regenerated 0 producers, 13 artifacts updated" | polish | fixed |
| 12 | Inspection named "Acadus: Acadus: stale or mismatched ..." | polish | fixed |
| 13 | An IDE error blamed on Acadus at every regeneration on Linux | polish | fixed |
| 14 | Six tabs do not fit the tool window's default width | slows | left |
| 15 | Zotero unreachable says so three times, one line cut off | polish | left |
| 16 | PDF preview at 48 %, and the source side collapses in a narrow editor | polish | left |
| 17 | The value hover ends with TeXiFy's macro definition | polish | left |
| 18 | Nothing in a producer script says its results went stale | polish | left |
| 19 | Idea trajectory asks for an id it cannot list; knowledge base missing is a modal | polish | left |
| 20 | Icons | polish | left |

### 1. Rewrite review (blocks, fixed)

- Before: `jetbrains-shots/rewrite-before.png`, `jetbrains-shots/rewrite-2-before.png`.
- After: `jetbrains-shots/rewrite-after.png`, `jetbrains-shots/rewrite-2-after.png`.

Regenerating after `MAX_EPOCHS` changed opened four modal dialogs in a row, each 700 by 400 pixels with a
side-by-side diff of a LaTeX paragraph. The lines are long and the diff does not wrap, so the changed words
("reaches" to "achieves") sat past the right edge of both sides, and the person was asked to approve a change
they could not see. Nothing said which value had changed, from what to what, or how many dialogs would follow.
Fix: the dialog says "max_epochs changed from 120 to 100. The AI reworded this passage of paper/main.tex to
match." above the diff, wraps long lines (soft wraps for this dialog's diff only), highlights LaTeX, opens at
1000 by 460 and remembers its size, is titled **Proposed Prose Rewrite 2 of 4** in a series, and offers
**Reject Remaining**. The summary after the series says how many were approved ("1 of 4 proposed rewrites
approved"). It stays a dialog, unlike VS Code's review editor: the platform diff fits in one, and the
regeneration waits for the answers before it reports (recorded in `pycharm-and-vscode.md`).

### 2. A failed AI rewrite reported as "no wording change needed" (blocks, fixed)

- Before: `jetbrains-shots/notifications-rewrite-failed-before.png`.
- After: covered by `AcadusNotificationsTest` and `AiRewriteFallbackTest`; the successful path is in
  `jetbrains-shots/after-rewrites-after.png`.

With the rewrite engine unable to start (here a `claude` that was not executable), every rewrite degraded to
substitution, and the summary said "AI rewrite checked 5 passages, no wording change needed". A person reads
that as the model having looked and found nothing. Next to it were one warning per passage, each with a
different list of placeholders ("model dropped sentinels: «P4», «P5», «P1», «P6»"). The same summary also
appeared with the backend set to none, where no model was asked. Fix: `AiRewriteService` records whether a
model answered, failed, or was not asked; the summary counts only answers as checked, says "the AI rewrite
failed for 5 passages, which keep their wording" as a warning, and says nothing about rewrites without a
model. The failure warning shows once per kind of failure.

### 3. "Failed to parse run record: null" (slows, fixed)

- Before: `jetbrains-shots/rewrite-before.png` (bottom right), `jetbrains-shots/notifications-rewrite-failed-before.png`.
- After: no such notification in `jetbrains-shots/after-rewrites-after.png` or
  `jetbrains-shots/notifications-after-rewrites-after.png`.

After nearly every regeneration a warning said "Acadus found 1 problem in the project setup: Failed to parse
run record: null" and named an older, valid record. The graph rebuild runs in a non-blocking read action,
which a write action (the regeneration writing outputs) cancels to restart it. `ArtifactManifestParser`
caught the `ProcessCanceledException` with every other exception and reported it as a broken record (its
message is null), and the rebuild did not restart. A person sees a project that looks broken after every
run. Fix: the run record, manifest and `.tex` readers let cancellation through, with a test.

### 4. Repeated notifications (slows, fixed)

- Before: `jetbrains-shots/regenerate-missing-exp-before.png` (two identical errors),
  `jetbrains-shots/regenerate-done-before.png` and `jetbrains-shots/notifications-before.png` (two "Manuscript
  PDF is out of date" per regeneration), `jetbrains-shots/pdf-compiled-before.png` ("LaTeX compiled
  successfully, Open PDF" next to the PDF).
- After: `jetbrains-shots/regenerate-missing-exp-after.png`, `jetbrains-shots/notifications-after.png`,
  `jetbrains-shots/pdf-compiled-after.png` (compiled with the preview open: no balloon, and the approved
  wording "achieves" in the PDF).

The same three problems as in VS Code (its finding 4). Fix: one live notification of a kind at a time
(`SingleNotification`) for acadus-exp missing and for the PDF being out of date, the latter expired by a
successful compile, and no success balloon while a `.tex` file or the PDF is open. The acadus-exp
notification has VS Code's buttons: **Install**, **Use built-in runner**, **Settings**.

### 5. Setup wizard (slows, fixed)

- Before: `jetbrains-shots/wizard-welcome-before.png`, `jetbrains-shots/wizard-defaults-before.png`.
- After: `jetbrains-shots/wizard-welcome-after.png`, `jetbrains-shots/wizard-defaults-after.png`.

The **Welcome to Acadus** wizard opened as a modal on the first project opened after installing the plugin,
whatever the project. The welcome page was an HTML editor pane: a serif font unlike the rest of the IDE, the
text in the right half of the page with the left half empty, and a blinking text caret after the last word.
The second page showed `CLAUDE_CLI` and `LATEXMK`, and its comments ran past the right edge. Fix: the page
is built with the UI DSL (IDE font, no caret, an icon and a title on one line, one line per feature), the
dialog is wider and wraps its comments, the choices have names, and the wizard waits for the first project
that has an Acadus manifest.

### 6. Overview (slows, fixed)

- Before: `jetbrains-shots/overview-first-before.png`, `jetbrains-shots/empty-overview-before.png`.
- After: `jetbrains-shots/overview-first-after.png`, `jetbrains-shots/empty-overview-after.png`.

"What Acadus does" was eight blocks of two or three lines of grey text with links under each, below a
checklist whose done steps still offered their action ("1. Initialize the project Initialize..." next to a
check mark). In a folder without a project the Overview offered **Register producer...**, **Regenerate stale**
and the checklist's **Initialize...** below an Initialize button that looked like any other. Fix, as in
VS Code's finding 8: the group is "Features", one line per feature with its state (`2 producers`,
`26 results stale`, `ICML`, `Not connected`, `6 papers`), the text as a tooltip and behind a `?` icon, and
the links below. Done steps lose their link and turn grey; the checklist is titled "Get started". Before
setup the Overview shows Initialize as the default button and one sentence on what follows.

### 7. Issues (slows, fixed)

- Before: `jetbrains-shots/issues-before.png` (26 rows), `jetbrains-shots/issues-stale-before.png` (16 rows of
  "Input changed").
- After: `jetbrains-shots/issues-after.png`, `jetbrains-shots/issues-stale-expanded-after.png`.

As in VS Code (finding 7). Fix: the tab is a tree; the stale results of a producer that share a reason fold
into one row, "train: 16 results stale, input changed", which expands to the results and keeps their context
menu. Double-click or Enter on the group opens the producer's script.

### 8. A stale value in the editor (slows, fixed)

- Before: `jetbrains-shots/tex-stale-hover-before.png`, `jetbrains-shots/tex-gutter-hover-before.png`.
- After: `jetbrains-shots/problems-stale-after.png` (the Problems view lists the new messages). The hover and
  the gutter tooltip are covered by `LaTeXStaleArtifactInspectionTest` and `ReadableTimeTest`: the walk's hover
  coordinates did not land on the macro in the after run.

Hovering a stale `\acadusvalue{max_epochs}` said "Artifact is out of date with its producing code", the same
sentence for every value and every reason, and the Problems view listed that sentence dozens of times among
TeXiFy's warnings. The figure's gutter tooltip showed `Timestamp: 2026-12-21T13:11:05.583196509Z` and a
full commit hash. Fix: "max_epochs is out of date: input changed. Its producer is train; regenerate it from
the Acadus tool window or the Tools > Acadus menu.", and "Produced: Today 13:11" with a seven-character
commit.

### 9. Experiments with acadus-exp missing (slows, fixed)

- Before: `jetbrains-shots/experiments-before.png`.
- After: `jetbrains-shots/experiments-missing-exp-after.png`.

The tab showed a disabled toolbar, empty tables, and the error as one centered line cut off at both edges.
Fix, as in VS Code (finding 10): "acadus-exp is not installed", a sentence on the two ways out, **Install
acadus-exp** as the default button, **Use the built-in runner** and **Check again**.

### 10. Settings (polish, fixed)

- Before: `jetbrains-shots/settings-before.png`, `jetbrains-shots/settings-2-before.png`,
  `jetbrains-shots/settings-4-before.png`.
- After: `jetbrains-shots/settings-after.png` and `settings-1-after.png` to `settings-4-after.png`.

The page opened with Manuscript, Languages and Implementation (agent worktrees, cost caps, MCP servers for the
implementing agent), and LaTeX came after AI Rewrite and Agents near the bottom. Choices showed as `CLAUDE_CLI`,
`LATEXMK` and `NOTIFY` (with the comment "OFF: never, NOTIFY: show balloon, AUTO: compile automatically"),
each agent role row had the comments "Engine" and "Model" under its fields, and **Validate** checked the
saved LaTeX engine, not the one just picked. Fix: Manuscript, Runner, Execution, Languages, LaTeX, AI Rewrite,
Agents, then the folded Implementation, Overleaf, Zotero and knowledge base groups; names in words
(**Claude Code CLI**, **latexmk**, **PDF after propagation: Say it is out of date**); the model field's empty
text says "Engine's own model"; **Check** tests the engine in the box, and **Get LaTeX...** replaces
**Download / Install**.

### 11. Initialize (polish, fixed)

- Before: `jetbrains-shots/initialize-dialog-before.png`, `jetbrains-shots/initialized-before.png`.
- After: `jetbrains-shots/initialize-dialog-after.png`, `jetbrains-shots/initialized-after.png`.

Initialize ended with a modal "Acadus: Project Initialized. Created 13 item(s)." on top of the manuscript and
PDF it had just opened, and a notification "Regenerated 0 producers, 13 artifacts updated", which counted
files as artifacts. Fix: one notification, "Acadus is set up in this project. Created 13 files and folders.
Register a producer next, from a script's context menu or the Overview.", and the dialog's button reads
**Initialize**.

### 12. Inspection names (polish, fixed)

- Before: `jetbrains-shots/find-action-before.png` ("Acadus: Acadus: stale or mismatched LaTeX managed element").

The inspections' display names started with "Acadus:" inside the Acadus group, and Find Action shows the
group too. Fix: **Stale or mismatched value or figure** and **Value from a superseded experiment result**.

### 13. An IDE error at every regeneration on Linux (polish, fixed)

- Before: `jetbrains-shots/after-rewrites-before.png` is from the same run; the error balloon ("IDE error
  occurred", blamed on Acadus) came from `PasswordSafe` failing to load `libsecret` in the container.

Every agent job read the API key from the password store to remove it from its record, also when the job
succeeded and when the engine was the Claude CLI. On a Linux desktop without a keyring the platform logs that
read as an error and blames the plugin that asked. Fix: the key is read only when a failed job has error text
to clean.

### 14. Six tabs do not fit (slows, left)

- `jetbrains-shots/overview-first-before.png` at the default width shows Overview, Provenance, Issues (26),
  Runs and Experiments; Zotero is in the overflow list, and the tab strip scrolls when the pointer reaches
  the header's buttons.

Left: VS Code solved it by folding views, which tool window tabs cannot do. The options (merging Runs and
Experiments, moving Zotero into the Overview's References line, or a wider default) change where features
live and need the owner's call.

### 15. Zotero unreachable (polish, left)

- `jetbrains-shots/zotero-before.png`.

"Zotero isn't reachable" in the libraries list, again in the items list with a hint cut off at the right, and a
third time in the status line, with an empty library box. Left: the tab is shared with Add to Bibliography and
the fix belongs with a look at the Zotero flow as a whole.

### 16. PDF preview (polish, left)

- `jetbrains-shots/tex-editor-before.png`, `jetbrains-shots/pdf-compiled-before.png`.

The preview opens at 48 % in a pane where the page could be twice as wide, its toolbar spreads `-`, `48%`, `+`
and `Fit` across the pane, and in a narrow editor the source side of the split collapses to nothing. Left:
`PdfPreviewPanel` has its own sizing rules and SyncTeX tests, and a change to them needs its own pass.

### 17. The value hover ends with TeXiFy's macro definition (polish, left)

- `jetbrains-shots/tex-hover-before.png`.

Below "acc = 84.44%, results/metrics.json" the hover shows `\begingroup\catcode`... from `acadus.sty`, which
TeXiFy's documentation provider adds for any command it can resolve. Left: it comes from TeXiFy.

### 18. A producer script says nothing (polish, left)

- `jetbrains-shots/train-edited-before.png`.

After `MAX_EPOCHS` changed, `train.py` showed no sign that 16 results now depend on an old run. Left: an
editor notification or a gutter marker on producer scripts is a new feature, for both IDEs.

### 19. Idea trajectory and a missing knowledge base (polish, left)

- `jetbrains-shots/trajectory-before.png`, `jetbrains-shots/kb-setup-before.png`.

The same as VS Code's finding 18 for the trajectory. Set Up Literature Knowledge Base without acadus-kb is
a modal with **Copy Install Command**. Left for the same reason as in the VS Code study, and the modal is a
direct answer to the action the person chose.

### 20. Icons (polish, left)

The plugin and tool window icons are being redrawn on `main` so every editor uses the same Acadus mark, so
they were not changed here. Observations for that work: at 16 pixels in the New UI stripe the tool window
icon reads as a plain "A" next to the IDE's line icons (`overview-first-before.png`, right edge), and in Find
Action **Initialize Research Project...** has a red icon unlike the plain actions around it
(`find-action-before.png`).

## Against the IntelliJ Platform UI guidelines

- Notifications: balloons for results that need no answer, one per event (findings 2, 4, 11); a modal only
  where the person must decide before the work continues (the rewrite review).
- Empty states: Experiments without acadus-exp, the Overview before setup, Issues and Runs with nothing to
  show all say what to do next.
- Tool window layout: tabs with one purpose each, the help button and F1 per tab. The tab count is finding 14.
- Dialogs: buttons named for the action (**Initialize**, **Approve**, **Reject Remaining**), a size that fits
  the content and is remembered.
- Keyboard: the Issues tree opens with Enter; the feature help is a `?` icon with the text as its tooltip and
  accessible description.
- New UI look: labels in the IDE font, sentence case for group titles (Features, Get started), theme colors
  for secondary text.

## Tests

Every change has a test (`BasePlatformTestCase`, JUnit3 style): `ManifestParserTest` (cancellation),
`AcadusNotificationsTest` (summary texts, one live notification), `AiRewriteFallbackTest` (what a proposal
was), `RewriteApprovalDialogTest`, `SettingsLabelsTest` (names, when the wizard shows), `GetStartedPanelTest`
(done steps), `OverviewPanelTest`, `IssuesGroupingTest`, `ReadableTimeTest`,
`LaTeXStaleArtifactInspectionTest`, `ExperimentsPanelTest` and `AgentServiceTest` (no secret read on success).
