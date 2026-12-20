# Running producers

Regenerating an artifact runs its producer. Two runners can do that, and **Settings > Tools > Acadus >
Runner** says which one a project uses:

| Runner | What it runs | Where | Notes |
|---|---|---|---|
| `acadus-exp` (default) | Python scripts and commands | This machine or a remote host, directly or through Slurm, in a virtual environment, uv, conda, or a container | The plugin calls the `acadus-exp` command line. Runs survive an IDE restart. See the [acadus-exp documentation](https://github.com/JetBrains-Research/acadus-exp/tree/main/docs) |
| `built-in` | Python scripts | This machine | The plugin's own runner: no scheduler, no targets, no parameters, one run at a time, tied to the IDE |

Both write the same run record (version 2, see [Manifest](manifest.md#run-records)) into `.acadus/runs/`,
so propagation, fingerprints, and staleness work the same whichever runner wrote the outputs. The
plugin never switches from one runner to the other on its own.

## Installing acadus-exp

The plugin looks for `acadus-exp` in this order: the executable named in the settings, `PATH`,
`~/.local/bin` (where `uv tool install` puts it), and the project's `.venv/bin` or `venv/bin`. The
settings page lists what it found. An executable named in the settings is never replaced by another
one: if that path does not run, the plugin treats acadus-exp as missing.

When acadus-exp is the runner and none is found, nothing runs. A notification (and the result an agent
gets) says so, with two actions:

- **Install acadus-exp** runs `uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git`
  as a background task when `uv` is available, and reports the output. Without `uv` it shows the command to run.
- **Use the built-in runner** switches this project's setting. The setting also switches back in
  **Settings > Tools > Acadus**.

## Targets

A target says where a run goes and how: a host (`local`, or an ssh alias from `~/.ssh/config`), a
scheduler (`direct` or `slurm`), and an environment. Targets live in `.acadus/compute.yaml` (shared, in git),
`.acadus/compute.local.yaml` (yours, git-ignored), and `~/.config/acadus/compute.yaml`; see acadus-exp's
[Compute configuration](https://github.com/JetBrains-Research/acadus-exp/blob/main/docs/configuration.md).

With acadus-exp as the runner, **Regenerate and Propagate** (from a binding in the manuscript) asks for a target
when more than one valid target is configured. The target the producer's manifest names, or the configured
default, is preselected, and the last choice for each producer is remembered in your workspace settings
(not in git). **Check target** in the dialog runs `acadus-exp targets check` and lists every check as `ok`,
`warning`, or `failed`. The Provenance tab's context menu has **Regenerate on Target…** and **Check Target…** for a
producer. **Regenerate All Stale Artifacts**, the intention, and regenerate on save use the remembered target of
each producer, else the manifest's, else the default.

With no target configured, acadus-exp runs on an implicit local target and the dialog does not appear. With the
built-in runner there are no targets and the dialog never appears.

The IDE's execution timeout applies to runs on a target that runs on this machine. A remote or Slurm run can wait in
a queue for hours, so it has no timeout from the IDE; cancel it from the task view or the Runs tab.

## What happens during a run

1. The plugin starts `acadus-exp -q run PRODUCER --detach`, with `--target`, `--param NAME=VALUE`, and `--seed` when given.
   A failure here (an unknown producer or target, invalid parameters, a lock held by another run) has a stable
   code, which the result and the notification show; no run exists yet.
2. It polls `acadus-exp status RUN` with a growing delay (0.5 s up to 5 s) and reads `acadus-exp logs RUN` from its
   last offset, so the progress text shows the latest output line.
3. When the run settles (`finished`, `failed`, `cancelled`, or `lost`), the final record and the log files become the
   result propagation reads: exit code, stdout, stderr, and the `.out` and `.err` files.
4. Cancelling the task sends `acadus-exp cancel RUN` once and waits for the run to end.

A remote host that cannot be reached (`host-unreachable`, `auth-failed`, or `host-key` from `status`) is a
connection problem and the job keeps running there. The progress text says so, the run is not marked failed, and
polling goes on with a delay that grows to 30 s until the host answers or you cancel. If acadus-exp stops
answering in another way (no output, output that is not JSON, 30 polls in a row), the plugin stops watching and
says that it lost contact. The run is left as it is, and **Refresh Status** in the Runs tab asks acadus-exp where it stands.
A run can stay `queued` for hours on a cluster; the watch waits for as long as that takes.

The fingerprint propagation records after a run is the plugin's own, computed from the files as they are. acadus-exp
computes the inputs hash of its record by the same specification, and a test runs the real acadus-exp and compares
the two.

## Runs that outlive the IDE

A detached run keeps going when the IDE closes. Its handle is in `.acadus/jobs/`. When a project opens, the
plugin asks acadus-exp for the runs in progress (`acadus-exp runs --active`, or `status` with no run for an acadus-exp
that predates the flag) and follows each one in a
background task in the task view, with a Cancel button. When such a run ends, a notification says how; for a
finished run it offers **Propagate from Current Outputs**, which writes the new values into the manuscript. Nothing is
propagated without that click. A `lost` run (its job is gone without a result) is shown in the Runs tab and not followed.

## The Runs tab

| Column | Meaning |
|---|---|
| Producer, Started | The producer and when the run was created |
| State | `queued`, `running`, `finished`, `failed` (with the exit code), `cancelled`, or `lost` |
| Runner | `acadus-exp` or `built-in` |
| Target | The target's name; `local` for the built-in runner |
| Detail | What a scheduler reports, when the record has it: any key that starts with `scheduler_` or has `slurm` or `pending` in its name, such as `scheduler_state` (`PENDING`, `RUNNING`, and for an ended job `COMPLETED` or `TIMEOUT`) and `scheduler_detail` (why a job is pending, such as `Priority`). The plugin does not know the keys in advance |
| Duration | How long the run took |

Double-click opens a run's stderr, else its stdout. The context menu has **Cancel Run** and **Refresh Status** (for
acadus-exp runs) and **Export Run for acadus-kb**. The table reloads while a run is queued or running.

A sweep of one producer over parameters and seeds is an [experiment](experiments.md), with a tab of its own.

## Producers that only acadus-exp can run

A producer with a `run:` block of kind `command` (or another kind an acadus-exp plugin adds) has no Python script.
The built-in runner refuses it with a message that points here. A run with parameters (`--param`) or a seed is refused
the same way. [Manifest](manifest.md#version-2) describes the fields.

## Agents

`acadus_regenerate` and `acadus_regenerate_all_stale` use the project's runner and report which one ran each
producer. With acadus-exp they take a `target`, and `acadus_regenerate` takes `params`. `acadus_targets` lists
the targets and `acadus_check_target` runs the checks of one. See [Agents](agents.md).
