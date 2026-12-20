# Experiments

An experiment is a sweep of one producer over parameters and seeds, declared in
`.acadus/experiments/<id>.yaml` and run by [acadus-exp](https://github.com/JetBrains-Research/acadus-exp/blob/main/docs/experiments.md).
The **Experiments** view of the Acadus view container starts one, follows it, compares its configurations, turns a
number into a value in the manuscript, and records the experiment as one result in the knowledge base.
Experiments need the acadus-exp runner. With the built-in runner the view shows a note with a link to the
runner setting ([Running producers](running.md)).

## The view

The top table lists every file in `.acadus/experiments/` (`acadus-exp experiment list`): the id, the producer,
the idea version it tests, the state (`not-started`, `running`, `complete`, `incomplete`), a progress bar of the
planned runs (finished, failed or cancelled or lost, in progress), and the problems. An invalid file is listed
with its problems and cannot run. With one experiment, it is selected for you.

The tables below show the selected experiment, on two tabs:

- **Runs.** One row per planned run: the configuration's parameters, the seed, the state (`pending` before a run
  exists), the run id, whether an earlier run was reused, and on a Slurm target the scheduler state and detail
  (`PENDING (Priority)`). Open a row's logs to see the same files as in the
  [Runs view](running.md#the-runs-view).
- **Comparison.** One row per configuration and metric (each value artifact of the producer): the mean and the
  sample standard deviation, `n`, the minimum and maximum, the number of finished runs, and the failed, cancelled,
  and lost counts. The columns sort. A configuration with one finished run has no standard deviation, and
  its cell shows the mean alone. A configuration where nothing finished still has a row, so its failures show.

The line above the tables gives the state, the progress, the driver (alive, or lost), why the last invocation
stopped, and the target.

| Action | What it does |
|---|---|
| Refresh (`Acadus: Experiments: Refresh`) | Reads the experiments again. The view also refreshes by itself while one runs |
| Run | Asks for a target when more than one is valid (the quick pick of [Running producers](running.md#targets), preselecting the experiment's own), shows the plan from `acadus-exp experiment run --dry-run` ("8 runs in 4 configurations: 6 to start, 2 already finished at this commit, 0 beyond the budget of one start"), and starts the experiment on **Start** |
| Cancel | `experiment cancel`: the driver stops starting runs and the runs in progress are cancelled |
| Aggregate | `experiment aggregate`: writes `.acadus/experiments/<id>/aggregate.json` |
| Open Experiment File | Opens the YAML file |
| Open Logs | Opens the logs of the selected run |
| Promote to Manuscript | Inserts the selected number into the open `.tex` file, see below |
| Record Result | Records the experiment in the knowledge base, see below |

Refresh is in the view's title bar. The other actions are in the toolbar at the top of the view and in the context menus of the rows (which read, for example, `Experiments: Run`), and every action is in the Command Palette as `Acadus: Experiments: ...`. From the Command Palette, an action that needs an experiment, a run or a number asks for it with a quick pick when nothing is selected: Open Logs asks for a run, and Promote to Manuscript asks for the experiment, the metric and the configuration.
When every run already finished at this commit, the plan question says so and a **Start** starts them all again
(`--rerun`).

## Following a running experiment

Starting an experiment hands it to a driver process that acadus-exp keeps running in the background. Acadus
follows it under a progress notification: it asks `experiment status` with a growing delay and stops when the driver
is done. Cancel on the notification cancels the experiment. A remote host that cannot be reached (`host-unreachable`,
`auth-failed`, `host-key`) is a connection problem and not a failure: the experiment goes on there, and Acadus
keeps asking, slowly. Closing the window leaves the driver running and does not cancel it.

When a folder opens, Acadus reads the experiments' state files (`.acadus/experiments/<id>.state.json`) and follows
every experiment whose driver has not ended or that has runs queued or running. With no `.acadus/experiments/`
folder, nothing is started. A driver that died leaves its runs
going: the next `status` finalizes them, the view says "the driver died; its runs may still be going", and Cancel
stops them.

## Promoting a number into the manuscript

Select a row of the comparison and choose **Promote to Manuscript** (or the context menu). Two prompts follow: a
quick pick for the statistic (mean, std, min, max, or n) and an input box for a format such as `%.3f`, which
says whether the macro goes into the open `.tex` file or onto the clipboard. Acadus then

1. declares a value artifact on a manifest producer named `<experiment id>_summary` (created on first use, with
   `run: {kind: command, argv: [acadus-exp, experiment, aggregate, <id>]}` and the experiment file as its input;
   the manifest is raised to version 2 if it was version 1),
2. inserts `\acadusvalue{<artifact id>}` at the caret of the open `.tex` file, and
3. adopts the current outputs, so the artifact has a fingerprint and the generated values file has the value.

The insertion is one undoable edit, and the file is saved.

The artifact reads the aggregate through acadus-exp's documented selector:

```yaml
- id: sweep_depth_2_lr_0_1_acc_mean
  kind: value
  path: .acadus/experiments/sweep/aggregate.json
  selector: $.by_id.depth_2_lr_0_1.acc.mean
  format: "%.3f"
```

Promoting the same number again reuses the artifact, so the value can appear in several places. Regenerating the
producer runs `acadus-exp experiment aggregate`, which reads the runs as they are now. That command runs
`acadus-exp` by name, so it must be on the `PATH` of the run environment (a tool install such as
`uv tool install` is; a project `.venv` that is not activated is not, and the run then fails with exit code 127).

Aggregate first: with no `aggregate.json` Acadus says so. The standard deviation of a configuration with one
finished run is refused, since it is not defined. With no `.tex` file open the artifact is declared, the macro is
copied to the clipboard, and a notification says where it came from.

**A single run's value.** On the Runs tab, the context menu has **Experiments: Promote to Manuscript**. The aggregate
cannot hold one run's number, so Acadus writes `.acadus/experiments/<id>/runs/<run id>.json` (format
`acadus-promoted-run/1`: the run, its configuration, seed, commit, `ended_at`, and its values, read from the state
file) and binds `$.values.<metric>` of that file. The file keeps the value the run produced even after a rerun
replaces the run that counts for that seed. Commit it with the manuscript.

## The superseded warning

A value that comes from an experiment can be out of date without any file it reads having changed: more runs
finished after the aggregate was made. Acadus puts a warning (source `Acadus`, code `superseded`) on `\acadusvalue{id}`
when that happens. It reads "This value comes from experiment '<id>', configuration <configuration>, but N newer
finished runs of that configuration exist", with the time of the latest. Its quick fix **Update to the latest result** repairs it.

A result is **superseded** when a finished run of the same experiment and configuration exists that

1. is not one of the runs the bound result cites (the aggregate's `run_ids` for that configuration, or the
   pinned run itself),
2. ended after the latest run the bound result cites (`ended_at`, else the record's `timestamp`), and
3. was made at the commit of the bound result or at a commit that descends from it (`git merge-base
   --is-ancestor`). Outside git, or when the bound result has no commit, only the first two rules apply. A run
   on another branch is ignored.

For a pinned run, "same configuration" also means the same seed. The check reads `.acadus/runs/` and the aggregate
file, never runs a process of its own except `git merge-base`, and leaves the aggregate records alone (acadus-exp's
record of an `experiment aggregate`, the `<id>-aggregate` pseudo-producer, is not a producer in the graph).

An aggregate that was written again is not "newer" by this rule. Its numbers differ from the text, and the usual
stale check (value mismatch) reports that.

The fix, for an **aggregate value**, runs `experiment aggregate` again and adopts the new file. For a **pinned run**
it pins the newest newer run and points the artifact at that file. Both run in the background under a progress
notification and end with an **Experiment result** notification.

## Recording an experiment as a result

**Record Result** (and the agent tool `acadus_record_experiment_result`) records the experiment in the project's
knowledge base as one result that cites every finished run. A form asks for the outcome (four choices) and the
statement, and takes an optional `idea@version` that overrides the experiment file's. Acadus runs
`acadus-exp experiment export <id> --outcome ... --statement ...`, which writes the run exports and a bundle
into `.acadus/exports/<id>/` and prints the command, and then runs that `acadus-kb ideation result add` command
on the knowledge base folder, every value passed as `--flag=value`. acadus-kb files a status proposal for you to
decide and never changes an idea's status. The same limits as for [one run](ideation.md) apply: a knowledge
base in a local folder with the `ideation` extension. An experiment with unfinished runs is refused by acadus-exp.

An older acadus-kb may not read the bundle or the `acadus-run/2` format. Acadus decides from acadus-kb's own
error text and tries these in order:

1. `acadus-run/2` with `--experiment <bundle>`.
2. When the error says `unrecognized arguments` and names `--experiment` (argparse of a build without the option),
   it exports again with `--omit-experiment`. The result then has no experiment block.
3. When the error says `unknown run export format` (a build that reads only `acadus-run/1`), it exports again with
   `--run-format acadus-run/1 --omit-experiment`.

Any other error is reported at once. The notification (and the tool's `experimentIncluded` and `attempts`) says
which form was recorded.

## Agents

`acadus_experiments`, `acadus_experiment_status`, `acadus_experiment_compare`, `acadus_run_experiment`,
`acadus_cancel_experiment`, and `acadus_record_experiment_result` do the same from an agent. See [Agents](agents.md#experiments).

## Differences from PyCharm

- The tab of the tool window is a view in the Activity Bar. Its actions are commands named
  `Acadus: Experiments: ...`, so each is in the Command Palette as well.
- The Promote dialog is two prompts (a quick pick, then an input box), and Record Result is a form.
- The plan question before a start is a modal with **Start** and **Cancel**.
- The superseded warning is a diagnostic in the Problems panel with a quick fix, and it needs no
  extra extension.
- Closing the window leaves a followed experiment going, and the next start follows it again.
