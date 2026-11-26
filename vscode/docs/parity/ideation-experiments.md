# Parity checklist: experiments, ideas, results, trajectory (IDX)

Scope: the Experiments tab and everything behind it, promoting numbers into the manuscript, the superseded warning, recording results in the knowledge base, the `tests` link between producers and idea versions, the idea trajectory, and Discuss Result. Knowledge base setup, sync, servers, subscriptions and the KB editor tab are in `knowledge-base.md`. Running producers and the run export are in `running.md` (RUN items). The MCP tools of this area (`acadus_experiments`, `acadus_experiment_status`, `acadus_experiment_compare`, `acadus_run_experiment`, `acadus_cancel_experiment`, `acadus_record_experiment_result`, `acadus_record_result`, `acadus_idea_trajectory`, `acadus_discuss_result`) are covered in `agents.md`.

Conventions: Kotlin paths are relative to `src/main/kotlin/com/jetbrains/acadus/`; tests are Kotlin classes under `src/test/kotlin/com/jetbrains/acadus/`. acadus-exp owns the experiment files and the shapes of its `experiment` commands (`docs/experiments.md`, `docs/cli.md` in acadus-exp); acadus-kb owns `ideation trajectory` and the result commands.

Files involved (formats owned by acadus-exp, never written by the plugin except where stated): `.acadus/experiments/<id>.yaml` (the experiment), `.acadus/experiments/<id>.state.json` (`acadus-experiment-state/1`), `.acadus/experiments/<id>/aggregate.json` (`acadus-aggregate/1`), `.acadus/experiments/<id>/runs/<run id>.json` (`acadus-promoted-run/1`, written by the plugin), `.acadus/exports/<id>/` (written by `experiment export`).

## The Experiments view

### IDX-01 Experiments view availability
- **Feature:** The Experiments tab needs the acadus-exp runner. With the built-in runner it shows one line, "Experiments need the acadus-exp runner, and this project uses the built-in runner.", and a link "Open the runner setting". With acadus-exp it shows the toolbar, the experiment list, and a detail area with two tabs, "Runs" and "Comparison". The card switches on reload.
- **Kotlin:** `ui/ExperimentsPanel.kt` (`showCard`)
- **Tests:** ExperimentsPanelTest (`testUnderTheBuiltInRunnerTheTabShowsANoteAndAsksNothingOfAcadusExp`)
- **Strings:** inline, quoted
- **VS Code:** Webview view "Experiments" in the Acadus sidebar; the note shows a link that runs `workbench.action.openSettings` filtered to the runner setting. The extension asks acadus-exp nothing while the note shows.
- **Acceptance:** With runner `built-in` the view shows the note and the fake acadus-exp records no call; switching the setting to `acadus-exp` shows the list after a refresh.
- **Owner:** E4
- **Plan status:** Same

### IDX-02 Experiment list table
- **Feature:** One row per file in `.acadus/experiments/` from `experiment list`. Columns: Experiment (id, bold), Producer, Idea tested (`idea@version`, several joined by `, `), State (`not-started`, `running`, `complete`, `incomplete`; an invalid file shows `invalid` with an error icon), Progress (a bar plus `ended/planned`: finished green, failed or cancelled or lost red, queued or running blue, rest grey; tooltip `<ended/planned> ended, <n> failed, <n> cancelled, <n> lost`), Problems (the problems of an invalid file joined by `; `, else `<n> failed, <n> cancelled, <n> lost` for the non-zero counts). State icons: running, queued/pending/not-started (not run), finished/complete (passed), failed, cancelled/incomplete (ignored), lost (unknown). Single selection. With exactly one experiment it is selected for you; the selection is kept by id across reloads; if the selected id disappeared the detail clears. An error from `experiment list` is shown as the table's empty text, otherwise "No experiments" with the sub-text "An experiment is a file in .acadus/experiments/. See the documentation.". An invalid file cannot run.
- **Kotlin:** `ui/ExperimentsPanel.kt`, `ui/ExperimentsModels.kt` (`ExperimentListTableModel`), `adapters/exp/ExperimentModels.kt` (`ExperimentEntry`)
- **Tests:** ExperimentsModelsTest (`testTheListShowsIdProducerIdeaStateProgressAndProblems`), ExperimentsPanelTest (`testWithAcadusExpTheListIsLoadedAndTheFirstExperimentIsSelected`, `testAMissingAcadusExpShowsItsMessageInTheEmptyList`)
- **Strings:** column names and empty texts inline, quoted
- **VS Code:** A table in the webview (E4 kit) with a progress bar component and codicon state icons.
- **Acceptance:** Fixture with one valid running experiment (3 of 8 ended, 1 failed) and one invalid file: row 1 shows `3/8` with a bar and `1 failed`; row 2 shows `invalid` and its problem text; with only one valid experiment it is selected on load.
- **Owner:** E4
- **Plan status:** Same

### IDX-03 Selected experiment: status line, runs table, comparison table
- **Feature:** Selecting a valid experiment loads `experiment status <id>` and, when that succeeds, `experiment compare <id>` (both off the UI thread; a stale answer for a no longer selected row is dropped). The line above the tables joins: `<state>: <ended>/<planned> runs ended`, the problem text, `<n> in progress` when any, `driver alive (pid <pid>)`, `the driver died; its runs may still be going` for `stopped: driver-lost` (else `stopped: <reason>`), `target <name>`, the first warning. On a status error the line shows the error text. An invalid experiment shows "Invalid experiment: <problems joined by '; '>" and empty tables.
  Runs table columns: `#` (index), Configuration (`k=v, k=v` of the params in the object's own order, else the configuration text), Seed, State (`pending` before a run exists), Run (run id), Scheduler (`PENDING (Priority)` style text, else the error of a failed start), Reused (`reused`). Sorting on all columns.
  Comparison table: one row per configuration and metric (a configuration with no metric gets one row per experiment-level metric, or one blank metric row, so its failures show). Columns: Configuration (key, else id), Metric, Mean ± std (`0.615 ± 0.007071`; only the mean for one run; empty with no values), n, Min, Max (numbers to four significant digits, trailing zeros dropped, plain notation unless the exponent is below -4 or above 9), Finished, Problems (red). Numeric columns sort numerically (blank last); the mean column sorts by mean. Empty text: the compare error, else "No finished run has produced a number yet" when no configuration has a value, else "Nothing to compare yet"; the runs table says "No runs planned".
- **Kotlin:** `ui/ExperimentsPanel.kt` (`loadDetail`, `summaryLine`), `ui/ExperimentsModels.kt`, `adapters/exp/ExperimentModels.kt` (`ExperimentFormat`)
- **Tests:** ExperimentsModelsTest (all eight tests), ExperimentServiceTest (`testStatusKeepsEveryRunAndItsSlurmFields`, `testCompareHasMeanStdAndNullStdForOneRun`, `testCompareWithNoFinishedRunsHasNoValues`)
- **Strings:** inline, quoted
- **VS Code:** Two tabs in the Experiments webview; formatting functions are pure and live in core (IDX-10).
- **Acceptance:** Fixture status with an `acc` metric: one configuration with 3 finished runs shows `0.615 ± 0.007071`, n 3; a configuration with one run shows `0.62` with no `±`; a configuration where nothing finished still shows a row with `2 failed`; the status line reads `running: 3/8 runs ended, 1 failed, 4 in progress, driver alive (pid 123), target local`.
- **Owner:** E4
- **Plan status:** Same

### IDX-04 Toolbar and menus of the Experiments view
- **Feature:** Toolbar: Refresh (always), Run (needs a selection), Cancel (enabled when the selected experiment is `running` or has queued or running runs), Aggregate (needs a selection), Open Experiment File (needs a selection), Open Logs (needs a selected run with a run id), Promote to Manuscript (enabled when the Comparison tab has a selected row or the Runs tab has a selected run with an id), Record Result (needs a selection). Tooltips: "Read the experiments again", "Start the selected experiment", "Cancel the selected experiment", "Write the aggregate of the finished runs", "Open the experiment's YAML file", "Open the logs of the selected run", "Insert the selected number into the open .tex file", "Record the experiment as one result in the knowledge base". List context menu: "Run...", "Cancel" (same enablement), "Aggregate", separator, "Open Experiment File", "Record Result...", and "Idea Trajectory" when the experiment declares `tests` (opens the first idea's trajectory). Runs table context menu: "Open Logs", "Promote this run's value..." (both need a run id); double-click opens logs. Comparison context menu: "Promote to manuscript...".
- **Kotlin:** `ui/ExperimentsPanel.kt`
- **Tests:** none
- **Strings:** inline, quoted
- **VS Code:** View title buttons and `view/item/context` commands `acadus.experiments.refresh`, `.run`, `.cancel`, `.aggregate`, `.openFile`, `.openLogs`, `.promote`, `.recordResult`, `.trajectory` (Proposed ids; none has a Kotlin action id), with the same `when` enablement through context keys set by the webview selection.
- **Acceptance:** Select an experiment with no running state: Cancel is disabled; with a running one it is enabled; Open Logs is disabled until a run row with an id is selected.
- **Owner:** E4
- **Plan status:** Same

### IDX-05 Refreshing the Experiments view
- **Feature:** The view reloads on the `experimentsChanged` event, on `runsChanged` while it is showing and any experiment is `running`, and every 4 s while it is visible: immediately when any listed experiment is `running`, otherwise only if a state file says something is in flight (read off the UI thread). Reload keeps the selection by id.
- **Kotlin:** `ui/ExperimentsPanel.kt`, `adapters/exp/ExperimentService.kt` (`experimentsInFlight`), `engine/AcadusEvents.kt`
- **Tests:** none
- **Strings:** none
- **VS Code:** A debounced file watcher on `.acadus/experiments/**` and `.acadus/runs/*.json` plus the extension's internal events; no polling while the view is hidden.
- **Acceptance:** Start an experiment from a terminal with `acadus-exp experiment run X --detach`: within 5 s the view shows it as running without a click.
- **Owner:** E4
- **Plan status:** Same

## Experiment commands and following

### IDX-06 Experiment service commands
- **Feature:** Calls (always `acadus-exp -q --project <root> ...`, default timeout 120 s): `experiment list` (`experiments[]`), `experiment status <id>`, `experiment compare <id>`, `experiment run <id> [--target T] [--rerun] --dry-run`, `experiment run <id> [--target T] [--rerun] --detach` (15 minute limit; on success the view refreshes and the experiment is followed), `experiment cancel <id>`, `experiment aggregate <id>` (answer keys `aggregate`, `run_id`, `reused`, `runs`, `configurations`), `experiment export <id> [--outcome=O] [--statement=S] [--omit-experiment] [--run-format acadus-run/1]` (5 minutes; answer keys `bundle`, `directory`, `runs`, `excluded`, `run_format`, `argv`, `warnings`). Failure: the message is `reason`/`error`/stderr as in RUN-21 plus `: <problems joined by "; ">` when the JSON lists problems (an invalid experiment); the code is the JSON `code`, or `acadus-exp-missing` when acadus-exp cannot start or is not found ("acadus-exp is not installed. " plus the RUN-01 missing text).
- **Kotlin:** `adapters/exp/ExperimentService.kt`
- **Tests:** ExperimentServiceTest (all), AcadusExpRunnerTest, ExperimentToolsTest
- **Strings:** "acadus-exp is not installed. acadus-exp is the selected runner, but no acadus-exp executable was found. Install it (uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git) or choose the built-in runner in Settings > Tools > Acadus."
- **VS Code:** `ExperimentService` in core over `AcadusExpCli`; same argv, tested against the copied fake acadus-exp with the experiment fixtures (`ExperimentFixtures`).
- **Acceptance:** Against the fake: each method produces the argv above; an unknown id returns code and the names that exist; an invalid experiment returns its problems in the message.
- **Owner:** C5
- **Plan status:** Same

### IDX-07 Experiment JSON models and formatting
- **Feature:** Lenient parsing: absent field is null, unknown field ignored. `ExpCounts` (planned, pending, queued, running, finished, failed, cancelled, lost; `problems` = failed + cancelled + lost, `active` = queued + running, `ended` = finished + problems). `ExperimentEntry`, `ExperimentRun` (state default `pending`, `scheduler_state`/`scheduler_detail` give `STATE (detail)`), `ExperimentStatus` (`inProgress` = state `running` or driver alive; `driverLost` = `stopped == "driver-lost"`), `MetricStats` (`std` null below two runs), `ConfigurationSummary`, `ExperimentComparison` (`hasNoValues`), `ExperimentPlan` with the summary sentence "<runs> runs in <configurations> configurations: <toRun> to start, <skipped> already finished at this commit, <deferred> beyond the budget of one start." (counts come from keys `to_run`, `skipped`, `deferred`, else from counting the runs by `action` where `to_run` is the action `run`). Formatting: numbers to 4 significant digits (BigDecimal `MathContext(4)`, trailing zeros stripped, plain string when `precision - scale` is between -4 and 9, else scientific), `meanStd`, `progress` = `ended/planned`, `problemText`.
- **Kotlin:** `adapters/exp/ExperimentModels.kt`
- **Tests:** ExperimentsModelsTest (`testNumbersPrintToFourSignificantDigits`, `testTheSummaryLineSaysStateProgressDriverAndWhyItStopped`), ExperimentServiceTest
- **Strings:** the plan sentence (inline)
- **VS Code:** Pure TypeScript with `zod`-style lenient schemas. Number formatting needs a BigDecimal-equivalent (use `toPrecision(4)` then strip zeros and check the exponent rule against the tests).
- **Acceptance:** `0.00000012` prints `1.2E-7` (Java style, check the test), `0.007071` prints `0.007071`, `12.0` prints `12`; the plan sentence for 8 runs, 4 configurations, 6 to run, 2 skipped, 0 deferred matches the example in the docs.
- **Owner:** C5
- **Plan status:** Same

### IDX-08 Run an experiment from the UI
- **Feature:** Run asks for a target (the RUN-36 picker; the experiment's own `target:` is preselected before the producer's; the picker key is the experiment's producer, else the experiment id), runs `--dry-run` under a modal progress "Planning experiment <id>", and shows a yes/no dialog "Run experiment <id>" with the plan sentence, warnings, and "Start it?". When every run already finished at this commit (nothing to run and some skipped) the question is "Every run already finished at this commit. Start anyway to run them all again?" and a yes starts with `--rerun`. A dry-run failure shows an error dialog titled "Experiment <id>" with the message. Start runs in a background task "Starting experiment <id>"; a failed start shows "Experiment <id> did not start: <error>" (error notification). Buttons "Start" and "Cancel".
- **Kotlin:** `ui/ExperimentsPanel.kt` (`ExperimentActions.run`), `ui/TargetPicker.kt`
- **Tests:** none
- **Strings:** inline, quoted
- **VS Code:** Target quick pick (RUN-36), then a modal `showInformationMessage` with "Start" as the accept button.
- **Acceptance:** Against the fake with 8 planned runs: the dialog shows the plan sentence; choosing Start launches `--detach`; with all runs finished the dialog offers the rerun wording and the launch carries `--rerun`.
- **Owner:** E5
- **Plan status:** Same

### IDX-09 Cancel, Aggregate, Open Experiment File
- **Feature:** Cancel runs `experiment cancel` in a background task "Cancelling experiment <id>", then a notification titled "Experiments": "Experiment <id> cancelled." or "Cancelling <id> failed: <error>". Aggregate runs `experiment aggregate` in a task "Aggregating experiment <id>" and notifies "Aggregated <n> runs of <id> into <m> configurations (<aggregate path>)" with ", unchanged" when reused, else "Aggregating <id> failed: <error>". Open Experiment File opens `.acadus/experiments/<id>.yaml`, or warns "<file> was not found.". Every action ends with an `experimentsChanged` event.
- **Kotlin:** `ui/ExperimentsPanel.kt` (`ExperimentActions`)
- **Tests:** ExperimentServiceTest (`testCancelStopsTheExperiment`, `testAggregateWritesTheFile`)
- **Strings:** inline, quoted
- **VS Code:** Notifications titled "Experiments" (the VS Code notification has no title; prefix the text).
- **Acceptance:** Aggregate a finished fake experiment: the notification names the counts and `.acadus/experiments/<id>/aggregate.json`; a second aggregate with no new runs says ", unchanged".
- **Owner:** E4
- **Plan status:** Same

### IDX-10 Following a running experiment
- **Feature:** Starting hands the experiment to a detached driver process; the plugin follows it in a cancellable background task "Acadus: experiment <id>" (one task per experiment, a second follow is a no-op). It asks `experiment status` after a delay that starts at 500 ms, grows by 1.6, and is capped at 5000 ms, and stops when the experiment is not in progress. The text is "Experiment <id>: <ended>/<planned> runs ended" and updates on any change of counts or state. A connection code (`host-unreachable`, `auth-failed`, `host-key`) is not a failure: the text2 reads "Connection problem (<code>), the experiment is still running. Trying again." and the delay grows to 30,000 ms. Other failures count; 30 in a row end the watch and leave the experiment as it is. Cancelling the task sends `experiment cancel` once, except when the project is being closed (a closing IDE leaves the driver running). A driver that died ends the follow; the runs it started may still be going, and the next `status` finalizes them.
- **Kotlin:** `adapters/exp/ExperimentService.kt` (`follow`, `followToEnd`)
- **Tests:** ExperimentServiceTest (`testStartDetachesAndTheBackgroundTaskFollowsUntilTheExperimentIsOver`, `testFollowingReportsEachChangeAndStopsWhenTheDriverIsDone`, `testFollowingKeepsAskingThroughConnectionProblemsAndGivesUpOnOtherFailures`, `testADriverLostExperimentEndsTheFollow`)
- **Strings:** "Acadus: experiment <id>", "Experiment <id>: <n>/<m> runs ended", "Connection problem (<code>), the experiment is still running. Trying again."
- **VS Code:** `withProgress`; token cancellation sends `experiment cancel` unless the extension is deactivating (`deactivate()` must not cancel).
- **Acceptance:** Start a fake experiment, reload the window: the experiment is not cancelled; closing the progress notification's Cancel button cancels it. A fake that answers `host-unreachable` five times keeps the follow alive.
- **Owner:** C5
- **Plan status:** Same

### IDX-11 Resuming experiments on project open
- **Feature:** When `.acadus/experiments/` exists and acadus-exp is the runner, a pooled task reads every `<id>.state.json`: an experiment is in flight when its `invocation` has no `ended_at` and `state == running`, or when any item has state `queued` or `running`. Each in-flight experiment that no one follows gets a follow task (IDX-10). Unreadable state files are skipped. Nothing is resumed with the built-in runner.
- **Kotlin:** `adapters/exp/ExperimentService.kt` (`experimentsInFlight`, `resumeInFlight`, `resumeInFlightAsync`), `startup/AcadusStartupActivity.kt`
- **Tests:** ExperimentServiceTest (`testAnExperimentLeftInFlightIsFoundAgainFromItsStateFile`, `testNothingIsResumedWithTheBuiltInRunner`)
- **Strings:** none
- **VS Code:** Called from activation after the graph is built; no process is started when `.acadus/experiments/` is absent.
- **Acceptance:** A state file with `invocation.state: running` and no `ended_at` starts a follow on activation; a state file with all items `finished` and a closed invocation does not.
- **Owner:** C5
- **Plan status:** Same

## Promoting numbers into the manuscript

### IDX-12 Promote an aggregate statistic
- **Feature:** From a Comparison row: choose the statistic (`mean`, `std`, `min`, `max`, `n`) and a printf format (default `%.3f`; for `n` an empty format; blank format means none), then the plugin: checks `aggregate.json` exists (else "Experiment '<id>' has no aggregate yet. Aggregate it first (it writes .acadus/experiments/<id>/aggregate.json)."), that the configuration exists ("The aggregate has no configuration '<c>'. Aggregate again.") and the metric ("The aggregate has no metric '<m>' for <key>."), that the statistic has a value (`std` of one value: "The standard deviation of <key> is not defined: <m> has <n> value(s)."; otherwise "<key> has no number for <m>: no finished run produced one."), that the format is supported (the strict formatter, else the error text of the format check, before anything is written); declares a value artifact on producer `<experiment id>_summary` (non-alphanumeric characters of the id become `_`) created on first use with `run: {kind: command, argv: [acadus-exp, experiment, aggregate, <id>]}` and input `.acadus/experiments/<id>.yaml`, raising the manifest to version 2; the artifact reads `.acadus/experiments/<id>/aggregate.json` with selector `$.by_id.<config id>.<metric>.<stat>`; the artifact id is `<experiment>_<config id>_<metric>_<stat>` with non-alphanumerics replaced by `_`; promoting the same number again reuses the artifact (same path and selector); a clashing id gets a unique suffix with a problem note; then inserts the macro (IDX-15), rebuilds the graph and adopts the outputs (propagate-only, RUN-42) so the artifact has a fingerprint and the values file has the value.
- **Kotlin:** `engine/ExperimentPromotion.kt`, `engine/ManifestWriteService.kt` (`declareExperimentValue`), `engine/ExperimentValues.kt`
- **Tests:** ExperimentPromotionTest (`testPromotingAnAggregateMeanDeclaresTheArtifactAndInsertsTheMacro`, `testPromotingTheSameNumberTwiceReusesTheArtifact`, `testAnotherStatisticAndAnotherConfigurationAddArtifactsToTheSameProducer`, `testAnExistingManifestKeepsItsProducersAndIsRaisedToVersionTwo`, `testTheStandardDeviationOfOneRunIsRefused`, `testWithNoAggregateYouAreToldToAggregateFirst`, `testAnUnknownConfigurationOrMetricIsRefused`, `testABadFormatIsRefusedBeforeAnythingIsWritten`, `testTheRecordOfAnAggregateIsNotAProducerInTheGraph`)
- **Strings:** the refusal messages above (inline, `ExperimentPromotionException`)
- **VS Code:** `ExperimentPromotion.promote(request, editorHandle)` in core; the manifest write goes through the same YAML writer as other manifest edits (comments and order preserved as far as `ManifestWriteService` does).
- **Acceptance:** Promote `acc` mean of configuration `depth_2_lr_0_1` with `%.3f`: the manifest gains producer `sweep_summary` with the artifact above; promoting it twice leaves one artifact; promoting `std` of a one-run configuration is refused with the text above and the manifest is unchanged.
- **Owner:** C5
- **Plan status:** Same

### IDX-13 Promote a single run's value (pinned run)
- **Feature:** From the Runs table: pick the metric (one metric: used; several: a chooser "Metric:" titled "Promote run value"; none: info "The producer declares no value artifact to promote."). The run must be one that counts now in the experiment's state file ("Run '<run>' is not a run that counts in experiment '<id>' now (see its state), so its value is not available."), and have a number for the metric ("Run '<run>' has no number for '<m>'."). The plugin writes `.acadus/experiments/<id>/runs/<run id>.json` (pretty JSON, trailing newline) with `format: acadus-promoted-run/1`, `experiment_id`, `run_id`, `configuration`, `config_id`, `seed` and `params` when known, `commit` and `ended_at` from the run record (`ended_at`, else `timestamp`), and `values` (metric to number from the state file), then declares the artifact id `<experiment>_<config id or run<index>>_<metric>_<seed<n> or run>` with selector `$.values.<metric>` and the chosen format (no statistic is chosen; format default `%.3f`). The file keeps the run's value after a rerun replaces the run that counts for the seed. It is committed with the manuscript by the user.
- **Kotlin:** `engine/ExperimentPromotion.kt`, `engine/ExperimentValues.kt` (`ExperimentState`)
- **Tests:** ExperimentPromotionTest (`testPromotingASingleRunPinsItsValueInAFileOfItsOwn`, `testARunThatDoesNotCountAnyMoreCannotBePromoted`)
- **Strings:** the messages above (inline)
- **VS Code:** Same file and format; a quick pick for the metric.
- **Acceptance:** Promote a run's `acc`: `.acadus/experiments/<id>/runs/<run id>.json` exists with `values.acc`, and the artifact reads it; rerunning the experiment does not change that file.
- **Owner:** C5
- **Plan status:** Same

### IDX-14 Promote dialog
- **Feature:** Dialog "Promote to manuscript" (OK button "Promote") with the label "Number: <configuration key>, <metric>" or "Number: run <id>, <metric>", a Statistic combo (`mean std min max n`; hidden for a single run, which uses `mean`), a Format field (default `%.3f`; comment "A printf format such as %.3f, or empty for the number as it is."), and a line "Inserts \acadusvalue{...} at the caret of the open .tex file." or "No .tex file is open: the macro is copied to the clipboard instead.". A Comparison row without finished runs shows "No finished run of <key> has a number to promote." (title "Promote to manuscript") and no dialog. For statistic `n` with the default format the format is dropped.
- **Kotlin:** `ui/ExperimentsPanel.kt` (`PromoteDialog`, `ExperimentActions.promote`)
- **Tests:** none
- **Strings:** inline, quoted
- **VS Code:** Two quick picks (statistic, then an input box for the format with the default), or a small webview form (E5).
- **Acceptance:** With a `.tex` file open the dialog's last line promises insertion; with none it promises the clipboard.
- **Owner:** E5
- **Plan status:** Same

### IDX-15 Insert the macro or copy it
- **Feature:** With a `.tex` file selected in the editor, `\acadusvalue{<artifact id>}` is inserted at the caret (one undoable edit named "Insert Acadus value"), the caret moves after it, and the document is saved; a notification says "Inserted \acadusvalue{<id>}.". Without a `.tex` editor the artifact is declared, the macro is copied to the clipboard, and a notification says "Declared <id>. No .tex file was open, so \acadusvalue{<id>} is on the clipboard: paste it where the number belongs." A promotion error is a warning notification with the error text.
- **Kotlin:** `engine/ExperimentPromotion.kt` (`currentTexEditor`, `insertAtCaret`), `ui/ExperimentsPanel.kt`
- **Tests:** ExperimentPromotionTest (`testWithNoTexFileOpenTheArtifactIsDeclaredAndTheSnippetReturned`)
- **Strings:** inline, quoted
- **VS Code:** `TextEditor.edit` on `vscode.window.activeTextEditor` when its `languageId` is `latex` (or the file ends in `.tex`); `env.clipboard.writeText` otherwise.
- **Acceptance:** With the caret in `main.tex`, promote: the macro appears at the caret and Undo removes it in one step; with no editor, paste gives the macro.
- **Owner:** E2
- **Plan status:** Same

### IDX-16 Experiment-derived value origin
- **Feature:** An artifact "comes from an experiment" when its path is `.acadus/experiments/<id>/aggregate.json` with a selector `$.by_id.<config>.<metric>.<stat>` or `$.configurations[<i>].metrics.<metric>.<stat>` (index resolved through the aggregate; `stat` is `mean|std|min|max|n`; `<id>` is `[A-Za-z0-9_-]+`), or `.acadus/experiments/<id>/runs/<run id>.json` with `$.values.<metric>`. The selector may carry the `json:` or `$` prefix. Anything else is not an experiment value.
- **Kotlin:** `engine/ExperimentValues.kt` (`ExperimentOrigin`, `ExperimentPaths`, `AggregateFile`)
- **Tests:** ExperimentSupersessionTest (`testTheOriginIsReadFromThePathAndSelectorOfAnArtifact`)
- **Strings:** none
- **VS Code:** Same regexes.
- **Acceptance:** Table test over path and selector pairs returns the expected origin or null.
- **Owner:** C2
- **Plan status:** Same

### IDX-17 Superseded result rule
- **Feature:** A value from an experiment is superseded when a finished run of the same experiment and configuration exists that (1) is not one of the runs the bound result cites (the aggregate's `run_ids` for that configuration, or the pinned run itself), (2) ended after the latest run the bound result cites (`ended_at`, else the record `timestamp`; compared as strings of ISO instants, missing counts as empty), and (3) was made at the aggregate's commit or at a descendant (`git merge-base --is-ancestor`); outside git, or when the bound result has no commit, only the first two rules apply; a run whose commit is null while the bound has one is ignored; a run on another branch is ignored. "Same configuration" compares the params as objects (same keys, numbers compared as numbers: `2` equals `2.0`); for a pinned run the seed must also be equal. The candidates are the run records with that `experiment_id`, state `finished`, and no `aggregate_of` key (the `<id>-aggregate` pseudo-producer record is not a candidate), cached until the `.acadus/runs/` folder changes (file count, newest mtime, folder mtime). If the bound result cites no known run, or the aggregate or configuration is missing, nothing is reported. An aggregate written again is not "newer" by this rule. The check runs no process other than `git merge-base` (cached per commit pair). The message is "This value comes from experiment '<id>', configuration <key>, but <n> newer finished run(s) of that configuration exist(s) (the latest ended <time or 'at an unknown time'>)." with the configuration shown as the aggregate's key, or `k=v,k=v, seed <n>` for a pinned run.
- **Kotlin:** `engine/ExperimentValues.kt` (`ExperimentSupersession`, `Superseded`)
- **Tests:** ExperimentSupersessionTest (all nine tests)
- **Strings:** the message above (inline)
- **VS Code:** Same pure logic in core; the git call through `GitHead.isAncestor`.
- **Acceptance:** The nine Kotlin scenarios as vitest tests: all-finished aggregate not superseded; newer run supersedes; other configuration, earlier end, or unfinished run ignored; params compare as numbers; non-descendant commit ignored in git; descendant counts; no aggregate means nothing to warn; pinned run superseded by newer run with same seed and params.
- **Owner:** C2
- **Plan status:** Same

### IDX-18 Superseded warning and its fix
- **Feature:** The inspection "Acadus: value from a superseded experiment result" puts a warning on each `\acadusvalue{id}` whose artifact has an experiment origin that is superseded (message from IDX-17) with the quick fix "Update to the latest result". The fix runs in a background task "Acadus: updating <id> to the latest result": for an aggregate value it runs `experiment aggregate` again and adopts the new file; for a pinned run it pins the newest newer run (writes its file, repoints the artifact in the manifest to that file, rebuilds) and adopts it; then propagate-only (RUN-42). Messages: "'<id>' already holds the latest result.", "Unknown artifact '<id>'.", "No producer declares '<id>'.", "'<id>' does not read an experiment result.", "Aggregating '<exp>' failed: <error>", "The newest run <run> is not in the experiment's state, so its value is not available. Run the experiment again.", "Run <run> has no number for '<m>'.", "The manifest does not declare '<id>' any more.", and the success texts "Aggregated '<exp>' again; '<id>' now reads <n> more run(s)." and "'<id>' now reads run <run>.". The result is a notification titled "Experiment result" (info on success, warning on a refusal).
- **Kotlin:** `inspection/LaTeXSupersededResultInspection.kt`, `engine/ExperimentPromotion.kt` (`updateToLatest`), `engine/ManifestWriteService.kt` (`repointArtifact`)
- **Tests:** LaTeXSupersededResultInspectionTest (all four), ExperimentPromotionTest (`testUpdatingASupersededAggregateAggregatesAgainAndAdoptsTheNewNumber`, `testUpdatingAPinnedRunPointsTheArtifactAtTheNewestRun`, `testUpdatingSomethingThatIsNotSupersededSaysSo`)
- **Strings:** quoted above; the inspection's display name is in `plugin.xml` ("Acadus: value from a superseded experiment result", group "Acadus", level WARNING, on by default)
- **VS Code:** Diagnostic (warning, source "Acadus") on the macro range with a code action "Update to the latest result" (E2). The core `updateToLatest` is C5. The diagnostic recomputes when `.acadus/runs/` or the aggregate changes.
- **Acceptance:** With a newer finished run than the aggregate cites, the macro shows the warning with the message above; applying the code action reruns aggregate and the warning disappears; on a pinned run the manifest path changes to the newer run's file.
- **Owner:** E2
- **Plan status:** Same

### IDX-19 Update-to-latest logic
- **Feature:** The core of IDX-18: `updateToLatest(artifactId)` per origin type with the messages listed in IDX-18.
- **Kotlin:** `engine/ExperimentPromotion.kt`
- **Tests:** ExperimentPromotionTest
- **Strings:** see IDX-18
- **VS Code:** Same function.
- **Acceptance:** See IDX-18.
- **Owner:** C5
- **Plan status:** Same

## Recording results in the knowledge base

### IDX-20 Record an experiment as a result
- **Feature:** `record(experimentId, outcome, statement, tests)`: outcome must be one of `supports`, `contradicts`, `mixed`, `inconclusive` (case-insensitive; else "Unknown outcome '<o>'. Use one of: supports, contradicts, mixed, inconclusive."); the statement must be non-blank ("Pass the statement: what the experiment showed, in a person's words."); `tests`, when given, must match `^(acadus-kb:kb-<26 chars>/)?idea-<slug>-<6 chars>@<version >= 1>$` ("'tests' is <idea id>@<version>, for example idea-trust-calibration-probe-k3x5q2@2, or acadus-kb:<kb id>/<idea id>@<version>."). Then the knowledge base must take results (`recordResultProblem`: a folder connection, a working acadus-kb, the `ideation` command; a non-folder connection gives supported false with the message "This project's knowledge base is reached by a <kind> connection, and recording a result reads the run export from this machine, so it needs a local folder. Run `acadus-kb ideation result add --run <export>` where the knowledge base lives, or switch to a local folder in Settings."; no `ideation` gives "The installed acadus-kb<version> has no `ideation` command. Upgrade it with `uv tool upgrade acadus-kb`, then run `acadus-kb extensions enable ideation` in the knowledge base.") and a knowledge base must exist at the folder ("This project has no knowledge base at <path>. Set one up first."). The recorder then runs `experiment export` and takes the printed `argv` (which must read `acadus-kb ... ideation result add ...`, else "acadus-exp printed a command this plugin cannot read: <argv>"), rewrites it with every value joined to its flag as `--flag=value` for `--tests --outcome --statement --run --experiment --user --kb`, replaces `--tests` and the statement with the caller's values when given, appends `--tests=<tests>` when the printed command had none, and runs `acadus-kb ideation result add <args>` on the knowledge base folder (timeout 300 s, the `PLAN_TIMEOUT_MS` constant). Success: result id from `result.id` in acadus-kb's JSON; the info has the runs cited, bundle path (relative, with forward slashes), the export format, `experimentIncluded`, the list of attempts, acadus-kb's last output line, and the hint "To discuss this result in a new ideation session, call acadus_discuss_result with resultId <id>." Fallbacks, in this order and decided from acadus-kb's error text, never from `--version`: (1) `acadus-run/2` with the experiment bundle; (2) when the text contains "unrecognized arguments" and "--experiment", export again with `--omit-experiment`; (3) when the text contains "unknown run export format", export again with `--run-format acadus-run/1 --omit-experiment`; any other error is returned at once. Attempts are described as "acadus-run/2 with the experiment bundle", "acadus-run/2 without the experiment bundle", "acadus-run/1 without the experiment bundle" (at most three attempts). An experiment with unfinished runs is refused by acadus-exp and its reason is the message.
- **Kotlin:** `engine/ExperimentResultRecorder.kt`, `engine/kb/KnowledgeBaseService.kt` (`recordResultProblem`, `recordResultWithArgs`, `requirePresent`)
- **Tests:** ExperimentResultRecorderTest (all thirteen), ExperimentToolsTest (`testRecordingAnExperimentResultNeedsTheKnowledgeBaseAndThenRecordsIt`), ExperimentsExpIntegrationTest (opt-in)
- **Strings:** inline, quoted
- **VS Code:** Same logic in core; acadus-kb runs through `ProcessRunner`.
- **Acceptance:** The thirteen recorder tests as vitest tests against the fake acadus-exp and `FakeAcadusKb`: the printed command is run with every value as `--flag=value` (a statement starting with `-` survives); an acadus-kb that rejects `--experiment` gets the second attempt; one that rejects the `/2` format gets the third; any other refusal is reported at once; a server connection is reported as unsupported and nothing is exported.
- **Owner:** C5
- **Plan status:** Same

### IDX-21 Confirmation text for an agent-initiated experiment result
- **Feature:** Before an agent records, the user is asked (unless brave mode): "An AI agent wants to record experiment '<id>' (<n> finished runs) as one '<outcome>' result testing <idea@version list, or the caller's tests, or 'the idea version the export names (the experiment declares none)'> in the knowledge base: <statement>\nacadus-kb will file a status proposal for a person to decide; the idea's status is not changed." An unknown experiment raises its status error.
- **Kotlin:** `engine/ExperimentResultRecorder.kt` (`confirmationDetails`)
- **Tests:** ExperimentResultRecorderTest (`testTheConfirmationNamesTheIdeaVersionAndTheNumberOfRuns`, `testTheConfirmationRefusesAnUnknownExperiment`)
- **Strings:** inline, quoted
- **VS Code:** Modal confirmation through `Prompts.confirm` (E7 wires it for the tool); see `agents.md`.
- **Acceptance:** Matches the two tests.
- **Owner:** C5
- **Plan status:** Same

### IDX-22 Record Result dialog and notification
- **Feature:** Record Result opens the status (error dialog titled "Experiment <id>" if acadus-exp does not answer), then the dialog "Record experiment <id> as a result" (OK "Record result"): the line "Cites <finished> finished of <planned> planned runs; testing <idea@version or 'the idea version in the experiment file (none is declared)'>.", Outcome combo (four outcomes), Statement text area (required: validation "Write what the experiment showed."), optional Tests field ("Optional: <idea id>@<version> to override the experiment file."), and the line "acadus-kb files a status proposal for you to decide; the idea's status is not changed.". The work runs in a task "Recording experiment <id> in the knowledge base". On success with a result id the "Result recorded" notification (IDX-35) shows "<Recorded <result>.> It cites <n> runs" plus "; this acadus-kb is older and stored it without the experiment block" when the block was omitted; on failure a notification titled "Experiments" with the message (error). A thrown refusal is an error notification with its text.
- **Kotlin:** `ui/ExperimentsPanel.kt` (`RecordResultDialog`, `ExperimentActions.recordResult`)
- **Tests:** none
- **Strings:** inline, quoted
- **VS Code:** A small form (webview or multi-step input: pick outcome, multiline statement, optional tests).
- **Acceptance:** The statement field is required; the outcome list has exactly four entries; after success the notification offers "Discuss this result".
- **Owner:** E5
- **Plan status:** Same

### IDX-23 Record one run's result (knowledge base side)
- **Feature:** For one run (`acadus_record_result`): the run is exported (IDX/RUN-52), then `acadus-kb ideation result add --run=<export path> --outcome=<o> --statement=<s> [--tests=<t>]` runs on the knowledge base folder with every value as `--flag=value`. Same prerequisites as IDX-20. acadus-kb checks the export against its schema, that the idea has the version, and the fingerprint, then files a status proposal; Acadus never writes into the knowledge base and never changes an idea's status. `--tests` accepts `idea@n` or `acadus-kb:<kb id>/<idea id>@<n>` and may be omitted when the export's `tests` names exactly one idea version. The tool exports `/2` and, on "unknown run export format", exports `/1` and tries once more; the result says which format was accepted (`exportFormat`); other failures are reported without a second try. The KB must be a local folder with `ideation`; otherwise the result has `supported: false` and a message, nothing is written. Outcome and statement are the person's: agents are told to ask.
- **Kotlin:** `engine/kb/KnowledgeBaseService.kt` (`recordResult`), `engine/RunExportService.kt`
- **Tests:** KnowledgeBaseOpsTest, IdeationOpsTest, KnowledgeBaseServiceTest
- **Strings:** the KB problem texts of IDX-20
- **VS Code:** Core method `recordResult`; the tool and its confirmation prompt are in `agents.md` (names the idea version, says a status proposal will be filed).
- **Acceptance:** Against `FakeAcadusKb`: the recorded argv has `--run=<path>`, `--outcome=`, `--statement=`, `--tests=` joined with `=`; a `/2` rejection retries once with `/1`.
- **Owner:** C6
- **Plan status:** Same

### IDX-24 The `tests` declaration of a producer
- **Feature:** A producer may declare `tests:` in `.acadus/manifest.yaml`: a list of mappings `{idea, version, kb}`. `idea` is the knowledge base's idea id and must match `^idea-[a-z0-9-]+-[a-z2-7]{6}$`; `version` is an integer of 1 or more; `kb` is optional and, when present, must match `^kb-[0-9a-hjkmnp-tv-z]{26}$`, as `acadus-kb id` prints it (with it, acadus-kb refuses a result in another knowledge base). Problems, each reported as a manifest problem and the entry skipped: "'tests' in producer '<id>' must be a list" (the whole value is dropped), "'tests' entry <i> of producer '<id>' is not a map", "... missing 'idea'", "... has an invalid idea id: '<x>' (expected idea-<words>-<6 characters>)", "... missing 'version'", "... has an invalid version: <v> (expected a positive integer)", "... has an invalid kb id: <v> (expected kb- and 26 characters, as acadus-kb id prints it)". Duplicate entries are kept once. More than 100 entries gives "Producer '<id>' declares <n> 'tests' entries; at most 100 are used" and the first 100 are kept. The declaration is optional; a producer without one exports an empty list. The manifest's `tests` is copied into each run record when the run starts, and the export reads it from the record and never from the manifest.
- **Kotlin:** `engine/ArtifactManifestParser.kt` (`parseTests`, `MAX_TESTS`), `model/ProvenanceModel.kt` (`ProducerTest`)
- **Tests:** ManifestParserTest, ManifestV2Test, RunExportServiceTest (`testServiceWritesTheFileUnderExportsAndTakesTestsFromTheRecordNotTheManifest`)
- **Strings:** the problem texts above (inline)
- **VS Code:** Same parser; the manifest JSON Schema and completion know the `tests` field (see provenance.md).
- **Acceptance:** A manifest with a malformed `tests` entry shows a problem naming the entry and the other entries still apply; 101 entries keep 100 and report the limit.
- **Owner:** C2
- **Plan status:** Same

## The idea trajectory

### IDX-25 Project side of the trajectory
- **Feature:** `ProjectSideReader.read(base, ideaId)` reads, by plain file access (no acadus-exp, no IDE index; unreadable files skipped): plans in `.acadus/plans/*.md` whose `idea` is the idea (any version); implementation records in `.acadus/implementations/*.json` for the idea; experiments in `.acadus/experiments/*.yaml` whose text contains the idea id and whose `tests` (a mapping or a list of `{idea, version, kb?}`) names it (event time: `invocation.started_at` of the state file, else the earliest run time among its non-aggregate run records, else the file's mtime; counts of planned items and finished runs); and run records in `.acadus/runs/*.json` whose text contains the idea id and whose `tests` names it (time: `timestamp`, else `started_at`; aggregate records, whose producer id ends in `-aggregate`, are runs flagged as aggregates).
- **Kotlin:** `trajectory/ProjectSide.kt`
- **Tests:** TrajectoryJoinTest (`testThingsOfAnotherIdeaAreNotJoined`, `testPlansOfAnotherVersionKeepTheirVersion`, `testAnExperimentWithoutAStateFileIsDatedByItsFirstRunElseItsFile`, `testUnreadableFilesAreSkipped`)
- **Strings:** none
- **VS Code:** Same reader with async file reads; for a large `.acadus/runs/` the cheap `text.includes(ideaId)` pre-filter before parsing stays.
- **Acceptance:** Fixture project with plans, a record, an experiment and runs for two ideas: only the asked idea's items come back; a corrupt JSON is skipped without an error.
- **Owner:** C6
- **Plan status:** Same

### IDX-26 Joining the two sides
- **Feature:** `TrajectoryJoin.join(ideaId, kbJson, kbNote, projectSide)` makes one list of events. KB events: `version` ("Version <n> (<type>)", statement and "(by <who>)"), `grounding` (title "<relation> <target>", detail the quoted evidence and "(accepted by <who>)"; targets: a claim `<paper>#cN` opens `paper/<paper>`, a paper id matching `^[a-z]+[0-9]{4}[a-z0-9]*-[a-z0-9]{6}$` opens `paper/<id>`, anything else `concept/<slug>`; an upstream-layer entry has no target), `session` (title "Session <title or id>", detail "cites turn(s) ..." or "the session record is gone"; target `x/ideation/session/<id>?turn=<first>`), `related-idea` ("Derives from " or "Led to " plus title, detail relations, `status <s>`, "the idea is gone"), `result` ("Result <id>: <outcome>", detail statement, "<n> run(s)" with failed and dirty counts, "experiment <id>, <n> configurations", "orphaned"; targets `x/ideation/result/<id>` and the Experiments tab when the project has that experiment), `status` ("Status proposal <outcome>: <status>", detail "was <previous>; <note>; <rationale>"), `code` (merged by implementation id). Project events: `plan` ("Plan <id>: <title>", detail status and ", approved by <who>", target the plan file), `code` ("Implementation <id>", detail: state, branch, `<base7>..<head7>` or "from <base7>", plan, checks, "behind <n> run(s) in <results>", "the knowledge base also saw <ranges>"; targets: the record file, the commit diff when there is a head commit, the plan file; the event is dated by the record's `created_at`; a KB `code` event with no project record is shown alone: "plan <p>; <ranges>; behind <n> runs in <results>; the project has no record of it"), `experiment` ("Experiment <id>", detail "tests <list>; producer <p>; <finished> of <planned> runs finished; recorded in <results>"), `run` ("Run <id>" or "Aggregate <id>", detail state with "(exit <n>)", "experiment <id>", params, "seed <n>", "cited by <results>"; target the run's logs). An experiment named by a KB result and a run cited by a result (`acadus:<project>/<producer>/<run id>`, matched on the last path segment) keep their project event and gain the KB side (shown as "Both"); a run only a result knows stays inside that result. Notes (shown above the table): the KB note or "No knowledge base is connected for this project, so only what the project holds is shown.", the KB's own `note`, and "The project holds no plan, implementation, experiment, or run for this idea." when the project side is empty.
- **Kotlin:** `trajectory/TrajectoryJoin.kt`, `trajectory/TrajectoryModel.kt`
- **Tests:** TrajectoryJoinTest (all 22), TrajectoryExpIntegrationTest (opt-in)
- **Strings:** inline, quoted
- **VS Code:** Same pure function; fixtures in `src/test/testData/trajectory/` are copied unchanged.
- **Acceptance:** The 22 join tests as vitest tests with the same fixtures, including the worked example in sequence.
- **Owner:** C6
- **Plan status:** Same

### IDX-27 Ordering of trajectory events
- **Feature:** Events sort by instant (parsed as instants: `...:09.875Z` sorts after `...:09Z`; offset date-times accepted), then by kind order `version, grounding, session, related-idea, plan, code, experiment, run, result, status`, then id, then title; an event whose time does not parse sorts last. A result sorts after the runs it cites and after the latest run of the experiment it records (its displayed time stays the one acadus-kb gave), because acadus-kb dates it to the second and the aggregate record is made just before.
- **Kotlin:** `trajectory/TrajectoryJoin.kt`, `trajectory/TrajectoryModel.kt`
- **Tests:** TrajectoryJoinTest (`testEventsWithTheSameInstantFollowTheDocumentedKindOrder`, `testInstantsAreComparedAsInstantsNotAsText`, `testAResultDatedToTheSecondStillSortsAfterTheAggregateOfItsExperiment`, `testAnEventWithNoParsableTimeSortsLast`)
- **Strings:** none
- **VS Code:** Same comparator (use `Date.parse` with sub-second precision or `Temporal`-style manual parse, not string compare).
- **Acceptance:** The four tests.
- **Owner:** C6
- **Plan status:** Same

### IDX-28 Loading a trajectory and its fallbacks
- **Feature:** `load(ideaId)`: a blank id is refused ("Name the idea (an id like idea-trust-calibration-probe-k3x9q2)."). It asks `acadus-kb ideation trajectory <id>` when the knowledge base has `ideation` (a server connection, a missing acadus-kb, or an acadus-kb without `ideation` gives a note "The knowledge base gave no trajectory (<reason>), so only what the project holds is shown." and the project side is shown). The project side is always read. If the KB gave nothing and the project side is empty: error "Nothing is known about <id>: <note or 'the knowledge base has no such idea'>, and the project holds no plan, implementation, experiment, or run for it." An idea unknown to the project shows the KB side alone. `ideaOfFile(path)` returns the idea of a plan (`.acadus/plans/<id>.md`), an implementation record (`.acadus/implementations/<id>.json`) or an experiment file (`.acadus/experiments/<id>.yaml`, the first of several `tests`), else null. Messages from the KB service: "Idea <id> was not found in the knowledge base: <reason>", "The trajectory of <id> could not be read: <reason>", "This project's knowledge base is reached by a server connection, which the plugin cannot read an idea from. Connect a local folder or a command in Settings."
- **Kotlin:** `trajectory/TrajectoryService.kt`, `engine/kb/KnowledgeBaseService.kt` (`ideaTrajectory`, `ideationProblem`, `ideas`)
- **Tests:** TrajectoryServiceTest (all ten), TrajectoryToolsTest, TrajectoryExpIntegrationTest
- **Strings:** inline, quoted
- **VS Code:** Same service in core.
- **Acceptance:** The ten service tests as vitest tests with the fake acadus-kb (`FakeAcadusKb`).
- **Owner:** C6
- **Plan status:** Same

### IDX-29 Trajectory filtering and text form
- **Feature:** `filtered(kinds, version)` keeps events whose kind is in the set and whose version equals the filter or is null (events with no version always stay). `lines()` gives one line per event: `<atText> <kind wire>[ v<version>] [<sides joined by "+", lower case, kb first>] <title>[: <detail>]`.
- **Kotlin:** `trajectory/TrajectoryModel.kt`
- **Tests:** TrajectoryJoinTest (`testFiltersByKindAndVersion`, `testTheLinesAreOneRowPerEventWithTheSidesNamed`), TrajectoryToolsTest
- **Strings:** none
- **VS Code:** Same.
- **Acceptance:** The two tests.
- **Owner:** C6
- **Plan status:** Same

### IDX-30 Trajectory view
- **Feature:** A closeable tab "Trajectory: <idea id without `idea-`, first 28 chars>", one per idea (opening the same idea again replaces its tab; the tool window is shown and the tab selected). The header: "<title or id> (<idea id>), <status>, version <n>" and the notes in a grey block. Filters: one checkbox per kind present, labelled "<kind label> (<count>)" (labels: Version, Literature, Session, Related idea, Plan, Code, Experiment, Run, Result, Status), all on; a Version combo ("All versions", `v1`, ...) shown only with more than one version; a "Reload" link. Table columns: When (`yyyy-MM-dd HH:mm` local, else the source text, else "unknown"), Kind (with an icon), Version (`v<n>`), Seen in ("Both", "Knowledge base", "Project"), What (`title: detail`, tooltip with both). Empty text "No events match the filters". Double-click or Enter opens the first target of the selected row; the context menu lists all targets by label; a row with no target opens nothing. Loading shows a background task "Reading the trajectory of <idea>"; an error is a warning notification titled "Idea trajectory". Help topic: the ideation page.
- **Kotlin:** `ui/TrajectoryPanel.kt`, `ui/TrajectoryTab.kt`
- **Tests:** TrajectoryPanelTest (`testShowsEveryEventAndFiltersByKind`, `testOpeningARowOpensItsFirstTarget`, `testARowWithNoTargetOpensNothing`)
- **Strings:** inline, quoted
- **VS Code:** Webview panel in the editor area (one per idea, `retainContextWhenHidden` off, state restored by idea id) so tabs close independently; E6 owns it with the E4 kit. (Plan: "Webview".)
- **Acceptance:** Open the trajectory of the worked-example idea: filters toggle rows, a row with two targets lists both in its context menu, reopening the same idea replaces the panel.
- **Owner:** E6
- **Plan status:** Same

### IDX-31 Navigation targets of a trajectory row
- **Feature:** A target opens: a KB route in the Knowledge Base tab (`paper/<id>`, `concept/<slug>`, `x/ideation/idea/<id>`, `x/ideation/session/<id>[?turn=<n>]`, `x/ideation/result/<id>`); a project file in an editor (warning "<file> is not in the project." when missing); the Experiments tab with that experiment selected (warning "Experiment <id> is not in the Experiments tab (it needs the acadus-exp runner)." when absent); a run's logs (info "Run <id> has no log files." when none); a commit range diff (task "Preparing the diff", then the diff of changed files except `.acadus/implementations/`, or the warning "No changes, or the commits are not in this repository: <base7>..<head7>."). A grounding target that is neither a claim nor a paper opens a concept page, so a challenge slug may land on a missing page (known limitation).
- **Kotlin:** `ui/TrajectoryTab.kt` (`TrajectoryNavigator`), `ui/implementation/ReviewDiff.kt`
- **Tests:** TrajectoryJoinTest (`testNavigationTargetsOfEveryKind`, `testGroundingTargetsMapToKnowledgeBasePages`, `testAGroundingEntryOfAnUpstreamLayerHasNoPageToOpen`, `testAResultInAnExperimentTheProjectDoesNotHaveHasNoExperimentTarget`, `testAnImplementationRecordStillRunningHasNoDiffTarget`)
- **Strings:** inline, quoted
- **VS Code:** KB routes open the KB editor tab at that route (`knowledge-base.md`); diffs use `vscode.diff` through a git content provider (one diff per file, multi-diff editor when available).
- **Acceptance:** Each target kind opens the right surface; a diff target for a range shows the changed files with the base on the left.
- **Owner:** E6
- **Plan status:** Same

### IDX-32 Ways to open a trajectory
- **Feature:** (a) Tools > Acadus > "Idea Trajectory..." (`Acadus.Trajectory.Show`; visible only in an Acadus project; uses the idea of the selected plan, implementation record or experiment file, else lists the KB's ideas in a popup titled "Idea trajectory" with rows `<title or id>  (<type>, <status>, v<n>)`; with no ideas listed an input dialog "The knowledge base lists no ideas. Idea id (the project's own files are still read):"); (b) the project view context menu "Idea Trajectory" (`Acadus.Trajectory.ShowForFile`; visible only on `.acadus/plans/*.md`, `.acadus/implementations/*.json`, `.acadus/experiments/*.yaml`; a file with no idea shows "This file does not name an idea."); (c) the Trajectory button of the Knowledge Base tab (the idea on screen, else the list of (a)); (d) the banners of a plan and of an implementation record (IMP-22, IMP-23); (e) the Experiments context menu (IDX-04); (f) the agent tool `acadus_idea_trajectory` (agents.md).
- **Actions:** Acadus.Trajectory.Show, Acadus.Trajectory.ShowForFile
- **Kotlin:** `actions/trajectory/TrajectoryActions.kt`, `ui/kb/KnowledgeBaseEditor.kt`
- **Tests:** TrajectoryServiceTest (`testTheIdeaOfAPlanAnImplementationRecordAndAnExperimentFile`)
- **Strings:** quoted
- **VS Code:** Commands `acadus.trajectory.show`, `acadus.trajectory.showForFile` (explorer context, `when: resourcePath =~ /\.acadus\/(plans\/.*\.md|implementations\/.*\.json|experiments\/.*\.yaml)$/`), a quick pick for the list.
- **Acceptance:** Right-click a plan file in the explorer: "Idea Trajectory" is present and opens the panel; right-click `manifest.yaml`: the entry is absent.
- **Owner:** E6
- **Plan status:** Same

## Discuss a result

### IDX-33 Discuss result core
- **Feature:** `start(facts)`: refuses when the KB cannot do ideation (message of `ideationProblem`); builds the seed (IDX-34); starts `acadus-kb ideation session new --title=Discuss <result id> [--seed=<seed>]` (the `--seed` option is used only when `session new --help` mentions `--seed`, read once per executable; today no acadus-kb has it); starting calls no model and costs nothing, the session is visible to every reader of the knowledge base; the session id is `session` in acadus-kb's JSON; on failure "The session could not be started: <reason>". Result: success, session id, route `x/ideation/session/<id>`, `seeded`, seed text, and the message "Started session <id>, seeded with the result." or "Started session <id>. This acadus-kb cannot seed a session, so the result is not in it yet: sending it as the first turn calls a model." `estimate(session, seed)` runs `ideation say --plan <session> <seed>` (nothing called or stored) and reads `estimate.total_usd`. `sendSeed` runs `ideation say <session> <seed>` (stores the turn, calls a model, files suggestions; timeout 10 minutes, `PULL_TIMEOUT_MS`; the other ideation commands use 300 s). Commands that record who acted ("asSomeone"): if the failure text contains "who is acting", the project's git `user.email` is passed as `--user=<email>` and the command repeated; with no such email the refusal is returned.
- **Kotlin:** `trajectory/DiscussResult.kt`, `engine/kb/KnowledgeBaseService.kt` (`startSession`, `sayEstimateUsd`, `say`, `sessionSeedSupported`)
- **Tests:** DiscussResultTest (all fifteen), TrajectoryToolsTest
- **Strings:** inline, quoted
- **VS Code:** Same core.
- **Acceptance:** The DiscussResult tests as vitest tests against `FakeAcadusKb`: an acadus-kb that cannot seed gets an empty session and nothing is sent; one that can seed gets `--seed` and is asked nothing; the estimate call is a dry run.
- **Owner:** C6
- **Plan status:** Same

### IDX-34 Result seed text
- **Feature:** The seed is built from acadus-kb's own record of the result (`ideation result show <id>`) when it answers, else from the facts the caller has. It starts with a letter (since `ideation say` reads a leading `-` as an option): `Result <id> tested <idea@n> ("<title>", version <n>).` then lines "The idea as tested: <statement_tested>", "Outcome: <o>.", "What it showed: <statement>", for an experiment "Experiment <id>: aggregate over <runs> runs in <n> configurations." and up to 12 configuration lines `- <key>: <metric> mean <value to 4 significant digits> (n=<n>); ...`, "- and <n> more configurations.", and ends with "What new questions does this result raise, and does it change how the idea should be stated?".
- **Kotlin:** `trajectory/DiscussResult.kt` (`ResultSeed`)
- **Tests:** DiscussResultTest (`testTheSeedHoldsTheStatementTheOutcomeTheVersionAndTheAggregate`, `testTheSeedFallsBackToWhatTheCallerKnowsWhenAcadusKbCannotShowTheResult`)
- **Strings:** quoted
- **VS Code:** Same pure function.
- **Acceptance:** The two tests.
- **Owner:** C6
- **Plan status:** Same

### IDX-35 Discuss this result flow
- **Feature:** After a result is recorded (Record Result, or an agent), a notification titled "Result recorded" offers the action "Discuss this result" (not on an error). The flow, on background tasks: if the KB cannot do ideation, a warning titled "Discuss a result" with the reason; else "Starting a session about <result id>"; the session is opened in the KB tab right away; when the session is seeded a notification says so and nothing is asked; otherwise the plugin asks for the estimate and shows a confirmation "Send result <id> as the first turn of the session?\n\nA turn calls a model and files suggestions in the knowledge base, so it costs money: <about $0.12 or 'an amount acadus-kb could not estimate'> by acadus-kb's estimate. The session is visible to every reader of the knowledge base. Nothing is sent if you say no, and the empty session stays." with buttons "Send" and "Not now". No: notification "Started session <id> without the result in it. Nothing was sent." Yes: send; success "Sent the result as the first turn of <id>." and the session is shown again; failure "The turn was not sent: <reason>" (error). The `confirm` and `openRoute` hooks are test seams.
- **Kotlin:** `ui/DiscussResultFlow.kt`, `trajectory/DiscussResult.kt` (`confirmationText`, `costText`)
- **Tests:** DiscussResultTest (`testWhenThePersonSaysNoTheSessionIsStartedAndOpenedButNoTurnIsSent`, `testWhenThePersonSaysYesTheResultIsSentAsTheFirstTurn`, `testASeedingAcadusKbIsNotAskedAnythingAndNothingIsSent`, `testRecordingAResultOffersToDiscussIt`, `testAFailedRecordingOffersNothing`)
- **Strings:** quoted
- **VS Code:** `showInformationMessage` with the action "Discuss this result"; the confirmation is a modal message (plan: "confirmation as a modal message"); injectable `confirm` and `openRoute` for tests.
- **Acceptance:** Record a result against the fake: the notification shows "Discuss this result"; clicking it opens the KB tab on the session and shows the cost confirmation; "Not now" sends nothing.
- **Owner:** E6
- **Plan status:** Same

## Unclear behaviour

- `engine/ExperimentValues.kt` and `docs/experiments.md`: the doc says the superseded fix "runs `experiment aggregate` again"; for an aggregate value the code also needs `aggregate.json` to exist (otherwise `check` returns null and the message is "already holds the latest result"). Whether acadus-exp rewrites `by_id` keys when a configuration is renamed is not visible here.
- `adapters/exp/ExperimentModels.kt` (`ExperimentPlan.of`): the counts fall back to counting runs by `action`, mapping `to_run` to the action name `run`; the exact action names acadus-exp prints are not in this repository (its `docs/cli.md` governs).
- `ui/ExperimentsPanel.kt`: the `Run` action preselects with the experiment's own `target:` and falls back to the experiment's producer id as the remembered-target key (or the experiment id when the producer is unknown); whether the remembered target should be keyed by experiment is not stated.
- `adapters/exp/ExperimentModels.kt` (`ExperimentFormat.number`): it uses `BigDecimal.toString()` for very small or large values, so `0.00000012` prints `1.2E-7`; the JavaScript equivalent differs in exponent syntax and the tests pin the exact text.
- `trajectory/TrajectoryJoin.kt`: the `session` event target for the KB tab uses the route `x/ideation/session/<id>?turn=<n>`; whether the KB web UI honours the `turn` query is acadus-kb's behaviour.
