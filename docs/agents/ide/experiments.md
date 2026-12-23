---
title: Experiments in the IDE
order: 260
description: The Experiments tab of PyCharm and the Experiments view of VS Code, which run, follow, compare, promote and record acadus-exp experiments.
section: IDE plugins
---

An experiment is a sweep of one producer over parameters and seeds, declared in `.acadus/experiments/<id>.yaml` and run by acadus-exp. The experiment file format, the driver, targets and the run state files are described in [Experiments](../exp/experiments.md) and the commands in [CLI](../exp/cli.md). This page covers the IDE side: the **Experiments** tab (PyCharm, in the Acadus tool window) or **Experiments** view (VS Code, in the Acadus view container). It starts an experiment, follows it, compares its configurations, turns a number into a value in the manuscript, and records the experiment as one result in the knowledge base.

Experiments need the acadus-exp runner. With the built-in runner the tab shows a note with a link to the runner setting (see [Running producers](../manuscript/running-producers.md)). When the runner is acadus-exp and no acadus-exp executable is found, the VS Code view and the PyCharm tab say `acadus-exp is not installed` with **Install acadus-exp** and **Use the built-in runner** (PyCharm adds **Check again**), and show no experiment list or toolbar. In VS Code the `Experiments:` commands that run acadus-exp (Refresh, Run, Cancel, Aggregate, Open Logs, Promote to Manuscript) show in the Command Palette only when the runner is acadus-exp. Every action below calls one `acadus-exp experiment` command, and the same operations are available to agents as the `acadus_experiments` tools ([MCP tools](mcp-tools.md#experiments)).

## Where it is

| | PyCharm | VS Code |
|---|---|---|
| Location | **Experiments** tab of the Acadus tool window | **Experiments** view of the Acadus view container (`acadus.experiments` shows it) |
| Actions | Toolbar and context menus of the tab | View toolbar, row context menus, and the Command Palette as `Acadus: Experiments: ...` |
| Run plan question | Yes and No dialog "Run experiment `<id>`" with **Start** and **Cancel** | Modal with **Start** and **Cancel** |
| Promote | A dialog with the statistic and the format | Two prompts, a quick pick and an input box |
| Record Result | A dialog | A form |
| Progress while running | A background task, Cancel in the task view | A progress notification with **Cancel** |
| Superseded warning | An inspection, "Acadus: value from a superseded experiment result" | A diagnostic in the Problems panel (source `Acadus`, code `superseded`) |

The VS Code commands are `acadus.experiments.refresh`, `.run`, `.cancel`, `.aggregate`, `.openFile`, `.reveal` (Show in View), `.openLogs`, `.promote` and `.recordResult`. From the Command Palette, an action that needs an experiment, a run or a number asks for it with a quick pick when nothing is selected: Open Logs asks for a run, and Promote to Manuscript asks for the experiment, the metric and the configuration.

## What the tab shows

The top table lists every file in `.acadus/experiments/` (`acadus-exp experiment list`): id, producer, the idea version it tests, state (`not-started`, `running`, `complete`, `incomplete`), a progress bar of the planned runs (finished, failed or cancelled or lost, in progress), and problems. An invalid file is listed with its problems and cannot run. With one experiment it is selected for you.

The tables below show the selected experiment, on two tabs.

- **Runs.** One row per planned run: the configuration's parameters, the seed, the state (`pending` before a run exists), the run id, whether an earlier run was reused, and on a Slurm target the scheduler state and detail (`PENDING (Priority)`). Opening a row's logs shows the same files as the Runs tab or view ([Running producers](../manuscript/running-producers.md)).
- **Comparison.** One row per configuration and metric (each value artifact of the producer): mean and sample standard deviation, `n`, minimum and maximum, the number of finished runs, and the failed, cancelled and lost counts. The columns sort. A configuration with one finished run has no standard deviation, and the cell shows the mean alone. A configuration where nothing finished still has a row, so its failures show. When nothing finished the table says "No finished run has produced a number yet".

The line above the tables gives the state, the progress, the driver (alive or lost), why the last invocation stopped, and the target.

## Actions

| Action | What it does |
|---|---|
| Refresh | Reads the experiments again (`Acadus: Experiments: Refresh`, in the VS Code title bar). The tab also refreshes by itself while one runs |
| Run | Asks for a target when more than one is valid (the picker of [Running producers](../manuscript/running-producers.md), preselecting the experiment's own), shows the plan from `acadus-exp experiment run --dry-run` (for example "8 runs in 4 configurations: 6 to start, 2 already finished at this commit, 0 beyond the budget of one start"), and starts the experiment on **Start**. When every run already finished at this commit the question says so and **Start** runs them all again (`--rerun`) |
| Cancel | `experiment cancel`. The driver stops starting runs and runs in progress are cancelled. Enabled while the state is `running` or runs are active |
| Aggregate | `experiment aggregate`. Writes `.acadus/experiments/<id>/aggregate.json` |
| Open Experiment File | Opens the YAML file |
| Open Logs | Opens the logs of the selected run. A run with no log files shows "Run `<id>` has no log files yet." |
| Promote to Manuscript | Inserts the selected number into the open `.tex` file (below) |
| Record Result | Records the experiment in the knowledge base (below) |
| Idea Trajectory | In the PyCharm experiment context menu and the VS Code context menu of an experiment. Opens the [trajectory](ideation.md#the-idea-trajectory) of the idea the experiment tests |

## Following a running experiment

Starting an experiment hands it to a driver process that acadus-exp keeps in the background. The IDE follows it under a progress task or notification: it asks `experiment status` with a growing delay and stops when the driver is done. Cancelling the task cancels the experiment. A remote host that cannot be reached (`host-unreachable`, `auth-failed`, `host-key`) is a connection problem and not a failure. The experiment goes on there and the IDE keeps asking, slowly. Closing the IDE or window leaves the driver running and does not cancel it.

When a project or folder opens, the IDE reads the experiment state files (`.acadus/experiments/<id>.state.json`) and follows every experiment whose driver has not ended or that has runs queued or running. With no `.acadus/experiments/` folder nothing starts. A driver that died leaves its runs going: the next `status` finalizes them, the tab says "the driver died; its runs may still be going", and Cancel stops them.

## Promoting a number into the manuscript

Select a row of the comparison and choose **Promote to Manuscript** (toolbar or context menu). The IDE asks for the statistic (`mean`, `std`, `min`, `max` or `n`) and a format such as `%.3f`. It then:

1. Declares a value artifact on a manifest producer named `<experiment id>_summary`. The producer is created on first use with `run: {kind: command, argv: [acadus-exp, experiment, aggregate, <id>]}` and the experiment file as its input, and the manifest is raised to version 2 if it was version 1.
2. Inserts `\acadusvalue{<artifact id>}` at the caret of the open `.tex` file. In VS Code this is one undoable edit and the file is saved.
3. Adopts the current outputs, so the artifact has a fingerprint and the generated values file has the value.

The artifact reads the aggregate through acadus-exp's selector:

```yaml
- id: sweep_depth_2_lr_0_1_acc_mean
  kind: value
  path: .acadus/experiments/sweep/aggregate.json
  selector: $.by_id.depth_2_lr_0_1.acc.mean
  format: "%.3f"
```

Promoting the same number again reuses the artifact, so one value can appear in several places. Regenerating the producer runs `acadus-exp experiment aggregate`, which reads the runs as they are now. That command runs `acadus-exp` by name, so it must be on the `PATH` of the run environment. A tool install such as `uv tool install` is, and a project `.venv` that is not activated is not, in which case the run fails with exit code 127.

Rules and messages:

- With no `aggregate.json` the IDE says so. Aggregate first.
- The standard deviation of a configuration with one finished run is refused, since it is not defined.
- A configuration with no finished run shows "No finished run of `<configuration>` has a number to promote." and a producer with no value artifact shows "The producer declares no value artifact to promote."
- With no `.tex` file open the artifact is declared, the macro is copied to the clipboard, and a notification says where it came from.

**A single run's value.** In the Runs table, the context menu has **Promote this run's value...** (PyCharm) or **Experiments: Promote to Manuscript** on the Runs tab (VS Code). The aggregate cannot hold one run's number, so the IDE writes `.acadus/experiments/<id>/runs/<run id>.json` (format `acadus-promoted-run/1`: the run, its configuration, seed, commit, `ended_at` and its values, read from the state file) and binds `$.values.<metric>` of that file. The file keeps the value the run produced even after a rerun replaces the run that counts for that seed. Commit it with the manuscript. With several value artifacts a chooser asks for the metric.

## The superseded warning

A value that comes from an experiment can be out of date without any file it reads having changed, because more runs finished after the aggregate was made. The IDE puts a warning on `\acadusvalue{id}` when that happens. In VS Code the message reads "This value comes from experiment '`<id>`', configuration `<configuration>`, but N newer finished runs of that configuration exist", with the time of the latest. The quick fix **Update to the latest result** repairs it.

A result is superseded when a finished run of the same experiment and configuration exists that:

1. is not one of the runs the bound result cites (the aggregate's `run_ids` for that configuration, or the pinned run itself),
2. ended after the latest run the bound result cites (`ended_at`, else the record's `timestamp`), and
3. was made at the commit of the bound result or at a commit that descends from it (`git merge-base --is-ancestor`). Outside git, or when the bound result has no commit, only the first two rules apply. A run on another branch is ignored.

For a pinned run, "same configuration" also means the same seed. The check reads `.acadus/runs/` and the aggregate file, runs no process of its own except `git merge-base`, and leaves the aggregate records alone (acadus-exp's record of an `experiment aggregate`, the `<id>-aggregate` pseudo-producer, is not a producer in the graph). An aggregate that was written again is not "newer" by this rule: its numbers differ from the text, and the usual stale check (value mismatch) reports that.

The fix for an **aggregate value** runs `experiment aggregate` again and adopts the new file. For a **pinned run** it pins the newest newer run and points the artifact at that file. Both run in the background and end with a notification.

## Recording an experiment as a result

**Record Result**, or the tool `acadus_record_experiment_result`, records the experiment in the project's knowledge base as one result that cites every finished run. You choose the outcome (`supports`, `contradicts`, `mixed` or `inconclusive`) and write the statement. The VS Code form also takes an optional `idea@version` that overrides the one in the experiment file.

The IDE runs `acadus-exp experiment export <id> --outcome ... --statement ...`, which writes the run exports and a bundle into `.acadus/exports/<id>/` and prints the `acadus-kb ideation result add` command. It then runs that command on the knowledge base folder, every value passed as `--flag=value`. acadus-kb files a status proposal for you to decide and never changes an idea's status. The limits are those of [one run](ideation.md#recording-a-result): a knowledge base in a local folder with the `ideation` extension. acadus-exp refuses an experiment with unfinished runs.

An older acadus-kb may not read the bundle or the `acadus-run/2` format. The IDE decides from acadus-kb's error text and tries these in order:

1. `acadus-run/2` with `--experiment <bundle>`.
2. When the error says `unrecognized arguments` and names `--experiment` (an argparse of a build without the option), it exports again with `--omit-experiment`. The result then has no experiment block.
3. When the error says `unknown run export format` (a build that reads only `acadus-run/1`), it exports again with `--run-format acadus-run/1 --omit-experiment`.

Any other error is reported at once. The notification, and the tool's `experimentIncluded` and `attempts`, say which form was recorded. After a result is recorded the IDE offers **Discuss this result** ([Ideas and results](ideation.md#discussing-a-result)).

## Agent tools

`acadus_experiments`, `acadus_experiment_status`, `acadus_experiment_compare`, `acadus_run_experiment`, `acadus_cancel_experiment` and `acadus_record_experiment_result` do the same from an agent. `acadus_run_experiment` runs project code, so it asks first and shows how many runs will start. The arguments, results and errors are in [MCP tools](mcp-tools.md#experiments). acadus-exp also has its own server for agents ([acadus-exp MCP](../exp/mcp.md)).
