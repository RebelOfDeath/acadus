---
title: PyCharm and VS Code
order: 230
description: What PyCharm and VS Code share, what each IDE keeps to itself, the settings import, and the differences in UI, commands and features between the plugin and the extension.
section: IDE plugins
---

Acadus exists as a JetBrains plugin and as a VS Code extension. They share the project format and the Python tools, and differ in how the IDE is used. A project made with one opens in the other and works at once. This page lists what carries over, what does not, how to import PyCharm settings into VS Code, and where the two IDEs differ.

## What is shared

Everything Acadus writes into the project has the same format in both IDEs and can be used by both on the same project:

- `.acadus/manifest.yaml`, `.acadus/graph.json`, `.acadus/latex-state.json`, `.acadus/runs/`, `.acadus/jobs/`, `.acadus/experiments/`, `.acadus/plans/`, `.acadus/implementations/`, `.acadus/agent-jobs/`, `.acadus/zotero-references.json` and `.acadus/overleaf-shadow/`
- `.acadus/acadus.conf` and `~/.acadus/acadus.conf`
- The generated values file (`acadus-values.tex` by default), `acadus.sty` and the manuscript
- `CLAUDE.md`, `.claude/skills/` and the project's acadus-kb knowledge base

Run records and fingerprints follow the format that acadus-exp owns (see [Run format](../exp/run-format.md)). A fingerprint written by one IDE is read by the other, with the exception described under [Fingerprints](#fingerprints).

Both IDEs watch the project files and rebuild the graph when they change, so a run started in one shows up in the other. Do not start the same producer from both at once.

## What is not shared

IDE settings stay in the IDE. The VS Code extension never reads or writes `.idea/`, except for the one import command below, and it cannot read the PyCharm password safe.

| In PyCharm | In VS Code |
|---|---|
| Application settings (`options/acadus.xml`, `options/acadus-runner.xml`) | User settings, `acadus.*` |
| Project settings (`.idea/acadus.xml`, `.idea/acadus-runner.xml`) | Folder settings in `.vscode/settings.json`, and workspace state |
| Last synced Overleaf commit, onboarding progress, dismissed prompts, last target per producer | Workspace state per folder |
| API key, Overleaf tokens and acadus-kb token in the password safe | VS Code secret storage. Enter each one again |

See [Settings](settings.md) for every key. Sign in to Overleaf and to a knowledge base server once in each IDE, because the tokens are separate.

## Importing settings from PyCharm

**Acadus: Import Settings from PyCharm...** (`acadus.importPyCharmSettings`) works in a folder with or without a manifest. It reads `.idea/acadus.xml` and `.idea/acadus-runner.xml`, plans the import, shows a confirmation titled **Import Settings from PyCharm** with every value it would write, and writes workspace settings (`.vscode/settings.json`) and workspace state after you confirm with **Import**.

The import follows these rules:

- It adds and never overwrites. A value that VS Code already has, or that the workspace sets differently, is skipped. A second run reports "Nothing to import from PyCharm."
- It reads only the two project files. The application-level files in the IDE's `options/` folder are not read, and a setting that has user scope in VS Code is skipped with the reason "user-level", so set those (engines, models, LaTeX engine, limits, executable paths of agents) in your user settings.
- It converts enum values (`NOTIFY` to `notify`), expands `$PROJECT_DIR$` and `$USER_HOME$`, and checks every value against the setting's type, enum and range. An invalid value is skipped with the reason.
- It flags a path that does not exist on this machine (the worktree folder, the external knowledge base, the acadus-exp executable) and imports it anyway.
- Besides settings it copies these values into workspace state: the paper template, the dismissed-prompt flags, the onboarding flags, the last synced Overleaf commit, and the project and version agents were last connected to the knowledge base for.
- It leaves out options that have no counterpart: the seeding flag, the compile-after-propagation option and the TeXiFy suggestion flag.
- It never writes `.idea` and never imports a secret. The confirmation and the result say so.
- It marks the one-time offer as shown (`acadus.settingsImportOffered`).

When a folder has either file, the folder sets no project-level Acadus setting yet and the offer was not shown or declined before, a notification offers the import once, with the actions **Review and Import**, **Not now** (nothing stored, the offer returns at the next start) and **Don't Ask Again**. The Overview of a folder without a project links to the command as well.

For Overleaf the import is not needed for the first sync. With no stored last synced commit, Acadus uses the HEAD of `.acadus/overleaf-shadow/` as the base, which the plugin leaves at the last synced commit.

## Fingerprints

A version 1 fingerprint (recorded by PyCharm) contains the PyCharm interpreter's path and, for the oldest ones, a LaTeX engine setting. VS Code rebuilds that signature from the interpreter it finds, which is the Python extension's selected environment or a `.venv` or `venv` folder, so it usually does not match. Such artifacts show as changed, **Explain Freshness** names the reason (a fingerprint recorded by another environment) and offers **Regenerate**, which records a version 2 fingerprint. Version 2 fingerprints do not depend on the machine. The staleness reasons are listed in [Concepts](../manuscript/concepts.md).

Both IDEs compute the same environment identity as acadus-exp for producers of kind `r`, `julia`, `matlab`, `octave` and `stata` and for `command` producers with a `toolchain` (see [Run format](../exp/run-format.md#environment-identity)). Both read the same shared test cases. The identity is computed for the machine the IDE runs on, from the interpreter or tool found on its `PATH` (or named in the run block), so a run on a container, a `conda` or `venv` environment, or a remote host records an identity that the IDE does not reproduce, and the IDE then reports the artifact as changed until the producer is regenerated there.

## UI differences

| In PyCharm | In VS Code |
|---|---|
| **Tools > Acadus** menu | The Command Palette (`Acadus: ...`) and the **Acadus** submenu in the Overview view's `...` menu |
| Acadus tool window with tabs (Overview, Provenance, Issues, Runs, Experiments, Zotero) | The Acadus view container in the Activity Bar with the same six views. Runs, Experiments and Zotero start folded in a new workspace. The knowledge base and the idea trajectory are editor tabs |
| Overview tab: without a project, one question with six jobs and the list **Also available**. In a project, the checklist titled **Get started** while numbers are tracked, one line per feature in use with its state (`6 papers`), and the list of the others. The longer text is the tooltip | The Overview view: the same question, jobs, checklist and list, from the same shared file |
| Issues tab: a tree that folds the stale artifacts of a producer that share a reason into one expandable row when there are two or more | The Issues view folds the stale artifacts of a producer into one row when it has two or more |
| Dialogs for Initialize, Register Producer, Declare Artifact, Explain Freshness, Skill Registry | Webview forms |
| Partial-accept diff dialog with an editable current side and transfer arrows | The review editor, a webview with per-change Accept and Reject. It does not let you type into the current text. Edit the file afterwards. Closing the tab counts as Discard |
| Rewrite approval dialog, one per passage, titled **Proposed Prose Rewrite N of M**. It says which value changed from what to what and in which file, wraps long lines in the diff, and offers **Reject Remaining** in a series. It stays a dialog because the platform diff fits one, and a regeneration waits for the answers before it reports | The review editor with the sentence as one change, approved or rejected as a whole. Nothing is modal |
| Alt+Enter intentions (Declare as artifact, Regenerate and Propagate, Update to the latest result) | Quick fixes and CodeLens (`Cmd+.` or `Ctrl+.`) |
| Gutter markers, inspections and hover through TeXiFy IDEA | Part of the extension. No other extension is needed |
| The IDE's PDF preview split (source and PDF side by side in one editor) | Acadus's own PDF viewer in a side panel that you open, with SyncTeX |
| The IDE's built-in MCP server (the bundled MCP Server plugin) | The extension's own MCP server on `127.0.0.1` with a bearer token, one per window. **Acadus: Connect Agents** registers it for Claude Code |
| F1 opens the page for the current tab | F1 is the Command Palette. Each Acadus view has a help button in its title bar |
| **Compile Manuscript** opens the root document with its preview and compiles | **Acadus: Compile Manuscript** compiles, and LaTeX errors with a line go to the Problems panel |
| The **New Project** wizard | **Initialize Research Project...** runs in the open folder. The Get Started walkthrough on the Welcome page shows the same jobs and features as the Overview |
| Settings page **Settings > Tools > Acadus** with Apply: Manuscript, Runner, Execution, Languages, LaTeX, AI Rewrite, Agents, then the folded Implementation, Overleaf, Zotero and knowledge base groups. Choices show as words (**Claude Code CLI**, **latexmk**, **Say it is out of date**) | The Settings editor, saved at once. Buttons such as Test connection, Check and Install LaTeX are commands. Runner, Execution and LaTeX come before Implementation |
| Notifications: one acadus-exp missing notification at a time (buttons **Install**, **Use built-in runner**, **Settings**), no second PDF out-of-date notification while one is open, and no **LaTeX compiled successfully** balloon while a `.tex` file or the PDF is open, since the preview shows the result | The same, and a regeneration leaves out the summary next to a failure when nothing changed |
| **Open PDF Preview** needs a `.tex` editor | With no `.tex` editor active it opens the folder's root document (a file with `\documentclass`, `main.tex` first) and its preview |
| Python interpreter from the IDE's Python SDK, else `.venv` or `venv` in the project, else `python3` or `python` on `PATH` | The Python extension's selection for the folder, or `.venv` or `venv` in the project |
| Help button opens the documentation | `Acadus: Open Acadus Documentation` and `Acadus: Open Documentation for This View` |

### Formatting keys

The four formatting toggles keep the same keys in both IDEs, in LaTeX editors only:

| Action | Key |
|---|---|
| Toggle Bold (`\textbf`) | Ctrl or Cmd+Shift+B |
| Toggle Italic (`\textit`) | Ctrl or Cmd+I |
| Toggle Underline (`\underline`) | Ctrl or Cmd+U |
| Toggle Link (`\href`) | Ctrl or Cmd+Alt+Shift+R |

In VS Code, Ctrl or Cmd+Shift+B is also **Run Build Task**. In a LaTeX editor the bold toggle takes it. Rebind any of them in the Keyboard Shortcuts editor (search `Acadus: Toggle`). Toggle Link asks for the URL in an input box.

### Command names

Every PyCharm action id maps to a VS Code command id (the title is the same unless noted). PyCharm groups the actions under **Tools > Acadus**.

| Title | PyCharm action id | VS Code command id |
|---|---|---|
| Initialize Research Project... | `Acadus.InitializeProject` | `acadus.initializeProject` |
| Change Paper Template... | `Acadus.MigrateTemplate` | `acadus.migrateTemplate` |
| Reindex Provenance Graph | `Acadus.ReindexProject` | `acadus.reindexProject` |
| Regenerate All Stale Artifacts | `Acadus.RegenerateAllStale` | `acadus.regenerateAllStale` |
| Regenerate and Propagate | `Acadus.RegenerateElement` | `acadus.regenerateElement` |
| Propagate from Current Outputs | `Acadus.PropagateFromOutputs` | `acadus.propagateFromOutputs` |
| Check Text | `Acadus.CheckText` | `acadus.checkText` |
| Review Text Rules | `Acadus.ReviewTextRules` | `acadus.reviewRules` |
| Suggest Wording for Broken Claims | `Acadus.SuggestWording` | `acadus.suggestWording` |
| Register as Producer | `Acadus.RegisterProducer` | `acadus.registerProducer` |
| Bind as Figure | `Acadus.BindFigure` | `acadus.bindFigure` |
| Toggle Bold, Italic, Underline, Link | `Acadus.ToggleBold`, `Acadus.ToggleItalic`, `Acadus.ToggleUnderline`, `Acadus.ToggleLink` | `acadus.toggleBold`, `acadus.toggleItalic`, `acadus.toggleUnderline`, `acadus.toggleLink` |
| Check Citations | `Acadus.CheckCitations` | `acadus.checkCitations` |
| Check Before Submission | `Acadus.CheckSubmission` | `acadus.checkBeforeSubmission` |
| Zotero Library... | `Acadus.SearchZoteroLibrary` | `acadus.searchZoteroLibrary` |
| Open Knowledge Base | `Acadus.KnowledgeBase.Open` | `acadus.knowledgeBase.open` |
| Set Up Literature Knowledge Base... | `Acadus.KnowledgeBase.SetUp` | `acadus.knowledgeBase.setUp` |
| Open Subscribed Knowledge Base... | `Acadus.KnowledgeBase.OpenHosted` | `acadus.knowledgeBase.openHosted` |
| Sync Knowledge Base | `Acadus.KnowledgeBase.Sync` | `acadus.knowledgeBase.sync` |
| Pull Subscribed Knowledge Bases | `Acadus.KnowledgeBase.Pull` | `acadus.knowledgeBase.pull` |
| Connect Agents to Knowledge Base | `Acadus.KnowledgeBase.ConnectAgents` | `acadus.knowledgeBase.connectAgents` |
| Add to Knowledge Base | `Acadus.KnowledgeBase.Add` | `acadus.knowledgeBase.add` |
| Idea Trajectory... | `Acadus.Trajectory.Show` | `acadus.trajectory.show` |
| Idea Trajectory (for a plan, record or experiment file) | `Acadus.Trajectory.ShowForFile` | `acadus.trajectory.showForFile` |
| Plan from Idea... | `Acadus.Implementation.PlanFromIdea` | `acadus.implementation.planFromIdea` |
| Approve Plan... | `Acadus.Implementation.ApprovePlan` | `acadus.implementation.approvePlan` |
| Implement Plan... | `Acadus.Implementation.ImplementPlan` | `acadus.implementation.implementPlan` |
| Review Implementation... | `Acadus.Implementation.Review` | `acadus.implementation.review` |
| Mark Plan Implemented... | `Acadus.Implementation.MarkImplemented` | `acadus.implementation.markImplemented` |
| Connect to Overleaf... | `Acadus.ConnectOverleaf` | `acadus.connectOverleaf` |
| Pull from Overleaf | `Acadus.PullFromOverleaf` | `acadus.pullFromOverleaf` |
| Push to Overleaf | `Acadus.PushToOverleaf` | `acadus.pushToOverleaf` |
| Open Skill Registry... | `Acadus.OpenSkillRegistry` | `acadus.openSkillRegistry` |
| Open Acadus Settings... | `Acadus.OpenSettings` | `acadus.openSettings` |
| Open Acadus Documentation | `Acadus.Docs` (Help menu) | `acadus.openDocs` |
| About Acadus... | `Acadus.About` | `acadus.about` |

Commands that exist only in VS Code (PyCharm offers the function in a dialog, a tab or an intention):

| Area | Commands |
|---|---|
| Provenance and runs | `acadus.declareArtifact`, `acadus.updateToLatestResult`, `acadus.explainFreshness`, `acadus.goToManuscript`, `acadus.goToProducer`, `acadus.regenerateOnTarget`, `acadus.checkTarget`, `acadus.openRunLogs`, `acadus.cancelRun`, `acadus.refreshRun`, `acadus.exportRun`, `acadus.discussResult` |
| LaTeX and PDF | `acadus.compile` (Compile Manuscript), `acadus.openPdfPreview`, `acadus.syncTexForward`, `acadus.latex.validateToolchain`, `acadus.latex.installToolchain`, `acadus.pdf.open`, `acadus.pdf.find`, `acadus.pdf.zoomIn`, `acadus.pdf.zoomOut`, `acadus.pdf.fitWidth`, `acadus.pdf.toggleFollowCaret`, `acadus.pdf.showCompileLog`, `acadus.pdf.useAsDefaultViewer`, `acadus.pdf.resetDefaultViewer`, `acadus.pdf.sessions` |
| Zotero | `acadus.zotero.refresh`, `.addToBibliography`, `.addAllInCollection`, `.openInZotero`, `.openDoi`, `.removeFromBibliography`, `.resolveConflicts`, `.testConnection` |
| Knowledge base | `acadus.knowledgeBase.reload`, `.openInBrowser`, `.signIn`, `.signOut`, `.manageSubscriptions`, `.testConnection`, `.refreshList` |
| Experiments | `acadus.experiments.refresh`, `.run`, `.cancel`, `.aggregate`, `.openFile`, `.reveal`, `.openLogs`, `.promote`, `.recordResult` |
| Review editor | `acadus.review.apply`, `.discard`, `.nextHunk`, `.previousHunk`, `.acceptHunk`, `.rejectHunk`, `.toggleLayout` |
| Runner and agents | `acadus.detectAcadusExp`, `acadus.installAcadusExp`, `acadus.useBuiltInRunner`, `acadus.agents.checkEngine`, `acadus.rewrite.testConnection`, `acadus.setApiKey`, `acadus.mcp.connectAgents`, `acadus.mcp.rotateToken` |
| Views and support | `acadus.getStarted`, `acadus.overview`, `acadus.provenance`, `acadus.issues`, `acadus.runs`, `acadus.experiments`, `acadus.zotero`, `acadus.showLog`, `acadus.openDocsForView`, `acadus.importPyCharmSettings` |

## Feature differences

Present in PyCharm only:

- The **New Project** wizard entry.
- **Use this token for my other Overleaf projects too** in the Overleaf dialog, which stores the account-level token.
- **Let coding agents use Acadus** in the Overview opens the skill registry, because the IDE's own MCP server is set up in the IDE settings. In VS Code it runs **Acadus: Connect Agents**.
- TeXiFy IDEA integration (optional there, since VS Code has the features built in).
- The **Sync now** button next to the Overleaf auto-pull interval (use **Acadus: Pull from Overleaf** in VS Code).
- An editable current side in the partial-accept diff, for rewrites, template migration, Overleaf conflicts and `.bib` conflicts.
- IDE help ids: F1 opens the documentation page of the selected tool window tab.

Present in VS Code only:

- The `vscode-lm` agent engine for completion jobs on VS Code language models.
- **Acadus: Compile Manuscript**, the Problems panel entries for LaTeX (source `Acadus LaTeX`) and for the manifest (source `Acadus`).
- **Acadus: Import Settings from PyCharm...**.
- Remote development (SSH, WSL, containers). The extension runs on the remote machine.
- Workspace trust: executable settings are ignored and no program starts in an untrusted workspace.
- The status bar item, CodeLens on bindings (`acadus.editor.codeLens`), PDF viewer commands and settings (`acadus.pdf.*`), and the option to use the Acadus PDF viewer for all PDF files.
- A separate MCP server per window with `Connect Agents` and `Rotate MCP Token`, instead of the IDE's MCP server.

Behavior that was fixed in the VS Code port and so differs from the plugin:

- A push to Overleaf that finds a file changed on both sides sends nothing and says so. The last synced commit does not advance past unresolved conflicts, so a later push cannot overwrite the Overleaf edit. In the plugin the conflict review runs inside the push and the push repeats up to five rounds.
- A `zotero-references.json` with extra fields is read and kept. The plugin read such a file as empty and overwrote it on the next add.
- The last-run lookup of a producer matches the producer's id exactly. The plugin matched file names by prefix and could pick another producer's record.
- Initialize reports what it created. The plugin's completion balloon says "Regenerated 0 producers" after Initialize.
- A cancelled compile stops `latexmk` and its children, and a time limit is reported as its own result. In the plugin the process runs on until the timeout.
- A comment `% acadus:figure id=...` binds the next `\includegraphics` whether or not it has options. The plugin lost the binding when an `\includegraphics` without options came later in the file.
- A backslash in a generated value is written as `\textbackslash ` by both IDEs. Earlier versions of the plugin wrote `\textbackslash\{\}`, which printed as `\{}`; both IDEs still read values files with that form.
- Paragraph boundaries for rewrites accept CRLF line breaks and blank lines that hold spaces.
- Propagate from Current Outputs asks for the producer when no binding is on the caret line. The plugin did nothing without an editor.
- Git runs with terminal prompts off for Overleaf, so a missing or wrong token fails at once with an error that does not contain the token. Folders reached through symbolic links are not entered.
- A binary file is listed but never changed by the review editor.
- The uncommitted-changes modal of the template migration has **Cancel** as the default button, so pressing Enter does not proceed.
- The PDF counts as current when the hash of the saved files matches `.acadus/latex-state.json`. An unsaved edit does not mark it out of date until you save.

## Comments

Both read and write the same [comment files](../manuscript/comments.md). They differ in how threads are shown.

| Topic | PyCharm | VS Code |
|---|---|---|
| Threads at the text | A highlight and a gutter icon that opens the thread window | The editor's own comment threads and Comments panel |
| All threads | The **Comments** tab of the Acadus tool window | **Acadus: Show Comment Threads** |
| Thread whose text was edited | Highlighted at its new text, with the old and the new text in the thread window | At its new text, with **Text changed** and the old text in the thread title |
| Thread whose text is gone | Listed in the tab, with no mark in the editor | Attached to the file without a line, and listed |
| Deleted message | Shown as deleted in the thread window | Shown as deleted in the thread |

## Diagram editor

Both IDEs show the same page with the same engine, blocks and protocol (see [Diagram editor](../diagrams/overview.md)). They differ in the host.

| Topic | PyCharm | VS Code |
|---|---|---|
| Opening | Gutter icon at `\begin{tikzpicture}` and the actions **Edit TikZ Diagram**, **New TikZ Diagram** | CodeLens **Edit diagram** and the commands **Acadus: Edit TikZ Diagram**, **Acadus: New TikZ Diagram** |
| Where | An editor tab in a split next to the source, not reopened after a restart | A panel beside the source, restored after a reload, or a custom editor for `.tikz` files |
| Requirement | An IDE with JCEF | None |
| Settings | Snap, grid and automatic preview for the whole IDE, changed in the editor | `acadus.tikz.*`, also in the Settings editor |
| Images dragged from the IDE | Not supported: a file dragged from the Project view opens in a tab. Use the image button | Files of the folders of the window, with Shift held while dropping from the Explorer |
| Theme | Follows the IDE theme | Follows the VS Code theme |
| Agent tools | None | The six `acadus_tikz_*` tools |
| Submission check report | A window beside the editor; marks on `.tex` lines need TeXiFy | A panel beside the editor; findings in the Problems panel, `.bib` lines too |

## Slide editor

Both IDEs show the same page with the same engine, templates and protocol (see [Slide editor](../slides/overview.md)). They differ in the host.

| Topic | PyCharm | VS Code |
|---|---|---|
| Opening | Gutter icon at `\begin{frame}` and the actions **Edit Slides**, **New Presentation...** | CodeLens **Edit slides** and the commands **Acadus: Edit Slides**, **Acadus: New Presentation** |
| Where | An editor tab in a split next to the source | A panel beside the source, restored after a reload, or a custom editor for `.tex` files |
| Requirement | An IDE with JCEF | None |
| Settings | Snap, grid and notes for the whole IDE, changed in the editor | `acadus.slides.*`, also in the Settings editor |
| Export and presenting | From the editor | From the editor, and as commands. **Acadus: Export Slides to PDF** also makes a handout |
| Presenting on a remote machine | The IDE opens the file in the browser | A forwarded port, so the browser at home shows it |
| Agent tools | None | The seven `acadus_slides_*` tools |

## Using both IDEs on one project

Both read and write the shared files and keep their own settings. Two cautions apply. Do not start the same producer from both IDEs at once. Enter the tokens in each IDE separately.
