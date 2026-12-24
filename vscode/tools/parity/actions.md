# Command table

Reference table that `packages/extension/test/unit/packageJson.test.ts` checks the contributed commands against. Each row maps an action of the PyCharm plugin to the VS Code command that replaces it.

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
| ACT-09 | Check Citations | `Acadus.CheckCitations` | acadus.checkCitations | none | E1 |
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
| ACT-102 | First screen: What do you want to do? | code-built | acadus.getStarted | none | E4 |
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
| ACT-114 | Set Up Experiments | `Acadus.SetUpExperiments` | acadus.setup.experiments, from `contributions/setup.json` | none | E4 |
| ACT-115 | Compile Manuscript | `Acadus.CompileManuscript` | acadus.compile | none | E3 |
| ACT-116 | Check Before Submission | `Acadus.CheckSubmission` | acadus.checkBeforeSubmission | none | E1 |
| ACT-117 | Comment on Selection | `Acadus.CommentOnSelection` | acadus.comments.add | none | E2 |
| ACT-118 | Show Comment Threads | `Acadus.ShowComments` | acadus.comments.show | none | E2 |
