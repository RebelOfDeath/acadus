# Cross-cutting behaviour

Parity items for the behaviour that belongs to no single feature area: notifications, help, performance guards, startup, error handling, file watching, the tool window shell, onboarding, platform differences, threading, and document edits. IDs are `XC-nn`. Kotlin paths are relative to `src/main/kotlin/com/jetbrains/acadus/`. Behaviour was read from the plugin at commit d4e8d2c plus its working tree (two files differ from HEAD: `engine/latex/LaTeXPdfSyncService.kt` and `ui/latex/PdfPreviewPanel.kt`; where HEAD and the working tree disagree the item says so).

Items that restate behaviour owned by a feature area (compile, rewrites, Overleaf, Zotero, knowledge base, experiments, implementation) cover only what is shared: the notification text, the guard, the startup hook. The feature itself is specified in that area's file.

## Notifications

### XC-01 Notification channel and conventions
- **Feature:** Every balloon, banner and message the plugin shows goes through one notification group named `Acadus` (`BALLOON`, logged in the Notifications tool window, project scoped). Notifications that offer actions expire themselves when an action is clicked. If the group cannot be found the notification is silently skipped, never an error. Titles are plain sentences without a trailing period; bodies may contain simple HTML (`<br>`, `<code>`), and text from files or tools is XML-escaped first.
- **Kotlin:** `ui/AcadusNotifications.kt`, `plugin.xml` (notificationGroup)
- **Tests:** RunnerSettingsTest (only the acadus-exp missing path)
- **Strings:** none in AcadusBundle; all notification texts are literals in code (see XC-02 to XC-26)
- **VS Code:** Proposed: one `Notifier` seam in the extension (`showInformationMessage`, `showWarningMessage`, `showErrorMessage` with action buttons, optional `modal`), plus an `Acadus` output channel that receives a line for every notification, standing in for the "logged by default" behaviour. HTML is not available in VS Code messages: `<br>` becomes a space or newline, `<code>` is dropped. Expiring a notification on action has no API; the promise returned by the message call resolves on click, and the handler must not show the same message again.
- **Acceptance:** Trigger any Acadus notification (for example Regenerate with acadus-exp missing). A VS Code notification appears with the same title and body, its buttons are the Kotlin actions, and the Acadus output channel shows one log line for it. Clicking a button runs the action once and the notification closes.
- **Owner:** E1
- **Plan status:** Same

### XC-02 Run failure notification
- **Feature:** When a regenerate finishes with a failed producer, one notification per failed producer. Title and severity by case, in this order: a producer that was not run because of an upstream failure or cancel (`notRunReason` set): `<id> was not run`, warning, body is the reason; cancelled: `<id> was cancelled`, information; timed out: `<id> timed out after <seconds> s`, error, body `Raise the execution timeout in Settings > Tools > Acadus if the script needs longer.`; failure code set and no run id (the run never started): `<id> was not run`, error, body is stderr; otherwise `<id> failed (exit <code>)`, error, body `See stderr for details` when a stderr file exists. When a stderr file exists the action `Open stderr` opens it in an editor. The code `ACADUS_EXP_MISSING` instead shows XC-08.
- **Kotlin:** `ui/AcadusNotifications.kt` (`notifyRunFailure`), `ui/RewriteApprovalFlow.kt`, `model/PropagationResult.kt`, `model/ExecutionResult.kt`
- **Tests:** ExecutionServiceTest and PropagationServiceTest cover the results that feed it; the notification itself has no test
- **Strings:** literals in `ui/AcadusNotifications.kt`; `execution.failed`, `execution.timeout` exist in AcadusBundle for other callers
- **VS Code:** `showErrorMessage` or `showWarningMessage` or `showInformationMessage` by severity, with an `Open stderr` button that opens the file with `vscode.open`. The timeout hint names the VS Code setting that maps to `AcadusSettings.executionTimeoutSeconds` (label `Execution timeout (seconds)`, key `settings.executionTimeout`).
- **Acceptance:** In a fixture project, make a producer exit 1: an error message `<id> failed (exit 1)` with `Open stderr`, which opens `.acadus/runs/<run>.err`. Set the timeout to 1 s and run a producer that sleeps: `<id> timed out after 1 s` with the settings hint. Cancel a run: information message. Make producer B depend on failing producer A and run all: B gets `B was not run` as a warning.
- **Owner:** E1
- **Plan status:** Same

### XC-03 Run success summary
- **Feature:** After regenerate with at least one success, one information notification: `Regenerated N producer(s), M artifact(s) updated`, then either `, K rewrite(s) proposed` when rewrites exist, or `, AI rewrite checked J passage(s), no wording change needed` when the backend ran and proposed nothing. Plural `s` follows the count. Initialize Research Project reuses it as `Regenerated 0 producers, N artifacts updated` for the created files.
- **Actions:** Acadus.RegenerateAllStale, Acadus.RegenerateElement, Acadus.PropagateFromOutputs, Acadus.InitializeProject
- **Kotlin:** `ui/AcadusNotifications.kt` (`notifyRunSuccess`), `ui/RewriteApprovalFlow.kt`, `actions/InitializeAcadusProjectAction.kt`
- **Tests:** none
- **Strings:** literals in `ui/AcadusNotifications.kt`
- **VS Code:** Information message, no buttons. Keep the Initialize reuse (it reads oddly; recorded as a Kotlin quirk in the report).
- **Acceptance:** Run Regenerate All Stale on the iris-classification example after editing its script with a rewrite backend set to none: message `Regenerated 1 producer, 2 artifacts updated`. With a stub backend that proposes no change: the message ends with `AI rewrite checked 1 passage, no wording change needed`.
- **Owner:** E1
- **Plan status:** Same

### XC-04 Project problems notification
- **Feature:** When a graph rebuild finds problems (manifest and run-record parse errors, unreadable manuscript files, dependency cycles between producers, an unreadable `graph.json`), a warning `Acadus found N problem(s) in the project setup` lists the first 5 messages (XML-escaped, joined by `<br>`) and `and K more`. If any problem carries a file, the button `Open <file name>` opens the first such file. It is shown only when at least one problem is new compared with the previous rebuild.
- **Kotlin:** `ui/AcadusNotifications.kt` (`notifyGraphProblems`, `MAX_LISTED_PROBLEMS = 5`), `engine/ProvenanceGraphService.kt` (`publishProblems`)
- **Tests:** ProvenanceGraphServiceTest covers the problem list; the notification has no test
- **Strings:** literals; cycle text `Producers a, b depend on each other's outputs in a cycle, so Regenerate All Stale runs them in manifest order.`
- **VS Code:** Warning message plus the same problems as Diagnostics in the Problems panel (the plan already routes Issues to Problems). The button opens the file at its first problem.
- **Acceptance:** Break `.acadus/manifest.yaml` (invalid YAML). A warning names 1 problem and offers `Open manifest.yaml`. Fix and re-break with a different error: the message appears again. Re-save without changing the error: no second message.
- **Owner:** E1
- **Plan status:** Same

### XC-05 Problem de-duplication in the graph service
- **Feature:** The graph service remembers the set of problems it last announced and announces again only when a problem that was not in that set appears. The announcement still lists all current problems. After a rebuild with no problems the memory is empty, so the same problem announced later is new again.
- **Kotlin:** `engine/ProvenanceGraphService.kt`
- **Tests:** ProvenanceGraphServiceTest
- **Strings:** n/a
- **VS Code:** Same rule in core, emitting a `problemsChanged(newProblems, allProblems)` event that the shell turns into XC-04.
- **Acceptance:** Unit test: rebuild with problem A (event fires), rebuild again (no event), rebuild with A and B (event with both), rebuild with none, rebuild with A (event).
- **Owner:** C2
- **Plan status:** Same

### XC-06 Rewrite skipped and AI degraded notifications
- **Feature:** `Rewrite skipped: <reason>` (warning) when an approved rewrite cannot be applied because the file or passage changed since it was proposed (reasons: `project directory not found`, `<path> not found`, `<path> is not a text file`, `document changed since rewrite was proposed`, `sentence changed since rewrite was proposed`, `sentence not found in document`). `Acadus AI rewrite degraded to substitution` (warning) with the reason as body and the button `Open Acadus Settings`, shown when the rewrite backend fails and only the numeric substitution is applied.
- **Kotlin:** `ui/AcadusNotifications.kt` (`notifyRewriteSkipped`, `notifyAiDegraded`), `ui/RewriteApprovalFlow.kt` (`tryApplyRewrite`), `adapters/AiRewriteService.kt`
- **Tests:** AiRewriteFallbackTest, PropagationRewriteTest
- **Strings:** literals
- **VS Code:** Warning messages; `Open Acadus Settings` runs `workbench.action.openSettings` filtered to `@ext:<publisher>.acadus`.
- **Acceptance:** Propose a rewrite, edit the sentence in the editor, approve: warning `Rewrite skipped: sentence changed since rewrite was proposed`. Configure a failing backend (bad executable path): `Acadus AI rewrite degraded to substitution` with the engine's reason and a working settings button.
- **Owner:** E1
- **Plan status:** Same

### XC-07 Run export notifications
- **Feature:** `Run exported for acadus-kb` (information, body is the project-relative path with forward slashes) and `Run not exported` (warning, body is the refusal reason). Fired by Export Run for acadus-kb in the Runs tab, which runs as a non-cancellable background task titled `Exporting run for acadus-kb`.
- **Kotlin:** `ui/AcadusNotifications.kt`, `ui/AcadusToolWindowFactory.kt` (`ExportRunAction`), `engine/RunExportService.kt`
- **Tests:** RunExportServiceTest
- **Strings:** literals; `toolWindow.exportRun` is the menu text (`Export Run for acadus-kb`)
- **VS Code:** Progress notification then information or warning message; an `Open` button on success is a proposed addition (not in Kotlin).
- **Acceptance:** Export a finished run from the Runs view: message `Run exported for acadus-kb` with `.acadus/exports/<run id>.json`, file exists. Export a running run: warning with the `not-finished` reason.
- **Owner:** E1
- **Plan status:** Same

### XC-08 acadus-exp missing notification
- **Feature:** When acadus-exp is the selected runner and no executable is found (configured path, PATH, `~/.local/bin`, project `.venv/bin` or `venv/bin`), nothing runs and an error notification `acadus-exp is not installed` appears with body `The runner is set to acadus-exp, and the plugin found no acadus-exp executable (PATH, ~/.local/bin, the project's .venv/bin), so nothing was run.` Buttons: `Install acadus-exp` (XC-09), `Use the built-in runner` (XC-10), `Open Acadus Settings`. The first two expire the notification.
- **Kotlin:** `ui/AcadusNotifications.kt` (`notifyAcadusExpMissing`), `adapters/exp/AcadusExpCli.kt`, `adapters/exp/AcadusExpRunner.kt`
- **Tests:** RunnerSettingsTest (`testWithNoExecutableNothingRunsAndNothingSwitches`, `testOnlyTheExplicitActionSwitchesToTheBuiltInRunner`)
- **Strings:** literals
- **VS Code:** Error message with three buttons, same texts. Plan row "acadus-exp missing: notification offering install or the built-in runner".
- **Acceptance:** Set the runner to acadus-exp with an empty PATH and run Regenerate: the error message appears, the run record directory is unchanged, the runner setting is still acadus-exp. Clicking `Use the built-in runner` changes only the workspace runner setting and shows XC-10.
- **Owner:** E1
- **Plan status:** Same

### XC-09 Install acadus-exp flow
- **Feature:** `Install acadus-exp` looks for `uv` (login-shell PATH, then `~/.local/bin/uv`, `~/.cargo/bin/uv`). With uv: a cancellable background task `Installing acadus-exp` runs `uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git` (timeout 10 minutes), streaming each output line to the progress detail (first 120 characters), then one of two notifications. Success: `acadus-exp installed` with `Found at <path> (<source>).` or, if still not found, `The install finished, but the plugin still does not find acadus-exp. Set its path in Settings > Tools > Acadus.` Failure: error `Installing acadus-exp failed` with a `uv did not finish in time.` line when timed out, the last 8 output lines, and `Command: <code>uv tool install ...</code>`. Without uv: warning `uv was not found` with `Install uv (https://docs.astral.sh/uv/), then run:` and the command, button `Copy command`. In the Settings page the same install button shows a dialog `Run this in a terminal:` plus the command.
- **Kotlin:** `adapters/exp/AcadusExpInstaller.kt`, `ui/AcadusNotifications.kt` (`installAcadusExp`, `notifyAcadusExpInstalled`), `settings/RunnerSettingsGroup.kt`
- **Tests:** RunnerSettingsTest (`testInstallRunsUvToolInstallWithTheRepositoryUrl`, `testAFailedInstallReportsItsOutput`, `testInstallCommandIsTheDocumentedOne`)
- **Strings:** literals
- **VS Code:** Progress notification (`withProgress`, cancellable) running the same command through `ProcessRunner`; result messages as above; `Copy command` writes to `vscode.env.clipboard`. Alternative proposed: offer to run the command in an integrated terminal.
- **Acceptance:** With a fake `uv` on PATH that exits 0: progress notification, then `acadus-exp installed`. With `uv` exiting 1: error with the last output lines and the command. With no uv: warning with `Copy command`, clipboard holds `uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git`.
- **Owner:** C5
- **Plan status:** Same

### XC-10 Use the built-in runner (explicit switch)
- **Feature:** The only code path that changes the runner setting on its own authority is the click on `Use the built-in runner`. It sets the project's runner to `built-in` and shows an information notification `The built-in runner is selected for this project` with body `It runs Python scripts on this machine. Settings > Tools > Acadus switches back to acadus-exp.` Nothing else switches runner or engine.
- **Kotlin:** `ui/AcadusNotifications.kt` (`useBuiltInRunner`), `settings/RunnerSettings.kt`
- **Tests:** RunnerSettingsTest (`testOnlyTheExplicitActionSwitchesToTheBuiltInRunner`)
- **Strings:** literals
- **VS Code:** Writes the workspace-folder value of the runner setting (not user scope), then information message. Add a guard test that no other code writes the runner setting.
- **Acceptance:** From XC-08 click `Use the built-in runner`: the workspace `.vscode/settings.json` gets the built-in runner value, the user settings file is unchanged, and the message appears.
- **Owner:** E1
- **Plan status:** Same

### XC-11 Resumed or unattended run ended notification
- **Feature:** When a run that no Regenerate task is waiting for ends (found again after a restart, or started from a terminal), one notification by outcome. `Lost contact with run <id>` (warning) when the watch stopped without the run settling, body `<reason>. The run was left as it is; Refresh status in the Runs tab shows where it stands.`; `Run <id> finished` (information) with body `Its outputs are in the project. Propagate them to update the manuscript.` and the button `Propagate from Current Outputs` when the run has a producer; `Run <id> was cancelled` (information); `Run <id> is lost` (warning) with `Its job is gone without a result.`; otherwise `Run <id> failed (exit <code>)` (error) with the summary's reason. Nothing is written into the manuscript without that click.
- **Actions:** Acadus.PropagateFromOutputs
- **Kotlin:** `ui/AcadusNotifications.kt` (`notifyResumedRunEnded`), `adapters/exp/RunMonitorService.kt`, `actions/PropagateFromOutputsAction.kt`
- **Tests:** RunMonitorServiceTest (`testFollowingAResumedRunToItsEnd`); the notification text has no test
- **Strings:** literals
- **VS Code:** Messages as listed; the button runs `acadus.propagateFromOutputs` for the producer.
- **Acceptance:** Start a detached acadus-exp run (fake CLI), reload the window while it runs, wait for it to finish: after reload a progress task follows it and, on completion, `Run <id> finished` with the propagate button appears. Fake a run record that ends `lost`: `Run <id> is lost`.
- **Owner:** E1
- **Plan status:** Same

### XC-12 "Set up Acadus?" suggestion
- **Feature:** At project open, if the project has no `.acadus/` folder, the user has not chosen `Don't ask for this project`, and the first 3 levels of the folder contain a `.py` file and a `.tex` file, an information notification `This looks like a research project. Set up Acadus?` with body `Acadus tracks provenance between your Python scripts and your manuscript.` appears. Buttons: `Initialize…` (runs Initialize Research Project) and `Don't ask for this project` (stores `doNotAskAboutInit`, expires). The scan is `walkTopDown().maxDepth(3)` run twice and does not skip virtual environments or excluded folders.
- **Actions:** Acadus.InitializeProject
- **Kotlin:** `startup/AcadusStartupActivity.kt` (`maybePromptInit`), `settings/AcadusProjectSettings.kt` (`doNotAskAboutInit`)
- **Tests:** none
- **Strings:** literals
- **VS Code:** Proposed: activation is limited to `workspaceContains:.acadus/manifest.yaml` and commands (agent brief), so a project with no manifest never activates the extension and cannot show this message. Propose a statically contributed `viewsWelcome` entry in the Acadus view container (shown when no manifest exists) with an `Initialize Research Project` button, and a walkthrough. A background scan on startup would need an extra activation event such as `workspaceContains:**/*.tex`; if the lead accepts that cost, the message can be kept, with the scan limited to depth 3 and skipping `node_modules`, `.venv`, `venv`, and folders with `pyvenv.cfg`. `doNotAskAboutInit` becomes workspace state.
- **Acceptance:** Open a folder with `a.py` and `paper.tex` and no `.acadus/`: the Acadus view shows the welcome content with an Initialize button (or the message, if the extra activation event is adopted). Click `Don't ask for this project` (message variant): reopening shows nothing.
- **Owner:** E1
- **Plan status:** Changed

### XC-13 TeXiFy suggestion
- **Feature:** If the TeXiFy IDEA plugin is not installed, the project has a `.tex` file within 4 levels, and the user has not dismissed it, an information notification `Install TeXiFy IDEA for full LaTeX support` (body `TeXiFy adds gutter markers, inspections, and value hints in .tex editors. The PDF preview works without it.`) offers `Install TeXiFy IDEA` (opens the Marketplace page) and `Don't show again` (stores `texifySuggestionDismissed`).
- **Kotlin:** `startup/AcadusStartupActivity.kt` (`maybeSuggestTexify`), `settings/AcadusProjectSettings.kt`
- **Tests:** none
- **Strings:** literals
- **VS Code:** Not needed: VS Code's built-in LaTeX handling plus the extension's own providers cover the same features (plan row "Depends on TeXiFy"). No notification, no `texifySuggestionDismissed` equivalent.
- **Acceptance:** Open the iris-classification example with no LaTeX extension installed: no suggestion appears, and gutter, hover, inlay hints and diagnostics work in `.tex` files.
- **Owner:** E1
- **Plan status:** Changed

### XC-14 Missing values file hint
- **Feature:** After a manifest project opens, if the graph has at least one producer and at least one binding in a `.tex` file, the generated values file (default `acadus-values.tex`, per-project path setting) does not exist, and the user has not dismissed it, a warning `Acadus values file not generated yet` appears with body `Your manuscript references \acadusvalue{...}, but <path> doesn't exist, so those references show as placeholders. Run propagation to generate it.` Buttons: `Generate Now` (runs Regenerate All Stale) and `Don't ask for this project` (stores `missingValuesFileDismissed`).
- **Actions:** Acadus.RegenerateAllStale
- **Kotlin:** `startup/AcadusStartupActivity.kt` (`maybePromptMissingValuesFile`), `settings/AcadusProjectSettings.kt`
- **Tests:** none
- **Strings:** literals
- **VS Code:** Warning message with the two buttons; the dismissal flag in workspace state.
- **Acceptance:** Open the iris-classification example with `acadus-values.tex` removed: the warning appears once per window load; `Generate Now` runs regenerate and creates the file; after `Don't ask for this project` it does not appear on reload.
- **Owner:** E1
- **Plan status:** Same

### XC-15 Compile result notifications
- **Feature:** After an automatic or requested compile of the manuscript, one result notification replaces the previous one (the earlier balloon is expired so AUTO mode does not pile them up). Success: `LaTeX compiled successfully` (information) with `Open PDF`. Exit code non-zero but a PDF produced: warning `LaTeX compiled with errors (N errors), PDF updated` (the count part only when N is greater than 1), body is the first parsed error or `LaTeX errors (PDF still produced)`, with `Open PDF`. Failure (no PDF, or a failed bibliography step): error `LaTeX compilation failed`, body is the one-line summary (parsed error with `Line N: `, else the TeX `! ` line with its `l.N` line, else the first stderr line mentioning error or failed, else `LaTeX did not produce a PDF; open the log for details.`), button `Show log` opens `<root>.log`. A failure also publishes `compilationFailed(log)` with the errors, stdout and stderr. Compile progress shows as a background task `Compiling LaTeX manuscript…` (not cancellable).
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt`, `engine/latex/LaTeXCompilationService.kt`
- **Tests:** CompileFailureSummaryTest, LaTeXCompilationTest, BibliographyCompileTest
- **Strings:** literals
- **VS Code:** Messages with `Open PDF` (opens the Acadus PDF viewer) and `Show log`; the `compilationFailed` payload goes to an `Acadus: LaTeX` output channel. Working-tree note: the replace-previous-notification behaviour is not yet in commit d4e8d2c; VS Code cannot expire a message, so replace it by not re-showing a message while the previous one is unanswered, or use a status bar item plus a message only on failure.
- **Acceptance:** Break the manuscript (undefined control sequence) and compile: error message with `Line N: Undefined control sequence.` and `Show log`. Fix and compile: `LaTeX compiled successfully`, at most one Acadus compile message visible. Make biber fail: the message is a failure although a PDF exists.
- **Owner:** E3
- **Plan status:** Same

### XC-16 PDF out of date notification (PDF sync mode NOTIFY)
- **Feature:** When a compile input changes or propagation writes values and the project's PDF sync mode is NOTIFY (default), a notification `Manuscript PDF is out of date with propagated values` (information, body `Run LaTeX to get the updated numbers in the PDF.`) offers `Compile now` and `Always compile automatically` (sets the mode to AUTO, then compiles). It is shown once per distinct inputs hash. Mode OFF does nothing; AUTO compiles at once. The inputs hash is the SHA-256 over every file in the root document's include closure plus the values file, compared with `.acadus/latex-state.json`.
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt`, `settings/AcadusProjectSettings.kt` (`LatexPdfSync`)
- **Tests:** none for the service (LaTeXAcceptanceTest, LaTeXPropagationTest cover neighbours)
- **Strings:** literals; setting label `PDF sync`
- **VS Code:** Information message with the two buttons; the mode is a workspace setting (enum off, notify, auto).
- **Acceptance:** Run propagate with a changed value in NOTIFY mode: message appears once; propagating the same value again shows nothing new. `Always compile automatically` flips the setting to auto and a compile starts.
- **Owner:** E3
- **Plan status:** Same

### XC-17 API key in the project config file warning
- **Feature:** If `.acadus/acadus.conf` (committed) sets `acadus.ai.http.api-key`, the key is ignored and a warning `Acadus: api-key found in .acadus/acadus.conf` appears with body `Move the api-key to ~/.acadus/acadus.conf or use the ACADUS_API_KEY environment variable. The project file is committed to git.` The warning fires whenever the config is rebuilt (on first read and after each change of either file's modified time).
- **Kotlin:** `settings/AcadusConfig.kt` (`buildConfig`, `warnApiKeyInProjectFile`)
- **Tests:** AcadusConfigLayeringTest
- **Strings:** literals
- **VS Code:** Warning message. Core returns a `warnings` list and the shell shows it; the key is still dropped from the project layer.
- **Acceptance:** Put `acadus.ai.http.api-key = "sk-test"` in `.acadus/acadus.conf`: the warning shows and the effective key does not equal `sk-test`.
- **Owner:** C4
- **Plan status:** Same

### XC-18 Superseded result update notification
- **Feature:** The quick fix `Update to the latest result` on a value taken from a superseded experiment result runs a background task `Acadus: updating <artifact> to the latest result` (cancellable) and ends with an `Experiment result` notification: information with the success message, or warning with the promotion error message (default `The update failed.`).
- **Kotlin:** `inspection/LaTeXSupersededResultInspection.kt`, `engine/ExperimentPromotion.kt`
- **Tests:** LaTeXSupersededResultInspectionTest, ExperimentSupersessionTest
- **Strings:** literals
- **VS Code:** Code action with progress, then message.
- **Acceptance:** In a project with a superseded value (fixture with two finished runs), apply the code action: progress appears, then an information message and the value now points at the latest run.
- **Owner:** E2
- **Plan status:** Same

### XC-19 Knowledge base notifications
- **Feature:** All knowledge base commands report through one helper with title `Literature Knowledge Base`; an `Open Knowledge Base` button is added when the result is something to look at. Messages: `Sync finished.`, `Sync did not finish: <reason>` (error), `The knowledge base is up to date; there is nothing to sync.`, `Added the papers.`, `Adding did not finish: <reason>` (error), `Pull finished.<br><summary>`, `Pull did not finish for every subscription.<br><summary or reason>` (warning), `No shared knowledge bases are subscribed. Subscribe in Settings > Tools > Acadus > Literature Knowledge Base.` (warning), `<done> Claude Code in this project now has the acadus-kb skill and MCP server.`, `<done> Connecting agents failed: <reason>. Use Connect Agents to Knowledge Base to retry.` (warning), `Claude Code in this project now has the acadus-kb skill and MCP server:<br>` plus the steps. Any background failure that is not a cancellation becomes an error notification with the exception message. Dialogs (OK/Cancel with `Copy Install Command` or `Run`) are in XC-23 and XC-24.
- **Actions:** Acadus.KnowledgeBase.Sync, Acadus.KnowledgeBase.Pull, Acadus.KnowledgeBase.ConnectAgents, Acadus.KnowledgeBase.SetUp, Acadus.KnowledgeBase.Add
- **Kotlin:** `actions/kb/KnowledgeBaseActions.kt`
- **Tests:** KnowledgeBaseServiceTest, KnowledgeBaseServerTest (service level; the notification texts are untested)
- **Strings:** literals (title constant `TITLE = "Literature Knowledge Base"`)
- **VS Code:** Messages with an `Open Knowledge Base` button that runs `acadus.knowledgeBase.open`.
- **Acceptance:** With the fake acadus-kb, run Sync on an up-to-date knowledge base: `The knowledge base is up to date; there is nothing to sync.`. Make the fake fail: error `Sync did not finish: <reason>`.
- **Owner:** E6
- **Plan status:** Same

### XC-20 Experiments notifications
- **Feature:** The Experiments tab reports through titled `Experiments` notifications: `<file> was not found.` (warning), `Experiment <id> did not start: <error>` (error), `Experiment <id> cancelled.` or `Cancelling <id> failed: <error>`, `Inserted <snippet>.`, `Declared <artifact>. No .tex file was open, so <snippet> is on the clipboard: paste it where the number belongs.`, the promotion error or `The value could not be promoted.` (warning), the record-result outcome, `Recording failed.` (error). Dialogs for the same flows are in XC-23 and XC-24.
- **Kotlin:** `ui/ExperimentsPanel.kt` (`ExperimentActions.notify`)
- **Tests:** ExperimentsPanelTest, ExperimentToolsTest (tools), ExperimentPromotionTest
- **Strings:** literals
- **VS Code:** Messages; the clipboard fallback uses `vscode.env.clipboard`.
- **Acceptance:** Promote a comparison mean with no `.tex` file open: message `Declared <id>. No .tex file was open, so \acadusvalue{<id>} is on the clipboard...` and the clipboard holds the macro.
- **Owner:** E4
- **Plan status:** Same

### XC-21 Implementation notifications
- **Feature:** Notifications titled `Acadus implementation`: `Drafted plan <id> for <idea>. Edit it, then approve it.`; `Plan <id> is approved. Use Implement plan to start the agent.`; `There is no <status|implemented or started> plan in .acadus/plans/.` (warning); `Filed N proposal(s) in the knowledge base for a person to accept or drop.`; `No implementation record for plan <id>.`; `The branch <branch> is gone.`; `The branch has no changes against its base commit.`; `Plan <id> is marked implemented.`; any failure as an error with its message; and the merged-branch offer (XC-52). Long steps are cancellable background tasks.
- **Actions:** Acadus.Implementation.PlanFromIdea, Acadus.Implementation.ApprovePlan, Acadus.Implementation.ImplementPlan, Acadus.Implementation.Review, Acadus.Implementation.MarkImplemented
- **Kotlin:** `ui/implementation/ImplementationFlows.kt`
- **Tests:** ImplementationFlowTest (service level)
- **Strings:** literals (title constant `TITLE = "Acadus implementation"`)
- **VS Code:** Messages and progress notifications with cancellation.
- **Acceptance:** Approve a draft plan: message `Plan <id> is approved. Use Implement plan to start the agent.`. Run Review on a plan whose branch was deleted: warning `The branch <branch> is gone.`
- **Owner:** E6
- **Plan status:** Same

### XC-22 Trajectory and Discuss Result notifications
- **Feature:** Titled `Idea trajectory`: `<file> is not in the project.` (warning), `Experiment <id> is not in the Experiments tab (it needs the acadus-exp runner).` (warning), `No changes, or the commits are not in this repository: <base7>..<head7>.` (warning), any loading failure as a warning. Titled `Result recorded` with the recorded message and the button `Discuss this result` (not shown for an error). Titled `Discuss a result`: `Started session <id> without the result in it. Nothing was sent.`, `Sent the result as the first turn of <id>.`, `The turn was not sent: <reason>` (error), exception messages (error), the service's `problem()` text (warning).
- **Actions:** Acadus.Trajectory.Show, Acadus.Trajectory.ShowForFile
- **Kotlin:** `ui/TrajectoryTab.kt`, `ui/DiscussResultFlow.kt`, `actions/trajectory/TrajectoryActions.kt`
- **Tests:** DiscussResultTest, TrajectoryServiceTest, TrajectoryPanelTest
- **Strings:** literals; `DiscussResultFlow.ACTION_TEXT = "Discuss this result"`
- **VS Code:** Messages; `Discuss this result` is a message button that runs the same flow.
- **Acceptance:** Record a result with the fake knowledge base: `Result recorded` with `Discuss this result`. Click it, decline the cost confirmation: `Started session <id> without the result in it. Nothing was sent.`
- **Owner:** E6
- **Plan status:** Same

### XC-23 Confirmation dialogs
- **Feature:** Modal yes/no and OK/cancel prompts that gate an action. The list with exact text:
  - Discuss this result: title `Send the result as a turn`, text from `DiscussResultService.confirmationText` (names the cost), buttons `Send` / `Not now`, warning icon.
  - Approve plan: `Approve plan <id> for <idea>, as <who>?` then newline `An agent will build exactly what it says.`, title `Approve plan`.
  - Implement plan: title `Implement plan`, text `Start an agent on plan <id>?`, then the branch name, the worktree path, `Limits: <minutes> minutes, <usd> USD (where the engine can enforce it).`, `The agent works only in the worktree, never pushes or merges, and you review the diff afterwards.`, plus `The plan file is not committed. Acadus will commit it first so the branch has it.` when it is not committed.
  - Mark plan implemented when not merged: `The branch of plan <id> is not merged into the current branch. Mark the plan implemented anyway?`, title `Mark plan implemented`, warning icon.
  - Run experiment after a dry run: title `Run experiment <id>`, buttons `Start` / `Cancel`.
  - Knowledge base paid operations: title `Literature Knowledge Base`, text `<what>` plus `Papers to add: N`, `Cards to compute: N`, `Estimated cost: $X.XX (this run stops starting model calls at $Y.YY)`, buttons `Run` / `Cancel`.
  - Knowledge base not initialised: `Initialize…` / `Cancel`; create or link: three choices `Create in <target>`, `Link Existing…`, `Cancel`.
  - Change Paper Template, only when the project is a git repository with uncommitted changes: title `Acadus: Uncommitted Changes`, text `You have N uncommitted change(s). Template migration lets Claude Code edit a throwaway copy of the manuscript, but applying the result overwrites the real files, so commit your work first so it stays easy to review/revert.` and `Proceed without committing?`, buttons `Proceed Anyway` / `Cancel`, warning icon (the Kotlin text uses a dash, which is dropped here).
  - Zotero Add All in Collection: `Add N reference(s) from <collection> (<library>) to the bibliography?`, title `Zotero`, yes/no.
  - Sign out of a knowledge base server: `Remove the stored access token for <url> from the keychain? Your subscriptions stay in acadus-kb.toml, and pulling them needs a token again.`, title `Acadus: sign out`.
- **Kotlin:** `ui/DiscussResultFlow.kt`, `ui/implementation/ImplementationFlows.kt`, `ui/ExperimentsPanel.kt`, `actions/kb/KnowledgeBaseActions.kt`, `actions/MigrateTemplateAction.kt`, `ui/ZoteroReferencesPanel.kt`, `settings/AcadusConfigurable.kt`
- **Tests:** DiscussResultTest (the `confirm` seam), ImplementationFlowTest; the texts themselves are untested
- **Strings:** literals
- **VS Code:** `Prompts.confirm` (plan seam) implemented with `showWarningMessage(..., { modal: true }, ...)`. The destructive or paid ones stay modal. Tests replace the seam as the Kotlin tests replace `confirm`.
- **Acceptance:** For each prompt above, trigger it and verify a modal with the listed buttons appears and that choosing the cancel button leaves no side effect (no file written, no process started, no model call).
- **Owner:** E1
- **Plan status:** Same

### XC-24 Information, warning and error dialogs
- **Feature:** Modal message boxes for results and precondition failures. Titles and texts (all literals):
  - `Acadus: Project Initialized` with the created and extended file summary or `Nothing to create.`
  - `Acadus: Producer Not Registered` and `Acadus: Artifact Not Declared` (error, exception message); success dialogs list id collisions.
  - `Acadus: Overleaf Sync Failed` (error, result error or `Unknown error`) and `Acadus: Overleaf Sync` (summary); `Connect to Overleaf first (Tools > Acadus).` titled `Acadus` when pull or push is invoked unconfigured.
  - Check Citations: info or warning dialog with the report; warning when the check failed or checked 0 citations.
  - `Acadus: Insert Link` input dialog `Enter URL:` default `https://`.
  - Settings validation dialogs: `Acadus: LaTeX toolchain check` (`Found: <detail>` or `Not found on PATH. <detail>`), `Acadus: Claude CLI check`, `Acadus: Zotero connection`, `Acadus: test connection` (`Please fill in the base URL, model, and API key first.`), `Acadus: Overleaf sync` (`Enter an Overleaf git URL first.`), `Acadus: server connection`, `Acadus: shared knowledge bases`, `Acadus: subscriptions` (`Apply your changes first; subscriptions use the saved server address and token.`, `Enter and apply the server address first.`).
  - Experiments: `Run <id> has no log files yet.` (title `Experiments`), `No finished run of <config> has a number to promote.` and `The producer declares no value artifact to promote.` (title `Promote to manuscript`), `Experiment <id>` error with `acadus-exp did not answer.`
  - Trajectory: `Run <id> has no log files.`, `This file does not name an idea.`, input dialog `The knowledge base lists no ideas. Idea id (the project's own files are still read):`.
  - Implementation: `The knowledge base has no ideas yet. Record one with \`acadus-kb ideation new\` or in the Ideas view.`
  - Knowledge base: install problem dialog with `Copy Install Command` / `Close`; `Messages.showInfoMessage` for command-connection limits.
- **Kotlin:** `actions/*.kt`, `intention/DeclareArtifactIntention.kt`, `ui/OverleafConflictFlow.kt`, `ui/ExperimentsPanel.kt`, `ui/TrajectoryTab.kt`, `ui/implementation/ImplementationFlows.kt`, `actions/kb/KnowledgeBaseActions.kt`, `settings/AcadusConfigurable.kt`, `ui/AcadusSetupWizardDialog.kt`
- **Tests:** CheckCitationsActionTest (citations dialog), none for the rest
- **Strings:** literals
- **VS Code:** Non-gating results become non-modal messages (information, warning, error); results that the user must read in full before continuing stay modal. Input dialogs become `showInputBox`. The settings validation dialogs become result messages next to the Validate command or webview button.
- **Acceptance:** For each listed trigger, perform the precondition failure and verify the text matches (for example Push to Overleaf with no remote: `Connect to Overleaf first (Tools > Acadus).`).
- **Owner:** E1
- **Plan status:** Same

### XC-25 Editor banners on plan files and implementation records
- **Feature:** Opening `.acadus/plans/<id>.md` shows a banner. Draft plan (info): `Draft plan for <idea short>. Edit it, then approve it.` with `Approve plan` and `Idea trajectory`. Approved plan (success): `Approved plan for <idea short>.` with `Implement plan`, `Review the diff`, `Mark plan implemented`, `Idea trajectory`. Other statuses (info): `Plan for <idea short> (<status>).` with `Idea trajectory`. Opening `.acadus/implementations/<id>.json` shows (info) `Implementation of plan <plan> for <idea>@<version> (<state>).` with `Idea trajectory`. Banners appear only when the file parses; a parse failure shows none.
- **Actions:** Acadus.Implementation.ApprovePlan, Acadus.Implementation.ImplementPlan, Acadus.Implementation.Review, Acadus.Implementation.MarkImplemented, Acadus.Trajectory.ShowForFile
- **Kotlin:** `ui/implementation/PlanEditorNotification.kt`, `ui/implementation/ImplementationRecordNotification.kt`
- **Tests:** none
- **Strings:** literals
- **VS Code:** CodeLens on line 1 of the file with the same labels as commands (plan: "VS Code has no editor banner API"). Banner text becomes the first, non-clickable lens. Refresh the lenses when the file changes.
- **Acceptance:** Open a draft plan: line 1 shows lenses `Draft plan for ...`, `Approve plan`, `Idea trajectory`. After approval the lenses change to the approved set without reopening the file.
- **Owner:** E6
- **Plan status:** Changed

### XC-26 One-time hints (Got It tooltips)
- **Feature:** Two one-time tooltips, each shown once per install when its tab is on screen: in Issues, when at least one stale item exists (id `acadus.gotit.stale`): `Double-click an artifact to open it in the manuscript, right-click for Explain Freshness, or regenerate everything stale with the play button in the header.`; in Runs, when a failed run appears (id `acadus.gotit.failedrun`): `Double-click a failed run to open its error output.`
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`
- **Tests:** none
- **Strings:** literals
- **VS Code:** Proposed: show the text as the view's `description` or a one-time information message with `Don't show again`, state in `globalState` keyed by the same ids. A tooltip API does not exist.
- **Acceptance:** With a stale artifact and the Issues view visible for the first time: the hint shows once; after reload it does not.
- **Owner:** E4
- **Plan status:** Not in plan

## Help

### XC-27 Help topics and page mapping
- **Feature:** Help topics are stable ids `com.jetbrains.acadus.<name>` that map to pages of the documentation site at `https://crispy-umbrella-o85wk21.pages.github.io/`. Mapping: `home` to `index.html`; `overview` and `concepts` to `concepts.html`; `installation` and `quickstart` to `getting-started.html`; `declaring-artifacts` and `external-runs` to `artifacts.html`; `manifest-reference` to `manifest.html`; `binding-manuscript` and `latex-guide` to `manuscript.html`; `ai-configuration` to `ai-rewrites.html`; `citations` and `zotero-integration` to `references.html`; `settings-reference` to `settings.html`; `troubleshooting` and `faq` to `troubleshooting.html`; `overleaf-sync` to `overleaf.html`; `knowledge-base` to `knowledge-base.html`; `agents` to `agents.html`; `ideation` to `ideation.html`; `experiments` to `experiments.html`; `templates` to `templates.html`. An unknown topic opens the home page. No topic maps to `running.html` or `implementation.html`, although both pages exist; the Runs tab uses `declaring-artifacts` and no dialog or tab opens the implementation page.
- **Kotlin:** `settings/AcadusWebHelpProvider.kt`
- **Tests:** none
- **Strings:** none (URLs only)
- **VS Code:** A `docs` module in core with the same table and `urlFor(topic)`; the extension opens it with `vscode.env.openExternal`. Proposed: add `running` and `implementation` topics and use them from the Runs view and the implementation commands (a fix, recorded as a deliberate difference). Plan decision D11 decides whether the VS Code pages are separate; the base URL becomes a constant that D11 can change. The site is readable only by members of the JetBrains-Research organization (Kotlin README).
- **Acceptance:** Unit test: every topic id above returns its page, an unknown id returns `<base>/index.html`. In VS Code, the help button of the Issues view opens `<base>/troubleshooting.html`.
- **Owner:** E1
- **Plan status:** Changed

### XC-28 Help button per view and context help
- **Feature:** Every tool window tab declares a help topic: Overview `home`, Provenance `concepts`, Issues `troubleshooting`, Runs `declaring-artifacts`, Experiments `experiments`, Zotero `zotero-integration`; each idea Trajectory tab uses `ideation`. The tool window header has a help button `Documentation for This Tab` (description `Open the Acadus documentation page for the selected tab`) that opens the page of the selected tab, falling back to home. F1 inside a tab opens the same page. Dialogs declare their own topic (Initialize `quickstart`, Register Producer and Declare Artifact `declaring-artifacts`, Explain Freshness `troubleshooting`, Rewrite approval `binding-manuscript`, Overleaf connect `overleaf-sync`, Zotero search `zotero-integration`, Settings page `settings-reference`), and the Settings page and Zotero tab carry a link to their page (`Every setting, explained`).
- **Actions:** Acadus.Docs
- **Kotlin:** `ui/AcadusToolWindowFactory.kt` (`HELP_TOPIC`, `HelpTopicPanel`, `DocsForSelectedTabAction`), `ui/TrajectoryTab.kt`, `ui/*Dialog.kt`, `settings/AcadusConfigurable.kt`, `ui/ZoteroReferencesPanel.kt`
- **Tests:** none
- **Strings:** literals `Documentation for This Tab`, `Open the Acadus documentation page for the selected tab`
- **VS Code:** A `$(question)` button in each view's title bar (`view/title`, `when: view == acadus.<view>`) bound to `acadus.openDocsForView` with the view id as argument. VS Code has no F1 context help; the command palette entry `Acadus: Open Documentation` opens the home page. Dialog help becomes a link in each webview form.
- **Acceptance:** Click the help button in each Acadus view and verify the opened URL against the list above. Open the Initialize form: its help link opens `getting-started.html`.
- **Owner:** E4
- **Plan status:** Changed

### XC-29 Documentation command in the Help menu and the Acadus menu
- **Feature:** Action `Acadus Documentation` (description `Open the Acadus documentation in the browser`) opens the home page. It is registered in the Help menu after Help Topics, in Tools > Acadus, and in the tool window gear menu. The Overview footer links `Documentation`, `Settings`, `About Acadus`.
- **Actions:** Acadus.Docs
- **Kotlin:** `actions/OpenAcadusDocsAction.kt`, `ui/OverviewPanel.kt` (`footer`)
- **Tests:** none
- **Strings:** literals
- **VS Code:** Command `acadus.docs` titled `Acadus: Documentation`, Command Palette and the Help menu is not extensible by extensions, so place it in the Acadus view's `...` menu and the Overview footer.
- **Acceptance:** Run `Acadus: Documentation` from the Command Palette: the browser opens the documentation home.
- **Owner:** E1
- **Plan status:** Same

### XC-30 About Acadus dialog
- **Feature:** Dialog `About Acadus` with one `Close` button: bold `Acadus <version>` (version read from the packaged plugin descriptor), the sentence `Keeps a manuscript in sync with the code and data that produced it: provenance, staleness, regeneration, and reviewable prose rewrites.`, a `Documentation` link, a separator, `An internal JetBrains Research project, maintained on the side. It is not an officially supported product, and there is no dedicated support team behind it.`, `Issues and requests:` link `#acadus-plugin-support` (`https://jetbrains.enterprise.slack.com/archives/C0BL62HUXB6`), `Contributing:` link `github.com/JetBrains-Research/acadus`. Needs a project.
- **Actions:** Acadus.About
- **Kotlin:** `actions/AboutAcadusAction.kt`, `ui/AboutAcadusDialog.kt`
- **Tests:** none
- **Strings:** literals
- **VS Code:** Command `acadus.about` showing a modal information message or a small webview with the same text; version from `package.json`. Support and contribute links are repository constants.
- **Acceptance:** Run `Acadus: About Acadus`: the text above appears with the extension's version and working links.
- **Owner:** E5
- **Plan status:** Same

## Performance guards

### XC-31 Staleness snapshot and live computation rules
- **Feature:** `StalenessDetector` has three read paths with different costs. `statusFor(id, fresh=false)` returns the snapshot entry when present, else computes live; `fresh=true` always computes live (used by regeneration loops and Explain Freshness). `allStale()` always computes live for every artifact and replaces the snapshot. `lastKnownStale()` returns the snapshot without computing anything (empty before the first pass) and is the only one safe on the UI thread. `recomputeAfterChange(paths)` recomputes only the artifacts of producers affected by the changed paths and merges them into the snapshot. Writing a fingerprint drops the snapshot entries of that producer's artifacts so a stale snapshot can never hide a new fingerprint. Order of checks per artifact: no producer or fingerprint is `NEVER_PRODUCED`; output file missing is `OUTPUT_MISSING`; unsupported fingerprint version is `FINGERPRINT_VERSION`; inputs hash mismatch is `INPUT_CHANGED`; recorded output hash differs from the current one is `OUTPUT_DRIFTED`; for value artifacts a binding whose rendered text (trimmed) differs from the formatted value is `VALUE_MISMATCH`; else `NONE`.
- **Kotlin:** `engine/StalenessDetector.kt`
- **Tests:** StalenessDetectorTest, PerformanceGuardsTest, StalenessBenchmarkTest (opt-in, `ACADUS_BENCH=1`)
- **Strings:** `stale.inputChanged`, `stale.outputMissing`, `stale.neverProduced`, `stale.valueMismatch`, `stale.outputDrifted`, `stale.fingerprintVersion`, `stale.fingerprintVersion.explain`
- **VS Code:** Same service in core with the same four read paths; UI code may call only `lastKnownStale()` synchronously (lint rule suggested). Keep the benchmark as an opt-in test (10 producers, 20 artifacts, 20 CSV inputs matched by a glob, 5000 files in `.venv`, version 1 fingerprints).
- **Acceptance:** Unit tests port StalenessDetectorTest. Benchmark: with `ACADUS_BENCH=1` a pass over the Kotlin benchmark shape reports a per-pass time and finds no `INPUT_CHANGED`; record the number next to the Kotlin one.
- **Owner:** C2
- **Plan status:** Same

### XC-32 Tool window refresh coalescing
- **Feature:** The tool window never computes staleness on the UI thread. On `graphRebuilt`, `stalenessChanged`, `propagationCompleted`, `pdfStateChanged` and `knowledgeBaseChanged` it cancels pending refresh requests and schedules one on a pooled thread after 150 ms; that request computes `allStale()` and the Overview facts (stale count, PDF currency, knowledge base status; the last two are each wrapped so a failure leaves that fact unknown) and then updates Overview, Provenance and Issues on the UI thread (skipped if the project closed). On creation it first shows `lastKnownStale()` with unknown facts, then the live result. The Issues tab title shows `Issues (N)` when N is greater than 0. `propagationCompleted` also reloads the Runs tab; `graphRebuilt` and `stalenessChanged` do not.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt` (`refreshAll`, `REFRESH_DELAY_MS = 150`), `ui/OverviewPanel.kt` (`Facts.compute`)
- **Tests:** none
- **Strings:** none
- **VS Code:** The view data provider debounces change events by 150 ms, computes in the extension host without blocking (async, off the activation path), and shows the last snapshot first. Badge on the Issues view shows N.
- **Acceptance:** Fire 50 file change events within one second in a project with 5000 files in `.venv`: the editor stays responsive (no extension-host unresponsive warning) and the Issues view updates once, within about 150 ms plus the pass time, after the last event.
- **Owner:** E4
- **Plan status:** Same

### XC-33 Pass-level walk reuse and hash caches
- **Feature:** `FingerprintService.inPass { }` makes every inputs hash computed inside it share one project walk per fingerprint version (the `WalkOnce` tree), so a glob input is walked once per pass instead of once per artifact and signature. Nested passes join the outer one; a pass is per thread. File hashes are cached by path, modification time and size (`DiskTree`), and by path and modification stamp for virtual files; a hash of a file modified within the last 2000 ms is not kept (racy window). All caches are cleared when they exceed 20000 entries at the end of a pass; keys carry the modification time, so clearing costs only a rehash. Formatted values are cached per file path, selector and format against the file's modification stamp, shared across instances, cleared above 20000 entries. Hashes are identical with and without a pass.
- **Kotlin:** `engine/FingerprintService.kt`, `engine/runformat/ProjectTree.kt` (`DiskTree`, `WalkOnce`, `VfsTree`)
- **Tests:** PerformanceGuardsTest (`testInputsHashesInsideAPassEqualTheHashesOutsideIt`, `testAPassSeesAFileAddedAfterThePreviousPass`), RunFormatFixturesTest
- **Strings:** none
- **VS Code:** Same structure in core: a `ProjectTree` seam (already an interface in the plan) with a disk implementation keyed by `(path, mtimeMs, size)`, a per-pass walk memo, the 2 s racy window and the 20000 entry cap. Hashing uses streaming reads in 64 KiB chunks off the event loop (worker thread or async I/O), never `readFileSync` in handlers.
- **Acceptance:** Port both PerformanceGuardsTest cases; add a test that a file written 100 ms ago is rehashed on the next call and one written 5 s ago is served from the cache; add a test that the cache is dropped past 20000 entries and hashes stay equal.
- **Owner:** C1
- **Plan status:** Same

### XC-34 Glob walk ignore list and symlinks
- **Feature:** Walks that feed fingerprint version 2 skip the names `.git`, `.hg`, `.svn`, `CVS`, `_svn`, `__pycache__`, `.DS_Store`, `vssver.scc`, `vssver2.scc` and files ending in `.pyc`, `.pyo`, `.rbc`, `.yarb`, `~`, and do not enter symbolic links to folders. Version 1 walks (needed only to check old fingerprints) use the IDE's own listing with the IDE's ignore setting. Paths are project-relative with `/` and sorted by UTF-16 code unit.
- **Kotlin:** `engine/runformat/ProjectTree.kt` (`FileNames`), `engine/runformat/InputsHash.kt`
- **Tests:** RunFormatFixturesTest, FingerprintServiceTest
- **Strings:** none
- **VS Code:** Core `DiskTree` port. The version 1 walk has no IDE to read from; fixtures decide what it must reproduce (see Unclear behaviour).
- **Acceptance:** Fixture test: a tree with `.venv`-like folders, `__pycache__`, a symlinked folder and `*.pyc` files hashes equal to the acadus-exp fixture value.
- **Owner:** C1
- **Plan status:** Same

### XC-35 `.tex` file discovery cache
- **Feature:** `TexFiles.all()` returns the project's `.tex` files in walk order, found once and kept until a file or folder is created, deleted, moved or renamed (content changes do not invalidate it). The walk skips hidden folders, `node_modules`, `__pycache__`, `site-packages`, folders excluded in the IDE, and any folder containing `pyvenv.cfg`. Root detection, binding parsing, SyncTeX and the PDF preview all use it. `structureStamp()` is a cache key for callers.
- **Kotlin:** `engine/latex/TexFiles.kt`, `engine/latex/LaTeXProjectService.kt`
- **Tests:** PerformanceGuardsTest (`testTexFilesFollowsCreatedFilesAndSkipsVirtualenvsAndExcludedFolders`), LaTeXProjectServiceTest
- **Strings:** none
- **VS Code:** Core service backed by `workspace.findFiles('**/*.tex', exclude)` or a watcher-fed index. The IDE-excluded folders map to `files.exclude` and `search.exclude`. Invalidate on create, delete and rename events only.
- **Acceptance:** Port the test: a venv with `pyvenv.cfg` containing a `.tex` file and a `build/` excluded by `files.exclude` are not listed; creating `paper/intro.tex` adds it; deleting it removes it; editing it does not re-walk (assert a counter on the walker).
- **Owner:** C3
- **Plan status:** Same

### XC-36 Cancellable graph rebuild
- **Feature:** A rebuild reads the manifest and parses manuscripts inside a non-blocking read action when it runs off the UI thread, so a pending write (typing) cancels and restarts it; the read block has no side effects. On the UI thread or inside a read action it runs as is. After parsing it recomputes interpreter signatures (interpreter version output cached per interpreter path for the session), loads fingerprints from `graph.json` entry by entry, saves the cache, and publishes problems. The legacy environment signature is computed first.
- **Kotlin:** `engine/ProvenanceGraphService.kt` (`readCancellably`, `rebuild`)
- **Tests:** ProvenanceGraphServiceTest
- **Strings:** none
- **VS Code:** No read-action concept. Proposed: rebuild is async with a cancellation token; a newer file event cancels the in-flight rebuild and restarts it, and parsing reads file contents through the editor's open document text when a file is dirty.
- **Acceptance:** Start a rebuild over a large fixture, trigger a second event: the first rebuild stops (token cancelled) and only one result event is emitted.
- **Owner:** C2
- **Plan status:** Changed

### XC-37 No background work without a manifest
- **Feature:** A project is tracked only when `.acadus/manifest.yaml` exists; a bare `.acadus/` folder (which the graph cache creates) does not count. Without a manifest: no graph rebuild, no staleness pass, no compile at startup, no focus refresh, no run or experiment resume. Only the startup suggestions (XC-12, XC-13) and the first-run wizard (XC-53) run, and the file listener starts the work when `manifest.yaml` appears.
- **Kotlin:** `engine/AcadusProjectDetector.kt`, `startup/AcadusStartupActivity.kt`, `startup/AcadusVfsListener.kt`, `startup/AcadusActivationListener.kt`
- **Tests:** PerformanceGuardsTest (`testOnlyAManifestMakesAProjectOneToTrack`)
- **Strings:** none
- **VS Code:** Activation event `workspaceContains:.acadus/manifest.yaml`. A workspace without a manifest activates the extension only through a command, and then does nothing in the background. When a manifest is created later, a file watcher activates the tracking pipeline.
- **Acceptance:** Open a folder with only `.acadus/graph.json`: no Acadus processes are spawned and no output-channel activity except the activation line. Create `manifest.yaml`: the graph builds within a second.
- **Owner:** E1
- **Plan status:** Same

### XC-38 Refresh on window focus
- **Feature:** When the IDE frame gains focus, for each open project with a manifest and on a pooled thread, the folders the graph reads and writes are refreshed asynchronously: the project root and `.acadus/` shallowly (children only), the parent folder of each artifact path and each input file shallowly, and each input folder or glob's fixed prefix recursively. The project root is never refreshed recursively. Changes the refresh finds arrive as file events (XC-70), so nothing here hashes. This closes the gap of files changed on disk while the IDE was in the background (for example results copied back from a cluster).
- **Kotlin:** `startup/AcadusActivationListener.kt`
- **Tests:** none
- **Strings:** none
- **VS Code:** `window.onDidChangeWindowState` with `focused === true`: stat the same set of folders (not a recursive scan of the root) and compare modification times against the last known values, emitting synthetic change events for files that differ. VS Code's own watcher covers most cases; keep this for remote and network drives.
- **Acceptance:** With the window unfocused, `cp` a new CSV into a glob input folder, then focus the window: within a second the producer is marked stale. A file added outside any declared folder triggers nothing.
- **Owner:** E1
- **Plan status:** Same

### XC-39 Editor provider guards (hover, annotator, inlay hints)
- **Feature:** Value decorations parse only elements shorter than 256 characters (`MAX_MACRO_LENGTH`) before building their text, because annotators visit every element up to the file; text matching is on the exact macro `\acadusvalue{id}` with an id of letters, digits and underscore. A value's formatted text is cached per file stamp (XC-33), so highlighting does not re-read the output file on each pass. Lookups of artifacts that do not exist, are not value artifacts, or cannot be read skip silently (no error is shown).
- **Kotlin:** `ui/LaTeXValueAnnotator.kt`, `ui/LaTeXValueInlayHintsProvider.kt`, `ui/LaTeXValueDocumentationProvider.kt`, `ui/LaTeXProvenanceLineMarkerProvider.kt`
- **Tests:** LaTeXStaleArtifactInspectionTest (inspection only)
- **Strings:** `provenance.*`, `inspection.*`
- **VS Code:** Providers work from the binding index kept by the graph (not by re-parsing the document on every call), run with cancellation tokens, and never use synchronous file reads. Inlay hint text is `= <value>`; hover shows `<id> = <value>` and the artifact path, or `value not yet computed` with a pointer to Regenerate All.
- **Acceptance:** Open a 5000-line `.tex` file with 200 bindings: typing in it shows no provider timing above 50 ms in the extension host profile; hovering `\acadusvalue{acc}` shows the value; removing the output file shows `value not yet computed`.
- **Owner:** E2
- **Plan status:** Same

### XC-40 PDF rendering guards
- **Feature:** PDFs load off the UI thread; the current document stays on screen until the new one is ready; a slow load that a newer one overtook is dropped. Pages render on one daemon thread per preview (the PDF library is not thread safe, and documents are closed on that thread). Pages render at display density times 2.5. The page cache is an LRU of at most 12 pages and a byte budget (4 bytes per pixel), always keeping the two newest pages; the budget is 128 MB in the working tree and 192 MB in commit d4e8d2c and the CHANGELOG. A cache is dropped when the preview has been hidden for 30 s. Every cache clear bumps an epoch so a render that started earlier cannot write into the new cache. Open `.tex` split editors each have their own panel and cache.
- **Kotlin:** `ui/latex/PdfPreviewPanel.kt`, `ui/latex/AcadusPdfPreviewEditor.kt`
- **Tests:** none
- **Strings:** none
- **VS Code:** The pdf.js viewer in a webview renders in the webview process; keep the invariants as budgets: a bounded page cache (pages and bytes), a hidden-for-30-s trim (`onDidChangeViewState`), reload without blanking the visible page, and an epoch check so a late render does not paint an old document. The numeric budgets are a starting point and are measured in I2.
- **Acceptance:** Open a 200-page PDF, scroll through it, then switch to another tab for 31 s: webview memory returns near its idle level. Recompile while scrolled: the old page stays until the new PDF is ready and the scroll position is kept.
- **Owner:** E3
- **Plan status:** Same

### XC-41 SyncTeX request guards
- **Feature:** Forward SyncTeX reads the caret line on the UI thread and then runs on a separate thread after a 200 ms debounce (a newer request cancels the pending one). A request for the same line against the same PDF file version (path and modified time) is skipped unless the trigger was a caret move. The root document lookup is cached while the `.tex` structure stamp and the two files' modification stamps are unchanged. Results are cached in an LRU of 512 entries keyed by tex path, line and PDF modified time. `synctex` availability is probed once per session (`synctex help`, availability means exit code other than 127) and cached; it fails closed when the process cannot start. Calls assert they are not on the UI thread. Inverse sync runs on a pooled thread per double click.
- **Kotlin:** `engine/latex/SyncTeXService.kt`, `ui/latex/AcadusLaTeXEditorWithPreview.kt`
- **Tests:** none
- **Strings:** none
- **VS Code:** Same: debounce 200 ms, skip duplicate (line, pdf version), LRU of 512, availability probe cached for the session. `synctex` runs through `ProcessRunner` with a 5 s timeout.
- **Acceptance:** Scrolling within one source line triggers at most one `synctex view` process (count with a fake `synctex` that logs calls); moving the caret to another line triggers one call after 200 ms.
- **Owner:** E3
- **Plan status:** Same

### XC-42 Single-flight compile
- **Feature:** Only one compile runs per project at a time (an atomic flag). A second request while one runs is dropped (the background-task variant) or returns null (the blocking variant used by the MCP tool). The compile-inputs state is written only after a compile succeeds. Notifications are de-duplicated (XC-15, XC-16).
- **Kotlin:** `engine/latex/LaTeXPdfSyncService.kt`
- **Tests:** none
- **Strings:** none
- **VS Code:** A per-folder mutex in core; the blocking variant returns a `busy` result that the MCP tool reports.
- **Acceptance:** Start two compiles in quick succession: one latexmk process runs; the second request returns busy (MCP) or is ignored (command).
- **Owner:** C3
- **Plan status:** Same

### XC-43 One run per producer at a time
- **Feature:** The built-in runner takes a process-wide lock per `<project path, producer id>` before it claims a run id and starts the process, so two runs of one producer take turns and cannot read each other's half-written outputs. The run id is claimed (a unique prefix in `.acadus/runs/`) before the process starts, so a second IDE window or acadus-exp cannot take the same name. An empty placeholder record left by a run that died first is removed.
- **Kotlin:** `adapters/ExecutionService.kt`
- **Tests:** ExecutionServiceTest
- **Strings:** none
- **VS Code:** Same lock in core. Two VS Code windows on one project cannot share the in-process lock, so the unique-prefix claim must use an exclusive file create.
- **Acceptance:** Start two runs of the same producer concurrently: they run one after the other and write distinct records.
- **Owner:** C5
- **Plan status:** Same

### XC-44 Tab polling timers
- **Feature:** The Runs and Experiments tabs re-read their files every 4 s only while the tab is showing and a run or experiment is active (checked from record files on a pooled thread, no process started), plus on `runsChanged` and `experimentsChanged` events. File reads for these tabs never run on the UI thread. Experiments reload on `runsChanged` only while showing and while any experiment is running.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt` (`RunsPanel`), `ui/ExperimentsPanel.kt`, `adapters/exp/RunMonitorService.kt` (`hasActiveRecords`)
- **Tests:** none
- **Strings:** none
- **VS Code:** Webview views poll with `setInterval(4000)` in the extension host only while `view.visible` and a run is active; otherwise they rely on events and file watchers.
- **Acceptance:** With the Runs view hidden and a run active, no record reads occur (count with a fake file system); with it visible they occur every 4 s; after the run ends polling stops.
- **Owner:** E4
- **Plan status:** Same

### XC-45 Run polling back-off
- **Feature:** Following an acadus-exp run polls `status` starting at 500 ms, multiplying by 1.6 up to 5 s; while the host of a remote target cannot be reached (`host-unreachable`, `auth-failed`, `host-key`) the cap is 30 s and those polls do not count as failures. Other failures count; 30 consecutive failures end the watch and leave the run as it is. A cancel request is sent once; after it, the watch waits up to 90 s for the run to settle. Logs are read in chunks of 65536 bytes with an offset. Each acadus-exp command times out after 120 s in the watcher, 60 s by default elsewhere.
- **Kotlin:** `adapters/exp/RunWatcher.kt`, `adapters/exp/AcadusExpCli.kt`
- **Tests:** AcadusExpRunnerTest, RunMonitorServiceTest
- **Strings:** none
- **VS Code:** Same policy in core; tests set a fast policy as `RunWatcher.defaultPolicy` does.
- **Acceptance:** With a fake acadus-exp that answers `host-unreachable` for 40 polls then `finished`, the watch keeps polling (no failure notification) and ends `finished`; with 30 plain failures it gives up with `Lost contact with run <id>`.
- **Owner:** C5
- **Plan status:** Same

### XC-46 Process timeouts and limits
- **Feature:** Numeric limits of external processes and caches, collected: producer run `Execution timeout (seconds)` default 300 (`AcadusSettings.executionTimeoutSeconds`, also used for compiles); LaTeX engine probe 5 s; biber and bibtex probe 30 s; `lipo` and thin-copy steps 120 s; acadus-exp default 60 s, `--version` 20 s, watcher commands 120 s, uv install 10 minutes; acadus-kb `--version`, `hasCommand` and `helpMentions` probes 20 s; SyncTeX probe 5 s; git calls from `GitHead` 15 s each, with `--no-optional-locks`, output to a temp file so a stalled git cannot block the wait; Claude CLI version probe and headless probe have their own timeouts in the engine (`VERSION_TIMEOUT_MS`, `PROBE_TIMEOUT_MS`); implement jobs 60 minutes and 10 USD by default; auto-regenerate on save only when the producer's last finished run took at most `autoRegenMaxSeconds` (default 30). On a timeout the process is killed, and the timeout is reported as a timeout, not as an ordinary failure.
- **Kotlin:** `adapters/ExecutionService.kt`, `engine/latex/LaTeXToolchainCheck.kt`, `engine/latex/BiberThinCopy.kt`, `adapters/exp/AcadusExpCli.kt`, `adapters/exp/AcadusExpInstaller.kt`, `adapters/kb/AcadusKbCli.kt`, `engine/latex/SyncTeXService.kt`, `adapters/GitHead.kt`, `agents/claudecli/ClaudeCliEngine.kt`, `settings/AcadusSettings.kt`
- **Tests:** ExecutionServiceTest, GitHeadTest, ClaudeCliEngineTest
- **Strings:** `execution.timeout`
- **VS Code:** `ProcessRunner` seam takes `timeoutMs` and a cancellation token; each caller passes the number above; timeouts surface as a typed result. Names of the VS Code settings come from settings.md.
- **Acceptance:** Table-driven test: for each caller, a fake process that never exits is killed after its limit and the caller reports a timeout.
- **Owner:** E1
- **Plan status:** Same

## Startup behaviour

### XC-47 Activation sequence
- **Feature:** On project open (a background coroutine, after the project is up) the plugin runs in this order. Always: subscribe the file listener (XC-70) to the project. Without a manifest: `maybePromptInit` (XC-12), `maybeSuggestTexify` (XC-13), `maybeShowSetupWizard` (XC-53), then stop. With a manifest: rebuild the graph; compute `allStale()`; publish `graphRebuilt`, and `stalenessChanged` when the list is not empty; resume in-flight runs and experiments asynchronously (XC-49); `maybePromptInit`; `maybeSuggestTexify`; `maybePromptMissingValuesFile` (XC-14); arm the Overleaf auto-pull when a remote is set and the interval is above 0 (XC-50); `maybeShowSetupWizard`; `maybeCompileIfNoPdf` (XC-51, skipped in unit tests and headless runs). A second startup hook (`ImplementationStartup`) subscribes to git repository changes (XC-52). Per-project settings are seeded from application settings on first access (`ensureSeeded`). Several open projects are independent; the focus listener and the auto-regenerate listener (XC-38, XC-72) iterate over all open projects.
- **Kotlin:** `startup/AcadusStartupActivity.kt`, `ui/implementation/ImplementationStartup.kt`, `settings/AcadusProjectSettings.kt`
- **Tests:** none (PerformanceGuardsTest covers the manifest gate only)
- **Strings:** none
- **VS Code:** `activate()` registered for `workspaceContains:.acadus/manifest.yaml` and explicit commands; one `AcadusWorkspace` container per workspace folder runs the same sequence per folder. Heavy modules (tree-sitter WASM, pdf.js, zod schemas) load lazily after the graph is up. The container is created before any provider registers so providers never see a half-built workspace.
- **Acceptance:** Open the iris-classification example: the Acadus output channel logs, in order, listener attached, graph rebuilt (producers and bindings counted), staleness computed, runs and experiments check, then the optional prompts. Open a folder with no manifest and a command-only activation: only the listener and the suggestion logic run.
- **Owner:** E1
- **Plan status:** Same

### XC-48 Project detection
- **Feature:** `isEnabled(dir)` is true when `<dir>/.acadus` exists (used for the Initialize suggestion). `hasManifest(project)` is true when `.acadus/manifest.yaml` is found through the virtual file system or as a plain file; it is false for a disposed project. Background work gates on `hasManifest` (XC-37). The Overview tab, the MCP initialize check, the knowledge base setup and the implementation and trajectory actions gate on `isEnabled` (the folder exists), so a project with a bare `.acadus/` counts as an Acadus project there and as untracked for background work.
- **Kotlin:** `engine/AcadusProjectDetector.kt`
- **Tests:** PerformanceGuardsTest
- **Strings:** none
- **VS Code:** `AcadusProjectDetector` in core over the file system seam; the context key `acadus.hasManifest` (set by the shell) drives `when` clauses and view welcome content.
- **Acceptance:** Unit test with a temp dir: `.acadus/graph.json` only gives `isEnabled` true and `hasManifest` false; adding `manifest.yaml` flips the second.
- **Owner:** E1
- **Plan status:** Same

### XC-49 Resume in-flight runs and experiments
- **Feature:** On open with a manifest, run and experiment follow-up start on a pooled thread, so opening never waits for acadus-exp. Runs: only if `.acadus/jobs/` holds at least one `*.json` handle; the runner must be acadus-exp and the executable found; `runs --active --limit 0` is asked (an acadus-exp without `--active` answers with a usage error and no JSON line, then `status` is used); each run that is queued or running and not already followed gets a cancellable background task titled `Acadus: run <id> (<state>)` with Cancel in the task view; `lost` runs are shown in the Runs tab and not followed. Experiments: only if `.acadus/experiments/` exists; running ones (from `.acadus/experiments/*.state.json`) are followed with the same back-off. A run is followed by at most one watcher (a tracked-id set). Ending a followed run raises XC-11.
- **Kotlin:** `adapters/exp/RunMonitorService.kt`, `adapters/exp/ExperimentService.kt`, `adapters/exp/RunWatcher.kt`
- **Tests:** RunMonitorServiceTest (13 cases: no job files asks nothing, resume once, built-in runner and missing acadus-exp resume nothing, follow to end, cancel from task view and tab, refresh, old acadus-exp without `--active`), ExperimentServiceTest
- **Strings:** literals
- **VS Code:** `withProgress` tasks with cancellation (Cancel sends `acadus-exp cancel`); same cheap file checks before any process starts.
- **Acceptance:** Port RunMonitorServiceTest. End to end with the fake acadus-exp: start a detached run, reload the window: a progress task for the run appears within a few seconds and ends with XC-11.
- **Owner:** C5
- **Plan status:** Same

### XC-50 Overleaf auto-pull scheduler
- **Feature:** If the project has an Overleaf remote and `overleafAutoPullMinutes` is above 0 (label `Auto-pull interval (minutes, 0 = manual only)`), a timer on a pooled thread pulls every interval, starting one full interval after open. A pull only runs when the adapter is configured; it never pushes; conflicting files are left untouched; when a pull succeeds and changes files, the graph is rebuilt. The timer stops when the project closes. A change of the interval takes effect at the next project open (no re-arm).
- **Kotlin:** `startup/OverleafAutoPullScheduler.kt`, `adapters/OverleafSyncAdapter.kt`
- **Tests:** none
- **Strings:** `settings.overleaf.autoPull`
- **VS Code:** Timer in the extension host per folder; re-arm when the setting changes (a deliberate improvement; record in PORT_NOTES). Push stays manual.
- **Acceptance:** With a fake Overleaf remote and interval 1: after about a minute a pull runs and a file added on the remote appears locally; a conflicting local edit is left untouched and no push occurs.
- **Owner:** C7
- **Plan status:** Same

### XC-51 Compile at startup when the PDF is missing
- **Feature:** After startup, silently and without a dialog, if the project has a LaTeX root document and no same-named `.pdf` next to it, a compile is started in the background (single-flight, XC-42). It does not run in unit-test or headless mode. A project with no LaTeX manuscript does nothing.
- **Kotlin:** `startup/AcadusStartupActivity.kt` (`maybeCompileIfNoPdf`), `engine/latex/LaTeXPdfSyncService.kt` (`compileIfPdfMissing`, `hasCompiledPdf`)
- **Tests:** none
- **Strings:** progress title `Compiling LaTeX manuscript…`
- **VS Code:** Same rule on activation with a manifest. Proposed guard: skip when `latexmk` is missing (XC-63) instead of showing a failure on every open.
- **Acceptance:** Clone the iris-classification example without its PDF and open it: a compile runs and `main.pdf` exists afterwards; with the PDF present nothing compiles.
- **Owner:** E3
- **Plan status:** Same

### XC-52 Merged branch offer
- **Feature:** When the project's git repository changes (commit, checkout, merge), on a pooled thread each approved plan that has an implementation record and has not been offered in this session is checked with `isMerged`; a merged one raises the notification `The branch of plan <id> is merged.` with the button `Mark plan implemented`. Each plan is offered at most once per session; a failure to check counts as not merged.
- **Actions:** Acadus.Implementation.MarkImplemented
- **Kotlin:** `ui/implementation/ImplementationStartup.kt`, `ui/implementation/ImplementationFlows.kt` (`offerMerged`)
- **Tests:** none (ImplementationFlowTest covers `isMerged`)
- **Strings:** literals
- **VS Code:** Subscribe to the built-in git extension's repository state change event (`vscode.git` API `onDidChangeState` or `onDidCheckout`); same once-per-session set.
- **Acceptance:** Approve and implement a plan on a branch (fake agent), merge the branch in the terminal: within a few seconds the notification appears; merging again does not repeat it in the same session.
- **Owner:** E6
- **Plan status:** Same

### XC-53 First-run setup wizard
- **Feature:** The first time any project opens after install (application-level flag `setupWizardShown`, set to true before the dialog is shown, so Skip and a crash both count as shown) a modal two-page wizard `Welcome to Acadus` opens (not in tests or headless). Page 1 lists six features (provenance graph, staleness detection, regenerate and propagate, AI assisted rewrite, citation checking (ARS), Overleaf sync) and says that the next page sets defaults every new project starts from. Page 2 holds the AI rewrite group (backend, HTTP endpoint, model, API key, Claude CLI path and model, with a Claude CLI Validate button that runs the engine check), a `LaTeX` group (engine with a Validate button and an install link to the OS distribution page), and an optional Overleaf git token. Buttons: `Skip Setup` (cancel), `Back`, `Next` which becomes `Finish`. Finish copies the entered values into the application settings (the rest of the state is kept), stores a non-blank API key in the password safe through the project's config service, and stores a non-blank Overleaf token as the default token. The dialog is not resizable and 600 by 480.
- **Kotlin:** `ui/AcadusSetupWizardDialog.kt`, `startup/AcadusStartupActivity.kt`, `settings/AcadusSettings.kt`, `settings/OverleafCredentials.kt`, `engine/latex/LaTeXToolchainCheck.kt`
- **Tests:** none
- **Strings:** literals; validation dialogs `Acadus: LaTeX toolchain check`, `Acadus: Claude CLI check`
- **VS Code:** Plan: walkthrough (`contributes.walkthroughs`) instead of a modal. Proposed walkthrough steps: (1) what Acadus does, (2) choose the rewrite engine and validate it (command that runs the engine check), (3) choose the LaTeX engine and validate it, (4) optional Overleaf token (stored in SecretStorage), (5) Initialize the project. Opens automatically once per install (`globalState` flag set when shown). Choices write to user settings and SecretStorage.
- **Acceptance:** On a clean profile, the walkthrough opens once; completing step 2 with a fake `claude` writes the engine setting; the API key is in SecretStorage and not in any settings file. A second window or reload does not reopen it.
- **Owner:** E5
- **Plan status:** Changed

### XC-54 New Project wizard entry
- **Feature:** The New Project wizard offers `Acadus Research Project` with options: paper template (plain or one of six venues, default plain), create example producer script (default on), initialize git (on), add acadus-exp to `requirements.txt` (on), connect to Overleaf (off). After scaffolding into the folder with manuscript folder `paper`, it records `manuscriptRoot = paper/` and the template id in the project settings, optionally opens the Overleaf connect dialog and stores the URL and token and ignores the shadow clone, rebuilds the graph, opens the manuscript and starts a compile.
- **Kotlin:** `newproject/AcadusProjectGenerator.kt`, `engine/ProjectScaffolder.kt`
- **Tests:** ProjectScaffolderTest
- **Strings:** literals
- **VS Code:** VS Code has no New Project wizard (plan): Initialize Research Project runs in the open folder with the same option set (the Initialize form carries these options); Proposed: a command `Acadus: Create Research Project…` that asks for a folder, creates it, opens it, and runs Initialize with the options. After initialization open `main.tex` and compile.
- **Acceptance:** Run Initialize with the example producer and git options on an empty folder: `.acadus/`, `paper/main.tex`, an example script and a git repository exist, `manuscript root` is `paper/` in the workspace settings, the manuscript opens and a PDF is built.
- **Owner:** E5
- **Plan status:** Changed

## Onboarding and the tool window shell

### XC-55 Get Started checklist
- **Feature:** A banner at the top of the Overview for new projects, titled `Get Started with Acadus`, with a `Hide` button (stores `onboardingDismissed`). Seven steps, each with a check mark (`✓` done in green, `○` open) and an action link: (1) `Initialize the project`, link `Initialize…`, done when `.acadus/manifest.yaml` exists; (2) `Register a producer`, link `Register…`, done when the graph has a producer (the link first asks for a Python file, since the action needs one); (3) `Bind a value in the manuscript`, done when the graph has a binding, no link; (4) `Regenerate (run a producer)`, link `Regenerate`, done when `onboardingPropagated` is set (by `propagationCompleted`); (5) `Approve a rewrite`, done when `onboardingApproved` is set (by the first applied rewrite); (6) `Compile the PDF (LaTeX projects)`, done when `onboardingCompiled` is set (by the first successful compile or `pdfStateChanged`); (7) `Start a literature knowledge base (optional)`, link `Set up…`, done when a knowledge base is present, never keeps the checklist open by itself. The banner hides itself when dismissed or when steps 1 to 6 are all done. It refreshes on `graphRebuilt`, `propagationCompleted`, `pdfStateChanged`. Links run their action with the project in the data context (an earlier version passed none and every link did nothing).
- **Actions:** Acadus.InitializeProject, Acadus.RegisterProducer, Acadus.RegenerateAllStale, Acadus.KnowledgeBase.SetUp
- **Kotlin:** `ui/GetStartedPanel.kt`, `ui/OverviewPanel.kt`, `settings/AcadusProjectSettings.kt`
- **Tests:** GetStartedPanelTest (`testStepLinksRunActionsWithTheProject`, `testChosenScriptIsPassedToTheAction`)
- **Strings:** literals
- **VS Code:** A Get Started section at the top of the Overview view (plan) rendering the same seven steps with live state; flags (`onboardingDismissed`, `onboardingPropagated`, `onboardingApproved`, `onboardingCompiled`) in workspace state. The Register link opens a file picker limited to `.py`, then runs `acadus.registerProducer` with that file. The same steps also appear as walkthrough items (XC-53).
- **Acceptance:** In a fresh initialized project the banner shows 1 done and 5 open (6 and 7 depend on state). Register a producer, regenerate, approve a rewrite, compile: each step turns to `✓` without reopening the view and the banner disappears after step 6. `Hide` hides it for the workspace across reloads.
- **Owner:** E4
- **Plan status:** Same

### XC-56 Interactive learning course
- **Feature:** The plugin ships a registration stub for an IDE Features Trainer course: the optional `training` dependency is declared, the extension registration is commented out, and the course class is a commented skeleton with two planned lessons (`From script to paper`, `Keep the PDF honest`). Nothing is shown to the user.
- **Kotlin:** `ift/AcadusLearningCourse.kt`, `META-INF/acadus-ift.xml`
- **Tests:** none
- **Strings:** none
- **VS Code:** Plan: walkthrough steps, "smaller". The planned lessons map to two walkthroughs: first change, regenerate, approve; second compile and preview. There is no behaviour to port, only the planned content.
- **Acceptance:** The extension contributes a walkthrough whose steps match XC-55 steps 2 to 6 and complete on the corresponding events.
- **Owner:** E1
- **Plan status:** Changed

### XC-57 Tool window shell
- **Feature:** One tool window `Acadus`, anchored on the right, with the Acadus icon (`acadusToolWindow.svg`, dark variant), always available (also in projects without a manifest). Header tabs in this order, none closable: `Overview`, `Provenance`, `Issues` (title `Issues (N)` when N is above 0), `Runs`, `Experiments`, `Zotero`. Idea Trajectory tabs are added as extra closable tabs, one per idea, replaced when the same idea opens again. Overleaf lives in the Overview and the skill registry in its dialog, so the header stays short. Each tab is wrapped so it reports its help topic (XC-28). Tab selection is not persisted by the plugin; the platform restores the last selected tab.
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`, `ui/TrajectoryTab.kt`, `AcadusIcons.kt`, `plugin.xml`
- **Tests:** none
- **Strings:** `toolWindow.title`, `toolWindow.provenanceTree`, `toolWindow.staleList`, `toolWindow.runs`, `toolWindow.skillRegistry`, `toolWindow.explainFreshness`, `toolWindow.exportRun`, `toolWindow.goToManuscript`, `toolWindow.propagateFromOutputs` (some keys are unused today; `toolWindow.emptyState` is unused)
- **VS Code:** An activity bar view container `Acadus` with views Overview, Provenance, Issues, Runs, Experiments, Zotero in this order (plan: views in the sidebar), trajectory in an editor-area webview per idea. Issues badge shows N. Views show welcome content when no manifest exists.
- **Acceptance:** The Acadus icon appears in the activity bar; the six views appear in order; opening a trajectory twice for one idea reuses one editor tab; the Issues badge equals the count of rows.
- **Owner:** E4
- **Plan status:** Same

### XC-58 Header buttons and gear menu
- **Feature:** Header buttons: `Regenerate All Stale Artifacts` (play) and the help button (XC-28). Gear menu: `Check Citations (ARS)`, `Reindex Provenance Graph`, a separator, `Open Acadus Settings…`, `Acadus Documentation`, `About Acadus…`. Context menus: Provenance (on a producer or artifact) `Explain Freshness…`, `Propagate from Current Outputs`, and with acadus-exp `Regenerate on Target…` and `Check Target…`; double click opens the node (producer script or manifest, input file, artifact binding or output, binding location). Issues (on a stale row) `Explain Freshness…`, `Go to Manuscript`, `Propagate from Current Outputs`; double click opens the artifact or the unbound artifact, the unknown id's binding, or the manifest for a manifest problem. Runs `Cancel Run` (enabled for active runs), `Refresh Status`, `Export Run for acadus-kb`; double click opens stderr (else stdout) of the run. Experiments list `Run...`, `Cancel`, `Aggregate`, `Open Experiment File`, `Record Result...`, `Idea Trajectory`; comparison `Promote to manuscript...`; runs `Open Logs`, `Promote this run's value...`. Menus open on press (macOS and Linux) and release (Windows).
- **Actions:** Acadus.RegenerateAllStale, Acadus.CheckCitations, Acadus.ReindexProject, Acadus.OpenSettings, Acadus.Docs, Acadus.About, Acadus.PropagateFromOutputs
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`
- **Tests:** none
- **Strings:** `action.regenerateAll`, `action.checkCitations`, `action.reindex`, `action.openSettings`, `toolWindow.explainFreshness`, `toolWindow.exportRun`, `toolWindow.propagateFromOutputs`, `toolWindow.goToManuscript`
- **VS Code:** `view/title` entries for the play button on the Overview and Issues views and the help button on all; the `...` menu of the Acadus container holds the gear items; `view/item/context` carries the context menus. Platform popup timing is not needed.
- **Acceptance:** Every item above is present in the same view and has the same effect as its Kotlin counterpart (see actions.md for ids).
- **Owner:** E4
- **Plan status:** Same

### XC-59 Empty and loading states
- **Feature:** Exact empty-state strings: Provenance `No producers declared yet` with link `Register a producer`; Issues `Everything is up to date` and `Nothing is stale, unbound, or broken.`; Runs `No runs yet` and `Regenerating an artifact runs its producer and records the run here.`; Experiments `No experiments` with `An experiment is a file in .acadus/experiments/. See the documentation.`, `No runs planned`, `Nothing to compare yet`; Zotero `Loading libraries…`, `No libraries`, `Zotero isn't reachable` with `Start the Zotero app and turn on Settings > Advanced > Allow other applications`, links `Retry` and `Connection settings`, `Pick a collection on the left`, `or search the library above.`, `No references added yet` with `Add papers from a collection or a search above.`, search field hint `Search title, author, year`; Overview without `.acadus/`: `This project is not an Acadus project yet`, the text `Initializing creates .acadus/ with the manifest, a manuscript from a plain or venue template, and the instructions AI agents need. Nothing existing is overwritten.`, button `Initialize Research Project…`, link `Getting started`; Overview status line variants (`N manifest problem(s); see the Issues tab`, `N artifact(s) out of date` with `Regenerate all`, `Every result in the manuscript is up to date`, `No results declared yet` with `Register a producer…`, `The PDF is out of date with the propagated values`).
- **Kotlin:** `ui/AcadusToolWindowFactory.kt`, `ui/ExperimentsPanel.kt`, `ui/ZoteroReferencesPanel.kt`, `ui/OverviewPanel.kt`
- **Tests:** none
- **Strings:** literals
- **VS Code:** `viewsWelcome` for static states and webview text for dynamic ones, same wording.
- **Acceptance:** For each state, produce it in a fixture and compare the visible text with the list.
- **Owner:** E4
- **Plan status:** Same

### XC-60 Event bus
- **Feature:** One project-level topic `Acadus Events` with these events: `graphRebuilt`; `stalenessChanged(staleStatuses)`; `propagationCompleted`; `runsChanged` (any runner; may come from a background thread); `experimentsChanged` (same); `pdfStateChanged`; `knowledgeBaseChanged` (same); `compilationFailed(log)`. Publishers: startup, file listener, `Reindex`, MCP rebuilds (`rebuildGraph`), manifest writes, propagation (two sites), run and experiment services, the acadus-exp runner, the knowledge base service, the compile service. Subscribers: the tool window (refresh on graph, staleness, propagation, pdf and knowledge base changes), Runs and Experiments tabs, Get Started (graph, propagation, pdf), the PDF editor (propagation sets the stale banner after an `isPdfCurrent` check on a pooled thread; `pdfStateChanged` loads a PDF that was not yet present). `compilationFailed` has no subscriber in the plugin.
- **Kotlin:** `engine/AcadusEvents.kt` and the publishers and subscribers named above
- **Tests:** none
- **Strings:** none
- **VS Code:** A typed event emitter set in core (`graphRebuilt`, `stalenessChanged`, `propagationCompleted`, `runsChanged`, `experimentsChanged`, `pdfStateChanged`, `knowledgeBaseChanged`, `compilationFailed`) with the same payloads. Emission order and the rule that publishers on background paths do not touch UI are kept.
- **Acceptance:** Unit test: each operation emits the events listed (for example a propagation emits `propagationCompleted` once; an acadus-exp state change emits `runsChanged`); `compilationFailed` carries the log text.
- **Owner:** E1
- **Plan status:** Same

### XC-61 Icons and branding
- **Feature:** Icons: tool window icon in light and dark variants; gutter icons `gutterFresh` and `gutterStale` in light and dark variants for bindings; the Acadus icon scaled 6 times on the first wizard page; platform icons for help and status (Help, Warning, Error, InspectionsOK, Information, Execute, Upload, template and file type icons) in the Overview and tabs.
- **Kotlin:** `AcadusIcons.kt`, `resources/icons/*.svg`
- **Tests:** none
- **Strings:** none
- **VS Code:** Copy the four custom SVGs (activity bar icon, fresh and stale gutter icons, each with light and dark variants as VS Code `{ light, dark }` or `currentColor` SVG); use codicons for the platform icons (`question`, `warning`, `error`, `pass`, `info`, `play`, `cloud-upload`).
- **Acceptance:** The activity bar and gutter icons render in light, dark and high contrast themes.
- **Owner:** E1
- **Plan status:** Same

## Error handling, tools, platform

### XC-62 Error surfaces
- **Feature:** Conventions that keep failures visible without crashes. (a) Process wrappers (`AcadusExpCli`, `AcadusKbCli`, engines, compile) never throw for a process that cannot start, times out or answers badly: they return a result with `exitCode`, `json`, `timedOut` and `startError`, and a `failureMessage()` that picks, in order, the start error, `acadus-exp did not answer in time`, `acadus-exp printed no JSON line`, the JSON `reason` or `error`, the last non-blank stderr line, or `acadus-exp exited with code N` (acadus-kb: JSON `error` or `reason`, last stderr line, `the command timed out` or `exit code N`). (b) The last non-blank stdout line that starts with `{` is the command's JSON; `-q` is always passed. (c) A start failure reads `acadus-exp could not start: <message>`. (d) User-initiated actions end in a dialog or notification (XC-23, XC-24, XC-02); background failures end in a notification (error) except where a flow says otherwise; cancellation is silent. (e) Agent job failures carry messages that name the engine and role (bundle keys `agent.error.*`). (f) Unexpected exceptions in jobs are logged at warning with the job id and also returned as a failed result, never rethrown. (g) Manifest writes that cannot parse the existing manifest abort with an error dialog and leave the file unchanged. (h) An unreadable `.acadus/graph.json` is copied to `graph.json.corrupt` before it is overwritten and the loss is reported through XC-04.
- **Kotlin:** `adapters/exp/AcadusExpCli.kt`, `adapters/kb/AcadusKbCli.kt`, `agents/AgentService.kt`, `engine/ManifestWriteService.kt`, `engine/ProvenanceGraphService.kt`
- **Tests:** AcadusKbCliTest, AgentServiceTest, ManifestWriteServiceTest, ProvenanceGraphServiceTest
- **Strings:** `agent.error.unknownEngine`, `agent.error.engineUnavailable`, `agent.error.engineNotInstalled`, `agent.error.threw`, `agent.error.missingCapabilities`
- **VS Code:** Core process helpers return a typed `Result` with the same fields and the same message precedence; the shell maps results to messages. Core never throws across the seam for external tool failures.
- **Acceptance:** Table test of `failureMessage()` precedence for acadus-exp and acadus-kb with synthetic results (start error, timeout, no JSON, reason, error, stderr, bare exit code); a fake CLI that prints text only yields the no-JSON message.
- **Owner:** E1
- **Plan status:** Same

### XC-63 Missing tool handling
- **Feature:** What happens when each external tool is missing. `claude`: engine check reports `<cli> not found on PATH`, or the version plus why a headless call failed; jobs fail with `engineUnavailable` and a message naming the engine and the role setting; rewrites degrade to substitution with XC-06. `codex`: same with its own check (`--version`, `login status`). `acadus-exp` selected: XC-08, nothing runs; the Runs and Experiments tabs show the reason (`acadus-exp is not installed`); resume does nothing. `acadus-kb`: `checkTool` shows the install dialog (OK `Copy Install Command`, Close) when no executable is found, or a warning with the version problem when it is older than 1.1.0 (2.0.0 for servers); the executable is looked up as a path, on PATH, then `~/.local/bin`. `uv`: XC-09. `latexmk` or the chosen engine: compile returns `LaTeX engine not found`; settings Validate says `<exe> not found on PATH` and offers an install link by OS (MacTeX, MiKTeX, TeX Live). `biber` or `bibtex`: only projects that use them care; the check says `<tool> not found on PATH; only projects using biblatex with backend=biber (or \bibliography with BibTeX) need it`. `synctex`: sync silently does nothing (XC-41). `git`: provenance falls back to no commit and not dirty (null from git calls, errors swallowed); the plan flows fail with the git error. `python3` for local ARS scripts: reported as an ARS failure. Zotero not running: the Zotero tab says `Zotero isn't reachable`. The Dock-launched macOS IDE may lack `~/.local/bin` on PATH, which is why those directories are searched explicitly.
- **Kotlin:** `agents/claudecli/ClaudeCliEngine.kt`, `agents/codexcli/CodexCliEngine.kt`, `adapters/exp/AcadusExpCli.kt`, `adapters/kb/AcadusKbCli.kt`, `engine/latex/LaTeXToolchainCheck.kt`, `engine/latex/LaTeXCompilationService.kt`, `engine/latex/SyncTeXService.kt`, `adapters/GitHead.kt`, `adapters/VcsProvenanceService.kt`, `adapters/ArsAdapter.kt`
- **Tests:** ClaudeCliEngineTest, CodexCliEngineTest, AcadusKbCliTest, BibliographyBackendDiagnosisTest, BibliographyCompileTest, LaTeXCompilationTest, GitHeadTest, RunnerSettingsTest
- **Strings:** `agent.error.engineUnavailable`, others literal
- **VS Code:** Each tool lookup is one function in core returning `{ found, path, source }` or a reason; the extension runs them with the user's shell environment (see XC-65). `acadus_check_environment` and the settings Validate buttons call the same functions.
- **Acceptance:** For each tool, run the feature that needs it with the tool removed from PATH (fake bin dir) and compare the visible message to this list.
- **Owner:** E1
- **Plan status:** Same

### XC-64 Logging and diagnostics
- **Feature:** The plugin writes to the IDE log (`Help > Show Log in Finder/Explorer`) with the platform logger: warnings for failed jobs (`Agent job <id> (<role>) failed unexpectedly`), unwritable job records, failed PDF loads (`Failed to load PDF: <path>`), Overleaf pull and push failures, Zotero failures, ARS failures, compile failures (`LaTeX compilation failed`), a stuck acadus-kb web server's process tree; info for engines that could not start (`<engine> could not start for job <id>: <message>`), AI rewrite outcomes (backend class and `proposed a change (<old> -> <new>)` or `degraded to substitution: <reason>`), biber workaround (`biber failed to self-extract; rerunning latexmk with <dir>/biber`), Overleaf non-fast-forward retries; debug for synctex failures. The OpenAI-compatible engine logs only the exception class, never URLs or keys. There is no plugin log file and no diagnostic export; agent job records (`.acadus/agent-jobs/<job id>.json`) and run records and logs (`.acadus/runs/`) are the user-visible trail; compile logs are `<root>.log` and `<root>.blg`.
- **Kotlin:** `agents/AgentService.kt`, `adapters/AiRewriteService.kt`, `adapters/OverleafSyncAdapter.kt`, `adapters/ZoteroAdapter.kt`, `adapters/ArsAdapter.kt`, `engine/latex/LaTeXCompilationService.kt`, `engine/latex/SyncTeXService.kt`, `ui/latex/PdfPreviewPanel.kt`, `agents/openai/OpenAiCompatibleEngine.kt`
- **Tests:** none for log content; OpenAiCompatibleEngineTest checks scrubbing of messages
- **Strings:** literals
- **VS Code:** `LogOutputChannel` named `Acadus` (levels error, warn, info, debug follow the Kotlin levels) opened by the command `Acadus: Show Log`; secrets and URL paths are scrubbed with the same rules (see agents.md). Proposed: a command `Acadus: Copy Diagnostics` is not in Kotlin and is out of parity scope.
- **Acceptance:** Force each warning (for example a failing fake `claude`) and check a line appears in the Acadus output channel at the right level; grep the channel after an openai-compatible failure for the API key and base URL path: neither appears.
- **Owner:** E1
- **Plan status:** Changed

### XC-65 Process environment and PATH lookup
- **Feature:** Every user-tool process runs with the parent environment as a terminal would have it (`ParentEnvironmentType.CONSOLE`: the login shell's environment, so an IDE started from the Dock still sees the user's PATH); executables are located with the platform PATH lookup (which handles Windows `.exe`), then fixed fallbacks: `~/.local/bin` (uv tools) for acadus-exp and acadus-kb, `~/.local/bin` and `~/.cargo/bin` for uv, the project `.venv/bin` and `venv/bin` for acadus-exp (POSIX layout only; there is no `Scripts` lookup for Windows virtual environments). A configured path is never replaced by another; a bare configured name is looked up on PATH. The producer's `env` map and `ACADUS_PROJECT_ROOT=<project path>` are added to a producer's process. Access tokens reach acadus-kb only through the child's environment, never arguments; the Overleaf token is read by an inline git credential helper from the git process's environment.
- **Kotlin:** `adapters/exp/AcadusExpCli.kt`, `adapters/kb/AcadusKbCli.kt`, `adapters/exp/AcadusExpInstaller.kt`, `adapters/ExecutionService.kt`, `adapters/OverleafSyncAdapter.kt`, `engine/latex/LaTeXToolchainCheck.kt`
- **Tests:** RunnerSettingsTest (`testDetectListsEverythingItFindsWithItsSource`), AcadusKbCliTest, OverleafSyncAdapterTest
- **Strings:** none
- **VS Code:** `ProcessRunner` resolves the environment once per session: on macOS and Linux, spawn the user's login shell with `-ilc env` (cached, refreshed by command) when VS Code was launched from the Dock or Finder; on Windows use the process environment. Risk R6 in the plan: test on a clean machine with the Dock launch. Add `Scripts\acadus-exp.exe` to the venv lookup on Windows (deliberate difference).
- **Acceptance:** With a fake `acadus-exp` only in `~/.local/bin` and an empty PATH, `detect` finds it with source `uv tool`; a configured nonexistent path returns not found and does not fall back. Launch VS Code from the Dock on macOS: `latexmk`, `claude` and `acadus-exp` installed under the login shell PATH are found.
- **Owner:** E1
- **Plan status:** Same

### XC-66 Biber thin copy on macOS
- **Feature:** On macOS with TeX Live's universal (fat) `biber` and an Xcode `lipo` that rejects `-extract_family`, biber cannot start. After a compile fails with that error (or when a verified copy already exists), and only for the latexmk engine, Acadus makes `~/Library/Caches/Acadus/biber/<key>/biber` with `/usr/bin/lipo -thin <arch>` (arch `arm64` for aarch64 or arm64, `x86_64` for x86_64 or amd64), checks it prints `biber version`, moves it into place atomically, puts its directory first on latexmk's PATH, clears `<root>.fdb_latexmk` and `<root>.fls`, and reruns latexmk once. `<key>` is the first 16 hex digits of SHA-256 over biber's resolved path, size, modification time and arch, so a TeX Live update makes a fresh copy. A `.latexmkrc` that sets `$biber` still wins. Not applicable on other platforms, other engines, non-universal biber, and bibtex projects. If the copy cannot be made, the compile error says `Acadus could not work around it: <reason>.` The toolchain check reports the same state for biber. A stale `.fdb_latexmk` that replays an old error (`gave an error in previous invocation`) is cleared and the compile retried once.
- **Kotlin:** `engine/latex/BiberThinCopy.kt`, `engine/latex/LaTeXCompilationService.kt`, `engine/latex/LaTeXToolchainCheck.kt`
- **Tests:** BiberThinCopyTest, BibliographyBackendDiagnosisTest, BibliographyCompileTest
- **Strings:** literals
- **VS Code:** Port unchanged. The cache folder is the same path, so a project compiled in both IDEs shares the copy. Windows and Linux skip it.
- **Acceptance:** Port BiberThinCopyTest (injected `osName`, `osArch`, `cacheRoot`, `locateBiber`, `run`). On macOS with the lipo failure faked, the compile retries once with the thin copy first on PATH.
- **Owner:** C3
- **Plan status:** Same

### XC-67 Path and platform rules
- **Feature:** Rules the Kotlin code relies on for Windows, macOS and Linux. Paths stored in `.acadus/` files and compared in the graph are project-relative with `/`; native paths are converted with the system-independent form before comparisons (file listener, auto-regenerate), and relative paths from `File` are rewritten replacing the native separator with `/` (Overleaf shadow diff, directory diff, knowledge base paths, run export path). Run record file names contain no colons (invalid on Windows). `manifest.yaml` and `graph.json` writes replace an existing target (rename that works on Windows). Popup menus open on press or release by platform. The macOS-only items are the biber copy (XC-66) and the cache path under `~/Library/Caches`. `installUrl` by OS: `mac` gives `https://tug.org/mactex/`, `win` gives `https://miktex.org/download`, otherwise `https://tug.org/texlive/`. Windows virtual environments use `Scripts`, which acadus-exp detection does not search (XC-65). A script path outside the project is stored absolute.
- **Kotlin:** `startup/AcadusVfsListener.kt`, `startup/AutoRegenOnSaveListener.kt`, `adapters/OverleafSyncAdapter.kt`, `engine/DirDiffUtil.kt`, `engine/kb/KnowledgeBaseService.kt`, `model/RunRecords.kt`, `engine/ManifestWriteService.kt`, `engine/latex/LaTeXToolchainCheck.kt`
- **Tests:** RunRecordsTest, ManifestWriteServiceTest, RunFormatFixturesTest, OverleafSyncAdapterTest
- **Strings:** none
- **VS Code:** Core uses `posix` relative paths everywhere and converts at the edge (`Uri.fsPath` to relative POSIX); tests run Windows-style inputs (`C:\proj\a\b`, mixed separators, UNC, spaces and unicode) through every path helper. CI runs the unit suite on Windows, macOS and Linux.
- **Acceptance:** Run the path-helper tests with a Windows-style base path and events from `fsPath`; the same relative keys result. Create a run on Windows: no colon in any file name.
- **Owner:** E1
- **Plan status:** Same

### XC-68 Threading rules
- **Feature:** The plugin rules: file and PSI reads in read actions; document edits in write commands; hashing, process runs, network calls and file walks never on the UI thread (background tasks, pooled threads, alarms); UI updates dispatched to the UI thread with a disposed-project guard; blocking calls assert they are off the UI thread (SyncTeX); services are project level; one background task per long operation with a cancellable progress title (run, experiment, implementation, install, sync, compile).
- **Kotlin:** `CLAUDE.md` (Key patterns), the services listed in this file
- **Tests:** PerformanceGuardsTest
- **Strings:** progress titles: `Compiling LaTeX manuscript…`, `Clearing stale build cache and recompiling…`, `Compiling <root>...`, `Running <script>...`, `Running <id> with acadus-exp...`, `Installing acadus-exp`, `Exporting run for acadus-kb`, `Preparing the diff`, `Starting a session about <id>`, `Listing ideas`, `Implementing <plan>`, `Acadus: run <id> (<state>)`, `Acadus: experiment <id>`, `Acadus: updating <id> to the latest result`
- **VS Code:** The extension host is single threaded. Core code is async, uses cancellation tokens and worker threads for hashing large trees (an agent-brief rule: no synchronous file system calls in providers, event handlers, or per-keystroke paths). A lint rule bans `*Sync` fs calls outside startup and tests. Progress titles are kept.
- **Acceptance:** A lint test fails if `readFileSync`, `statSync` or `execSync` is imported in `packages/extension` provider and listener modules; a stress test with 5000 files shows no event-loop block above 50 ms during a staleness pass.
- **Owner:** E1
- **Plan status:** Changed

### XC-69 Document edits and undo
- **Feature:** Manuscript edits made by Acadus go through editor documents, not raw file writes: rewrite approval replaces the stored passage range after verifying that the text at the stored offsets still equals the original (otherwise it is skipped with a reason, XC-06), or, with no offsets, finds the original by exact text match (anchors included); each replacement is one undoable write command and the document is saved right after. The generated values file is replaced through its document (`setText`, then save) when open, or by byte write when not, creating missing parent folders for nested paths, in one write command. Bind as Figure, the four formatting toggles, link insertion, and promotion into the manuscript are one write command each with a command name (`Acadus: Bind Figure`, `Insert Acadus value`). The toggles wrap or unwrap the selection or the enclosing balanced-brace span in `\textbf{}`, `\textit{}`, `\underline{}` or `\href{url}{}`, and a second press reverts. Template migration and Overleaf pulls overwrite files on disk after review.
- **Kotlin:** `ui/RewriteApprovalFlow.kt`, `engine/latex/LaTeXValuePropagator.kt`, `actions/LatexInlineStyleAction.kt`, `actions/LinkToggleAction.kt`, `actions/BindFigureAction.kt`, `engine/ExperimentPromotion.kt`, `mcp/ManuscriptToolset.kt`
- **Tests:** LatexInlineStyleActionTest, PropagationRewriteTest, LaTeXPropagationTest
- **Strings:** command names `Acadus: Bind Figure`, `Insert Acadus value`
- **VS Code:** Use `WorkspaceEdit` with `workspace.applyEdit` (undoable in the editor's stack), then `document.save()`. The offset check reads the live `TextDocument` text. When the file is not open, edit through `workspace.fs` after confirming the on-disk text matches. Unsaved edits in an open document take precedence over disk content when verifying.
- **Acceptance:** Approve a rewrite, then Undo in the editor: the original sentence returns. Edit the sentence before approving: the apply is skipped with the reason. Write values to a nested path `paper/gen/vals.tex`: the folder is created.
- **Owner:** E2
- **Plan status:** Same

## File watching

### XC-70 File change listener
- **Feature:** For every file event batch in the project, only content changes, creations and deletions are considered (moves and renames are ignored); paths outside the project root are dropped; paths are normalised to `/` and made project-relative. These are ignored: `.acadus/graph.json`, `.acadus/latex-state.json`, anything under `.acadus/runs/`, `.acadus/exports/`, `.acadus/agent-jobs/`. `manifest.yaml` and `acadus.conf` are deliberately kept. If the batch holds nothing relevant, or the project has no manifest and the batch does not contain the manifest, nothing happens. Otherwise the paths are added to a pending set and a 300 ms debounce timer on a pooled thread is restarted; when it fires the set is processed (XC-71). Run records written by acadus-exp are therefore not seen by the listener (the Runs tab polls, XC-44).
- **Kotlin:** `startup/AcadusVfsListener.kt`
- **Tests:** none
- **Strings:** none
- **VS Code:** `workspace.createFileSystemWatcher('**/*')` (or per-folder watchers) feeding a core `ChangeBatcher` with the same filter and a 300 ms trailing debounce; create, change and delete events only. Proposed: also treat renames as delete plus create (Kotlin ignores them, which means a renamed script leaves its producer stale until the next content change; recorded for PORT_NOTES). Respect `files.watcherExclude` for heavy folders, and watch the folders of declared inputs and outputs explicitly.
- **Acceptance:** Touch a declared input 10 times in 200 ms: one processing run 300 ms after the last event. Write under `.acadus/runs/`: nothing runs. Edit `.acadus/manifest.yaml`: graph rebuilds. Delete an output file: its producer is recomputed.
- **Owner:** E1
- **Plan status:** Same

### XC-71 Change processing
- **Feature:** For a processed set of project-relative paths: affected producers are those that list a path as an input or script (exact match or glob match) or that declare it as an artifact path (an output deleted or changed outside a run). If any path ends in `.tex`, or the paths include `manifest.yaml` or `.acadus/acadus.conf`, the graph is rebuilt and `graphRebuilt` is published on the UI thread. If any path ends in `.tex` or `.sty` the PDF sync service is told an input changed (XC-16; errors swallowed). If any producer is affected, staleness is recomputed for those producers' artifacts only and `stalenessChanged` is published with the result. Writes under `.acadus/` other than the manifest and `acadus.conf` (experiment state, plans, jobs, implementations) do not rebuild the graph. `.bib` changes do nothing here.
- **Kotlin:** `startup/AcadusVfsListener.kt` (`processChanges`), `engine/ProvenanceGraphService.kt` (`affectedBy`, `dependentsOf`), `engine/StalenessDetector.kt`
- **Tests:** PerformanceGuardsTest (`testAChangedOutputAffectsItsProducer`), ProvenanceGraphServiceTest, StalenessDetectorTest
- **Strings:** none
- **VS Code:** Core function `processChanges(paths)` with the same decision table, returning which of rebuild, pdf-input-changed and staleness ran, so it can be unit tested without the editor.
- **Acceptance:** Unit tests for the table: input glob match, artifact path deleted, `.tex` change, `.sty` change, `.acadus/plans/x.md` change (no effect), `notes/todo.md` (no effect).
- **Owner:** C2
- **Plan status:** Same

### XC-72 Auto-regenerate on save
- **Feature:** Opt-in (application setting `Regenerate on save`, default off; `autoRegenMaxSeconds`, default 30, labelled in settings). Before a document is saved, for every open project whose root contains the file: if the file is an input or script of some producers (exact or glob), and at least one artifact of such a producer is currently stale per the snapshot, and the producer's last finished run (record files named `<producerId>*.json` under `.acadus/runs/`, newest by timestamp) took no longer than `autoRegenMaxSeconds`, then on a pooled thread each such producer is regenerated and the rewrite approval flow is shown on the UI thread for each result. A producer with no finished run is treated as slow (maximum duration) and never auto-regenerates. Long deterministic training scripts therefore need both the opt-in and a proven fast run.
- **Kotlin:** `startup/AutoRegenOnSaveListener.kt`, `settings/AcadusSettings.kt`
- **Tests:** none
- **Strings:** settings labels (see settings.md)
- **VS Code:** `workspace.onWillSaveTextDocument` (or `onDidSaveTextDocument`, see Unclear behaviour) feeding core `autoRegenOnSave(path)`; the setting moves to VS Code user settings. The run duration comes from the record's `duration` fields through the run record reader.
- **Acceptance:** With the setting on and a producer whose last run took 2 s, save its input after a change that makes it stale: a regenerate runs and the approval flow appears. With a last run of 40 s, nothing runs. With the setting off, nothing runs.
- **Owner:** E2
- **Plan status:** Same

### XC-73 Configuration file change detection
- **Feature:** The HOCON configuration (`.acadus/acadus.conf` over `~/.acadus/acadus.conf` over the bundled reference) is cached and rebuilt when either file's modified time differs from the cached one, checked on each read; a missing file counts as 0. No file listener is involved: the graph rebuild after an `acadus.conf` change (XC-71) is separate. `invalidate()` forces a rebuild and is called after setting changes through the settings tool and knowledge base setup. A parse error in either file yields an empty layer for that file, not an error.
- **Kotlin:** `settings/AcadusConfig.kt`
- **Tests:** AcadusConfigLayeringTest
- **Strings:** none
- **VS Code:** Same mtime-keyed cache in core (`stat` per read is cheap, done asynchronously); an optional watcher on the two files calls `invalidate()` early.
- **Acceptance:** Port AcadusConfigLayeringTest; add a test that editing `.acadus/acadus.conf` between two reads changes the second result, and that a malformed file is ignored.
- **Owner:** C4
- **Plan status:** Same

## Planned but not shipped

Out of parity scope. Each bullet names the source document and the verified status in the plugin source (commit d4e8d2c plus working tree). `product-backlog.md` is dated 2026-07-28 and `github-issue-map.md` 2026-07-31; both predate 0.2.0, so several backlog items they list as gaps have since shipped and are not listed here (Zotero library and `.bib` sync, run records v2 and exports, remote and Slurm runs through acadus-exp, an experiment table with promotion into the manuscript, cycles and parse problems shown in the UI, non-destructive manifest writes).

- Citation workflow closure: a Citations tab, run history, persisted report under `.acadus/reports/`, typed findings (retraction, mismatch). `product-backlog.md` P0.1, `github-issue-map.md` M01.01. Status: partly done. The check passes explicit paths and the first `.bib` of the root document and reports failures; no tab, no report file, no finding types (no source mentions `acadus/reports`).
- Project Health center with severity, evidence, quick fixes and a redacted diagnostic bundle. P0.2, M01.02. Not built. The Issues tab lists stale, unbound, unknown-id and manifest problems only.
- Run replay, compare-to-current-environment. P0.3, M01.03. Not built (no source mentions replay). The run bundle export is done (`acadus-run/1` and `/2`).
- Schema migration framework with backup and diff for manifest, graph, run records and settings. P0.4, M01.04. Not built. Only the `graph.json.corrupt` copy and tolerant readers exist.
- Stale-impact UX: impact preview before execution, changed-input hashes, filters, per-artifact timeline. P0.5, M01.05. Partly done: Explain Freshness lists reasons and hashes; no impact preview, filters or timeline.
- Failure-safe execution: staging and atomic commit of generated updates, quarantine of partially written outputs, disk-space and permission preflight. P0.6, M01.06. Partly done: cancellation, timeout, no downstream run after a failure; the other items are not built.
- Learning course lessons. P0.7, M01.07, `vision.md`. Not built: `ift/AcadusLearningCourse.kt` is a commented stub and `acadus-ift.xml` has its registration commented out.
- Quality baseline: platform matrix, accessibility pass, opt-in telemetry. P0.8, M01.08. Not built (no telemetry code; only the opt-in `StalenessBenchmarkTest`).
- Unified automation policy (trigger by action axes, snoozes, shared suppression, per-artifact overrides). P0.9, M11.01 to M11.03. Not built. Separate switches remain: `autoRegenOnSave`, `compileAfterPropagate`, `latexPdfSync`, `overleafAutoPullMinutes`, dismissal flags.
- Repository-aware provenance across VCS roots and submodules. P0.10, M09.03. Partly done: a run's commit comes from the repository that holds the script. No per-entity repository identity in fingerprints or the UI.
- Scholarly search and identifier resolution (Crossref, Semantic Scholar, Unpaywall), discovery collections and alerts, evidence notes, claim ledger, evidence-bounded writing, citation integrity checks. P1.2 to P1.7, M03.02 to M03.04, M04.01 to M04.03. Not built (no source mentions these providers). Cite-key completion and duplicate detection from P1.1 are also not built.
- Artifact types beyond figures and scalar values (tables, datasets, models, supplementary files). P1.8, M05.01. Not built: `ArtifactKind` has `figure` and `value`.
- General producer interface for notebooks, R, Julia, Make and plugin runners. P1.9, M05.02. Partly done through acadus-exp `python` and `command` run kinds; notebook, R and Julia runners are listed as later in `implementation-experimentation-plan.md`.
- Quarto and Typst manuscripts, notebook discovery. P1.10, M05.03. Not built (LaTeX only; Markdown support was removed).
- Experiment explorer extras: metric charts, side-by-side comparison, notes and tags, MLflow and DVC adapters. P1.11, M05.04. Partly done: the Experiments tab shows the table and comparison and promotes values. No charts, tags or tracker adapter.
- Remote computation extras: selective artifact download, resource estimates, signed bundles and attestation hooks. P1.12, M05.05. Partly done through acadus-exp (SSH, Slurm, reconnect after restart); multi-node Slurm is not verified (`implementation-experimentation-plan.md`).
- Implementation-linked prose blocks (`% acadus:prose`), drift detection and suggestion-only rewrites. P1.13, M10.01 to M10.05. Not built (no source mentions the marker).
- Manuscript sync provider boundary, native VCS-root mode for Git-hosted manuscripts. P1.14, M09.01 and M09.02. Not built; Overleaf sync uses its shadow clone only.
- Evidence synthesis (protocol, search ledger, screening, extraction, PRISMA). P2.1 to P2.5, M06. Not built.
- Collaboration, preregistration, submission preflight, ORCID and CRediT metadata, RO-Crate and repository export. P2.6 to P2.10, M07. Not built.
- Support for IDEs other than PyCharm, an extension SDK, a team service. P3.1 to P3.3, M08. Not built; the plugin targets PyCharm builds 253 to 263.
- Cross-cutting AI requirements (data-egress preview, redaction policy, stored prompts and decisions, evaluations) and architecture enablers (schema v2 with typed ids, event log, provider interfaces, task center, headless CLI or CI mode). Not built, except job records without prompts (`.acadus/agent-jobs/`).
- Knowledge base manuscript bridges: `.bib` to paper mapping, `\cite` hover, a not-in-knowledge-base inspection with a quick fix, Zotero tab `Add to knowledge base`. `knowledge-base-integration-plan.md` phase 2 and `vision.md`. Not built (no source touches `\cite` for the knowledge base; the Zotero panel has no knowledge base action).
- Literature support check (does a cited paper's claims support the sentence). `knowledge-base-integration-plan.md` phase 3. Not built; the ARS check tests existence only.
- Knowledge base connection limits listed as not built: command connections have no editor tab, setup, link, connect-agents, subscribe or local-file adds; server connections do not sync or add from the IDE; `contribute mapping` is not exposed. `knowledge-base-integration-plan.md` section 10.
- Ideation voice. `vision.md`. Not built.
- The `acadus-agent` engine, container sandboxing for agent jobs, more schedulers (PBS, LSF, cloud hosts), a Weights & Biases tracker. `implementation-experimentation-plan.md` "Later", `vision.md` "Next". Not built.
- Claims in the manuscript checked against the literature and the computations at once. `vision.md` "Next". Not built.

## Unclear behaviour

- `ui/latex/PdfPreviewPanel.kt`: the render cache budget is 128 MB in the working tree and 192 MB in commit d4e8d2c and the CHANGELOG. The port needs one number; the budget is also a webview concern, so the value may change anyway.
- `startup/AutoRegenOnSaveListener.kt`: the listener runs in `beforeDocumentSaving`, before the new text is on disk, and tests staleness from the snapshot. Whether the first save after an edit finds the producer stale depends on when the file listener has updated the snapshot, so it is unclear whether a single save triggers the regeneration or only a second one.
- `startup/AutoRegenOnSaveListener.kt`: the last-run lookup matches record files by `startsWith(producerId)`, so a producer `train` also matches the records of `train2`. Unclear whether this is intended.
- `startup/AcadusVfsListener.kt`: rename and move events are ignored. Unclear whether renaming an input or script is meant to leave its producer unchanged until the next content change.
- `engine/runformat/ProjectTree.kt`: version 1 fingerprints used the IDE's directory listing and its ignore setting, which VS Code does not have. The exact ignore rules a VS Code port must reproduce to check old version 1 fingerprints are fixed only by the acadus-exp fixtures; the Kotlin code uses a setting that can vary per machine.
- `engine/latex/SyncTeXService.kt`: availability is `synctex help` exiting with a code other than 127, cached for the whole session. A `synctex` that exits with another error code counts as available, and installing it later needs a restart. Unclear whether this is meant.
- `engine/AcadusEvents.kt`: `compilationFailed(log)` is published but nothing subscribes. Unclear whether a subscriber was planned (for example a log panel).
- `plugin.xml` notification group: type is `BALLOON` with logging on; which notifications are sticky (stay until dismissed) depends on the platform default for balloons and is not set per notification. Only the replace-previous behaviour for compile results is explicit.
- `startup/OverleafAutoPullScheduler.kt`: the interval is read once at project open, so a changed `Auto-pull interval` takes effect after reopening. Unclear whether that is intended.
- `ui/AcadusToolWindowFactory.kt`: tab selection persistence is not coded, so it relies on the platform's behaviour for tool window content; whether the last selected tab is restored on reopen was not verified in the source.
- `META-INF/plugin.xml` and `AcadusBundle.properties`: several bundle keys (`toolWindow.emptyState`, `toolWindow.staleList`, `toolWindow.provenanceTree`, `inspection.*` usage in places) are unused or used only by some surfaces, and most user-visible text is inline. It is unclear which strings the port must keep byte for byte; this file quotes the inline text where a tester would compare it.
