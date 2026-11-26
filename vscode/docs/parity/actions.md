# Actions and commands

Scope: every action, group and intention registered in `plugin.xml`, plus the user-invocable controls the Kotlin plugin builds in code (tool window tabs, toolbars, context menus, notification actions, editor banners, dialog buttons, settings page buttons). Each block maps one control to a VS Code command, menu placement and `when` clause, and names the area file that covers the behaviour behind it.

Kotlin source paths are relative to `src/main/kotlin/com/jetbrains/acadus/`. Test paths are relative to `src/test/kotlin/com/jetbrains/acadus/`. Most actions have no direct test; the tests listed for them cover the service the action calls.

## Summary table

| ID | Title | Kotlin id | VS Code command | Kotlin shortcut | Owner |
|---|---|---|---|---|---|
| ACT-01 | Initialize Research Project… | `Acadus.InitializeProject` | acadus.initializeProject | none | E1 |
| ACT-02 | Change Paper Template… | `Acadus.MigrateTemplate` | acadus.migrateTemplate | none | E1 |
| ACT-03 | Reindex Provenance Graph | `Acadus.ReindexProject` | acadus.reindexProject | none | E1 |
| ACT-04 | Regenerate All Stale Artifacts | `Acadus.RegenerateAllStale` | acadus.regenerateAllStale | none | E1 |
| ACT-05 | Regenerate and Propagate | `Acadus.RegenerateElement` | acadus.regenerateElement | none | E1 |
| ACT-06 | Propagate from Current Outputs | `Acadus.PropagateFromOutputs` | acadus.propagateFromOutputs | none | E1 |
| ACT-07 | Register as Producer | `Acadus.RegisterProducer` | acadus.registerProducer | none | E1 |
| ACT-08 | Acadus: Bind as Figure | `Acadus.BindFigure` | acadus.bindFigure | none | E2 |
| ACT-09 | Check Citations (ARS) | `Acadus.CheckCitations` | acadus.checkCitations | none | E1 |
| ACT-10 | Zotero Library… | `Acadus.SearchZoteroLibrary` | acadus.searchZoteroLibrary | none | E1 |
| ACT-11 | Open Knowledge Base | `Acadus.KnowledgeBase.Open` | acadus.knowledgeBase.open | none | E1 |
| ACT-12 | Set Up Literature Knowledge Base… | `Acadus.KnowledgeBase.SetUp` | acadus.knowledgeBase.setUp | none | E1 |
| ACT-13 | Open Subscribed Knowledge Base… | `Acadus.KnowledgeBase.OpenHosted` | acadus.knowledgeBase.openHosted | none | E1 |
| ACT-14 | Sync Knowledge Base | `Acadus.KnowledgeBase.Sync` | acadus.knowledgeBase.sync | none | E1 |
| ACT-15 | Pull Subscribed Knowledge Bases | `Acadus.KnowledgeBase.Pull` | acadus.knowledgeBase.pull | none | E1 |
| ACT-16 | Connect Agents to Knowledge Base | `Acadus.KnowledgeBase.ConnectAgents` | acadus.knowledgeBase.connectAgents | none | E1 |
| ACT-17 | Add to Knowledge Base | `Acadus.KnowledgeBase.Add` | acadus.knowledgeBase.add | none | E1 |
| ACT-18 | Idea Trajectory... | `Acadus.Trajectory.Show` | acadus.trajectory.show | none | E1 |
| ACT-19 | Idea Trajectory (from a file) | `Acadus.Trajectory.ShowForFile` | acadus.trajectory.showForFile | none | E1 |
| ACT-20 | Plan from Idea... | `Acadus.Implementation.PlanFromIdea` | acadus.implementation.planFromIdea | none | E6 |
| ACT-21 | Approve Plan... | `Acadus.Implementation.ApprovePlan` | acadus.implementation.approvePlan | none | E6 |
| ACT-22 | Implement Plan... | `Acadus.Implementation.ImplementPlan` | acadus.implementation.implementPlan | none | E6 |
| ACT-23 | Review Implementation... | `Acadus.Implementation.Review` | acadus.implementation.review | none | E6 |
| ACT-24 | Mark Plan Implemented... | `Acadus.Implementation.MarkImplemented` | acadus.implementation.markImplemented | none | E6 |
| ACT-25 | Connect to Overleaf… | `Acadus.ConnectOverleaf` | acadus.connectOverleaf | none | E1 |
| ACT-26 | Pull from Overleaf | `Acadus.PullFromOverleaf` | acadus.pullFromOverleaf | none | E1 |
| ACT-27 | Push to Overleaf | `Acadus.PushToOverleaf` | acadus.pushToOverleaf | none | E1 |
| ACT-28 | Open Skill Registry… | `Acadus.OpenSkillRegistry` | acadus.openSkillRegistry | none | E1 |
| ACT-29 | Open Acadus Settings… | `Acadus.OpenSettings` | acadus.openSettings | none | E1 |
| ACT-30 | Acadus Documentation | `Acadus.Docs` | acadus.openDocs | none | E1 |
| ACT-31 | About Acadus… | `Acadus.About` | acadus.about | none | E1 |
| ACT-32 | Acadus: Toggle Bold | `Acadus.ToggleBold` | acadus.toggleBold | `control shift B` | E2 |
| ACT-33 | Acadus: Toggle Italic | `Acadus.ToggleItalic` | acadus.toggleItalic | `control I` | E2 |
| ACT-34 | Acadus: Toggle Underline | `Acadus.ToggleUnderline` | acadus.toggleUnderline | `control U` | E2 |
| ACT-35 | Acadus: Toggle Link | `Acadus.ToggleLink` | acadus.toggleLink | `control alt shift R` | E2 |
| ACT-36 | Tools > Acadus menu (Acadus.Actions) | `Acadus.Actions` | acadus.menu | none | E1 |
| ACT-37 | Literature Knowledge Base submenu (Acadus.KnowledgeBaseGroup) | `Acadus.KnowledgeBaseGroup` | acadus.knowledgeBaseMenu | none | E1 |
| ACT-38 | Implementation submenu (Acadus.ImplementationGroup) | `Acadus.ImplementationGroup` | acadus.implementationMenu | none | E1 |
| ACT-39 | Editor context menu group (Acadus.EditorPopupGroup) | `Acadus.EditorPopupGroup` | (see block) | see ACT-32 to ACT-35 | E2 |
| ACT-40 | Project view context group (Acadus.ProjectViewGroup) | `Acadus.ProjectViewGroup` | (see block) | none | E1 |
| ACT-41 | Manuscript folder submenu (Acadus.ManuscriptFolderGroup) | `Acadus.ManuscriptFolderGroup` | acadus.manuscriptFolderMenu | none | E1 |
| ACT-42 | Acadus: Declare as artifact (intention) | `intention/DeclareArtifactIntention` | acadus.declareArtifact | Alt+Enter | E2 |
| ACT-43 | Regenerate and Propagate (intention) | `intention/RegenerateIntention` | (see block) | Alt+Enter | E2 |
| ACT-44 | Update to the latest result (quick fix) | `inspection/UpdateToLatestResultFix` | acadus.updateToLatestResult | Alt+Enter | E2 |
| ACT-45 | Acadus tool window | tool window `Acadus` | acadus.overview | none | E4 |
| ACT-46 | Documentation for This Tab (help buttons) | code-built | acadus.openDocsForView | F1 | E4 |
| ACT-47 | Overview tab links | code-built | acadus.overview | none | E4 |
| ACT-48 | Get Started checklist | code-built | acadus.getStarted | none | E4 |
| ACT-49 | Provenance tree: open and select | code-built | acadus.provenance | none | E4 |
| ACT-50 | Explain Freshness | code-built | acadus.explainFreshness | none | E5 |
| ACT-51 | Regenerate on Target… | code-built | acadus.regenerateOnTarget | none | E4 |
| ACT-52 | Check Target… | code-built | acadus.checkTarget | none | E4 |
| ACT-53 | Propagate from Current Outputs (view context menu) | code-built | acadus.propagateFromOutputs | none | E4 |
| ACT-54 | Issues tab: open and Go to Manuscript | code-built | acadus.issues | none | E4 |
| ACT-55 | Runs tab: open logs | code-built | acadus.runs | none | E4 |
| ACT-56 | Cancel Run | code-built | acadus.cancelRun | none | E4 |
| ACT-57 | Refresh Status (run) | code-built | acadus.refreshRun | none | E4 |
| ACT-58 | Export Run for acadus-kb | code-built | acadus.exportRun | none | E4 |
| ACT-59 | Experiments: Refresh | code-built | acadus.experiments.refresh | none | E4 |
| ACT-60 | Experiments: Run | code-built | acadus.experiments.run | none | E4 |
| ACT-61 | Experiments: Cancel | code-built | acadus.experiments.cancel | none | E4 |
| ACT-62 | Experiments: Aggregate | code-built | acadus.experiments.aggregate | none | E4 |
| ACT-63 | Experiments: Open Experiment File | code-built | acadus.experiments.openFile | none | E4 |
| ACT-64 | Experiments: Open Logs | code-built | acadus.experiments.openLogs | none | E4 |
| ACT-65 | Experiments: Promote to Manuscript | code-built | acadus.experiments.promote | none | E4 |
| ACT-66 | Experiments: Record Result | code-built | acadus.experiments.recordResult | none | E4 |
| ACT-67 | Experiments: Idea Trajectory (context menu) | code-built | acadus.trajectory.show | none | E4 |
| ACT-68 | Experiments: Open the runner setting | code-built | acadus.experiments | none | E4 |
| ACT-69 | Zotero: libraries, collections and search | code-built | acadus.zotero | none | E4 |
| ACT-70 | Zotero: Add to Bibliography | code-built | acadus.zotero.addToBibliography | none | E4 |
| ACT-71 | Zotero: Add All in Collection | code-built | acadus.zotero.addAllInCollection | none | E4 |
| ACT-72 | Zotero: Open in Zotero and Open DOI | code-built | acadus.zotero.openInZotero | none | E4 |
| ACT-73 | Zotero: Refresh | code-built | acadus.zotero.refresh | none | E4 |
| ACT-74 | Zotero: Remove from Bibliography | code-built | acadus.zotero.removeFromBibliography | none | E4 |
| ACT-75 | Zotero: Resolve Conflicts… | code-built | acadus.zotero.resolveConflicts | none | E5 |
| ACT-76 | Trajectory tab: filters | code-built | (see block) | none | E6 |
| ACT-77 | Trajectory tab: open an event | code-built | acadus.trajectory.openTarget | Enter on a row | E6 |
| ACT-78 | Trajectory tab: Reload | code-built | acadus.trajectory.reload | none | E6 |
| ACT-79 | Knowledge Base tab: Plan from idea and Trajectory | code-built | acadus.implementation.planFromIdea | none | E6 |
| ACT-80 | Knowledge Base tab: Sync, Reload, Open in Browser, Retry | code-built | acadus.knowledgeBase.reload | none | E6 |
| ACT-81 | LaTeX editor with PDF preview split | `fileEditorProvider` `LaTeXPreviewFileEditorProvider` | acadus.openPdfPreview | none | E3 |
| ACT-82 | PDF preview: Compile (stale banner), zoom | code-built | acadus.compile | none | E3 |
| ACT-83 | SyncTeX: caret to PDF and double-click to source | code-built | acadus.syncTexForward | double-click in the PDF | E3 |
| ACT-84 | Run failure: Open stderr | code-built | acadus.openRunLogs | none | E1 |
| ACT-85 | Graph problems: Open file | code-built | (see block) | none | E1 |
| ACT-86 | AI rewrite degraded and rewrite skipped | code-built | (see block) | none | E1 |
| ACT-87 | acadus-exp missing: Install, Use the built-in runner, Open Settings | code-built | acadus.installAcadusExp | none | E1 |
| ACT-88 | Resumed run ended: Propagate from Current Outputs | code-built | acadus.propagateFromOutputs | none | E1 |
| ACT-89 | Initialization prompt | code-built | (see block) | none | E1 |
| ACT-90 | TeXiFy suggestion | code-built | (none) | none | E1 |
| ACT-91 | Values file not generated: Generate Now | code-built | (see block) | none | E1 |
| ACT-92 | PDF out of date: Compile now, Always compile automatically | code-built | (see block) | none | E3 |
| ACT-93 | Compile result: Open PDF, Show log | code-built | (see block) | none | E3 |
| ACT-94 | Knowledge base notifications and install prompt | code-built | (see block) | none | E6 |
| ACT-95 | Result recorded: Discuss this result | code-built | (see block) | none | E6 |
| ACT-96 | Implementation outcome and merged-branch offers | code-built | (see block) | none | E6 |
| ACT-97 | Feedback dialog: File selected | code-built | (see block) | none | E6 |
| ACT-98 | Plan file banner | `editorNotificationProvider` `PlanEditorNotification` | (see block) | none | E6 |
| ACT-99 | Implementation record banner | `editorNotificationProvider` `ImplementationRecordNotificati | (see block) | none | E6 |
| ACT-100 | Rewrite approval: Approve and Reject | code-built | (see block) | none | E5 |
| ACT-101 | Partial-accept review: Apply Selected Changes and Discard | code-built | (see block) | none | E5 |
| ACT-102 | First-run setup wizard | code-built | (see block) | none | E4 |
| ACT-103 | Skill registry panel actions | code-built | (see block) | none | E5 |
| ACT-104 | Target picker: Check target | code-built | (see block) | none | E5 |
| ACT-105 | New Project wizard entry | `directoryProjectGenerator` `AcadusProjectGenerator` | (none) | none | E5 |
| ACT-106 | Overleaf: Sync now | code-built | acadus.pullFromOverleaf | none | E1 |
| ACT-107 | Zotero: Test connection | code-built | acadus.zotero.testConnection | none | E1 |
| ACT-108 | Knowledge base server: Test connection, Sign out, Refresh List, Update Subscriptions | code-built | acadus.knowledgeBase.signIn | none | E6 |
| ACT-109 | Agents: Check engine | code-built | acadus.agents.checkEngine | none | E1 |
| ACT-110 | AI rewrite: Test connection and Validate Claude CLI | code-built | acadus.rewrite.testConnection | none | E1 |
| ACT-111 | LaTeX engine: Validate and Download / Install | code-built | acadus.latex.validateToolchain | none | E1 |
| ACT-112 | Runner: Detect and Install acadus-exp | code-built | acadus.detectAcadusExp | none | E1 |
| ACT-113 | One-time hint tooltips (GotIt) | code-built | (none) | none | E4 |

Blocks per owner: E1 44, E2 9, E3 5, E4 31, E5 7, E6 17. Total 113.


## How to read the blocks

Command id rule: drop `Acadus.`, lower the first letter of each dot segment (`Acadus.KnowledgeBase.Open` becomes `acadus.knowledgeBase.open`). Commands for controls that have no Kotlin action id use the same style and are proposed here (`acadus.explainFreshness` and so on); they appear again in "VS Code commands without a Kotlin action".

Command titles carry the category `Acadus`, so the Command Palette shows `Acadus: <title>`. Titles keep the Kotlin text, including the trailing ellipsis where the Kotlin text has one.

Context keys used in `when` clauses. All are set by the extension (E1) and must be cheap to compute (no file system access on a keystroke).

| Context key | True when | Kotlin source of the rule |
|---|---|---|
| `acadus.hasAcadusDir` | the workspace folder has a `.acadus` directory | `engine/AcadusProjectDetector.kt` `isEnabled` |
| `acadus.hasManifest` | the workspace folder has `.acadus/manifest.yaml` (also the activation event) | `AcadusProjectDetector.hasManifest` |
| `acadus.arsConfigured` | citation checking can run (mode not Off and its path set) | `adapters/ArsAdapter.kt` `isConfigured` |
| `acadus.overleafConnected` | the project has an Overleaf git URL | `adapters/OverleafSyncAdapter.kt` `isConfigured` |
| `acadus.kbPresent` | the project has a knowledge base (an `acadus-kb.toml` in its folder, or a server connection) | `engine/kb/KnowledgeBaseService.kt` `isPresent` |
| `acadus.kbIsServer` | the knowledge base connection kind is Server | `KbConnectionKind.SERVER` |
| `acadus.kbHasHosted` | the project has at least one hosted knowledge base to open | `KnowledgeBaseService.hostedKbs` |
| `acadus.kbHasUpstreams` | the project subscribes to at least one shared knowledge base | `KnowledgeBaseService.upstreams` |
| `acadus.runnerIsExp` | the runner setting is acadus-exp | `adapters/ExecutionService.kt` `runnerKind` |
| `acadus.manuscriptRootPaths` | array holding the absolute path of each folder's manuscript root, for `resourcePath in acadus.manuscriptRootPaths` | `actions/ManuscriptFolderActionGroup.kt` |
| `acadus.caretOnIncludegraphics` | the caret line of the active `.tex` editor matches `\includegraphics` | `actions/BindFigureAction.kt` |
| `acadus.caretOnBinding` | the caret line holds `% acadus:figure id=...` or `\acadusvalue{...}` | `actions/RegenerateElementAction.kt` |

Explorer `when` clauses written with `resourcePath =~ /[\\/]\.acadus[\\/]plans[\\/]/` use both slash styles so they hold on Windows.

Owner rule for ACT-01 to ACT-35: E1 registers the command, menu entry, `when` clause and keybinding (plan, E1); E2 owns Bind as Figure and the four toggles (editor features); E6 owns the five implementation commands (plan, E6). The behaviour behind a command belongs to the owners named in the area files (the `Behaviour items` field), and a webview form or review editor a command opens belongs to E5.

Plan status values: Same, Changed, New, Not supported, or "Not in plan" (the plan's feature tables do not list it).

Reconciliation of "all 35 commands" in the plan: `plugin.xml` registers exactly 35 actions (ACT-01 to ACT-35). Six more registrations are groups (ACT-36 to ACT-41, menu structure only) and two are intentions (ACT-42, ACT-43). All 35 actions get a VS Code command id by the rule above (1:1), so the "35 commands" figure stands. Of the 35, these also surface as non-command UI: Bind as Figure (ACT-08, also a CodeLens and code action on the include line), Regenerate and Propagate (ACT-05, also a code action and CodeLens on bindings), the four toggles (ACT-32 to ACT-35, keybindings only plus editor context menu), Show Idea Trajectory for a File (ACT-19, explorer menu and CodeLens). No action is menu-group-only; the six groups are separate.

---

## A. Actions registered in plugin.xml

### ACT-01 Initialize Research Project…
- **Kotlin id:** `Acadus.InitializeProject`
- **Feature:** Scaffolds `.acadus/`, the manuscript folder and (optionally) an example producer in the open project. A form asks for manuscript root (default `paper`), paper template (plain or a venue), example producer, initialize git if absent, add acadus-exp to `requirements.txt`, gitignore `results/` and `figures/`, and connect Overleaf. Afterwards it records the manuscript root and template in the project settings, optionally opens the Overleaf connect dialog, rebuilds the graph, opens the root document and starts a compile, then shows an information dialog (`Created N item(s). Skipped M existing item(s).` or `Nothing to create.`, title `Acadus: Project Initialized`). It also posts the run-success notification with 0 producers and the created count (see Unclear behaviour).
- **Kotlin:** `actions/InitializeAcadusProjectAction.kt`, `ui/InitializeProjectDialog.kt`, `engine/ProjectScaffolder.kt`, `engine/latex/LaTeXPdfSyncService.kt` (`openManuscriptAndCompile`)
- **Tests:** `ProjectScaffolderTest` (scaffold content); no direct action test
- **Strings:** literal `Initialize Research Project…`, `Acadus: Project Initialized`, `Created N item(s). `, `Skipped N existing item(s). `, `Nothing to create.`
- **Menus:** Tools > Acadus (first item under the "Project" separator); Overview tab button (ACT-47); Get Started step 1 (ACT-48); notification action `Initialize…` (ACT-96); Knowledge Base setup offers it when the project is not an Acadus project (ACT-12).
- **Shortcuts:** none
- **Enabled when:** always enabled; does nothing if the project has no base directory.
- **VS Code:** `acadus.initializeProject`, title `Initialize Research Project…`; Command Palette always (no `when`); also shown as a welcome-view button in the Overview view when `!acadus.hasAcadusDir`. The form is a webview (E5).
- **Acceptance:** In an empty folder, run the command, accept the defaults, and check that `.acadus/manifest.yaml`, `paper/main.tex`, `CLAUDE.md` section and `.claude/skills/acadus` exist and the root document opens beside a compiling PDF. Run it again in the same folder: nothing is overwritten and the dialog reports skipped items.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.InitializeProject-->SUP-01, SUP-17, SUP-18, MAN-50, XC-03, XC-12, XC-55<!--/items-->

### ACT-02 Change Paper Template…
- **Kotlin id:** `Acadus.MigrateTemplate`
- **Feature:** Migrates the manuscript to another bundled venue template. If git reports uncommitted changes it asks `Proceed without committing?` (buttons `Proceed Anyway`, `Cancel`, title `Acadus: Uncommitted Changes`). A picker dialog (button `Preview Migration…`) chooses the target; a cancellable background task `Preparing template migration…` builds a shadow copy and has Claude Code reconcile it; a review dialog (`Apply Selected Changes`, `Discard`) lets the user accept per hunk. Accepting applies the result and shows `Migrated to <template>. Recompiling now.` (title `Acadus: Template Migration Applied`); failure shows `Acadus: Template Migration Failed`.
- **Kotlin:** `actions/MigrateTemplateAction.kt`, `engine/TemplateMigrationService.kt`, `ui/TemplateMigrationDialog.kt`, `ui/TemplateMigrationReviewDialog.kt`, `ui/PartialAcceptDiffPanel.kt`
- **Tests:** `TemplateMigrationServiceTest`
- **Strings:** literal `Change Paper Template…`; see the dialog strings above
- **Menus:** Tools > Acadus; Overview "Venue templates" link `Change paper template…` (ACT-47).
- **Shortcuts:** none
- **Enabled when:** always enabled; returns silently if the project has no base directory.
- **VS Code:** `acadus.migrateTemplate`, title `Change Paper Template…`; palette `when: acadus.hasAcadusDir`. Picker is a quick pick, review opens the review editor (E5).
- **Acceptance:** In a project on the plain template with a clean git tree, run it, choose ACM, review the diff, accept two of three hunks, and check that only those hunks changed and the PDF recompiles. With a dirty tree the warning appears first.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.MigrateTemplate-->SUP-22, MAN-50<!--/items-->

### ACT-03 Reindex Provenance Graph
- **Kotlin id:** `Acadus.ReindexProject`
- **Feature:** Rebuilds the provenance graph from the manifest and run records, then publishes a graph-rebuilt event so every tab refreshes.
- **Kotlin:** `actions/ReindexAction.kt`, `engine/ProvenanceGraphService.kt`, `engine/AcadusEvents.kt`
- **Tests:** `ProvenanceGraphServiceTest`
- **Strings:** `action.reindex`
- **Menus:** Tools > Acadus (Project section); tool window gear menu.
- **Shortcuts:** none
- **Enabled when:** always enabled.
- **VS Code:** `acadus.reindexProject`, title `Reindex Provenance Graph`; palette `when: acadus.hasManifest`; also a Provenance view title overflow item.
- **Acceptance:** Edit `.acadus/manifest.yaml` outside the editor (add a producer), run the command, and check the Provenance view shows it without reloading the window.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.ReindexProject-->PRV-23, PRV-38, XC-58<!--/items-->

### ACT-04 Regenerate All Stale Artifacts
- **Kotlin id:** `Acadus.RegenerateAllStale`
- **Feature:** Runs a cancellable background task that regenerates every stale producer, then shows each proposed rewrite for approval in sequence and posts a summary notification (`Regenerated N producers, M artifacts updated, K rewrites proposed`). Failed producers each get a failure notification.
- **Kotlin:** `actions/RegenerateAllStaleAction.kt`, `engine/PropagationService.kt`, `ui/RewriteApprovalFlow.kt`, `ui/AcadusNotifications.kt`
- **Tests:** `PropagationServiceTest`, `PropagationRewriteTest`, `LaTeXPropagationTest`
- **Strings:** `action.regenerateAll`
- **Menus:** Tools > Acadus (Results section); the play button in the tool window header; manuscript root folder submenu (ACT-41); Overview link `Regenerate all` / `Regenerate stale`; notification action `Generate Now` (ACT-98); Get Started step 4.
- **Shortcuts:** none
- **Enabled when:** always enabled (no `update()`); with nothing stale it completes with an empty summary.
- **VS Code:** `acadus.regenerateAllStale`, title `Regenerate All Stale Artifacts`; palette `when: acadus.hasManifest`; view title button (icon `play`) on the Overview view; explorer context on the manuscript root folder.
- **Acceptance:** Edit a producer script input so one artifact is stale, run the command, approve the rewrite, and check the value file, the run record and the notification text.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.RegenerateAllStale-->RUN-41, RUN-44, MAN-34, RWR-10, RWR-17, OVL-18, XC-03, XC-14, XC-55, XC-58<!--/items-->

### ACT-05 Regenerate and Propagate
- **Kotlin id:** `Acadus.RegenerateElement`
- **Feature:** For the binding on the caret line (`% acadus:figure id=X` or `\acadusvalue{X}`, matched by regex on that one line), finds the producing producer and regenerates it. When acadus-exp is the runner and more than one valid target exists it first asks for a target. Result goes to the rewrite review.
- **Kotlin:** `actions/RegenerateElementAction.kt`, `actions/RegenerateRunner.kt`, `ui/TargetPicker.kt`, `engine/PropagationService.kt`
- **Tests:** `PropagationServiceTest`, `AcadusExpRunnerTest` (target handling), `adapters/exp/TargetCatalogTest`
- **Strings:** `action.regenerateElement`
- **Menus:** Tools > Acadus (Results section); no editor menu entry. Also the intention (ACT-43) and the tool window `Regenerate on Target…` item (ACT-51).
- **Shortcuts:** none
- **Enabled when:** always enabled (no `update()`); does nothing when there is no editor, no binding on the caret line, or the id has no producer.
- **VS Code:** `acadus.regenerateElement`, title `Regenerate and Propagate`; palette `when: editorLangId == latex && acadus.caretOnBinding`; editor context menu `when: acadus.caretOnBinding`; also a CodeLens `Regenerate` and a quick fix on the binding line (E2).
- **Acceptance:** Put the caret on a stale `\acadusvalue{acc}` line and run the command: the producer runs, the value is written, a rewrite appears for review. On a line without a binding nothing happens and no error is shown.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.RegenerateElement-->RUN-39, RUN-44, MAN-16, MAN-27, RWR-10, RWR-17, XC-03<!--/items-->

### ACT-06 Propagate from Current Outputs
- **Kotlin id:** `Acadus.PropagateFromOutputs`
- **Feature:** Writes values from the outputs currently on disk into the manuscript without rerunning the producer, for the binding on the caret line. The same logic backs the context menu items of the Provenance and Issues tabs (ACT-53) and the notification action of a finished resumed run (ACT-95).
- **Kotlin:** `actions/PropagateFromOutputsAction.kt` (`propagate` companion), `engine/PropagationService.kt` (`propagateOnly`)
- **Tests:** `PropagationServiceTest`, `PropagationRewriteTest`
- **Strings:** `toolWindow.propagateFromOutputs`
- **Menus:** Tools > Acadus (Results section); Overview link `Use current outputs`.
- **Shortcuts:** none
- **Enabled when:** always enabled (no `update()`). With no editor in the data context (for example from the Overview link) it silently does nothing (see Unclear behaviour).
- **VS Code:** `acadus.propagateFromOutputs`, title `Propagate from Current Outputs`; accepts an optional producer id argument so views and notifications can call it; palette `when: acadus.hasManifest`; CodeLens `Use current outputs` on a binding whose artifact is output-drifted (E2).
- **Acceptance:** Change an output file by hand (artifact becomes `Output changed outside Acadus`), run the command on its binding line, and approve the rewrite; the producer is not rerun (no new run record).
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.PropagateFromOutputs-->RUN-42, RUN-44, MAN-16, RWR-17, XC-03, XC-11, XC-58<!--/items-->

### ACT-07 Register as Producer
- **Kotlin id:** `Acadus.RegisterProducer`
- **Feature:** For a selected `.py` file, scans for output-writing calls (`savefig`, `to_csv`, `json.dump` and similar), shows a dialog of candidates (producer id, and per artifact id, kind, path, selector, format), then writes the producer into `.acadus/manifest.yaml`. With no candidates it says `No artifact-producing calls detected in <path>.` plus `Acadus looks for savefig, to_csv, json.dump, etc.`. On success: `Producer '<id>' with N artifact(s) added to manifest.` plus any problems; an unreadable manifest gives an error dialog `Acadus: Producer Not Registered`.
- **Kotlin:** `actions/RegisterProducerAction.kt`, `ui/RegisterProducerDialog.kt`, `engine/PythonArtifactHeuristics.kt`, `engine/ManifestWriteService.kt`
- **Tests:** `ManifestWriteServiceTest`
- **Strings:** literal `Register as Producer`, `Acadus: Register as Producer`, `Acadus: Producer Registered`
- **Menus:** Project view context menu (Acadus.ProjectViewGroup, ACT-40); Overview links `Register producer…` and `Register a producer…` (which first ask for a `.py` file); Provenance empty-state link; Get Started step 2.
- **Shortcuts:** none
- **Enabled when:** enabled and visible only when the selected virtual file is a non-directory with extension `py` (lower-case compare is not applied: `.PY` is hidden).
- **VS Code:** `acadus.registerProducer`, title `Register as Producer`; `explorer/context` `when: resourceExtname == .py && acadus.hasAcadusDir`; palette uses the active editor when it is a Python file, else asks for a file with an open dialog; multi-step quick pick or webview form (E5).
- **Acceptance:** Right-click `scripts/train.py` containing `plt.savefig("figures/loss.pdf")`, register it, and check the manifest gains a producer with that artifact; a second run with the same id reports the collision handling of `ManifestWriteService`.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.RegisterProducer-->PRV-17, XC-55<!--/items-->

### ACT-08 Acadus: Bind as Figure
- **Kotlin id:** `Acadus.BindFigure`
- **Feature:** On a line containing `\includegraphics[...]{...}`, offers a popup titled `Bind Image to Figure Artifact` listing declared figure artifacts as `id (path)` and inserts `% acadus:figure id=<id>` on its own line above, then saves the document. With no figure artifacts declared it shows `No figure artifacts declared. Use Alt+Enter on a Python call to declare one first.`
- **Kotlin:** `actions/BindFigureAction.kt`
- **Tests:** none
- **Strings:** literal `Acadus: Bind as Figure`
- **Menus:** Tools > Acadus (Manuscript section); editor context menu group (ACT-39).
- **Shortcuts:** none
- **Enabled when:** enabled and visible only in a `.tex` file (extension compare is lower-case) with an editor, and only while the caret line matches `\includegraphics(\[.*?])?\{.*?}`. It does not need TeXiFy.
- **VS Code:** `acadus.bindFigure`, title `Bind as Figure`; editor context `when: editorLangId == latex && acadus.caretOnIncludegraphics`; code action `Bind as Figure` on that line (E2); quick pick lists the artifacts.
- **Acceptance:** With a declared figure `fig_loss`, put the caret on an include line, run the command, pick it, and check the comment line appears above and the file is saved. The command is absent from the menu on lines without `\includegraphics`.
- **Owner:** E2
- **Plan status:** Not in plan
- **Behaviour items:** <!--items:Acadus.BindFigure-->MAN-28<!--/items-->

### ACT-09 Check Citations (ARS)
- **Kotlin id:** `Acadus.CheckCitations`
- **Feature:** Runs citation checking over the manuscript's bibliography in a cancellable background task and shows the result in a dialog: failure or zero checked gives a warning (`The citation check did not complete.` or `ARS finished without checking any citations. ...`), success `All N citations resolved successfully.`, otherwise `Checked N citations.` with `Unresolved (K):` lines `  - key: reason`. Warnings are appended as `  ! text`. If not configured it shows the ARS licence notice.
- **Kotlin:** `actions/CheckCitationsAction.kt` (`summarize`), `adapters/ArsAdapter.kt`, `settings/AcadusSettings.kt` (`arsMode`)
- **Tests:** `actions/CheckCitationsActionTest`, `adapters/ArsAdapterTest`, `engine/latex/LaTeXBibliographyCheckTest`
- **Strings:** `action.checkCitations`, `settings.arsLicenseNotice`
- **Menus:** Tools > Acadus (Manuscript section); manuscript root folder submenu (ACT-41); tool window gear menu; Overview link `Check citations`.
- **Shortcuts:** none
- **Enabled when:** shown always; enabled only when a project is open and ARS is configured (mode Claude Code CLI with a non-blank executable path, or Local scripts with a non-blank checkout path; mode Off disables it).
- **VS Code:** `acadus.checkCitations`, title `Check Citations (ARS)`; palette `when: acadus.hasManifest && acadus.arsConfigured`; result in a modal message or the output channel.
- **Acceptance:** With a fake ARS runner returning two unresolved keys, run the command and compare the dialog text to `summarize` in `CheckCitationsActionTest`. With ARS mode Off the command is not offered.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.CheckCitations-->REF-33, OVL-18, XC-58<!--/items-->

### ACT-10 Zotero Library…
- **Kotlin id:** `Acadus.SearchZoteroLibrary`
- **Feature:** Opens a dialog (single `Close` button) that hosts the same panel as the Zotero tab: libraries, collections, search, add to bibliography.
- **Kotlin:** `actions/SearchZoteroLibraryAction.kt`, `ui/ZoteroSearchDialog.kt`, `ui/ZoteroReferencesPanel.kt`
- **Tests:** `adapters/ZoteroAdapterTest`, `adapters/BibSyncServiceTest`
- **Strings:** `action.searchZoteroLibrary`
- **Menus:** Tools > Acadus (Literature section); Overview link `Zotero library…`.
- **Shortcuts:** none
- **Enabled when:** always enabled.
- **VS Code:** `acadus.searchZoteroLibrary`, title `Zotero Library…`; palette `when: acadus.hasManifest`; focuses the Zotero view and puts focus in its search box; a quick pick over search results is the alternative named in the plan.
- **Acceptance:** With Zotero running and the local API enabled, run the command, search `attention`, add one result, and check it is appended to the configured `.bib` file.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.SearchZoteroLibrary-->REF-32<!--/items-->

### ACT-11 Open Knowledge Base
- **Kotlin id:** `Acadus.KnowledgeBase.Open`
- **Feature:** Opens the project's knowledge base in an editor tab. With no knowledge base it runs set up (ACT-12). With a hosted (server) knowledge base it opens the server page directly. With a command connection it shows an information dialog explaining that the tab needs a local web server. Otherwise it checks that acadus-kb is installed and recent enough (a dialog with `Copy Install Command` otherwise) and opens the tab.
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`, `ui/kb/KnowledgeBaseEditor.kt`, `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `engine/kb/KnowledgeBaseServiceTest`, `engine/kb/KnowledgeBaseServerTest`, `adapters/kb/KbWebServerRegistryTest`
- **Strings:** literal `Open Knowledge Base`, `Open the project's literature knowledge base in an editor tab`, `Literature Knowledge Base`
- **Menus:** Tools > Acadus > Literature Knowledge Base; Overview link `Open`; notification action `Open Knowledge Base` (ACT-101).
- **Shortcuts:** none
- **Enabled when:** enabled when the project has a base path (visible always).
- **VS Code:** `acadus.knowledgeBase.open`, title `Open Knowledge Base`; palette always; opens a webview editor tab.
- **Acceptance:** In a project with `literature/acadus-kb.toml`, run it and check a tab named `Knowledge Base` shows the acadus-kb web UI. Without a knowledge base the set-up flow starts instead.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.KnowledgeBase.Open-->KB-27<!--/items-->

### ACT-12 Set Up Literature Knowledge Base…
- **Kotlin id:** `Acadus.KnowledgeBase.SetUp`
- **Feature:** If a knowledge base exists it opens the tab. If the project is not an Acadus project it offers `Initialize…` (running ACT-01). Otherwise it checks the acadus-kb install, then asks `Create in <path>`, `Link Existing…` or `Cancel`. Create runs `acadus-kb` init in a background task; Link opens a folder chooser titled `Choose the Knowledge Base Folder (with acadus-kb.toml)`. Both then connect agents; the result notification reads `<done> Claude Code in this project now has the acadus-kb skill and MCP server.` or a warning that connecting failed, with the action `Open Knowledge Base`.
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt` (`SetUpKnowledgeBaseAction`), `engine/kb/KnowledgeBaseService.kt`
- **Tests:** `engine/kb/KnowledgeBaseServiceTest`, `adapters/kb/AcadusKbCliTest`
- **Strings:** literal `Set Up Literature Knowledge Base…`, `Create or link an acadus-kb knowledge base for this project`
- **Menus:** Tools > Acadus > Literature Knowledge Base; Overview link `Set up…`; Get Started step 7 (optional).
- **Shortcuts:** none
- **Enabled when:** enabled when the project has a base path.
- **VS Code:** `acadus.knowledgeBase.setUp`, title `Set Up Literature Knowledge Base…`; palette always; uses quick picks and an open-folder dialog.
- **Acceptance:** With the fake acadus-kb on PATH, run it, choose Create, and check `literature/acadus-kb.toml` exists and the notification offers `Open Knowledge Base`. With no acadus-kb, the dialog offers to copy the install command to the clipboard.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.KnowledgeBase.SetUp-->KB-25, XC-19, XC-55<!--/items-->

### ACT-13 Open Subscribed Knowledge Base…
- **Kotlin id:** `Acadus.KnowledgeBase.OpenHosted`
- **Feature:** Opens a shared (hosted) knowledge base the project subscribes to, or its own when hosted, in an editor tab. One choice opens directly; several show a popup titled `Open Knowledge Base` with rows `name (url)`. With none it warns `No shared knowledge bases are subscribed. Subscribe in Settings > Tools > Acadus > Literature Knowledge Base.`
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt` (`OpenHostedKnowledgeBaseAction`), `engine/kb/KbUpstreams.kt`, `adapters/kb/KbServers.kt`
- **Tests:** `adapters/kb/KbServersTest`, `engine/kb/KbUpstreamsTest`, `engine/kb/KnowledgeBaseServerTest`
- **Strings:** literal `Open Subscribed Knowledge Base…`, `Open a shared knowledge base this project subscribes to, from its server`
- **Menus:** Tools > Acadus > Literature Knowledge Base.
- **Shortcuts:** none
- **Enabled when:** enabled and visible only when the project has a base path and at least one hosted knowledge base.
- **VS Code:** `acadus.knowledgeBase.openHosted`, title `Open Subscribed Knowledge Base…`; palette `when: acadus.kbHasHosted`; quick pick.
- **Acceptance:** With two subscribed knowledge bases on a fake server, the command lists both and opens the chosen one with its bearer token; with none, the command is absent from the palette.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.KnowledgeBase.OpenHosted-->KB-28<!--/items-->

### ACT-14 Sync Knowledge Base
- **Kotlin id:** `Acadus.KnowledgeBase.Sync`
- **Feature:** Checks acadus-kb, plans the sync, and if there is work shows a confirmation `Sync the knowledge base?` with `Papers to add`, `Cards to compute`, `Estimated cost: $X.XX (this run stops starting model calls at $Y.YY)` (buttons `Run`, `Cancel`), then runs the sync in the background. Nothing to do gives `The knowledge base is up to date; there is nothing to sync.` Finished: `Sync finished.` with `Open Knowledge Base`; failure: `Sync did not finish: <reason>`.
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt` (`SyncKnowledgeBaseAction`, `confirmPlan`), `engine/kb/KnowledgeBaseService.kt` (`planSync`, `sync`, `budget`)
- **Tests:** `engine/kb/KnowledgeBaseServiceTest`, `mcp/KnowledgeBaseOpsTest`
- **Strings:** literal `Sync Knowledge Base`, `Run acadus-kb sync over new and stale papers, after showing its cost`
- **Menus:** Tools > Acadus > Literature Knowledge Base; the `Sync` button of the Knowledge Base tab toolbar (it calls this action).
- **Shortcuts:** none
- **Enabled when:** enabled and visible when the project has a base path, a knowledge base is present, and the connection kind is not Server.
- **VS Code:** `acadus.knowledgeBase.sync`, title `Sync Knowledge Base`; palette `when: acadus.kbPresent && !acadus.kbIsServer`; the cost confirmation is a modal message with `Run`.
- **Acceptance:** With the fake acadus-kb returning a plan of 3 papers and $0.40, the modal shows those numbers and cancelling spends nothing; confirming runs the sync and posts `Sync finished.`
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.KnowledgeBase.Sync-->KB-30, XC-19<!--/items-->

### ACT-15 Pull Subscribed Knowledge Bases
- **Kotlin id:** `Acadus.KnowledgeBase.Pull`
- **Feature:** Runs `acadus-kb pull` to refresh the mirrors of subscribed shared knowledge bases and notifies with one line per subscription (`name: status (reason)`); `Pull finished.` or a warning `Pull did not finish for every subscription.`
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt` (`PullKnowledgeBaseAction`), `engine/kb/KnowledgeBaseService.kt` (`pull`)
- **Tests:** `engine/kb/KbUpstreamsTest`, `adapters/kb/AcadusKbCliTest`
- **Strings:** literal `Pull Subscribed Knowledge Bases`, `Fetch the latest snapshot of every shared knowledge base this project subscribes to`
- **Menus:** Tools > Acadus > Literature Knowledge Base.
- **Shortcuts:** none
- **Enabled when:** enabled and visible when the project has a base path and at least one upstream subscription.
- **VS Code:** `acadus.knowledgeBase.pull`, title `Pull Subscribed Knowledge Bases`; palette `when: acadus.kbHasUpstreams`.
- **Acceptance:** With one subscription whose pull succeeds and one that fails, the notification lists both with their statuses and is a warning.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.KnowledgeBase.Pull-->KB-20, KB-29, XC-19<!--/items-->

### ACT-16 Connect Agents to Knowledge Base
- **Kotlin id:** `Acadus.KnowledgeBase.ConnectAgents`
- **Feature:** Gives Claude Code in the project the acadus-kb skill and this knowledge base's MCP server, then lists the steps taken in a notification `Claude Code in this project now has the acadus-kb skill and MCP server:`. Works for hosted knowledge bases too.
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt` (`ConnectAgentsToKnowledgeBaseAction`), `engine/kb/KnowledgeBaseService.kt` (`connectAgents`)
- **Tests:** `engine/kb/KnowledgeBaseServiceTest`, `mcp/KnowledgeBaseOpsTest`
- **Strings:** literal `Connect Agents to Knowledge Base`, `Give Claude Code in this project the acadus-kb skill and this knowledge base's MCP server`
- **Menus:** Tools > Acadus > Literature Knowledge Base.
- **Shortcuts:** none
- **Enabled when:** enabled and visible when the project has a base path and a knowledge base is present (hosted allowed).
- **VS Code:** `acadus.knowledgeBase.connectAgents`, title `Connect Agents to Knowledge Base`; palette `when: acadus.kbPresent`.
- **Acceptance:** Run it in a project with a knowledge base and check `.claude/skills/acadus-kb` and the project's MCP config gain the entries the notification lists; running it twice changes nothing.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.KnowledgeBase.ConnectAgents-->KB-10, KB-32, XC-19<!--/items-->

### ACT-17 Add to Knowledge Base
- **Kotlin id:** `Acadus.KnowledgeBase.Add`
- **Feature:** Adds the selected PDF and `.bib` files to the knowledge base. Plans first and confirms `Add N file(s) to the knowledge base? Files that likely duplicate a paper already there are skipped.` with cost lines (buttons `Run`, `Cancel`), then runs in the background; `Added the papers.` or `Adding did not finish: <reason>`.
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt` (`AddToKnowledgeBaseAction`), `engine/kb/KnowledgeBaseService.kt` (`planAdd`, `add`)
- **Tests:** `engine/kb/KnowledgeBaseServiceTest`, `mcp/KnowledgeBaseOpsTest`
- **Strings:** literal `Add to Knowledge Base`, `Add the selected PDFs or BibTeX files to the literature knowledge base`
- **Menus:** Project view context menu (ACT-40).
- **Shortcuts:** none
- **Enabled when:** enabled and visible when a project base path exists, a knowledge base is present, the connection is not Server, and at least one selected item is a non-directory local `.pdf` or `.bib` file (case-insensitive).
- **VS Code:** `acadus.knowledgeBase.add`, title `Add to Knowledge Base`; `explorer/context` `when: acadus.kbPresent && !acadus.kbIsServer && resourceExtname =~ /^\.(pdf|bib)$/i`; uses the explorer multi-selection argument.
- **Acceptance:** Select two PDFs and a text file; the item is offered, the modal counts 2 files, and the plan call receives only the two PDFs.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.KnowledgeBase.Add-->KB-31, XC-19<!--/items-->

### ACT-18 Idea Trajectory...
- **Kotlin id:** `Acadus.Trajectory.Show`
- **Feature:** Shows one timeline for an idea. If the selected file is a plan, implementation record or experiment file it uses that file's idea; otherwise it lists the knowledge base's ideas in a popup (`title  (type, status, vN)`), or with none reachable asks for an idea id (`The knowledge base lists no ideas. Idea id (the project's own files are still read):`). The trajectory opens in a closeable tab of the tool window.
- **Kotlin:** `actions/trajectory/TrajectoryActions.kt`, `ui/TrajectoryTab.kt`, `ui/TrajectoryPanel.kt`, `trajectory/TrajectoryService.kt`
- **Tests:** `trajectory/TrajectoryServiceTest`, `trajectory/TrajectoryJoinTest`, `ui/TrajectoryPanelTest`
- **Strings:** literal `Idea Trajectory...`; description `Show one timeline for an idea: the knowledge base's literature, versions, sessions, and results with the project's plans, implementations, experiments, and runs`
- **Menus:** Tools > Acadus (appears after the "Overleaf" separator in the XML; see Unclear behaviour). Also the Knowledge Base tab `Trajectory` button.
- **Shortcuts:** none
- **Enabled when:** enabled and visible when the project has a `.acadus` directory.
- **VS Code:** `acadus.trajectory.show`, title `Idea Trajectory…`; palette `when: acadus.hasAcadusDir`; opens the trajectory webview panel.
- **Acceptance:** With three ideas in the fake knowledge base, the popup lists them in the format above; choosing one opens a tab `Trajectory: <id>`. From a plan file's editor it skips the list.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.Trajectory.Show-->IDX-32, XC-22<!--/items-->

### ACT-19 Idea Trajectory (from a file)
- **Kotlin id:** `Acadus.Trajectory.ShowForFile`
- **Feature:** The same view for the idea a plan, implementation record or experiment file is about. If the file names no idea it shows `This file does not name an idea.`
- **Kotlin:** `actions/trajectory/TrajectoryActions.kt` (`ShowFileIdeaTrajectoryAction`), `trajectory/TrajectoryService.kt` (`ideaOfFile`)
- **Tests:** `trajectory/TrajectoryServiceTest`
- **Strings:** literal `Idea Trajectory`; description `Show the trajectory of the idea this plan, implementation record, or experiment is about`
- **Menus:** Project view context menu (ACT-40).
- **Shortcuts:** none
- **Enabled when:** enabled and visible when the project has a `.acadus` directory and the file path contains `/.acadus/plans/` ending `.md`, or `/.acadus/implementations/` ending `.json`, or `/.acadus/experiments/` ending `.yaml`.
- **VS Code:** `acadus.trajectory.showForFile`, title `Idea Trajectory`; `explorer/context` and `editor/title/context` `when: resourcePath =~ /[\\/]\.acadus[\\/](plans[\\/][^\\/]+\.md|implementations[\\/][^\\/]+\.json|experiments[\\/][^\\/]+\.yaml)$/`.
- **Acceptance:** Right-click `.acadus/plans/plan-x.md` and choose it; the tab for that plan's idea opens. The item is absent for `.acadus/manifest.yaml`.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.Trajectory.ShowForFile-->IDX-32, XC-22, XC-25<!--/items-->

### ACT-20 Plan from Idea...
- **Kotlin id:** `Acadus.Implementation.PlanFromIdea`
- **Feature:** Asks for an idea from the knowledge base (popup `Plan from idea`; with none: `The knowledge base has no ideas yet. Record one with \`acadus-kb ideation new\` or in the Ideas view.`), drafts a plan with an agent job in the background, opens `.acadus/plans/<id>.md` and notifies `Drafted plan <id> for <idea>. Edit it, then approve it.`
- **Kotlin:** `actions/implementation/ImplementationActions.kt`, `ui/implementation/ImplementationFlows.kt` (`planFromIdea`), `implementation/PlanService.kt`
- **Tests:** `implementation/PlanTest`, `implementation/ImplementationFlowTest`
- **Strings:** literal `Plan from Idea...`; description `Draft an implementation plan for an idea in the knowledge base`; title `Acadus implementation`
- **Menus:** Tools > Acadus > Implementation; Knowledge Base tab button `Plan from idea` (passes the idea shown on screen).
- **Shortcuts:** none
- **Enabled when:** enabled and visible when the project has a `.acadus` directory.
- **VS Code:** `acadus.implementation.planFromIdea`, title `Plan from Idea…`; palette `when: acadus.hasAcadusDir`; accepts an optional idea id argument.
- **Acceptance:** With the fake knowledge base and fake agent engine, run it, choose an idea, and check a draft plan file with `status: draft` appears and opens.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.Implementation.PlanFromIdea-->IMP-01, IMP-05, XC-21<!--/items-->

### ACT-21 Approve Plan...
- **Kotlin id:** `Acadus.Implementation.ApprovePlan`
- **Feature:** Approves a draft plan. From a plan file in `.acadus/plans/` it uses that file; otherwise it picks among draft plans. Confirmation: `Approve plan <id> for <idea>, as <user>?` plus `An agent will build exactly what it says.` (title `Approve plan`). Then `Plan <id> is approved. Use Implement plan to start the agent.`
- **Kotlin:** `actions/implementation/ImplementationActions.kt`, `ui/implementation/ImplementationFlows.kt` (`approve`, `choosePlan`), `implementation/PlanService.kt`
- **Tests:** `implementation/PlanTest`, `implementation/ImplementationFlowTest`
- **Strings:** literal `Approve Plan...`; description `Approve a draft plan so an agent can implement it`
- **Menus:** Tools > Acadus > Implementation; plan file banner `Approve plan` (ACT-104).
- **Shortcuts:** none
- **Enabled when:** enabled and visible when the project has a `.acadus` directory. With no draft plan it notifies `There is no draft plan in .acadus/plans/.`
- **VS Code:** `acadus.implementation.approvePlan`, title `Approve Plan…`; palette `when: acadus.hasAcadusDir`; accepts a plan id or URI argument (CodeLens passes it).
- **Acceptance:** With one draft plan, run it, confirm, and check the plan front matter becomes approved with the approver's user name and a timestamp.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.Implementation.ApprovePlan-->IMP-01, IMP-07, XC-21, XC-25<!--/items-->

### ACT-22 Implement Plan...
- **Kotlin id:** `Acadus.Implementation.ImplementPlan`
- **Feature:** Chooses an approved plan, shows a confirmation with branch name, worktree path, the timeout in minutes and cost limit in USD, and the notes that the agent works only in the worktree and never pushes or merges (plus `The plan file is not committed. Acadus will commit it first so the branch has it.` when needed), then prepares the branch and worktree and runs the `implement` job in a cancellable task. The outcome notification states done, failed or cancelled and offers `Review the diff`.
- **Kotlin:** `actions/implementation/ImplementationActions.kt`, `ui/implementation/ImplementationFlows.kt` (`implement`, `showOutcome`), `implementation/ImplementationService.kt`, `implementation/GitWork.kt`
- **Tests:** `implementation/ImplementationFlowTest`, `implementation/SmokeRunnerTest`, `implementation/PromptContentTest`
- **Strings:** literal `Implement Plan...`; description `Start an agent on an approved plan, on its own branch and worktree`; title `Implement plan`
- **Menus:** Tools > Acadus > Implementation; plan file banner `Implement plan` (ACT-104).
- **Shortcuts:** none
- **Enabled when:** enabled and visible when the project has a `.acadus` directory; with no approved plan it notifies `There is no approved plan in .acadus/plans/.`
- **VS Code:** `acadus.implementation.implementPlan`, title `Implement Plan…`; palette `when: acadus.hasAcadusDir`; modal confirmation via `Prompts.confirm`.
- **Acceptance:** With the fake agent engine, implement an approved plan: a branch and worktree exist, a running then final record appears under `.acadus/implementations/`, and the outcome notification offers `Review the diff`. Cancelling marks the record abandoned.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.Implementation.ImplementPlan-->IMP-01, IMP-15, XC-21, XC-25<!--/items-->

### ACT-23 Review Implementation...
- **Kotlin id:** `Acadus.Implementation.Review`
- **Feature:** Opens the diff of the plan's branch against the commit it started from, one diff per file, in the IDE diff viewer. Messages: `No implementation record for plan <id>.`, `The branch <b> is gone.`, `The branch has no changes against its base commit.`
- **Kotlin:** `actions/implementation/ImplementationActions.kt`, `ui/implementation/ImplementationFlows.kt` (`review`), `ui/implementation/ReviewDiff.kt`
- **Tests:** `implementation/ImplementationFlowTest`
- **Strings:** literal `Review Implementation...`; description `Open the branch diff against the commit it started from`
- **Menus:** Tools > Acadus > Implementation; plan banner `Review the diff` for approved plans; outcome notification action.
- **Shortcuts:** none
- **Enabled when:** enabled and visible when the project has a `.acadus` directory. The plan chooser lists plans that have an implementation record.
- **VS Code:** `acadus.implementation.review`, title `Review Implementation…`; palette `when: acadus.hasAcadusDir`; opens the review editor or a multi-file diff.
- **Acceptance:** After an implementation run, the command opens a diff listing exactly the files changed on the branch since its base commit.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.Implementation.Review-->IMP-01, IMP-19, XC-21, XC-25<!--/items-->

### ACT-24 Mark Plan Implemented...
- **Kotlin id:** `Acadus.Implementation.MarkImplemented`
- **Feature:** Marks an approved plan implemented. If its branch is not merged into the current branch it asks `The branch of plan <id> is not merged into the current branch. Mark the plan implemented anyway?`. Result: `Plan <id> is marked implemented.` A git-change watcher also offers it by notification once the branch is merged (ACT-103).
- **Kotlin:** `actions/implementation/ImplementationActions.kt`, `ui/implementation/ImplementationFlows.kt` (`markImplemented`, `offerMerged`), `ui/implementation/ImplementationStartup.kt`
- **Tests:** `implementation/ImplementationFlowTest`
- **Strings:** literal `Mark Plan Implemented...`; description `Mark an approved plan implemented after its branch is merged`
- **Menus:** Tools > Acadus > Implementation; plan banner for approved plans.
- **Shortcuts:** none
- **Enabled when:** enabled and visible when the project has a `.acadus` directory.
- **VS Code:** `acadus.implementation.markImplemented`, title `Mark Plan Implemented…`; palette `when: acadus.hasAcadusDir`.
- **Acceptance:** Merge the implementation branch, run the command: no merge warning appears and the plan front matter becomes `implemented`. Without the merge, the warning appears first.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.Implementation.MarkImplemented-->IMP-01, IMP-20, XC-21, XC-25, XC-52<!--/items-->

### ACT-25 Connect to Overleaf…
- **Kotlin id:** `Acadus.ConnectOverleaf`
- **Feature:** Opens the Overleaf connect dialog (git URL, a bare project id, or a `git@git.overleaf.com/<id>` form, plus the git token). On OK it stores the URL in the project settings, the token in the keychain, and makes sure the shadow clone folder is git-ignored. A blank URL does nothing.
- **Kotlin:** `actions/ConnectOverleafAction.kt`, `ui/OverleafConnectDialog.kt`, `ui/OverleafConnectPanel.kt`, `settings/OverleafCredentials.kt`, `adapters/OverleafSyncAdapter.kt` (`ensureShadowIgnored`), `adapters/OverleafUrlNormalizer.kt`
- **Tests:** `adapters/OverleafSyncAdapterTest`, `adapters/OverleafUrlNormalizerTest`
- **Strings:** `action.connectOverleaf`, `settings.overleaf.remoteUrl`, `settings.overleaf.token`
- **Menus:** Tools > Acadus; manuscript root folder submenu (ACT-41); Overview link `Connect…`.
- **Shortcuts:** none
- **Enabled when:** always enabled.
- **VS Code:** `acadus.connectOverleaf`, title `Connect to Overleaf…`; palette `when: acadus.hasAcadusDir`; explorer context on the manuscript root; token goes to SecretStorage.
- **Acceptance:** Enter `https://git.overleaf.com/abc123` and a token; the `acadus.overleaf.remoteUrl` workspace value is set, the token is in SecretStorage (not in any file), and `.gitignore` lists the shadow folder.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.ConnectOverleaf-->OVL-13, OVL-18<!--/items-->

### ACT-26 Pull from Overleaf
- **Kotlin id:** `Acadus.PullFromOverleaf`
- **Feature:** Pulls the Overleaf project into the manuscript through a shadow git clone in a cancellable task. Conflicts open the batched partial-accept review (discard keeps the local version, which goes out on the next push), then a summary `N file(s) updated from Overleaf.` plus `K conflict(s) reviewed.` (title `Acadus: Overleaf Sync`); failure shows `Acadus: Overleaf Sync Failed`. Success rebuilds the graph. Not connected: warning `Connect to Overleaf first (Tools > Acadus).`
- **Kotlin:** `actions/PullFromOverleafAction.kt`, `adapters/OverleafSyncAdapter.kt`, `ui/OverleafConflictFlow.kt`, `ui/PartialAcceptDiffPanel.kt`
- **Tests:** `adapters/OverleafSyncAdapterTest`
- **Strings:** `action.pullFromOverleaf`
- **Menus:** Tools > Acadus; manuscript root folder submenu; Overview link `Pull`.
- **Shortcuts:** none
- **Enabled when:** always enabled; the action itself warns when not connected.
- **VS Code:** `acadus.pullFromOverleaf`, title `Pull from Overleaf`; palette `when: acadus.overleafConnected`; conflicts open the review editor (E5).
- **Acceptance:** Against a local bare repo standing in for Overleaf, change a file on both sides and pull: the review lists that file; accepting one hunk keeps only it; the summary counts match.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.PullFromOverleaf-->OVL-14, OVL-18<!--/items-->

### ACT-27 Push to Overleaf
- **Kotlin id:** `Acadus.PushToOverleaf`
- **Feature:** Pushes the manuscript to Overleaf. If the push stops on conflicts it reviews them and retries, up to 5 rounds, then shows the summary or the error. Not connected: `Connect to Overleaf first (Tools > Acadus).`
- **Kotlin:** `actions/PushToOverleafAction.kt`, `adapters/OverleafSyncAdapter.kt`, `ui/OverleafConflictFlow.kt`
- **Tests:** `adapters/OverleafSyncAdapterTest`
- **Strings:** `action.pushToOverleaf`
- **Menus:** Tools > Acadus; manuscript root folder submenu; Overview link `Push`.
- **Shortcuts:** none
- **Enabled when:** always enabled; the action warns when not connected.
- **VS Code:** `acadus.pushToOverleaf`, title `Push to Overleaf`; palette `when: acadus.overleafConnected`.
- **Acceptance:** With a diverged remote, push triggers the conflict review, and after resolution the remote head contains the resolved file. A sixth consecutive conflict round stops with the retry limit reached.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.PushToOverleaf-->OVL-15, OVL-18<!--/items-->

### ACT-28 Open Skill Registry…
- **Kotlin id:** `Acadus.OpenSkillRegistry`
- **Feature:** Opens a dialog to browse the bundled, curated Claude Code skills and add them to or remove them from the project's `.claude/skills/`. The same panel appears in Settings under Skill Registry.
- **Kotlin:** `actions/OpenSkillRegistryAction.kt`, `ui/SkillRegistryDialog.kt`, `ui/SkillRegistryPanel.kt`, `engine/SkillRegistryService.kt`, `engine/SkillRegistry.kt`, `settings/AcadusSkillRegistryConfigurable.kt`
- **Tests:** `SkillRegistryServiceTest`
- **Strings:** `action.openSkillRegistry`, `toolWindow.skillRegistry`, `settings.skillRegistry.displayName`, `settings.skillRegistry.noProject`
- **Menus:** Tools > Acadus (Agents section); Overview link `Skill registry…`.
- **Shortcuts:** none
- **Enabled when:** always enabled.
- **VS Code:** `acadus.openSkillRegistry`, title `Open Skill Registry…`; palette `when: acadus.hasAcadusDir`; webview (E5).
- **Acceptance:** Add one skill and check `.claude/skills/<id>/SKILL.md` appears and the row shows `installed`; remove it and the folder is gone.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.OpenSkillRegistry-->SUP-30<!--/items-->

### ACT-29 Open Acadus Settings…
- **Kotlin id:** `Acadus.OpenSettings`
- **Feature:** Opens Settings at Tools > Acadus.
- **Kotlin:** `actions/OpenAcadusSettingsAction.kt`, `settings/AcadusConfigurable.kt`
- **Tests:** none
- **Strings:** `action.openSettings`
- **Menus:** Tools > Acadus; tool window gear menu; Overview footer link `Settings`.
- **Shortcuts:** none
- **Enabled when:** always enabled.
- **VS Code:** `acadus.openSettings`, title `Open Acadus Settings…`; palette always; runs `workbench.action.openSettings` with query `@ext:<publisher>.acadus` (also used by every `Open Acadus Settings` notification action).
- **Acceptance:** The command opens the Settings editor filtered to the extension's settings.
- **Owner:** E1
- **Plan status:** Changed
- **Behaviour items:** <!--items:Acadus.OpenSettings-->XC-58<!--/items-->

### ACT-30 Acadus Documentation
- **Kotlin id:** `Acadus.Docs`
- **Feature:** Opens the documentation site home page in the browser (or the page of a topic when constructed with one; the tool window help button uses that, ACT-46).
- **Kotlin:** `actions/OpenAcadusDocsAction.kt`, `settings/AcadusWebHelpProvider.kt`
- **Tests:** none
- **Strings:** literal `Acadus Documentation`; description `Open the Acadus documentation in the browser`
- **Menus:** Help menu, after Help Topics; Tools > Acadus; tool window gear menu.
- **Shortcuts:** none (the F1 key opens the page of the current tab through the platform help mechanism; F1 is the Command Palette in VS Code, see Keybindings)
- **Enabled when:** always enabled (dumb-aware).
- **VS Code:** `acadus.openDocs`, title `Open Acadus Documentation`; palette always; Help-menu placement is not available to extensions, so a `Welcome` walkthrough link and the view title help icons carry it.
- **Acceptance:** The command opens the docs home in the system browser through `vscode.env.openExternal`.
- **Owner:** E1
- **Plan status:** Changed
- **Behaviour items:** <!--items:Acadus.Docs-->XC-28, XC-29, XC-58<!--/items-->

### ACT-31 About Acadus…
- **Kotlin id:** `Acadus.About`
- **Feature:** Shows version, one-line description, documentation link, the notice that it is an internal JetBrains Research project without a support team, the issues channel `#acadus-plugin-support` and the contribution URL `github.com/JetBrains-Research/acadus`.
- **Kotlin:** `actions/AboutAcadusAction.kt`, `ui/AboutAcadusDialog.kt`
- **Tests:** none
- **Strings:** literal `About Acadus…`, `Acadus <version>`
- **Menus:** Tools > Acadus; tool window gear menu; Overview footer `About Acadus`.
- **Shortcuts:** none
- **Enabled when:** always enabled.
- **VS Code:** `acadus.about`, title `About Acadus…`; palette always; the texts are re-worded for the VS Code extension's repository (decision for the lead: the Kotlin text names the PyCharm plugin repository and a JetBrains Slack channel).
- **Acceptance:** The command shows the extension version from `package.json` and the three links.
- **Owner:** E1
- **Plan status:** Not in plan
- **Behaviour items:** <!--items:Acadus.About-->XC-30, XC-58<!--/items-->

### ACT-32 Acadus: Toggle Bold
- **Kotlin id:** `Acadus.ToggleBold`
- **Feature:** Wraps the selection in `\textbf{...}`; with no selection inserts `\textbf{}` with the caret inside. If the selection is exactly a `\textbf{...}` it unwraps; if the caret or selection sits inside an enclosing `\textbf{...}` it removes that wrap (never nests). Selection is kept on the inner text.
- **Kotlin:** `actions/LatexInlineStyleAction.kt` (`BoldToggleAction`), `actions/LatexBraceUtils.kt`
- **Tests:** `LatexInlineStyleActionTest`
- **Strings:** literal `Acadus: Toggle Bold`
- **Menus:** editor context menu group (ACT-39).
- **Shortcuts:** `control shift B` (default keymap), `meta shift B` (Mac OS X and Mac OS X 10.5+).
- **Enabled when:** enabled and visible when an editor is open on a file with extension `tex` (lower-case compare).
- **VS Code:** `acadus.toggleBold`, title `Toggle Bold`; keybinding see "Keybindings and conflicts" (Cmd+Shift+B must move); `editor/context` and palette `when: editorLangId == latex`.
- **Acceptance:** Port the cases of `LatexInlineStyleActionTest` (wrap, unwrap whole macro, unwrap inner selection, caret inside, no nesting on retoggle) as extension-host tests.
- **Owner:** E2
- **Plan status:** Changed
- **Behaviour items:** <!--items:Acadus.ToggleBold-->MAN-29, MAN-31<!--/items-->

### ACT-33 Acadus: Toggle Italic
- **Kotlin id:** `Acadus.ToggleItalic`
- **Feature:** Same as ACT-32 with `\textit{...}`.
- **Kotlin:** `actions/LatexInlineStyleAction.kt` (`ItalicToggleAction`)
- **Tests:** `LatexInlineStyleActionTest`
- **Strings:** literal `Acadus: Toggle Italic`
- **Menus:** editor context menu group (ACT-39).
- **Shortcuts:** `control I` (default), `meta I` (Mac OS X, Mac OS X 10.5+).
- **Enabled when:** same as ACT-32.
- **VS Code:** `acadus.toggleItalic`, title `Toggle Italic`; keybinding `ctrl+i` / `cmd+i` scoped by `editorTextFocus && editorLangId == latex`; context menu and palette `when: editorLangId == latex`.
- **Acceptance:** As ACT-32 for italic; additionally with Copilot installed, `Cmd+I` in a `.tex` file runs the toggle, not inline chat.
- **Owner:** E2
- **Plan status:** Changed
- **Behaviour items:** <!--items:Acadus.ToggleItalic-->MAN-29, MAN-31<!--/items-->

### ACT-34 Acadus: Toggle Underline
- **Kotlin id:** `Acadus.ToggleUnderline`
- **Feature:** Same as ACT-32 with `\underline{...}`.
- **Kotlin:** `actions/LatexInlineStyleAction.kt` (`UnderlineToggleAction`)
- **Tests:** `LatexInlineStyleActionTest` (`testUnderlineTogglesBackAndForth`)
- **Strings:** literal `Acadus: Toggle Underline`
- **Menus:** editor context menu group (ACT-39).
- **Shortcuts:** `control U` (default), `meta U` (Mac OS X, Mac OS X 10.5+).
- **Enabled when:** same as ACT-32.
- **VS Code:** `acadus.toggleUnderline`, title `Toggle Underline`; keybinding `ctrl+u` / `cmd+u` scoped to LaTeX editors; context menu and palette `when: editorLangId == latex`.
- **Acceptance:** As ACT-32 for underline; in a `.tex` file `Cmd+U` toggles underline and in other files still runs Cursor Undo.
- **Owner:** E2
- **Plan status:** Changed
- **Behaviour items:** <!--items:Acadus.ToggleUnderline-->MAN-29, MAN-31<!--/items-->

### ACT-35 Acadus: Toggle Link
- **Kotlin id:** `Acadus.ToggleLink`
- **Feature:** Wraps the selection in `\href{url}{text}` after asking `Enter URL:` (title `Acadus: Insert Link`, default `https://`); with no selection inserts `\href{url}{}` with the caret in the text argument. If the selection is a whole `\href{...}{...}`, or the caret or selection lies inside an `\href` text argument (looks back at most 2000 characters), it unwraps to the text and drops the URL.
- **Kotlin:** `actions/LinkToggleAction.kt`, `actions/LatexBraceUtils.kt`
- **Tests:** `LatexInlineStyleActionTest` (`testLinkWrapsSelectionWithGivenUrl`, `testLinkUnwrapsWhenCaretInsideWithNoSelection`)
- **Strings:** literal `Acadus: Toggle Link`, `Enter URL:`, `Acadus: Insert Link`
- **Menus:** editor context menu group (ACT-39).
- **Shortcuts:** `control alt shift R` (default), `meta alt shift R` (Mac OS X, Mac OS X 10.5+).
- **Enabled when:** same as ACT-32.
- **VS Code:** `acadus.toggleLink`, title `Toggle Link`; keybinding scoped to LaTeX editors; URL prompt is `window.showInputBox` with value `https://`.
- **Acceptance:** Select `word`, run, enter `https://x.org`, and get `\href{https://x.org}{word}`; run again on it and get `word`. Cancelling the prompt changes nothing.
- **Owner:** E2
- **Plan status:** Changed
- **Behaviour items:** <!--items:Acadus.ToggleLink-->MAN-30, MAN-31<!--/items-->

---

## B. Groups registered in plugin.xml

### ACT-36 Tools > Acadus menu (Acadus.Actions)
- **Kotlin id:** `Acadus.Actions` (popup group, text `Acadus`, added to `ToolsMenu` anchor `last`)
- **Feature:** One menu with every Acadus action, split by labelled separators. Order: `Project` (Initialize, Change Paper Template, Reindex), `Results` (Regenerate All Stale, Regenerate and Propagate, Propagate from Current Outputs, Register as Producer), `Manuscript` (Bind as Figure, Check Citations), `Literature` (Zotero Library, the Literature Knowledge Base submenu), `Overleaf` (this separator is followed by Idea Trajectory, the Implementation submenu, then Connect, Pull, Push), `Agents` (Open Skill Registry), an unlabelled separator, then Open Acadus Settings, Acadus Documentation, About Acadus. Actions that need a context (a Python file, a binding on the caret line) stay in the menu and either hide themselves or do nothing without it.
- **Kotlin:** `src/main/resources/META-INF/plugin.xml`
- **Tests:** none
- **Strings:** separator texts `Project`, `Results`, `Manuscript`, `Literature`, `Overleaf`, `Agents`
- **Menus:** Tools menu.
- **Shortcuts:** none
- **Enabled when:** the group is always shown, in every project (not gated on `.acadus`).
- **VS Code:** VS Code extensions cannot add to the top-level Tools menu. Proposed: a `submenus` entry `acadus.menu` ("Acadus") shown in the Overview view's `...` (`view/title`, group `overflow`) with the same sections as menu groups `1_project`, `2_results`, `3_manuscript`, `4_literature`, `5_overleaf`, `6_agents`, `7_settings`; every command also stays in the Command Palette under the category `Acadus`.
- **Acceptance:** Open the Command Palette, type `Acadus:` and check all 35 command titles of ACT-01 to ACT-35 appear (those gated by `when` appear in the states ACT-nn names). The Overview `...` menu shows the sections in the order above.
- **Owner:** E1
- **Plan status:** Changed
- **Behaviour items:** <!--items:Acadus.Actions-->none (no area item cites this action)<!--/items-->

### ACT-37 Literature Knowledge Base submenu (Acadus.KnowledgeBaseGroup)
- **Kotlin id:** `Acadus.KnowledgeBaseGroup` (popup, text `Literature Knowledge Base`)
- **Feature:** Groups Open, Set Up, Open Subscribed, Sync, Pull, Connect Agents (in this order). Items hide themselves by the rules of ACT-11 to ACT-16.
- **Kotlin:** `src/main/resources/META-INF/plugin.xml`
- **Tests:** none
- **Strings:** `Literature Knowledge Base`
- **Menus:** inside ACT-36.
- **Shortcuts:** none
- **Enabled when:** group always shown; item rules per action.
- **VS Code:** submenu `acadus.knowledgeBaseMenu` inside `acadus.menu`; the palette lists the six commands directly.
- **Acceptance:** In a project without a knowledge base only Open and Set Up are offered; after setup Sync, Connect Agents appear; Pull and Open Subscribed appear only with subscriptions.
- **Owner:** E1
- **Plan status:** Changed
- **Behaviour items:** <!--items:Acadus.KnowledgeBaseGroup-->none (no area item cites this action)<!--/items-->

### ACT-38 Implementation submenu (Acadus.ImplementationGroup)
- **Kotlin id:** `Acadus.ImplementationGroup` (popup, text `Implementation`)
- **Feature:** Groups Plan from Idea, Approve Plan, Implement Plan, Review Implementation, Mark Plan Implemented (in this order).
- **Kotlin:** `src/main/resources/META-INF/plugin.xml`
- **Tests:** none
- **Strings:** `Implementation`
- **Menus:** inside ACT-36.
- **Shortcuts:** none
- **Enabled when:** items shown only when the project has a `.acadus` directory.
- **VS Code:** submenu `acadus.implementationMenu` inside `acadus.menu`.
- **Acceptance:** The five commands are offered when `.acadus` exists and absent otherwise.
- **Owner:** E1
- **Plan status:** Changed
- **Behaviour items:** <!--items:Acadus.ImplementationGroup-->none (no area item cites this action)<!--/items-->

### ACT-39 Editor context menu group (Acadus.EditorPopupGroup)
- **Kotlin id:** `Acadus.EditorPopupGroup` (non-popup, added to `EditorPopupMenu` anchor `last`)
- **Feature:** Appends Bind as Figure, a separator, then Toggle Bold, Toggle Italic, Toggle Underline, Toggle Link to every editor's right-click menu. Each item hides outside `.tex` files, and Bind as Figure also hides off an `\includegraphics` line.
- **Kotlin:** `src/main/resources/META-INF/plugin.xml`
- **Tests:** none
- **Strings:** none
- **Menus:** editor context menu.
- **Shortcuts:** see ACT-32 to ACT-35.
- **Enabled when:** per item.
- **VS Code:** `editor/context` entries in group `acadus@1` (Bind as Figure) and `acadus@2` to `acadus@5` (toggles), each with `when: editorLangId == latex` (Bind as Figure adds `&& acadus.caretOnIncludegraphics`).
- **Acceptance:** Right-click in a `.tex` file: five items (four when the caret is off an include). Right-click in a `.py` file: none.
- **Owner:** E2
- **Plan status:** Changed
- **Behaviour items:** <!--items:Acadus.EditorPopupGroup-->none (no area item cites this action)<!--/items-->

### ACT-40 Project view context group (Acadus.ProjectViewGroup)
- **Kotlin id:** `Acadus.ProjectViewGroup` (non-popup, added to `ProjectViewPopupMenu` anchor `last`)
- **Feature:** Appends Register as Producer, Add to Knowledge Base and Idea Trajectory (ACT-19) to the Project view menu. Each hides unless the selection fits (see ACT-07, ACT-17, ACT-19).
- **Kotlin:** `src/main/resources/META-INF/plugin.xml`
- **Tests:** none
- **Strings:** none
- **Menus:** Project view context menu.
- **Shortcuts:** none
- **Enabled when:** per item.
- **VS Code:** `explorer/context` entries in group `acadus@1` to `acadus@3`.
- **Acceptance:** Right-click a `.py` file: Register as Producer; a `.pdf`: Add to Knowledge Base; `.acadus/plans/x.md`: Idea Trajectory.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.ProjectViewGroup-->none (no area item cites this action)<!--/items-->

### ACT-41 Manuscript folder submenu (Acadus.ManuscriptFolderGroup)
- **Kotlin id:** `Acadus.ManuscriptFolderGroup` (popup, text `Acadus`, class `ManuscriptFolderActionGroup`)
- **Feature:** A submenu `Acadus` in the Project view menu with Connect to Overleaf, Pull from Overleaf, Push to Overleaf, a separator, Regenerate All Stale Artifacts, Check Citations. It is visible only when the single selected node is a directory whose project-relative path equals the manuscript root setting (default `paper/`, slashes trimmed; blank root hides it).
- **Kotlin:** `actions/ManuscriptFolderActionGroup.kt`, `settings/AcadusProjectSettings.kt` (`manuscriptRoot`)
- **Tests:** none
- **Strings:** `Acadus`
- **Menus:** Project view context menu, after ACT-40.
- **Shortcuts:** none
- **Enabled when:** enabled and visible iff a project is open, the selected file is a directory, and it is the manuscript root folder.
- **VS Code:** `acadus.manuscriptFolderMenu` submenu on `explorer/context` `when: explorerResourceIsFolder && resourcePath in acadus.manuscriptRootPaths` (E1 verifies the `in` operator against 1.146; fallback is a `resourceFilename == <root>` regex built at activation).
- **Acceptance:** Right-click `paper/` (default root): the submenu appears with the five commands. Right-click `scripts/`: it does not.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:Acadus.ManuscriptFolderGroup-->none (no area item cites this action)<!--/items-->

---

## C. Intentions and quick fixes

### ACT-42 Acadus: Declare as artifact (intention)
- **Kotlin id:** `intention/DeclareArtifactIntention` (family `Acadus`; description in `resources/intentionDescriptions/DeclareArtifactIntention/description.html`)
- **Feature:** Alt+Enter on a Python call that writes a file (matched by name heuristics, no index, so it works while the IDE is indexing). Opens a dialog (producer id, artifact id, kind figure or value, path, selector, format, extra inputs), writes the artifact into the manifest (a colliding id gets a `_2` suffix), copies a manuscript anchor to the clipboard (`% acadus:figure id=X` plus `\includegraphics{path}` for figures, `\acadusvalue{X}` for values) and shows `Artifact '<id>' declared in manifest.` with `Anchor snippet copied to clipboard:` (title `Acadus: Artifact Declared`); an unreadable manifest gives `Acadus: Artifact Not Declared`.
- **Kotlin:** `intention/DeclareArtifactIntention.kt`, `ui/DeclareArtifactDialog.kt`, `engine/PythonArtifactHeuristics.kt`, `engine/ManifestWriteService.kt`
- **Tests:** `ManifestWriteServiceTest`
- **Strings:** `Acadus: Declare as artifact`, `Acadus: Artifact Declared`
- **Menus:** the intention popup (Alt+Enter) in Python files.
- **Shortcuts:** Alt+Enter (platform).
- **Enabled when:** available only in a file whose extension is exactly `py` and where `PythonArtifactHeuristics.candidateAt` finds a candidate at the caret element.
- **VS Code:** code action (kind `quickfix`) `Declare as artifact` on the call, backed by command `acadus.declareArtifact` (uri, range); Quick Fix key is `Cmd+.` / `Ctrl+.`. Parsing via tree-sitter (decision D8).
- **Acceptance:** On `plt.savefig("figures/f.pdf")` the lightbulb offers the action; accepting adds the artifact and puts the anchor on the clipboard. On a call like `print()` it is not offered.
- **Owner:** E2
- **Plan status:** Same
- **Behaviour items:** <!--items:DeclareArtifactIntention-->none (no area item cites this action)<!--/items-->

### ACT-43 Regenerate and Propagate (intention)
- **Kotlin id:** `intention/RegenerateIntention` (family `Acadus`, registered for the Latex language, so only with TeXiFy installed)
- **Feature:** Alt+Enter on a binding line offers `Regenerate and Propagate` only when the artifact has a producer and is currently stale (any staleness reason). It regenerates that producer in a cancellable task and sends the result to the rewrite review. Unlike ACT-05 it does not ask for a target (see Unclear behaviour).
- **Kotlin:** `intention/RegenerateIntention.kt`, `engine/StalenessDetector.kt`
- **Tests:** none (staleness: `StalenessDetectorTest`; propagation: `PropagationServiceTest`)
- **Strings:** `action.regenerateElement`
- **Menus:** the intention popup in LaTeX files (needs TeXiFy).
- **Shortcuts:** Alt+Enter (platform).
- **Enabled when:** available when the caret line matches `% acadus:figure id=...` or `\acadusvalue{...}`, the id has a producer, and `StalenessDetector.statusFor(id).reason != NONE`.
- **VS Code:** quick fix on the stale-artifact diagnostic (ACT-05 command), no dependency on another extension.
- **Acceptance:** A stale binding shows the quick fix; a fresh binding does not.
- **Owner:** E2
- **Plan status:** Same
- **Behaviour items:** <!--items:RegenerateIntention-->none (no area item cites this action)<!--/items-->

### ACT-44 Update to the latest result (quick fix)
- **Kotlin id:** `inspection/UpdateToLatestResultFix` (the fix of `LaTeXSupersededResultInspection`)
- **Feature:** On a warning on `\acadusvalue{id}` whose value comes from an experiment result that a newer finished result supersedes, the fix aggregates again or re-points the binding at the newest run and adopts the outputs, in a cancellable task `Acadus: updating <id> to the latest result`. A notification titled `Experiment result` reports the outcome (a warning when promotion fails).
- **Kotlin:** `inspection/LaTeXSupersededResultInspection.kt`, `engine/ExperimentPromotion.kt`, `engine/ExperimentValues.kt`
- **Tests:** `inspection/LaTeXSupersededResultInspectionTest`, `engine/ExperimentSupersessionTest`, `engine/ExperimentPromotionTest`
- **Strings:** literal `Update to the latest result`, `Experiment result`
- **Menus:** quick fix on the inspection warning (TeXiFy only).
- **Shortcuts:** Alt+Enter (platform).
- **Enabled when:** offered when the warning is present (the value's origin is an experiment and a newer result exists for the same configuration).
- **VS Code:** quick fix on the superseded-result diagnostic; command `acadus.updateToLatestResult` (artifact id).
- **Acceptance:** With a fixture where a newer finished run exists, the diagnostic and fix appear; applying it updates the value and clears the diagnostic.
- **Owner:** E2
- **Plan status:** Same
- **Behaviour items:** <!--items:UpdateToLatestResultFix-->none (no area item cites this action)<!--/items-->

---

## D. The Acadus tool window and its tabs

### ACT-45 Acadus tool window
- **Kotlin id:** tool window `Acadus` (right anchor, always available, even in projects without `.acadus`)
- **Feature:** One window with tabs in this order: `Overview`, `Provenance`, `Issues` (the title becomes `Issues (N)` while N is above 0), `Runs`, `Experiments`, `Zotero`. Closeable tabs `Trajectory: <idea>` are added on demand (ACT-18, ACT-19). Header buttons: Regenerate All Stale Artifacts (ACT-04) and Documentation for This Tab (ACT-46). The gear menu holds Check Citations (ACT-09), Reindex Provenance Graph (ACT-03), a separator, Open Acadus Settings (ACT-29), Acadus Documentation (ACT-30), About Acadus (ACT-31). On open it shows the last known staleness snapshot at once, then the live result; the Overview, Provenance and Issues tabs refresh together, once per burst of events (150 ms debounce), on graph rebuilt, staleness changed, propagation completed, PDF state changed, knowledge base changed.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`, `engine/AcadusEvents.kt`, `resources/icons/acadusToolWindow.svg`
- **Tests:** none for the factory; `PerformanceGuardsTest` covers the off-UI-thread staleness rule
- **Strings:** `toolWindow.title`, `toolWindow.emptyState`, `toolWindow.runs`
- **Menus:** right tool window stripe.
- **Shortcuts:** none
- **Enabled when:** always available.
- **VS Code:** a view container `acadus` in the Activity Bar with views `acadus.overview`, `acadus.provenance`, `acadus.issues`, `acadus.runs`, `acadus.experiments`, `acadus.zotero`; view title buttons carry the header actions; the Issues badge uses the tree view `badge`. Trajectory is a webview panel in the editor area.
- **Acceptance:** Click the Acadus icon: the six views are listed in order. With two issues the Issues badge reads 2. A burst of 20 file saves triggers one refresh.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-45-->none (no area item cites this action)<!--/items-->

### ACT-46 Documentation for This Tab (help buttons)
- **Kotlin id:** code-built: `DocsForSelectedTabAction` in `ui/AcadusToolWindowFactory.kt`; the Zotero panel `Help` toolbar button; the Knowledge Base tab `Help` button; F1 through `HELP_ID`
- **Feature:** Opens the documentation page of whichever tab is showing, in the browser. Mapping of tab to page: Overview to home (`index.html`), Provenance to concepts, Issues to troubleshooting, Runs to artifacts (the help id is `declaring-artifacts`, the page `artifacts.html`, although `running.md` exists; see Unclear behaviour), Experiments to experiments, Zotero to references (`zotero-integration`), Trajectory tabs to ideation, Knowledge Base tab to knowledge-base. Unknown topics open the home page. Base URL `https://crispy-umbrella-o85wk21.pages.github.io`.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`, `actions/OpenAcadusDocsAction.kt`, `settings/AcadusWebHelpProvider.kt`, `ui/ZoteroReferencesPanel.kt`, `ui/kb/KnowledgeBaseEditor.kt`
- **Tests:** none
- **Strings:** literal `Documentation for This Tab`, `Open the Acadus documentation page for the selected tab`, `Help`, `How the Zotero integration works`
- **Menus:** tool window title button; Zotero toolbar; Knowledge Base tab toolbar.
- **Shortcuts:** F1 (platform context help, mapped to the tab's topic).
- **Enabled when:** always.
- **VS Code:** command `acadus.openDocsForView` (argument: view id), icon `question`, in every view's `view/title` (`when: view == acadus.overview` and so on) and in the Knowledge Base and Trajectory webview toolbars; the docs URL base is a setting or constant chosen by the lead (the VS Code docs site, decision D11). F1 stays the Command Palette.
- **Acceptance:** In each view the help icon opens the page in the mapping above.
- **Owner:** E4
- **Plan status:** Changed
- **Behaviour items:** <!--items:ACT-46-->none (no area item cites this action)<!--/items-->

### ACT-47 Overview tab links
- **Kotlin id:** code-built: `ui/OverviewPanel.kt`
- **Feature:** The first tab. Not set up: bold `This project is not an Acadus project yet`, an explanation, the button `Initialize Research Project…` and a `Getting started` link. Set up: project name; `N artifact(s) from M producer(s), used K time(s) in the manuscript`; one status row (`N manifest problem(s); see the Issues tab` with an error icon, or `N artifact(s) out of date` with a `Regenerate all` link, or `Every result in the manuscript is up to date`, or `No results declared yet` with a `Register a producer…` link that first asks for a `.py` file); `The PDF is out of date with the propagated values` when the PDF is stale; the Get Started checklist (ACT-48); then the group `What Acadus does` with one entry each and its links: Track results (`Register producer…`, `Open manifest`), Keep the paper current (`Regenerate stale`, `Use current outputs`), Write the manuscript, Venue templates (current template name, `Change paper template…`), Overleaf (`Connect…`, or `Pull` and `Push` with the connected project id, last synced commit and pull interval), References (`Zotero library…`, `Check citations`), Knowledge base (paper and proposal counts, `Open` or `Set up…`), AI agents (`MCP Server settings` when the IDE's MCP plugin is on, `Skill registry…`), each with a `Learn more` docs link; footer `Documentation`, `Settings`, `About Acadus`. Links run the actions of ACT-01, ACT-02, ACT-04, ACT-06, ACT-07, ACT-09 to ACT-12, ACT-25 to ACT-31.
- **Kotlin:** `ui/OverviewPanel.kt`
- **Tests:** none
- **Strings:** literal strings above
- **Menus:** Overview tab.
- **Shortcuts:** none
- **Enabled when:** shown always; the set-up state depends on `.acadus` existing.
- **VS Code:** webview view `acadus.overview` with a welcome state when `!acadus.hasAcadusDir`; links post messages that run the commands. The `MCP Server settings` link becomes `Show MCP servers` (`workbench.mcp.listServer`) when the MCP server is registered (decision for E7).
- **Acceptance:** In a fresh folder the view shows the not-set-up text and button; after Initialize it shows counts and the feature list; each link runs the command named in the ACT it refers to.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-47-->none (no area item cites this action)<!--/items-->

### ACT-48 Get Started checklist
- **Kotlin id:** code-built: `ui/GetStartedPanel.kt`
- **Feature:** A banner at the top of the Overview with seven steps and live check marks: 1 `Initialize the project` (link `Initialize…`, done when `.acadus/manifest.yaml` exists), 2 `Register a producer` (link `Register…`, asks for a `.py` file first, done when the graph has a producer), 3 `Bind a value in the manuscript` (done when the graph has a binding; its label `Open manuscript` has no link because the step has no action id), 4 `Regenerate (run a producer)` (link `Regenerate`, done once a propagation completed), 5 `Approve a rewrite` (done once a rewrite was approved), 6 `Compile the PDF (LaTeX projects)` (done once a compile finished), 7 `Start a literature knowledge base (optional)` (link `Set up…`, done when a knowledge base is present). The `Hide` button stores `onboardingDismissed`. The banner hides itself when steps 1 to 6 are done. Links run their action with the project in the data context (a past bug made them no-ops).
- **Kotlin:** `ui/GetStartedPanel.kt`, `settings/AcadusProjectSettings.kt` (`onboardingPropagated`, `onboardingApproved`, `onboardingCompiled`, `onboardingDismissed`)
- **Tests:** `GetStartedPanelTest`
- **Strings:** literal step labels above, `Get Started with Acadus`, `Hide`
- **Menus:** Overview tab.
- **Shortcuts:** none
- **Enabled when:** shown until dismissed or complete.
- **VS Code:** a `contributes.walkthroughs` entry `acadus.getStarted` plus the banner in the Overview webview; the three onboarding flags live in workspace state (the project settings of the Kotlin plugin are in `.idea`, which VS Code never reads).
- **Acceptance:** Port `GetStartedPanelTest` (links run actions with the project; a chosen script is passed on). In a new project step 1 is open; after Initialize it is checked and the banner remains.
- **Owner:** E4
- **Plan status:** Changed
- **Behaviour items:** <!--items:ACT-48-->none (no area item cites this action)<!--/items-->

---

## E. Provenance, Issues and Runs tabs

### ACT-49 Provenance tree: open and select
- **Kotlin id:** code-built: `ui/AcadusToolWindowFactory.kt` (`ProvenancePanel`)
- **Feature:** Tree of producers (id plus run summary), `Inputs` groups, artifacts (`id`, kind, path, stale reason in red) and bindings (`used in <file>`). Empty state `No producers declared yet` with a link `Register a producer` that opens the Register as Producer flow (needs a `.py` file chosen). Double-click opens: a producer opens its script (or `.acadus/manifest.yaml` if it has none), an input opens the file, an artifact opens its first binding, else its output, else its producer's script, a binding opens the manuscript file at the binding offset. Producers and artifacts are expanded, bindings folded.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt` (`navigateToArtifact`, `openProjectFile`)
- **Tests:** none
- **Strings:** `No producers declared yet`, `Register a producer`, `stale.*` keys through `reasonText`
- **Menus:** Provenance tab.
- **Shortcuts:** none
- **Enabled when:** always.
- **VS Code:** tree view `acadus.provenance` with `command` on item click (single click opens, matching VS Code convention; the Kotlin gesture is double-click, a Changed detail); viewsWelcome entry for the empty state.
- **Acceptance:** Clicking an artifact opens its first manuscript binding at the right line; an artifact with no binding opens its output; stale artifacts show the reason text in the item description.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-49-->none (no area item cites this action)<!--/items-->

### ACT-50 Explain Freshness
- **Kotlin id:** code-built: `ui/ExplainFreshnessDialog.kt`, menu items in `AcadusToolWindowFactory.kt`
- **Feature:** A non-modal dialog titled `Acadus: Freshness for '<producer>'` with, per artifact, `id: fresh` or the stale reason text, then either `Inputs hash: MATCH (fingerprint version N)`, `Inputs hash CHANGED (fingerprint version N)` with the first 20 characters of recorded and current hashes, or the newer-fingerprint explanation (`stale.fingerprintVersion.explain`); and a table of input paths with the current hash prefix (`missing` for absent inputs; glob inputs are left out; the script is added). Staleness is recomputed fresh (cache bypassed).
- **Kotlin:** `ui/ExplainFreshnessDialog.kt`, `engine/FingerprintService.kt`, `engine/StalenessDetector.kt`
- **Tests:** `StalenessDetectorTest`, `FingerprintServiceTest`
- **Strings:** `toolWindow.explainFreshness`, `stale.*`, `stale.fingerprintVersion.explain`
- **Menus:** right-click a producer or artifact in Provenance; right-click a stale row in Issues.
- **Shortcuts:** none
- **Enabled when:** only for producer and artifact nodes (Provenance) and stale rows (Issues).
- **VS Code:** `acadus.explainFreshness` (argument: producer id), title `Explain Freshness…`; `view/item/context` on `viewItem =~ /^(producer|artifact)/` of `acadus.provenance` and on stale issue items; opens a webview (E5).
- **Acceptance:** For a producer whose input changed, the view shows `Inputs hash CHANGED` with 20-character prefixes and lists each input with its hash prefix; for a fresh producer it shows `MATCH`.
- **Owner:** E5
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-50-->none (no area item cites this action)<!--/items-->

### ACT-51 Regenerate on Target…
- **Kotlin id:** code-built: Provenance context menu, `ui/AcadusToolWindowFactory.kt`, `actions/RegenerateRunner.kt`
- **Feature:** Regenerates the selected producer asking for a target first when more than one valid target exists (with one valid target it runs without asking).
- **Kotlin:** `actions/RegenerateRunner.kt`, `ui/TargetPicker.kt`, `adapters/exp/TargetCatalog.kt`
- **Tests:** `adapters/exp/TargetCatalogTest`, `adapters/exp/AcadusExpRunnerTest`
- **Strings:** literal `Regenerate on Target…`, `Loading acadus-exp targets`, `Run <producer> on a target`
- **Menus:** Provenance tab context menu, shown only when the runner is acadus-exp (separator before it).
- **Shortcuts:** none
- **Enabled when:** visible only when the runner setting is acadus-exp.
- **VS Code:** `acadus.regenerateOnTarget` (producer id), title `Regenerate on Target…`; `view/item/context` `when: viewItem =~ /^(producer|artifact)/ && acadus.runnerIsExp`; quick pick of targets (with description line per target).
- **Acceptance:** With the fake acadus-exp listing two targets, the quick pick preselects the last used one for that producer, and cancelling it runs nothing.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-51-->none (no area item cites this action)<!--/items-->

### ACT-52 Check Target…
- **Kotlin id:** code-built: `CheckTargetAction` in `ui/TargetPicker.kt`
- **Feature:** Runs `acadus-exp targets check` for the producer's last target or its manifest target and shows the results in an information dialog (`All checks passed.` then one `[status] check: message` line per check, or the error). The target picker dialog also has a `Check target` button with the same output.
- **Kotlin:** `ui/TargetPicker.kt`, `adapters/exp/TargetCatalog.kt`
- **Tests:** `adapters/exp/TargetCatalogTest`
- **Strings:** literal `Check Target…`, `Checking <target>...`, `All checks passed.`, `<n> check(s) failed.`, `The check did not run.`
- **Menus:** Provenance tab context menu (acadus-exp runner only).
- **Shortcuts:** none
- **Enabled when:** visible only when the runner is acadus-exp.
- **VS Code:** `acadus.checkTarget` (producer id), title `Check Target…`; `view/item/context` with `acadus.runnerIsExp`; result in a modal message or output channel.
- **Acceptance:** With a fake `targets check` reporting one failed check, the dialog lists it with its status and message.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-52-->none (no area item cites this action)<!--/items-->

### ACT-53 Propagate from Current Outputs (view context menu)
- **Kotlin id:** code-built: items in Provenance and Issues context menus calling `PropagateFromOutputsAction.propagate`
- **Feature:** Same as ACT-06, applied to the producer of the selected node without needing an editor.
- **Kotlin:** `actions/PropagateFromOutputsAction.kt`, `ui/AcadusToolWindowFactory.kt`
- **Tests:** `PropagationServiceTest`
- **Strings:** `toolWindow.propagateFromOutputs`
- **Menus:** Provenance (producer, artifact), Issues (stale rows).
- **Shortcuts:** none
- **Enabled when:** producer and artifact nodes; stale issue rows with a producer.
- **VS Code:** `acadus.propagateFromOutputs` with the producer id argument; `view/item/context` on those items.
- **Acceptance:** Choosing it on an artifact whose producer is known starts propagation for that producer and opens the rewrite review; no editor is needed.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-53-->none (no area item cites this action)<!--/items-->

### ACT-54 Issues tab: open and Go to Manuscript
- **Kotlin id:** code-built: `IssuesPanel` in `ui/AcadusToolWindowFactory.kt`
- **Feature:** Lists manifest problems (`message (path)`), stale artifacts (`id  <reason>`), unknown ids (`id  used in <file>, but not declared in the manifest`) and unbound artifacts (`id  declared, but nothing in the manuscript uses it`). Empty state `Everything is up to date` / `Nothing is stale, unbound, or broken.` Double-click: stale and unbound rows go to the artifact (binding, output or script), unknown ids to the manuscript file at the offset, manifest problems to `.acadus/manifest.yaml`. A stale row's context menu has Explain Freshness, `Go to Manuscript`, and Propagate from Current Outputs.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`
- **Tests:** none
- **Strings:** `toolWindow.goToManuscript`, `toolWindow.explainFreshness`, `toolWindow.propagateFromOutputs`, `stale.*`
- **Menus:** Issues tab.
- **Shortcuts:** none
- **Enabled when:** context menu only on stale rows whose producer is known.
- **VS Code:** tree view `acadus.issues`; item click opens; `view/item/context` for Explain Freshness, `acadus.goToManuscript` (artifact id; title `Go to Manuscript`), Propagate from Current Outputs; the same problems are published to the Problems panel as diagnostics (plan).
- **Acceptance:** With one stale artifact, one unknown id and one unbound artifact the view lists three rows with the texts above; Go to Manuscript opens the binding.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-54-->none (no area item cites this action)<!--/items-->

### ACT-55 Runs tab: open logs
- **Kotlin id:** code-built: `RunsPanel` in `ui/AcadusToolWindowFactory.kt`
- **Feature:** Table (newest first, at most 200) with columns Producer, Started (`MMM d, HH:mm`), State (`queued`, `running`, `cancelled`, `lost`, `finished`, `timed out`, `failed, exit N`, `failed`), Runner, Target, Detail, Duration (`x.y s`). Double-click opens the run's stderr file, else its stdout file, from `.acadus/runs/`. Re-reads every 4 seconds while visible and a run is active, and on a runs-changed event. Empty state `No runs yet` plus `Regenerating an artifact runs its producer and records the run here.`
- **Kotlin:** `ui/AcadusToolWindowFactory.kt` (`openRunLogFile`, `openRunLogs`), `ui/RunRecordDisplay.kt`, `model/RunRecords.kt`
- **Tests:** `ui/RunRecordDisplayTest`, `model/RunRecordsTest`
- **Strings:** `toolWindow.runs`
- **Menus:** Runs tab.
- **Shortcuts:** none
- **Enabled when:** a run has a stderr or stdout file; otherwise nothing opens.
- **VS Code:** tree or webview view `acadus.runs`; command `acadus.openRunLogs` (run id), shown inline on each item.
- **Acceptance:** A failed run opens its stderr; a run with no log files opens nothing and shows no error.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-55-->none (no area item cites this action)<!--/items-->

### ACT-56 Cancel Run
- **Kotlin id:** code-built: Runs context menu
- **Feature:** Cancels an acadus-exp run through `acadus-exp cancel` (progress title `Cancelling run`). Enabled only while the run is queued or running; the item exists only for runs whose runner is acadus-exp.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`, `adapters/exp/RunMonitorService.kt`
- **Tests:** `adapters/exp/RunMonitorServiceTest`
- **Strings:** literal `Cancel Run`
- **Menus:** Runs context menu (acadus-exp runs).
- **Shortcuts:** none
- **Enabled when:** runner is acadus-exp and state is queued or running.
- **VS Code:** `acadus.cancelRun` (run id), `view/item/context` `when: viewItem == run.active.exp`.
- **Acceptance:** Cancelling a running fake run changes its state to cancelled in the list.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-56-->none (no area item cites this action)<!--/items-->

### ACT-57 Refresh Status (run)
- **Kotlin id:** code-built: Runs context menu
- **Feature:** Re-reads one acadus-exp run's status through `acadus-exp status` (title `Refreshing run status`), for runs started elsewhere or whose contact was lost.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`, `adapters/exp/RunMonitorService.kt`
- **Tests:** `adapters/exp/RunMonitorServiceTest`
- **Strings:** literal `Refresh Status`
- **Menus:** Runs context menu (acadus-exp runs).
- **Shortcuts:** none
- **Enabled when:** runner is acadus-exp (always enabled for those rows).
- **VS Code:** `acadus.refreshRun` (run id), `view/item/context` `when: viewItem =~ /^run\.(active\.)?exp/`.
- **Acceptance:** A run whose record says running but whose job finished updates to finished after the command.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-57-->none (no area item cites this action)<!--/items-->

### ACT-58 Export Run for acadus-kb
- **Kotlin id:** code-built: Runs context menu, `ExportRunAction` in `ui/AcadusToolWindowFactory.kt`
- **Feature:** Exports one run as an `acadus-run` export in the background and notifies `Run exported for acadus-kb` with the relative path, or `Run not exported` with the reason.
- **Kotlin:** `engine/RunExportService.kt`, `ui/AcadusNotifications.kt`
- **Tests:** `engine/RunExportServiceTest`
- **Strings:** `toolWindow.exportRun`, literal `Exporting run for acadus-kb`, `Run exported for acadus-kb`, `Run not exported`
- **Menus:** Runs context menu (every run).
- **Shortcuts:** none
- **Enabled when:** always for any row.
- **VS Code:** `acadus.exportRun` (run id), title `Export Run for acadus-kb`; `view/item/context` on run items.
- **Acceptance:** Exporting a finished run writes the export file with the schema of `acadus-run` /1 or /2 and notifies its path.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-58-->none (no area item cites this action)<!--/items-->

---

## F. Experiments tab

The tab needs the acadus-exp runner. With the built-in runner it shows a note `Experiments need the acadus-exp runner, and this project uses the built-in runner.` and the link in ACT-68. The list shows experiments from `acadus-exp experiment list` (columns include id, state, a progress bar of finished, problem and active runs); selecting one loads its runs and its comparison. It re-reads every 4 seconds while an experiment runs.

### ACT-59 Experiments: Refresh
- **Kotlin id:** code-built: toolbar action `Refresh` in `ui/ExperimentsPanel.kt`
- **Feature:** Reads the experiments again (`Read the experiments again`).
- **Kotlin:** `ui/ExperimentsPanel.kt`, `adapters/exp/ExperimentService.kt`
- **Tests:** `ui/ExperimentsPanelTest`, `adapters/exp/ExperimentServiceTest`
- **Strings:** literal `Refresh`, `No experiments`, `An experiment is a file in .acadus/experiments/. See the documentation.`
- **Menus:** Experiments toolbar.
- **Shortcuts:** none
- **Enabled when:** always.
- **VS Code:** `acadus.experiments.refresh`, icon `refresh`, `view/title` of `acadus.experiments`.
- **Acceptance:** Add an experiment file, run Refresh: it appears in the list.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-59-->none (no area item cites this action)<!--/items-->

### ACT-60 Experiments: Run
- **Kotlin id:** code-built: toolbar `Run` and context menu `Run...` (`ExperimentActions.run`)
- **Feature:** Asks for a target (preselecting the experiment's own `target:`), runs `experiment run --dry-run` under a modal progress `Planning experiment <id>`, shows the plan as a question (`Run experiment <id>`, buttons `Start`, `Cancel`; `Start it?`, or `Every run already finished at this commit. Start anyway to run them all again?` when nothing is left to run), then starts it. Failure: error dialog `acadus-exp did not answer.` or a notification `Experiment <id> did not start: <error>`.
- **Kotlin:** `ui/ExperimentsPanel.kt` (`ExperimentActions.run`), `adapters/exp/ExperimentService.kt`
- **Tests:** `adapters/exp/ExperimentServiceTest`, `mcp/ExperimentToolsTest`
- **Strings:** literal `Run`, `Start the selected experiment`, `Starting experiment <id>`
- **Menus:** Experiments toolbar; experiment row context menu.
- **Shortcuts:** none
- **Enabled when:** toolbar enabled when an experiment is selected.
- **VS Code:** `acadus.experiments.run` (experiment id), icon `play`; `view/item/context` and inline on experiment items.
- **Acceptance:** With the fake acadus-exp, run an experiment of six runs: the plan question shows the counts, confirming starts it, the progress bar advances.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-60-->none (no area item cites this action)<!--/items-->

### ACT-61 Experiments: Cancel
- **Kotlin id:** code-built: toolbar `Cancel` and context menu `Cancel` (`ExperimentActions.cancel`)
- **Feature:** Cancels the selected experiment (`experiment cancel`); notifies `Experiment <id> cancelled.` or `Cancelling <id> failed: <error>`.
- **Kotlin:** `ui/ExperimentsPanel.kt`, `adapters/exp/ExperimentService.kt`
- **Tests:** `adapters/exp/ExperimentServiceTest`
- **Strings:** literal `Cancel`, `Cancel the selected experiment`
- **Menus:** Experiments toolbar; experiment row context menu.
- **Shortcuts:** none
- **Enabled when:** enabled when the selected experiment's state is `running` or it has active runs.
- **VS Code:** `acadus.experiments.cancel` (experiment id), icon `debug-stop`; `view/item/context` `when: viewItem == experiment.running`.
- **Acceptance:** Cancel enabled only while running; after cancel the state becomes cancelled and the notification text matches.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-61-->none (no area item cites this action)<!--/items-->

### ACT-62 Experiments: Aggregate
- **Kotlin id:** code-built: toolbar `Aggregate` and context menu (`ExperimentActions.aggregate`)
- **Feature:** Writes the aggregate of the finished runs (`experiment aggregate`) and notifies `Aggregated N runs of <id> into M configurations (<path>)` with `, unchanged` when reused, or `Aggregating <id> failed: <error>`.
- **Kotlin:** `ui/ExperimentsPanel.kt`, `adapters/exp/ExperimentService.kt`
- **Tests:** `adapters/exp/ExperimentServiceTest`
- **Strings:** literal `Aggregate`, `Write the aggregate of the finished runs`
- **Menus:** Experiments toolbar; experiment row context menu.
- **Shortcuts:** none
- **Enabled when:** an experiment is selected.
- **VS Code:** `acadus.experiments.aggregate` (experiment id), icon `symbol-structure`.
- **Acceptance:** Aggregating twice reports `unchanged` the second time.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-62-->none (no area item cites this action)<!--/items-->

### ACT-63 Experiments: Open Experiment File
- **Kotlin id:** code-built: toolbar and context menu (`ExperimentActions.openFile`)
- **Feature:** Opens `.acadus/experiments/<id>.yaml`; a missing file notifies `<name> was not found.`
- **Kotlin:** `ui/ExperimentsPanel.kt`
- **Tests:** none
- **Strings:** literal `Open Experiment File`, `Open the experiment's YAML file`
- **Menus:** Experiments toolbar; experiment row context menu.
- **Shortcuts:** none
- **Enabled when:** an experiment is selected.
- **VS Code:** `acadus.experiments.openFile`, icon `go-to-file`.
- **Acceptance:** Opens the YAML in a text editor.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-63-->none (no area item cites this action)<!--/items-->

### ACT-64 Experiments: Open Logs
- **Kotlin id:** code-built: toolbar `Open Logs`, runs table double-click and context menu
- **Feature:** Opens the logs of the selected run (stderr, else stdout); with none shows `Run <id> has no log files yet.` (title `Experiments`).
- **Kotlin:** `ui/ExperimentsPanel.kt`, `ui/AcadusToolWindowFactory.kt` (`openRunLogs`)
- **Tests:** `ui/ExperimentsPanelTest`
- **Strings:** literal `Open Logs`, `Open the logs of the selected run`
- **Menus:** Experiments toolbar; runs table context menu.
- **Shortcuts:** none
- **Enabled when:** a run row is selected.
- **VS Code:** `acadus.experiments.openLogs` (run id).
- **Acceptance:** A run with a stderr file opens it; one without shows the message.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-64-->none (no area item cites this action)<!--/items-->

### ACT-65 Experiments: Promote to Manuscript
- **Kotlin id:** code-built: toolbar `Promote to Manuscript`, comparison table context menu `Promote to manuscript...`, runs table context menu `Promote this run's value...` (`ExperimentActions.promote`)
- **Feature:** Turns a statistic from the comparison table (choose mean, std, min, max or n) or one run's value into a manuscript value: a dialog `Promote to manuscript` asks statistic and printf format (default from `PromotionRequest.DEFAULT_FORMAT`; with n the empty format), declares a value artifact on the `<id>_summary` producer and inserts `\acadusvalue{...}` at the caret of the open `.tex` file, or copies the macro to the clipboard when no `.tex` file is open (`Declared <id>. No .tex file was open, so <macro> is on the clipboard: paste it where the number belongs.`). Messages: `No finished run of <config> has a number to promote.`, `The producer declares no value artifact to promote.`, `Inserted <snippet>.`
- **Kotlin:** `ui/ExperimentsPanel.kt` (`PromoteDialog`), `engine/ExperimentPromotion.kt`, `engine/ExperimentValues.kt`
- **Tests:** `engine/ExperimentPromotionTest`, `ui/ExperimentsModelsTest`
- **Strings:** literal `Promote to Manuscript`, `Insert the selected number into the open .tex file`, `Promote to manuscript`, `Promote`
- **Menus:** Experiments toolbar; comparison and runs table context menus.
- **Shortcuts:** none
- **Enabled when:** toolbar enabled when the Comparison tab has a row selected, or the Runs tab has a run selected.
- **VS Code:** `acadus.experiments.promote` (experiment id, metric, config id or run id); the dialog is a quick pick for the statistic plus an input box for the format.
- **Acceptance:** Promote `mean` of a configuration with a `.tex` open: `\acadusvalue{...}` is inserted at the caret and the manifest gains the artifact. With no `.tex` open the macro lands on the clipboard.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-65-->none (no area item cites this action)<!--/items-->

### ACT-66 Experiments: Record Result
- **Kotlin id:** code-built: toolbar `Record Result` and context menu `Record Result...` (`ExperimentActions.recordResult`)
- **Feature:** A dialog `Record experiment <id> as a result` (outcome choice, statement of what the experiment showed (required), optional `Tests:` as `<idea id>@<version>`) records the result in acadus-kb with the export fallbacks. Success offers `Discuss this result` (ACT-102); failure is a notification.
- **Kotlin:** `ui/ExperimentsPanel.kt` (`RecordResultDialog`), `engine/ExperimentResultRecorder.kt`, `ui/DiscussResultFlow.kt`
- **Tests:** `engine/ExperimentResultRecorderTest`
- **Strings:** literal `Record Result`, `Record the experiment as one result in the knowledge base`, `Write what the experiment showed.`
- **Menus:** Experiments toolbar; experiment row context menu.
- **Shortcuts:** none
- **Enabled when:** an experiment is selected.
- **VS Code:** `acadus.experiments.recordResult` (experiment id); form webview or quick pick plus input boxes (E5 form).
- **Acceptance:** With the fake acadus-kb, recording creates a result id and the notification `Result recorded` offers `Discuss this result`; an empty statement is rejected.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-66-->none (no area item cites this action)<!--/items-->

### ACT-67 Experiments: Idea Trajectory (context menu)
- **Kotlin id:** code-built: experiment row context menu `Idea Trajectory`
- **Feature:** When the selected experiment declares `tests`, opens the trajectory of the first idea.
- **Kotlin:** `ui/ExperimentsPanel.kt`, `ui/TrajectoryTab.kt`
- **Tests:** `ui/TrajectoryPanelTest`
- **Strings:** literal `Idea Trajectory`
- **Menus:** experiment row context menu (present only when the experiment has `tests`).
- **Shortcuts:** none
- **Enabled when:** the experiment has at least one `tests` entry.
- **VS Code:** uses `acadus.trajectory.show` with an idea id argument; `view/item/context` `when: viewItem == experiment.withIdea`.
- **Acceptance:** The item appears only for experiments with `tests` and opens that idea's trajectory.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-67-->none (no area item cites this action)<!--/items-->

### ACT-68 Experiments: Open the runner setting
- **Kotlin id:** code-built: link in the note card of `ui/ExperimentsPanel.kt`
- **Feature:** From the note shown with the built-in runner, opens Settings at Acadus.
- **Kotlin:** `ui/ExperimentsPanel.kt`
- **Tests:** none
- **Strings:** literal `Open the runner setting`, `Experiments need the acadus-exp runner, and this project uses the built-in runner.`
- **Menus:** Experiments tab note.
- **Shortcuts:** none
- **Enabled when:** shown while the runner is not acadus-exp.
- **VS Code:** a `viewsWelcome` entry for `acadus.experiments` with a link to `command:acadus.openSettings`, `when: !acadus.runnerIsExp`.
- **Acceptance:** Switch the runner to built-in: the view shows the text and link; the link opens Settings.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-68-->none (no area item cites this action)<!--/items-->

---

## G. Zotero tab

The panel (also used by ACT-10) has a library drop-down, a search field (placeholder `Search title, author, year`, Enter runs the search, clearing returns to the selected collection), a collection tree, the items list, and below it the references tracked in the `.bib` file with a status line.

### ACT-69 Zotero: libraries, collections and search
- **Kotlin id:** code-built: `ui/ZoteroReferencesPanel.kt`
- **Feature:** Lists the personal library and every group library the local Zotero client can see with their collection trees (one fetch), items of the selected collection or search results (title, authors, year, DOI; a check marks items already in the `.bib` file). An empty list always says why. Unreachable Zotero shows `Zotero isn't reachable`, `Start the Zotero app and turn on Settings > Advanced > Allow other applications`, and links `Retry` and `Connection settings`. Double-click an item opens it in Zotero.
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`, `adapters/ZoteroAdapter.kt`, `adapters/ZoteroCollectionParser.kt`, `adapters/ZoteroGroupParser.kt`, `adapters/ZoteroItemParser.kt`, `model/ZoteroModel.kt`
- **Tests:** `adapters/ZoteroAdapterTest`, `adapters/ZoteroCollectionParserTest`, `adapters/ZoteroItemParserTest`
- **Strings:** literal `Loading libraries…`, `Pick a collection on the left`, `or search the library above.`, `Retry`, `Connection settings`
- **Menus:** Zotero tab.
- **Shortcuts:** none
- **Enabled when:** always shown.
- **VS Code:** webview view `acadus.zotero` (E4); `Retry` calls `acadus.zotero.refresh`, `Connection settings` calls `acadus.openSettings`.
- **Acceptance:** Against a fake Zotero local API with a personal and a group library, both appear with collections; searching `attention` lists matches and marks tracked ones.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-69-->none (no area item cites this action)<!--/items-->

### ACT-70 Zotero: Add to Bibliography
- **Kotlin id:** code-built: toolbar `Add to Bibliography` (shows text) and items context menu `Add to Bibliography` / `Add N to Bibliography`
- **Feature:** Appends Zotero's own BibTeX export of each selected item (not yet tracked) to the project's `.bib` file in a background job and reports in the status line (`N reference(s) added.`, `N added, M not added.`; a warning dialog titled `Zotero` lists failures when several; a hint when the manuscript has no `\bibliography{}` or `\addbibresource{}` for it).
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`, `adapters/BibSyncService.kt`
- **Tests:** `adapters/BibSyncServiceTest`
- **Strings:** literal `Add to Bibliography`, `Add the selected items to the project's .bib file`
- **Menus:** Zotero toolbar; items context menu.
- **Shortcuts:** none
- **Enabled when:** at least one selected item is not tracked.
- **VS Code:** `acadus.zotero.addToBibliography` (items); inline button on items.
- **Acceptance:** Adding two items appends two entries to the `.bib`; adding an already tracked one is not offered.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-70-->none (no area item cites this action)<!--/items-->

### ACT-71 Zotero: Add All in Collection
- **Kotlin id:** code-built: toolbar `Add All in Collection`
- **Feature:** Adds every untracked item of the selected collection after a confirmation `Add N reference(s) from “<collection>” (<library>) to the bibliography?` (title `Zotero`).
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`
- **Tests:** `adapters/BibSyncServiceTest`
- **Strings:** literal `Add All in Collection`, `Add every item in this collection to the .bib file`
- **Menus:** Zotero toolbar.
- **Shortcuts:** none
- **Enabled when:** a collection is selected, no search is active, and some item is untracked.
- **VS Code:** `acadus.zotero.addAllInCollection`; confirmation as a modal message.
- **Acceptance:** With three untracked items the modal says 3 and adding writes three entries.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-71-->none (no area item cites this action)<!--/items-->

### ACT-72 Zotero: Open in Zotero and Open DOI
- **Kotlin id:** code-built: toolbar `Open in Zotero`, items context menu `Open in Zotero`, `Open DOI`, double-click
- **Feature:** Opens the item in the Zotero app through its link (`adapter.itemLink`), or `https://doi.org/<doi>` for items with a DOI.
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`, `adapters/ZoteroAdapter.kt`
- **Tests:** `adapters/ZoteroAdapterTest`
- **Strings:** literal `Open in Zotero`, `Show the selected item in the Zotero app`, `Open DOI`
- **Menus:** Zotero toolbar; items context menu (`Open DOI` only for items with a non-blank DOI).
- **Shortcuts:** none
- **Enabled when:** an item is selected.
- **VS Code:** `acadus.zotero.openInZotero`, `acadus.zotero.openDoi` via `vscode.env.openExternal` (the `zotero://` scheme needs allow-listing, a point for E4 to check).
- **Acceptance:** The Zotero item opens in the desktop app; DOI opens the browser.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-72-->none (no area item cites this action)<!--/items-->

### ACT-73 Zotero: Refresh
- **Kotlin id:** code-built: toolbar `Refresh`
- **Feature:** Fetches libraries and collections again and reloads the tracked references.
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`
- **Tests:** none
- **Strings:** literal `Refresh`, `Fetch the libraries and collections from Zotero again`
- **Menus:** Zotero toolbar. The tab also reloads tracked references on every tool window refresh.
- **Shortcuts:** none
- **Enabled when:** always.
- **VS Code:** `acadus.zotero.refresh`, icon `refresh`, `view/title`.
- **Acceptance:** Adding a collection in Zotero then Refresh shows it.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-73-->none (no area item cites this action)<!--/items-->

### ACT-74 Zotero: Remove from Bibliography
- **Kotlin id:** code-built: tracked-list toolbar `Remove from Bibliography`
- **Feature:** Removes the selected tracked reference from the `.bib` file. If the entry changed outside Acadus it shows a warning dialog (title `Zotero`) instead of removing.
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`, `adapters/BibSyncService.kt`
- **Tests:** `adapters/BibSyncServiceTest`
- **Strings:** literal `Remove from Bibliography`, `Remove the selected reference from the .bib file`
- **Menus:** tracked-list toolbar.
- **Shortcuts:** none
- **Enabled when:** a tracked reference is selected.
- **VS Code:** `acadus.zotero.removeFromBibliography` (cite key).
- **Acceptance:** Removing an untouched tracked entry deletes it from the `.bib`; a hand-edited entry triggers the warning and stays.
- **Owner:** E4
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-74-->none (no area item cites this action)<!--/items-->

### ACT-75 Zotero: Resolve Conflicts…
- **Kotlin id:** code-built: tracked-list toolbar `Resolve N…` (tooltip `Resolve Conflicts…`)
- **Feature:** Visible only when tracked entries changed or were deleted outside Acadus. Opens the partial-accept review with rows labelled `<key> (modified)` or `<key> (deleted)`; accepted choices are written and the status line reads `N conflict(s) resolved.`
- **Kotlin:** `ui/ZoteroReferencesPanel.kt`, `adapters/BibSyncService.kt` (`detectConflicts`, `applyConflictResolutions`), `ui/PartialAcceptDiffDialog.kt`
- **Tests:** `adapters/BibSyncServiceTest`
- **Strings:** literal `Resolve Conflicts…`, `Review entries that changed outside Acadus`
- **Menus:** tracked-list toolbar.
- **Shortcuts:** none
- **Enabled when:** enabled and visible when conflicts exist.
- **VS Code:** `acadus.zotero.resolveConflicts`, opens the review editor (E5); `when` via a context key `acadus.bibConflicts`.
- **Acceptance:** Edit a tracked entry by hand: the button `Resolve 1…` appears, the review shows the two versions, applying clears it.
- **Owner:** E5
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-75-->none (no area item cites this action)<!--/items-->

---

## H. Trajectory tab and Knowledge Base tab

### ACT-76 Trajectory tab: filters
- **Kotlin id:** code-built: `ui/TrajectoryPanel.kt`
- **Feature:** Header with `<title> (<id>), <status>, version N`, notes, one checkbox per event kind present (label `<kind> (count)`, all on), and a `Version:` drop-down (`All versions`, `vN`) when more than one version exists. Table columns include kind icon, version and title; the detail tooltip shows title and detail.
- **Kotlin:** `ui/TrajectoryPanel.kt`, `trajectory/TrajectoryJoin.kt`, `trajectory/TrajectoryModel.kt`
- **Tests:** `ui/TrajectoryPanelTest`, `trajectory/TrajectoryJoinTest`
- **Strings:** literal `All versions`, `Version:`
- **Menus:** Trajectory tab.
- **Shortcuts:** none
- **Enabled when:** always.
- **VS Code:** webview panel with the same controls (E6).
- **Acceptance:** Port `TrajectoryPanelTest`: switching a kind off removes its rows; choosing `v2` keeps only version 2 events.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-76-->none (no area item cites this action)<!--/items-->

### ACT-77 Trajectory tab: open an event
- **Kotlin id:** code-built: double-click, Enter, context menu in `ui/TrajectoryPanel.kt`; `TrajectoryNavigator`
- **Feature:** Opens what an event names: a knowledge base page in the KB tab, a project file (warning `<name> is not in the project.` when missing), an experiment in the Experiments tab (warning `Experiment <id> is not in the Experiments tab (it needs the acadus-exp runner).`), a run's logs (`Run <id> has no log files.`), or a commit range diff (`No changes, or the commits are not in this repository: <a>..<b>.`). An event with several targets lists them as a context menu.
- **Kotlin:** `ui/TrajectoryTab.kt` (`TrajectoryNavigator`), `ui/TrajectoryPanel.kt`, `ui/implementation/ReviewDiff.kt`
- **Tests:** `ui/TrajectoryPanelTest`
- **Strings:** the messages above, title `Idea trajectory`
- **Menus:** Trajectory tab row context menu.
- **Shortcuts:** Enter on a row.
- **Enabled when:** the row has at least one target.
- **VS Code:** message from the webview to the extension: `acadus.trajectory.openTarget` (target); the multi-target menu is a quick pick.
- **Acceptance:** Each target kind opens its destination; an absent file shows the warning.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-77-->none (no area item cites this action)<!--/items-->

### ACT-78 Trajectory tab: Reload
- **Kotlin id:** code-built: `Reload` link in `ui/TrajectoryPanel.kt`
- **Feature:** Reloads the trajectory (`Reading the trajectory of <id>`) and replaces the tab of that idea. Closing the tab is the platform close button.
- **Kotlin:** `ui/TrajectoryTab.kt`, `trajectory/TrajectoryService.kt`
- **Tests:** `trajectory/TrajectoryServiceTest`
- **Strings:** literal `Reload`
- **Menus:** Trajectory tab header.
- **Shortcuts:** none
- **Enabled when:** always.
- **VS Code:** `acadus.trajectory.reload` (idea id), a button in the webview.
- **Acceptance:** Editing a plan then Reload updates the plan row.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-78-->none (no area item cites this action)<!--/items-->

### ACT-79 Knowledge Base tab: Plan from idea and Trajectory
- **Kotlin id:** code-built: toolbar buttons `Plan from idea` and `Trajectory` in `ui/kb/KnowledgeBaseEditor.kt`
- **Feature:** `Plan from idea` runs ACT-20 for the idea on screen (the page URL `#/x/ideation/idea/<id>`; none on screen shows the idea chooser). `Trajectory` opens ACT-18's view for that idea, or the chooser.
- **Kotlin:** `ui/kb/KnowledgeBaseEditor.kt`
- **Tests:** none
- **Strings:** literal `Plan from idea`, `Trajectory`
- **Menus:** Knowledge Base editor toolbar.
- **Shortcuts:** none
- **Enabled when:** always shown.
- **VS Code:** webview toolbar buttons posting the commands `acadus.implementation.planFromIdea` and `acadus.trajectory.show` with the idea id parsed from the page route (E6).
- **Acceptance:** On an idea page, both buttons use that idea without asking.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-79-->none (no area item cites this action)<!--/items-->

### ACT-80 Knowledge Base tab: Sync, Reload, Open in Browser, Retry
- **Kotlin id:** code-built: toolbar `Sync`, `Reload`, `Open in Browser`, `Help` and the failure panel's `Retry` in `ui/kb/KnowledgeBaseEditor.kt`
- **Feature:** `Sync` runs ACT-14 (even on a hosted knowledge base where ACT-14 hides itself; see Unclear behaviour). `Reload` restarts the web server if it died, else reloads the page. `Open in Browser` opens the external URL. A start failure shows `The knowledge base did not start: <reason>` (or `did not open` when hosted) with a `Retry` button. The page follows the light or dark theme.
- **Kotlin:** `ui/kb/KnowledgeBaseEditor.kt`, `adapters/kb/KbWebServerRegistry.kt`
- **Tests:** `adapters/kb/KbWebServerRegistryTest`, `engine/kb/KnowledgeBaseServerTest`
- **Strings:** literal `Sync`, `Reload`, `Open in Browser`, `Retry`, `Starting the knowledge base…`
- **Menus:** Knowledge Base editor toolbar.
- **Shortcuts:** none
- **Enabled when:** always shown.
- **VS Code:** webview editor with `editor/title` buttons `acadus.knowledgeBase.reload` and `acadus.knowledgeBase.openInBrowser`; `Sync` calls ACT-14.
- **Acceptance:** Kill the local web server process: Reload restarts it and the page returns; Open in Browser opens the same URL.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-80-->none (no area item cites this action)<!--/items-->

---

## I. PDF preview and LaTeX editor

### ACT-81 LaTeX editor with PDF preview split
- **Kotlin id:** `fileEditorProvider` `LaTeXPreviewFileEditorProvider` (editor type `acadus-latex-preview`, replaces the default editor for every `.tex` file) and `AcadusPdfFileEditorProvider` (type `acadus-pdf-viewer`, for `.pdf`)
- **Feature:** Every `.tex` file opens as a split editor (text, preview, or both, the platform's three toggle buttons, name `LaTeX Preview`) with the PDF of the root document beside it. The standalone `.pdf` viewer is used unless the marketplace PDF Viewer plugin is installed.
- **Kotlin:** `ui/latex/LaTeXPreviewFileEditorProvider.kt`, `ui/latex/AcadusLaTeXEditorWithPreview.kt`, `ui/latex/AcadusPdfPreviewEditor.kt`, `ui/latex/AcadusPdfFileEditorProvider.kt`, `ui/latex/AcadusPdfFileEditor.kt`
- **Tests:** none
- **Strings:** literal `LaTeX Preview`, `Open a .tex file to preview its PDF`
- **Menus:** editor tab toolbar (split toggles).
- **Shortcuts:** none
- **Enabled when:** all `.tex` files; the `.pdf` editor yields to the marketplace viewer.
- **VS Code:** command `acadus.openPdfPreview` (side-by-side webview) in `editor/title` `when: editorLangId == latex`, plus a custom editor for `.pdf` (`acadus.pdfViewer`, priority `option`; a setting steps aside for LaTeX Workshop's viewer, decision D2).
- **Acceptance:** Opening a `.tex` file offers the preview beside it; the preview shows the compiled PDF and scrolls with the caret.
- **Owner:** E3
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-81-->none (no area item cites this action)<!--/items-->

### ACT-82 PDF preview: Compile (stale banner), zoom
- **Kotlin id:** code-built: `StaleBanner` and `ZoomToolbar` in `ui/latex/PdfPreviewPanel.kt`
- **Feature:** A yellow banner `PDF is out of date with propagated values` with a `Compile` button that starts a compile of the root document (the only compile button in the UI; the manuscript compile tool and the settings-driven automatic compiles are the other triggers; see Unclear behaviour). A zoom bar with `−`, a percentage label and `+` changes zoom in steps of 10 percent, clamped from 25 to 400 percent. A failed compile shows a card `LaTeX compilation failed` with the log.
- **Kotlin:** `ui/latex/PdfPreviewPanel.kt`, `engine/latex/LaTeXPdfSyncService.kt` (`compileNow`)
- **Tests:** `LaTeXCompilationTest`, `engine/latex/CompileFailureSummaryTest`
- **Strings:** literal `PDF is out of date with propagated values`, `Compile`, `LaTeX compilation failed`
- **Menus:** preview panel header.
- **Shortcuts:** none
- **Enabled when:** the banner shows while the PDF is out of date.
- **VS Code:** command `acadus.compile` (new, title `Compile LaTeX`) in the palette, the preview title bar and the banner; zoom buttons in the webview with keyboard `Ctrl/Cmd +` and `-` when the preview has focus.
- **Acceptance:** Change a value then see the banner; `Compile` clears it once the compile ends; with a broken `.tex` the error card shows the log.
- **Owner:** E3
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-82-->none (no area item cites this action)<!--/items-->

### ACT-83 SyncTeX: caret to PDF and double-click to source
- **Kotlin id:** code-built: `AcadusLaTeXEditorWithPreview` forward and inverse sync
- **Feature:** Moving the caret or scrolling the source, debounced by 200 ms, scrolls the PDF to the matching location (highlight only for caret moves; no process runs while the line and PDF version are unchanged). Double-clicking a PDF location runs the inverse search, opens the file at that line and column and flashes the line for one second. Both need the `synctex` command line tool and the compiled PDF.
- **Kotlin:** `ui/latex/AcadusLaTeXEditorWithPreview.kt`, `ui/latex/PdfPreviewPanel.kt`, `engine/latex/SyncTeXService.kt`, `engine/latex/LaTeXPdfViewStateService.kt`
- **Tests:** none (SyncTeX parsing is not covered by a named test)
- **Strings:** none
- **Menus:** none (gesture based)
- **Shortcuts:** double-click in the PDF.
- **Enabled when:** SyncTeX available and PDF present.
- **VS Code:** same gestures in the webview; `acadus.syncTexForward` (also bound in the palette) and automatic inverse on double-click.
- **Acceptance:** Double-click a sentence in the PDF: the source opens on that line and the line flashes; moving the caret scrolls the PDF to it.
- **Owner:** E3
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-83-->none (no area item cites this action)<!--/items-->

---

## J. Notifications and their actions

All Kotlin notifications use the balloon group `Acadus` and are logged. VS Code uses `window.showInformationMessage`, `showWarningMessage` and `showErrorMessage` with button labels equal to the Kotlin action names. Notification text lives in the Kotlin code (the bundle holds only a few strings); the exact texts are in the Strings field of each block.

### ACT-84 Run failure: Open stderr
- **Kotlin id:** code-built: `AcadusNotifications.notifyRunFailure`
- **Feature:** After a failed or cancelled regeneration, one notification per producer. Title: `<id> was not run` (warning, when the run never started with a reason), `<id> was cancelled` (information), `<id> timed out after N s` (error; body `Raise the execution timeout in Settings > Tools > Acadus if the script needs longer.`), `<id> was not run` (error, stderr as body, when there is a failure code and no run id), else `<id> failed (exit N)` (error, body `See stderr for details`). Action `Open stderr` opens the run's stderr file. If the failure code is acadus-exp missing it shows ACT-87 instead.
- **Kotlin:** `ui/AcadusNotifications.kt`, `ui/RewriteApprovalFlow.kt`
- **Tests:** `adapters/ExecutionServiceTest`, `adapters/exp/RunnerSettingsTest`
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** the action exists only when a stderr file path is known.
- **VS Code:** `showErrorMessage`/`showWarningMessage` with button `Open stderr` calling `acadus.openRunLogs`.
- **Acceptance:** A producer exiting with code 3 yields `<id> failed (exit 3)` with the button, which opens the stderr file; a timeout yields the timeout text.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-84-->none (no area item cites this action)<!--/items-->

### ACT-85 Graph problems: Open file
- **Kotlin id:** code-built: `AcadusNotifications.notifyGraphProblems`
- **Feature:** Warning `Acadus found N problem(s) in the project setup` listing up to 5 messages, then `and K more`; action `Open <file name>` opens the first file named by a problem.
- **Kotlin:** `ui/AcadusNotifications.kt`, `engine/ProvenanceGraphService.kt`
- **Tests:** `ProvenanceGraphServiceTest`
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** the action exists only when some problem has a path.
- **VS Code:** `showWarningMessage` plus the same problems in the Problems panel (plan); button opens the file.
- **Acceptance:** A malformed manifest line produces the warning and the button opens `.acadus/manifest.yaml`.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-85-->none (no area item cites this action)<!--/items-->

### ACT-86 AI rewrite degraded and rewrite skipped
- **Kotlin id:** code-built: `AcadusNotifications.notifyAiDegraded`, `notifyRewriteSkipped`
- **Feature:** Warning `Acadus AI rewrite degraded to substitution` with the reason and the action `Open Acadus Settings` (ACT-29). A rewrite that cannot be applied (the text changed, file missing, not a text file) gives the warning `Rewrite skipped: <reason>` with no action.
- **Kotlin:** `ui/AcadusNotifications.kt`, `adapters/AiRewriteService.kt`
- **Tests:** `AiRewriteFallbackTest`, `PropagationRewriteTest`
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** n/a
- **VS Code:** `showWarningMessage` with button `Open Acadus Settings`.
- **Acceptance:** With a backend that fails, the warning names the reason and the button opens settings.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-86-->none (no area item cites this action)<!--/items-->

### ACT-87 acadus-exp missing: Install, Use the built-in runner, Open Settings
- **Kotlin id:** code-built: `AcadusNotifications.notifyAcadusExpMissing`, `installAcadusExp`, `useBuiltInRunner`, `notifyAcadusExpInstalled`
- **Feature:** Error `acadus-exp is not installed` (body names PATH, `~/.local/bin` and the project's `.venv/bin`; nothing was run) with actions `Install acadus-exp` (runs `uv` in a background task; if `uv` is missing shows `uv was not found` with the command and an action `Copy command`), `Use the built-in runner` (the only code path that switches a project to the built-in runner, confirmed by `The built-in runner is selected for this project`), and `Open Acadus Settings`. Install results: `acadus-exp installed` (`Found at <path>.` or a hint to set the path) or `Installing acadus-exp failed` (last 8 output lines, the command, `uv did not finish in time.` on timeout).
- **Kotlin:** `ui/AcadusNotifications.kt`, `adapters/exp/AcadusExpInstaller.kt`, `adapters/exp/AcadusExpCli.kt`
- **Tests:** `adapters/exp/RunnerSettingsTest`, `adapters/exp/AcadusExpRunnerTest`
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** shown when the runner is acadus-exp and the executable cannot be found.
- **VS Code:** `showErrorMessage` with the three buttons; `acadus.installAcadusExp` (new command) and `acadus.useBuiltInRunner` (new command, writes the `acadus.runner` setting).
- **Acceptance:** With acadus-exp absent from PATH, a regenerate shows the error and no run record; `Use the built-in runner` changes the setting and nothing else.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-87-->none (no area item cites this action)<!--/items-->

### ACT-88 Resumed run ended: Propagate from Current Outputs
- **Kotlin id:** code-built: `AcadusNotifications.notifyResumedRunEnded`
- **Feature:** When a run the IDE picked up again (after a restart, or started in a terminal) ends: `Lost contact with run <id>` (warning), `Run <id> finished`, `Run <id> was cancelled`, `Run <id> is lost` (warning) or `Run <id> failed (exit N)` (error). A finished run with a known producer says `Its outputs are in the project. Propagate them to update the manuscript.` and offers `Propagate from Current Outputs`.
- **Kotlin:** `ui/AcadusNotifications.kt`, `adapters/exp/RunMonitorService.kt`
- **Tests:** `adapters/exp/RunMonitorServiceTest`
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** the action only on finished runs with a producer id.
- **VS Code:** `showInformationMessage` with the button calling `acadus.propagateFromOutputs`.
- **Acceptance:** Restart the window while a fake run is in flight; when it finishes the notification appears with the button.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-88-->none (no area item cites this action)<!--/items-->

### ACT-89 Initialization prompt
- **Kotlin id:** code-built: `startup/AcadusStartupActivity.kt` (`maybePromptInit`)
- **Feature:** At project open, if there is no `.acadus` directory, the project has both a `.py` and a `.tex` file within three levels, and the user has not chosen not to be asked, it shows `This looks like a research project. Set up Acadus?` with the body `Acadus tracks provenance between your Python scripts and your manuscript.` and actions `Initialize…` (ACT-01) and `Don't ask for this project` (stores `doNotAskAboutInit`).
- **Kotlin:** `startup/AcadusStartupActivity.kt`
- **Tests:** none
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** conditions above.
- **VS Code:** shown on activation of an explicit trigger only (the extension activates on `workspaceContains:.acadus/manifest.yaml`, so this prompt needs an additional light activation event such as `workspaceContains:**/*.tex`, a point for E1); the flag lives in workspace state.
- **Acceptance:** Open a folder with `a.py` and `paper.tex`: the prompt shows once; `Don't ask for this project` suppresses it on reopen.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-89-->none (no area item cites this action)<!--/items-->

### ACT-90 TeXiFy suggestion
- **Kotlin id:** code-built: `startup/AcadusStartupActivity.kt` (`maybeSuggestTexify`)
- **Feature:** When `.tex` files exist (within four levels) and TeXiFy IDEA is not installed, shows `Install TeXiFy IDEA for full LaTeX support` with `TeXiFy adds gutter markers, inspections, and value hints in .tex editors. The PDF preview works without it.` and actions `Install TeXiFy IDEA` (opens the marketplace page) and `Don't show again`.
- **Kotlin:** `startup/AcadusStartupActivity.kt`
- **Tests:** none
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** TeXiFy missing, not dismissed, `.tex` present.
- **VS Code:** Not supported (VS Code's own LaTeX support is enough, plan). Drop it. If the lead wants a hint, a one-time suggestion to install LaTeX Workshop is optional.
- **Acceptance:** No such notification appears.
- **Owner:** E1
- **Plan status:** Not supported
- **Behaviour items:** <!--items:ACT-90-->none (no area item cites this action)<!--/items-->

### ACT-91 Values file not generated: Generate Now
- **Kotlin id:** code-built: `startup/AcadusStartupActivity.kt` (`maybePromptMissingValuesFile`)
- **Feature:** At open, when the manuscript has `.tex` bindings, the graph has producers and the generated values file (default `acadus-values.tex`, from the project setting) does not exist, a warning `Acadus values file not generated yet` explains that `\acadusvalue{...}` references show as placeholders. Actions: `Generate Now` (runs ACT-04), `Don't ask for this project` (stores `missingValuesFileDismissed`).
- **Kotlin:** `startup/AcadusStartupActivity.kt`
- **Tests:** none
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** conditions above.
- **VS Code:** `showWarningMessage` with the two buttons on activation; flag in workspace state.
- **Acceptance:** In a project with bindings and no values file the warning shows; `Generate Now` creates the file.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-91-->none (no area item cites this action)<!--/items-->

### ACT-92 PDF out of date: Compile now, Always compile automatically
- **Kotlin id:** code-built: `LaTeXPdfSyncService.notifyOutOfDate`
- **Feature:** In the `NOTIFY` PDF sync mode (the default), when the compile inputs changed it shows once per input digest `Manuscript PDF is out of date with propagated values` / `Run LaTeX to get the updated numbers in the PDF.` with actions `Compile now` and `Always compile automatically` (sets the PDF sync mode to `AUTO` and compiles). Mode `AUTO` compiles without asking and `OFF` does nothing.
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt`, `settings/AcadusProjectSettings.kt` (`LatexPdfSync`)
- **Tests:** `LaTeXCompilationTest`
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** mode `NOTIFY` and the compile-inputs hash differs from the recorded one.
- **VS Code:** `showInformationMessage` with the two buttons; the second writes the setting for PDF sync mode.
- **Acceptance:** Change a propagated value in NOTIFY mode: the message appears once; `Always compile automatically` switches the setting and compiles.
- **Owner:** E3
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-92-->none (no area item cites this action)<!--/items-->

### ACT-93 Compile result: Open PDF, Show log
- **Kotlin id:** code-built: `LaTeXPdfSyncService.notifySuccess`, `notifySuccessWithWarnings`, `notifyFailure`
- **Feature:** Success: `LaTeX compiled successfully` with `Open PDF`. Errors but a PDF: warning `LaTeX compiled with errors (N errors), PDF updated` with the first error and `Open PDF`. Failure: error `LaTeX compilation failed` with the one-line cause and `Show log` (opens the root document's `.log`). Each result replaces the previous result notification.
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt`, `engine/latex/LaTeXLogParser.kt`
- **Tests:** `LaTeXCompilationTest`, `engine/latex/CompileFailureSummaryTest`, `engine/latex/BibliographyCompileTest`
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** `Open PDF` only when the PDF path is known.
- **VS Code:** messages with `Open PDF` (opens the custom editor) and `Show log`.
- **Acceptance:** A broken `.tex` shows the failure with `Show log` opening the `.log`; a fix shows success and `Open PDF` opens it.
- **Owner:** E3
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-93-->none (no area item cites this action)<!--/items-->

### ACT-94 Knowledge base notifications and install prompt
- **Kotlin id:** code-built: `notify` and `checkTool` in `actions/kb/KnowledgeBaseActions.kt`
- **Feature:** Notifications titled `Literature Knowledge Base` carry the action `Open Knowledge Base` after create, link, sync and add. When acadus-kb is missing or too old, a dialog explains why; if it is missing the button `Copy Install Command` puts the install command on the clipboard (`Close` dismisses). Background failures are shown as error notifications; cancelling is silent.
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`, `adapters/kb/AcadusKbCli.kt`
- **Tests:** `adapters/kb/AcadusKbCliTest`
- **Strings:** literal `Open Knowledge Base`, `Copy Install Command`, `Close`, `Checking acadus-kb`
- **Menus:** notification and dialog.
- **Shortcuts:** none
- **Enabled when:** n/a
- **VS Code:** messages with the same buttons; `Copy Install Command` uses `vscode.env.clipboard`.
- **Acceptance:** With acadus-kb absent, Open Knowledge Base shows the dialog and the button copies the install command.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-94-->none (no area item cites this action)<!--/items-->

### ACT-95 Result recorded: Discuss this result
- **Kotlin id:** code-built: `DiscussResultFlow` in `ui/DiscussResultFlow.kt`
- **Feature:** After a result is recorded, a notification `Result recorded` (not shown with the action when the record failed) offers `Discuss this result`. The action starts a session in the knowledge base, opens it in the Knowledge Base tab, and asks before spending anything: dialog `Send the result as a turn` (buttons `Send`, `Not now`, warning icon) with the estimated cost. `Not now` leaves the session without the result (`Started session <id> without the result in it. Nothing was sent.`); `Send` sends the seed as the first turn (`Sent the result as the first turn of <id>.`).
- **Kotlin:** `ui/DiscussResultFlow.kt`, `trajectory/DiscussResult.kt`
- **Tests:** `trajectory/DiscussResultTest`
- **Strings:** literal `Discuss this result`, `Result recorded`, `Send the result as a turn`, `Discuss a result`
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** the KB supports sessions (`service.problem()` null).
- **VS Code:** message with the button; the confirmation is a modal message with `Send` (plan).
- **Acceptance:** Port `DiscussResultTest`: no turn is sent without the confirmation; the confirmation text carries the cost.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-95-->none (no area item cites this action)<!--/items-->

### ACT-96 Implementation outcome and merged-branch offers
- **Kotlin id:** code-built: `ImplementationFlows.showOutcome`, `offerMerged`; `ImplementationStartup`
- **Feature:** Titled `Acadus implementation`. After a run: `Implementation <id> was cancelled and marked abandoned. The worktree is at <path>.`, `Implementation <id> is done: all checks passed on branch <b>.`, or `Implementation <id> failed: <check status (message)>; ...`, with warnings appended, and the action `Review the diff` unless abandoned. Then drafted feedback proposals open the feedback dialog (ACT-97). A git-change listener offers, once per plan per session, `The branch of plan <id> is merged.` with `Mark plan implemented`.
- **Kotlin:** `ui/implementation/ImplementationFlows.kt`, `ui/implementation/ImplementationStartup.kt`, `implementation/Feedback.kt`
- **Tests:** `implementation/ImplementationFlowTest`, `implementation/FeedbackTest`
- **Strings:** literal texts above
- **Menus:** notification.
- **Shortcuts:** none
- **Enabled when:** n/a
- **VS Code:** messages with those buttons; the merged-branch watcher uses the Git extension's repository change event or a watch on `.git/HEAD` and refs.
- **Acceptance:** Merge an implementation branch: the offer appears once; `Mark plan implemented` updates the plan.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-96-->none (no area item cites this action)<!--/items-->

### ACT-97 Feedback dialog: File selected
- **Kotlin id:** code-built: `ui/implementation/FeedbackDialog.kt`, `ImplementationFlows.feedback`
- **Feature:** `Feed what was learned back to the idea`: each drafted proposal has a checkbox (`Edit of <idea> (statement)` or `Suggest a <type>`), editable title, statement and `Why`. The button `File selected` files the checked, non-empty ones in the knowledge base as proposals (`Filed N proposal(s) in the knowledge base for a person to accept or drop.`); nothing is sent before.
- **Kotlin:** `ui/implementation/FeedbackDialog.kt`, `ui/implementation/ImplementationFlows.kt`, `implementation/Feedback.kt`
- **Tests:** `implementation/FeedbackTest`
- **Strings:** literal texts above
- **Menus:** dialog shown after a successful implementation.
- **Shortcuts:** none
- **Enabled when:** shown only if the summary yielded drafts.
- **VS Code:** a form webview (E5 owns the form, E6 the flow).
- **Acceptance:** Unchecking a draft keeps it out of the filed set; editing the statement changes what is filed.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-97-->none (no area item cites this action)<!--/items-->

### ACT-98 Plan file banner
- **Kotlin id:** `editorNotificationProvider` `PlanEditorNotification`
- **Feature:** A banner on `.acadus/plans/<id>.md` (only directly in that folder, only if the plan loads). Draft: `Draft plan for <idea>. Edit it, then approve it.` with `Approve plan` and `Idea trajectory`. Approved: `Approved plan for <idea>.` with `Implement plan`, `Review the diff`, `Mark plan implemented`, `Idea trajectory`. Other states: `Plan for <idea> (<status>).` with `Idea trajectory`.
- **Kotlin:** `ui/implementation/PlanEditorNotification.kt`, `implementation/PlanService.kt`
- **Tests:** `implementation/PlanTest`
- **Strings:** literal texts above
- **Menus:** editor banner.
- **Shortcuts:** none
- **Enabled when:** per the rules above.
- **VS Code:** CodeLens on line 1 of the file, one lens per banner action, with the banner sentence as the first (inert) lens (VS Code has no banner API; plan).
- **Acceptance:** A draft plan shows two lenses; after approval four; each runs the command of ACT-21 to ACT-24 or ACT-18.
- **Owner:** E6
- **Plan status:** Changed
- **Behaviour items:** <!--items:ACT-98-->none (no area item cites this action)<!--/items-->

### ACT-99 Implementation record banner
- **Kotlin id:** `editorNotificationProvider` `ImplementationRecordNotification`
- **Feature:** On `.acadus/implementations/<id>.json` shows `Implementation of plan <plan> for <idea>@<version> (<state>).` with `Idea trajectory`.
- **Kotlin:** `ui/implementation/ImplementationRecordNotification.kt`, `implementation/ImplementationRecord.kt`
- **Tests:** `implementation/ImplementationFlowTest`
- **Strings:** literal text above
- **Menus:** editor banner.
- **Shortcuts:** none
- **Enabled when:** the file parses as a record.
- **VS Code:** CodeLens on line 1 with the sentence and `Idea trajectory`.
- **Acceptance:** Opening a record shows the lens and it opens the idea's trajectory.
- **Owner:** E6
- **Plan status:** Changed
- **Behaviour items:** <!--items:ACT-99-->none (no area item cites this action)<!--/items-->

---

## K. Review and form dialogs with their buttons

### ACT-100 Rewrite approval: Approve and Reject
- **Kotlin id:** code-built: `ui/RewriteApprovalDialog.kt`, `ui/RewriteApprovalFlow.kt`
- **Feature:** For each proposed rewrite (identical original and proposed are skipped) a dialog titled `Proposed Prose Rewrite` shows a two-sided diff `Original` and `Proposed` with buttons `Approve` and `Reject`. Approve writes the passage at the stored offsets after checking that the text there is unchanged; otherwise it falls back to an exact text search. Skip reasons: `project directory not found`, `<path> not found`, `<path> is not a text file`, `document changed since rewrite was proposed`, `sentence changed since rewrite was proposed`, `sentence not found in document`, reported as `Rewrite skipped: <reason>`. The first approval marks the onboarding step. A summary notification follows the review.
- **Kotlin:** `ui/RewriteApprovalDialog.kt`, `ui/RewriteApprovalFlow.kt`
- **Tests:** `PropagationRewriteTest`, `adapters/ai/RewriteReplyValidatorTest`, `LaTeXRewriteProtectorTest`
- **Strings:** `rewrite.title`, `rewrite.approve`, `rewrite.reject`
- **Menus:** dialog.
- **Shortcuts:** none
- **Enabled when:** n/a
- **VS Code:** review editor (E5), with buttons `Approve` and `Reject` and keyboard access; the MCP `acadus_apply_rewrite` tool uses the same apply function (`tryApplyRewrite`).
- **Acceptance:** Approving a rewrite replaces exactly the proposed passage; editing the sentence before approving shows `sentence changed since rewrite was proposed` and writes nothing.
- **Owner:** E5
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-100-->none (no area item cites this action)<!--/items-->

### ACT-101 Partial-accept review: Apply Selected Changes and Discard
- **Kotlin id:** code-built: `ui/PartialAcceptDiffPanel.kt`, `ui/PartialAcceptDiffDialog.kt`, `ui/TemplateMigrationReviewDialog.kt`
- **Feature:** Review of incoming changes file by file. Files list as `[+] path` (new), `[-] path` (removed), `[~] path` (modified). A modified file shows the current text (editable) against the incoming text (read-only) so hunks are pulled in with the diff viewer's transfer arrows; adds and deletes have a checkbox `Add this file` or `Delete this file`, off by default. A file never touched keeps its current content. Buttons `Apply Selected Changes` and `Discard`. Used by template migration (ACT-02), Overleaf conflicts (ACT-26, ACT-27) and `.bib` conflicts (ACT-75).
- **Kotlin:** `ui/PartialAcceptDiffPanel.kt`, `ui/PartialAcceptDiffDialog.kt`, `ui/TemplateMigrationReviewDialog.kt`, `ui/DiffCandidate.kt`
- **Tests:** `TemplateMigrationServiceTest`, `adapters/BibSyncServiceTest`
- **Strings:** literal `Apply Selected Changes`, `Discard`, `Add this file`, `Delete this file`, `Current (editable)`, `Incoming (reference)`, and the instruction `For modified files, use the diff viewer's own transfer arrows to pull in exactly the hunks you want on the left (current) side ...`
- **Menus:** dialog.
- **Shortcuts:** none
- **Enabled when:** n/a
- **VS Code:** the custom review webview with per-hunk accept (the stable diff editor has no hunk-level accept, plan); same results map semantics (unchanged value = skip, non-null = write, null = delete).
- **Acceptance:** Accept one hunk of two in a modified file: only that hunk lands. An untouched candidate changes nothing.
- **Owner:** E5
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-101-->none (no area item cites this action)<!--/items-->

### ACT-102 First-run setup wizard
- **Kotlin id:** code-built: `ui/AcadusSetupWizardDialog.kt`, `startup/AcadusStartupActivity.kt` (`maybeShowSetupWizard`)
- **Feature:** Shown once per IDE installation (application flag `setupWizardShown`; not shown in tests or headless runs) when a project opens. Page 1 `Welcome to Acadus` lists six features. Page 2 sets global defaults: AI rewrite backend (with API key, endpoint, model, Claude CLI path and model, `Validate`), LaTeX engine (`Validate`, `Download / Install`), optional Overleaf git token. Buttons `Skip Setup`, `Back`, `Next`, `Finish`. These defaults seed every new project.
- **Kotlin:** `ui/AcadusSetupWizardDialog.kt`, `settings/AcadusSettings.kt`, `settings/AcadusProjectSettings.kt` (`ensureSeeded`)
- **Tests:** none
- **Strings:** literal texts above
- **Menus:** dialog at first project open.
- **Shortcuts:** none
- **Enabled when:** once per install.
- **VS Code:** replaced by the Get Started walkthrough (ACT-48) with settings steps; the plan lists it as Changed.
- **Acceptance:** The walkthrough offers the same defaults as settings steps and runs only when the user opens it.
- **Owner:** E4
- **Plan status:** Changed
- **Behaviour items:** <!--items:ACT-102-->none (no area item cites this action)<!--/items-->

### ACT-103 Skill registry panel actions
- **Kotlin id:** code-built: `ui/SkillRegistryPanel.kt`
- **Feature:** Search field (filters by name and summary), skill list (`name  ✓ installed` in bold when installed), detail pane (summary, attribution `Adapted with attribution from <source>, licensed under <licence>.` or `Authored by the Acadus team.`, install status), buttons `Add to Project` or `Remove from Project`, and `View Source` (opens the source URL; disabled when the skill has none).
- **Kotlin:** `ui/SkillRegistryPanel.kt`, `engine/SkillRegistryService.kt`
- **Tests:** `SkillRegistryServiceTest`
- **Strings:** literal texts above
- **Menus:** dialog and the Skill Registry settings page.
- **Shortcuts:** none
- **Enabled when:** buttons disabled with nothing selected.
- **VS Code:** webview (E5) with the same buttons.
- **Acceptance:** Install, then reload: the row shows installed; remove: the folder under `.claude/skills/` is gone.
- **Owner:** E5
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-103-->none (no area item cites this action)<!--/items-->

### ACT-104 Target picker: Check target
- **Kotlin id:** code-built: `TargetPickerDialog` in `ui/TargetPicker.kt`
- **Feature:** Dialog `Run <producer> on a target` with a drop-down of valid targets (`name (default)  summary`), invalid ones listed as `Not offered, invalid: ...`, a `Check target` button (status `Checking <t>...`, result lines `[status] check: message`, `All checks passed.` or `N check(s) failed.`) and the OK button `Run`. The choice is remembered per producer in the workspace settings.
- **Kotlin:** `ui/TargetPicker.kt`, `adapters/exp/TargetCatalog.kt`, `settings/AcadusWorkspaceSettings.kt`
- **Tests:** `adapters/exp/TargetCatalogTest`
- **Strings:** literal texts above
- **Menus:** dialog (asked only when acadus-exp is the runner and more than one valid target exists).
- **Shortcuts:** none
- **Enabled when:** per the ask rule.
- **VS Code:** quick pick with a description line; the last choice per producer goes to workspace state.
- **Acceptance:** With three targets and a remembered choice, the pick preselects it; the implicit local target means no `--target` is passed.
- **Owner:** E5
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-104-->none (no area item cites this action)<!--/items-->

### ACT-105 New Project wizard entry
- **Kotlin id:** `directoryProjectGenerator` `AcadusProjectGenerator` (name `Acadus Research Project`)
- **Feature:** An entry in the New Project wizard with options: paper template, create example producer, initialize git, add acadus-exp to requirements, connect Overleaf. It scaffolds with manuscript root `paper`, stores template and root in the project settings, optionally asks for the Overleaf URL and token, rebuilds the graph and opens the manuscript with a compile.
- **Kotlin:** `newproject/AcadusProjectGenerator.kt`, `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest`
- **Strings:** literal `Acadus Research Project`, `Create example producer script`, `Initialize git`, `Add acadus-exp to requirements.txt`, `Connect to Overleaf`
- **Menus:** File > New Project.
- **Shortcuts:** none
- **Enabled when:** n/a
- **VS Code:** Not supported as a wizard; `Initialize Research Project…` (ACT-01) runs in the open folder (plan). A `Welcome` view button offers it in an empty window.
- **Acceptance:** In an empty window, the Initialize command produces the same files this generator produces.
- **Owner:** E5
- **Plan status:** Changed
- **Behaviour items:** <!--items:ACT-105-->none (no area item cites this action)<!--/items-->

---

## L. Settings page buttons

The Kotlin settings page has buttons that run actions. VS Code settings are JSON values, so each becomes a command (palette) with its result shown in a message. The lead may also show them as `markdownDescription` command links on the setting.

### ACT-106 Overleaf: Sync now
- **Kotlin id:** code-built: `settings/AcadusConfigurable.kt` (`syncNow`)
- **Feature:** Pulls from Overleaf immediately and reviews conflicts (`Pulls from Overleaf immediately; review any conflicts found.`). With no URL it warns `Enter an Overleaf git URL first.` (title `Acadus: Overleaf sync`).
- **Kotlin:** `settings/AcadusConfigurable.kt`, `adapters/OverleafSyncAdapter.kt`, `ui/OverleafConflictFlow.kt`
- **Tests:** `adapters/OverleafSyncAdapterTest`
- **Strings:** literal texts above
- **Menus:** Settings > Tools > Acadus > Overleaf Sync.
- **Shortcuts:** none
- **Enabled when:** always.
- **VS Code:** same command as ACT-26 (`acadus.pullFromOverleaf`); no extra command.
- **Acceptance:** Equivalent to ACT-26 with the stored URL.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-106-->none (no area item cites this action)<!--/items-->

### ACT-107 Zotero: Test connection
- **Kotlin id:** code-built: `settings/AcadusConfigurable.kt` (`testZoteroConnection`)
- **Feature:** Calls the local Zotero API and shows `Acadus: Zotero connection` with the result detail (information if connected, else a warning).
- **Kotlin:** `settings/AcadusConfigurable.kt`, `adapters/ZoteroAdapter.kt`
- **Tests:** `adapters/ZoteroAdapterTest`
- **Strings:** literal `Test connection`, `Acadus: Zotero connection`
- **Menus:** Settings > Zotero Library group.
- **Shortcuts:** none
- **Enabled when:** a project is open.
- **VS Code:** `acadus.zotero.testConnection`, title `Test Zotero Connection`; palette `when: acadus.hasAcadusDir`.
- **Acceptance:** With Zotero stopped the warning reads the adapter's detail text; with a fake API it reports connected.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-107-->none (no area item cites this action)<!--/items-->

### ACT-108 Knowledge base server: Test connection, Sign out, Refresh List, Update Subscriptions
- **Kotlin id:** code-built: `settings/AcadusConfigurable.kt` (`testKbServer`, `signOutOfKbServer`, `refreshKbList`, `updateKbSubscriptions`)
- **Feature:** `Test connection` asks the server who the token is (`Signed in as <email>; N knowledge base(s) readable.`), using the typed token or else the stored one. `Sign out` (after a confirmation) removes the stored token from the keychain and the cached session; subscriptions stay in `acadus-kb.toml`. `Refresh List` reloads the readable knowledge bases. `Update Subscriptions` subscribes the checked ones and unsubscribes the unchecked ones that were subscribed (needs saved settings, a server address and a local-folder connection with acadus-kb 2.0.0 or later); result `Subscribed to N knowledge base(s), unsubscribed from M.`
- **Kotlin:** `settings/AcadusConfigurable.kt`, `settings/KbServerCredentials.kt`, `adapters/kb/KbServerClient.kt`, `adapters/kb/KbServers.kt`, `engine/kb/KbServerSession.kt`, `engine/kb/KbUpstreams.kt`
- **Tests:** `adapters/kb/KbServerClientTest`, `adapters/kb/KbServersTest`, `engine/kb/KbUpstreamsTest`
- **Strings:** literal texts above
- **Menus:** Settings > Literature Knowledge Base group.
- **Shortcuts:** none
- **Enabled when:** a project is open for the subscription rows.
- **VS Code:** commands `acadus.knowledgeBase.signIn` (asks for the token into SecretStorage and tests it), `acadus.knowledgeBase.signOut`, `acadus.knowledgeBase.manageSubscriptions` (multi-select quick pick of readable knowledge bases with the subscribed ones preselected). The plan lists server sign-in and subscriptions under the knowledge base commands.
- **Acceptance:** With the fake server, sign-in reports the email and count; sign-out clears SecretStorage; the subscription pick adds and removes the right entries.
- **Owner:** E6
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-108-->none (no area item cites this action)<!--/items-->

### ACT-109 Agents: Check engine
- **Kotlin id:** code-built: `settings/AgentRolesSettingsGroup.kt`
- **Feature:** One `Check` button per installed engine (claude-cli, codex-cli, openai-compatible) runs the engine's own test (program version, login state, or a request to the endpoint, using the typed path or key) and shows the detail text next to the button, red when unavailable. It never changes a setting.
- **Kotlin:** `settings/AgentRolesSettingsGroup.kt`, `agents/AgentEngine.kt`, `agents/claudecli/ClaudeCliEngine.kt`, `agents/codexcli/CodexCliEngine.kt`, `agents/openai/OpenAiCompatibleEngine.kt`
- **Tests:** `agents/AgentSettingsPanelTest`, `agents/ClaudeCliEngineTest`, `agents/CodexCliEngineTest`, `agents/OpenAiCompatibleEngineTest`
- **Strings:** `agent.settings.check`, `agent.settings.checking`, `agent.settings.enginesComment`
- **Menus:** Settings > Agents group.
- **Shortcuts:** none
- **Enabled when:** per engine row.
- **VS Code:** `acadus.agents.checkEngine` (engine id, quick pick when absent).
- **Acceptance:** With a fake `claude` executable, the check shows its version text; with none on PATH it shows the unavailable reason.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-109-->none (no area item cites this action)<!--/items-->

### ACT-110 AI rewrite: Test connection and Validate Claude CLI
- **Kotlin id:** code-built: `settings/AiRewriteSettingsGroup.kt`, `settings/AcadusConfigurable.kt` (`testConnection`)
- **Feature:** For the HTTP backend, `Test connection` posts a one-token chat completion to `<base>/chat/completions` and reports `OK: HTTP <code>` or `Error: ...` (with an empty field it warns `Please fill in the base URL, model, and API key first.`). For the Claude Code backend `Validate` checks the executable (`Acadus: Claude CLI check`).
- **Kotlin:** `settings/AiRewriteSettingsGroup.kt`, `settings/AcadusConfigurable.kt`, `agents/openai/OpenAiCompatibleEngine.kt`
- **Tests:** `agents/OpenAiCompatibleEngineTest`, `agents/ClaudeCliEngineTest`
- **Strings:** literal `Test connection`, `Validate`, `Acadus: test connection`
- **Menus:** Settings > AI Rewrite group.
- **Shortcuts:** none
- **Enabled when:** shown for the matching backend.
- **VS Code:** `acadus.rewrite.testConnection` and the engine check of ACT-109 for Claude.
- **Acceptance:** A fake endpoint returning 200 reports `OK: HTTP 200`; a 401 reports `Error: HTTP 401`.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-110-->none (no area item cites this action)<!--/items-->

### ACT-111 LaTeX engine: Validate and Download / Install
- **Kotlin id:** code-built: `settings/LaTeXEngineRow.kt`, `settings/AcadusConfigurable.kt` (`validateLatexEngine`)
- **Feature:** `Validate` looks for the selected LaTeX engine on PATH and shows `Found: <detail>` or `Not found on PATH. <detail>` (title `Acadus: LaTeX toolchain check`). `Download / Install` opens the TeX distribution download page in the browser.
- **Kotlin:** `settings/LaTeXEngineRow.kt`, `engine/latex/LaTeXToolchainCheck.kt`
- **Tests:** none for the toolchain check
- **Strings:** literal texts above
- **Menus:** Settings > LaTeX group.
- **Shortcuts:** none
- **Enabled when:** always.
- **VS Code:** `acadus.latex.validateToolchain` and `acadus.latex.installToolchain` (opens the page).
- **Acceptance:** With `latexmk` on PATH the result says found; with an empty PATH it reports not found.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-111-->none (no area item cites this action)<!--/items-->

### ACT-112 Runner: Detect and Install acadus-exp
- **Kotlin id:** code-built: `settings/RunnerSettingsGroup.kt`
- **Feature:** `Detect` re-resolves the acadus-exp executable (the typed path, then PATH, `~/.local/bin`, the project's `.venv/bin`) and shows what it found; `Install acadus-exp` runs the installer of ACT-87.
- **Kotlin:** `settings/RunnerSettingsGroup.kt`, `adapters/exp/AcadusExpCli.kt`, `adapters/exp/AcadusExpInstaller.kt`
- **Tests:** `adapters/exp/RunnerSettingsTest`
- **Strings:** literal `Detect`, `Install acadus-exp`
- **Menus:** Settings > Runner group.
- **Shortcuts:** none
- **Enabled when:** always.
- **VS Code:** `acadus.detectAcadusExp` (new) and `acadus.installAcadusExp` (shared with ACT-87).
- **Acceptance:** With acadus-exp in `.venv/bin` the detect result names that path.
- **Owner:** E1
- **Plan status:** Same
- **Behaviour items:** <!--items:ACT-112-->none (no area item cites this action)<!--/items-->

### ACT-113 One-time hint tooltips (GotIt)
- **Kotlin id:** code-built: `acadus.gotit.stale` in the Issues tab and `acadus.gotit.failedrun` in the Runs tab
- **Feature:** The first time a stale row appears while the Issues list is showing: `Double-click an artifact to open it in the manuscript, right-click for Explain Freshness, or regenerate everything stale with the play button in the header.` The first time a failed run appears while the Runs table is showing: `Double-click a failed run to open its error output.` Each shows once per user (platform GotIt state).
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`
- **Tests:** none
- **Strings:** literal texts above
- **Menus:** tooltip.
- **Shortcuts:** none
- **Enabled when:** first occurrence only.
- **VS Code:** Not needed as tooltips; the Get Started walkthrough carries the hints. Optional: a one-time message stored in global state.
- **Acceptance:** No behaviour required; if kept, each hint shows once.
- **Owner:** E4
- **Plan status:** Not in plan
- **Behaviour items:** <!--items:ACT-113-->none (no area item cites this action)<!--/items-->

---

## M. Other registrations that are not actions

These come from `plugin.xml` and its optional module files. They have no command id; the owning area file covers them and the listed ACT blocks cover the UI entry where there is one.

| Registration | Kotlin | Covered by | Notes |
|---|---|---|---|
| Notification group `Acadus` (balloon, logged) | `plugin.xml` | cross-cutting.md, ACT-84 to ACT-99 | VS Code notifications via `window.show*Message` |
| Tool window `Acadus` | `ui/AcadusToolWindowFactory.kt` | ACT-45 | |
| Project services (graph, propagation, staleness, execution, VCS provenance, run monitor, experiments, agents, plans, implementation, feedback, rewrite, grounding, ARS, Overleaf, Zotero, bib sync, LaTeX services, manifest writer, skill registry) | `plugin.xml` | the area files | per-folder `AcadusWorkspace` container in VS Code |
| Settings services and configurables (`AcadusSettings` app level in `acadus.xml`, `AcadusProjectSettings`, `AcadusRunnerSettings`, `AcadusWorkspaceSettings`, `AcadusRunnerDefaults`, `AcadusConfig`) and the pages `Acadus` and `Skill Registry` | `settings/` | settings.md, on-disk.md, ACT-106 to ACT-112 | |
| File editors: LaTeX split with preview, standalone PDF viewer, knowledge base tab | `ui/latex/`, `ui/kb/` | ACT-81, ACT-11, ACT-80 | |
| Web help provider | `settings/AcadusWebHelpProvider.kt` | ACT-46 | |
| `postStartupActivity` `AcadusStartupActivity` and `ImplementationStartup` | `startup/`, `ui/implementation/` | cross-cutting.md, ACT-89, ACT-91, ACT-96, ACT-102 | Activation on `workspaceContains:.acadus/manifest.yaml` in VS Code |
| Editor notification providers (plan banner, record banner) | `ui/implementation/` | ACT-98, ACT-99 | CodeLens |
| Directory project generator | `newproject/` | ACT-105 | |
| Documentation provider for `\acadusvalue` (plain text fallback and Latex) | `ui/LaTeXValueDocumentationProvider.kt` | manuscript.md | Hover provider |
| JSON schema provider for `manifest.yaml` and YAML completion contributor | `settings/AcadusManifestSchemaProviderFactory.kt`, `completion/ManifestCompletionContributor.kt` | provenance.md | Decision D9 |
| Application listeners: focus refresh, auto-regenerate on save | `startup/AcadusActivationListener.kt`, `startup/AutoRegenOnSaveListener.kt` | cross-cutting.md, running.md | Window focus and save events |
| TeXiFy-only: gutter line markers, annotator, documentation provider, inlay hints, two local inspections, the Regenerate intention | `acadus-texify.xml` | manuscript.md, ACT-43, ACT-44 | No TeXiFy dependency in VS Code |
| MCP toolsets (15) on the IDE's MCP server | `acadus-mcp.xml` | agents.md, `mcp-tools.json` | Hosted by the extension (decision D4) |
| `agentEngine` extension point with three engines | `plugin.xml` | agents.md | |
| IDE Features Trainer course | `acadus-ift.xml` | Not shipped | The course registration is commented out; the plan replaces it with a walkthrough (ACT-48) |

---

## Keybindings and conflicts

The Kotlin plugin registers shortcuts for four actions only. The keymaps `Mac OS X` and `Mac OS X 10.5+` carry the Cmd variants; `$default` (Windows, Linux) carries the Ctrl variants. The Kotlin source comments explain why each key was chosen in IntelliJ terms (collisions with GotoDeclaration, GotoSuperMethod, ImplementMethods, CheckinProject and similar); none of that reasoning applies to VS Code, whose defaults differ.

The VS Code defaults below are from memory of the stable keybinding set (Copilot Chat present or absent changes some), not read from a running 1.146, so each row has a confidence. The lead can confirm all of them in one step by running `Preferences: Open Default Keyboard Shortcuts (JSON)` in VS Code 1.146 and searching each key.

| Kotlin action | Kotlin keys (Mac / Win, Linux) | VS Code default on macOS | VS Code default on Windows, Linux | Confidence |
|---|---|---|---|---|
| Toggle Bold (ACT-32) | Cmd+Shift+B / Ctrl+Shift+B | `workbench.action.tasks.build` (Run Build Task) | same, Ctrl+Shift+B | High |
| Toggle Italic (ACT-33) | Cmd+I / Ctrl+I | `inlineChat.start` (Inline Chat, when `editorFocus` and a chat provider such as Copilot is installed); older builds bind Cmd+I to nothing in the editor | `editor.action.triggerSuggest` (secondary binding) and `inlineChat.start` | Medium |
| Toggle Underline (ACT-34) | Cmd+U / Ctrl+U | `cursorUndo` (Cursor Undo) | `cursorUndo` | High |
| Toggle Link (ACT-35) | Cmd+Alt+Shift+R / Ctrl+Alt+Shift+R | no default found | no default found; on keyboard layouts where Ctrl+Alt is AltGr the combination can produce a character, so it may not reach the command | Medium to low |

Other bindings that matter next to these. LaTeX Workshop, which users of this extension probably have, binds Ctrl/Cmd+Alt+B (build), Ctrl/Cmd+Alt+V (view PDF), Ctrl/Cmd+Alt+J (SyncTeX forward) and chords starting with Ctrl/Cmd+L for formatting (Ctrl/Cmd+L Ctrl/Cmd+B bold, +I italic, +U underline). Those chords do not collide with the single-stroke keys above and neither extension overrides the other, but both would then offer bold with different keys. Because a keybinding contributed by an extension outranks a built-in default and is itself outranked by a user binding, a scoped Acadus binding replaces the default only where its `when` clause holds.

Proposal (decision D10, for the lead):

1. Scope all four bindings with a `when` clause so no default changes outside LaTeX files. Exact parity with the Kotlin condition (file extension `tex`) is `editorTextFocus && !editorReadonly && resourceExtname == .tex`. The broader `editorLangId == latex` also matches `.ltx` and `.ctx`. The lead picks one; ACT-32 to ACT-35 and the context menu entries use `editorLangId == latex` in their `when` text, and the keybinding uses the same choice.
2. Italic (Cmd/Ctrl+I) and Underline (Cmd/Ctrl+U) keep their Kotlin keys under that scope. In `.tex` files this hides Inline Chat and Cursor Undo behind the toggles; elsewhere both defaults stay. Cursor Undo is also on the Command Palette and the Edit menu, and Inline Chat on Cmd/Ctrl+Alt+I and the context menu.
3. Bold moves off Cmd/Ctrl+Shift+B, the one binding the plan says must change. Recommended replacement: Cmd+Alt+Shift+B on macOS and Ctrl+Alt+Shift+B on Windows and Linux, which pairs with the link binding (Cmd+Alt+Shift+R) and matches no known default or LaTeX Workshop key. The AltGr caveat for Ctrl+Alt applies to it as to the link key. If the lead prefers to keep Cmd+Shift+B, the cost is that a task-based build started from a `.tex` editor by that key no longer works there (the palette command still does).
4. Link keeps Cmd/Ctrl+Alt+Shift+R. If the AltGr caveat matters for the target users, the same fallback as Bold applies (a chord such as Cmd/Ctrl+K followed by a letter, after checking it against the default keybindings).

Other mappings that are not Acadus shortcuts but change meaning between the IDEs:

| Kotlin habit | In VS Code |
|---|---|
| F1 opens the documentation page of the current tool window tab | F1 is the Command Palette (`workbench.action.showCommands`); keep it, and use the help icon in each view title (ACT-46) |
| Alt+Enter opens intentions (Declare as artifact, Regenerate and Propagate, Update to the latest result) | Quick Fix is Cmd+. (macOS) and Ctrl+. (Windows, Linux) |
| Double-click opens items in the tool window tabs | VS Code tree views open on single click by default (ACT-49, ACT-54, ACT-55) |

No default keybinding is proposed for any other command. Candidates that clash with defaults or LaTeX Workshop (Cmd/Ctrl+Alt+B, V, J, C, T and the Ctrl/Cmd+L chords) are avoided, and users can bind commands themselves.

---

## VS Code commands without a Kotlin action

Commands the port needs because the Kotlin plugin offers the behaviour only as a button, link, menu item or notification action. Each is declared in `package.json` `contributes.commands`. Commands that take an argument are hidden from the Command Palette with `commandPalette` `when: false` unless a palette form is useful.

| Command id | Title | From | Palette |
|---|---|---|---|
| `acadus.explainFreshness` | Explain Freshness… | ACT-50 | yes, asks for a producer |
| `acadus.regenerateOnTarget` | Regenerate on Target… | ACT-51 | yes when `acadus.runnerIsExp` |
| `acadus.checkTarget` | Check Target… | ACT-52 | yes when `acadus.runnerIsExp` |
| `acadus.goToManuscript` | Go to Manuscript | ACT-54 | hidden |
| `acadus.openRunLogs` | Open Run Logs | ACT-55, ACT-84 | hidden |
| `acadus.cancelRun`, `acadus.refreshRun` | Cancel Run, Refresh Run Status | ACT-56, ACT-57 | hidden |
| `acadus.exportRun` | Export Run for acadus-kb | ACT-58 | yes, asks for a run |
| `acadus.experiments.refresh`, `.run`, `.cancel`, `.aggregate`, `.openFile`, `.openLogs`, `.promote`, `.recordResult` | the toolbar titles of ACT-59 to ACT-66 | ACT-59 to ACT-66 | yes, ask for an experiment |
| `acadus.zotero.refresh`, `.addToBibliography`, `.addAllInCollection`, `.openInZotero`, `.openDoi`, `.removeFromBibliography`, `.resolveConflicts`, `.testConnection` | ACT-70 to ACT-75, ACT-107 | ACT-70 to ACT-75, ACT-107 | the view ones hidden, `testConnection` yes |
| `acadus.declareArtifact` | Declare as Artifact | ACT-42 | yes in Python editors |
| `acadus.updateToLatestResult` | Update to the Latest Result | ACT-44 | hidden |
| `acadus.compile` | Compile LaTeX | ACT-82, ACT-92 | yes (the Kotlin plugin has no palette compile) |
| `acadus.openPdfPreview`, `acadus.syncTexForward` | Open PDF Preview, SyncTeX Forward Search | ACT-81, ACT-83 | yes in LaTeX editors |
| `acadus.openDocsForView` | Open Documentation for This View | ACT-46 | hidden |
| `acadus.trajectory.openTarget`, `acadus.trajectory.reload` | Trajectory: open target, reload | ACT-77, ACT-78 | hidden |
| `acadus.knowledgeBase.reload`, `.openInBrowser`, `.signIn`, `.signOut`, `.manageSubscriptions` | ACT-80, ACT-108 | ACT-80, ACT-108 | yes |
| `acadus.installAcadusExp`, `acadus.useBuiltInRunner`, `acadus.detectAcadusExp` | ACT-87, ACT-112 | ACT-87, ACT-112 | yes |
| `acadus.agents.checkEngine`, `acadus.rewrite.testConnection` | ACT-109, ACT-110 | ACT-109, ACT-110 | yes |
| `acadus.latex.validateToolchain`, `acadus.latex.installToolchain` | ACT-111 | ACT-111 | yes |

---

## Unclear behaviour

- **Overview link `Use current outputs` (ACT-47, ACT-06):** the link runs `Acadus.PropagateFromOutputs` with the tool window's data context, but the action reads the caret line of an editor from that context and returns silently when it finds none. It may therefore do nothing from the Overview. The code does not show whether the tool window context includes the last focused editor. Port as is and add a `PORT_NOTES.md` entry, or give the link a producer chooser.
- **Initialize notification (ACT-01):** `InitializeAcadusProjectAction` ends with `notifyRunSuccess(project, 0, created, 0)`, which reads `Regenerated 0 producers, N artifacts updated`. That text describes a regeneration, not a scaffold. Looks wrong; record in `PORT_NOTES.md`.
- **Regenerate intention without a target picker (ACT-43):** `RegenerateIntention` calls `regenerateProducer(producer.id, indicator)` with no target, while `RegenerateElementAction` asks `TargetPicker` first. Unclear whether the omission is intended.
- **Menu order (ACT-36):** in `plugin.xml` the `Overleaf` separator precedes Idea Trajectory and the Implementation submenu, which come before the three Overleaf actions, so those two entries sit under the wrong heading. The VS Code menu can group them correctly; no code states the intent.
- **Knowledge Base tab Sync on a hosted knowledge base (ACT-80):** the tab's `Sync` button runs `ActionUtil.performAction` on `Acadus.KnowledgeBase.Sync`, which skips `update()`, while the menu entry hides itself for Server connections. What happens on a hosted knowledge base (the acadus-kb CLI is still invoked) is not defined by the code.
- **Runs tab help topic (ACT-46):** the Runs tab uses the `declaring-artifacts` topic, which maps to `artifacts.html`, although `running.md` documents runs and the Runs tab. Probably a leftover from the docs consolidation; the VS Code docs mapping should choose the right page.
- **No compile command (ACT-82):** the Kotlin plugin has no menu action or shortcut that compiles the manuscript. Compiles start from the stale-PDF banner button, the notification action, the PDF sync mode (automatic after propagation or input change), at startup when no PDF exists, after template migration, and from the MCP compile tool. The banner button uses `ProjectManager.openProjects.firstOrNull()`, so with several projects open it can compile the wrong project.
- **Get Started step 3 (ACT-48):** the step has the label `Open manuscript` but no action id, so no link is shown. Whether a link was intended is unknown.
- **Gutter marker interactions (ACT-39, plan):** the Kotlin gutter marker (`LaTeXProvenanceLineMarkerProvider`) has a tooltip only; it has no click handler and no popup menu, although `PropagateFromOutputsAction`'s comment says it is "Shown on OUTPUT_DRIFTED artifacts and gutter menus". The plan's "CodeLens with the actions" is therefore new behaviour; which actions the lens carries is a design choice (this file proposes Regenerate, Use current outputs, Explain Freshness).
- **Skill registry tab:** the class comment of `SkillRegistryPanel` mentions a tool window `Skills` tab, but the factory registers no such tab (the comment in the factory says the registry lives in the Overview and its dialog). Treat the comment as stale.
- **Gating on TeXiFy:** gutter markers, the annotator, inlay hints, the two inspections and the Regenerate intention exist only with TeXiFy installed, while Bind as Figure, the four toggles and the hover provider work without it. The plan states VS Code needs no such dependency; whether every one of these features should always be on in VS Code, or only in projects with a manifest, is not stated in the code.
- **Actions in projects without a manifest:** `Acadus.Actions` is shown in every project and most actions have no `update()`. For example `RegenerateAllStale` and `ReindexProject` are enabled with no manifest; what they do there is decided by the services, not stated here. The VS Code `when` clauses above gate them on `acadus.hasManifest` or `acadus.hasAcadusDir`; the Kotlin gating is `.acadus` exists for the implementation and trajectory actions and no gating for the rest.
- **Direct tests:** only ACT-09 (`CheckCitationsActionTest`), the four editor toggles (`LatexInlineStyleActionTest`), the Get Started panel (`GetStartedPanelTest`), the Experiments and Trajectory panels, and the two inspections have tests of the UI layer. Everything else is covered only through services, so the ported tests for the commands need new extension-host tests.
- **Keybinding facts:** the VS Code default bindings in the conflicts table are from memory (confidence stated per row), not read from a 1.146 build.
