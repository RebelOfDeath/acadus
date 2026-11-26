# Running producers

Regenerating an artifact runs its producer. Two runners can do that, and the setting
`acadus.runner.kind` says which one a folder uses. It is a folder-level (resource) setting. Left empty,
the user setting `acadus.runner.default` applies, which is `acadus-exp` unless you change it.

| Runner | What it runs | Where | Notes |
|---|---|---|---|
| `acadus-exp` (default) | Python scripts and commands | This machine or a remote host, directly or through Slurm, in a virtual environment, uv, conda, or a container | Acadus calls the `acadus-exp` command line. Runs survive closing the window. See the [acadus-exp documentation](https://github.com/JetBrains-Research/acadus-exp/tree/main/docs) |
| `built-in` | Python scripts | This machine | Acadus's own runner: no scheduler, no targets, no parameters, one run per producer at a time, tied to the extension host |

Both write the same run record (version 2, see [Manifest](manifest.md#run-records)) into `.acadus/runs/`,
so propagation, fingerprints, and staleness work the same whichever runner wrote the outputs. Acadus
never switches from one runner to the other on its own.

The built-in runner uses the interpreter the producer names, else the one the Python extension has
selected for the folder, else `.venv` or `venv` in the project, else `python3` or `python` on `PATH`.

## Installing acadus-exp

Acadus looks for `acadus-exp` in this order: the executable named in `acadus.runner.acadusExpExecutable`,
`PATH`, `~/.local/bin` (where `uv tool install` puts it), and the project's `.venv/bin` or `venv/bin`
(`Scripts` on Windows). **Acadus: Detect acadus-exp** lists what it found, where, and the version. An
executable named in the setting is never replaced by another one: if that path does not run, Acadus
treats acadus-exp as missing. The setting is `machine-overridable`, and it is ignored in a workspace you
have not trusted.

When acadus-exp is the runner and none is found, nothing runs. A notification (and the result an agent
gets) says so, with three buttons:

- **Install acadus-exp** asks for confirmation, since it fetches code from GitHub, and then runs
  `uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git` under a progress
  notification with a Cancel button, when `uv` is available, and reports the output. Without `uv` it shows
  the command, with a **Copy command** button. The command **Acadus: Install acadus-exp** does the same.
- **Use the built-in runner** sets `acadus.runner.kind` to `built-in` for this folder. Setting it back to
  `acadus-exp` in the Settings editor switches again.
- **Open Acadus Settings** opens the Settings editor.

## Targets

A target says where a run goes and how: a host (`local`, or an ssh alias from `~/.ssh/config`), a
scheduler (`direct` or `slurm`), and an environment. Targets live in `.acadus/compute.yaml` (shared, in git),
`.acadus/compute.local.yaml` (yours, git-ignored), and `~/.config/acadus/compute.yaml`; see acadus-exp's
[Compute configuration](https://github.com/JetBrains-Research/acadus-exp/blob/main/docs/configuration.md).

With acadus-exp as the runner, **Regenerate and Propagate** (from a binding in the manuscript) asks for a target
when more than one valid target is configured. A quick pick titled "Run <producer> on a target" lists them. The
target the producer's manifest names, or the configured default, is preselected, and the last choice for each
producer is remembered in the workspace state (not in `settings.json`, not in git). The **Check target** button
in the quick pick runs `acadus-exp targets check` for the highlighted target and lists the result under the
targets, one line per check with an icon for `ok`, `warning`, or `failed` and a heading that says
`All checks passed.` or `N check(s) failed.`; invalid targets are not offered, and the placeholder names them. Dismissing the quick pick cancels the run.
The Provenance view's context menu has **Regenerate on Target…** and **Check Target…** for a producer.
**Regenerate All Stale Artifacts** uses the remembered target of each producer, else the manifest's, else the
default.

With no target configured, acadus-exp runs on an implicit local target and the quick pick does not appear. With
the built-in runner there are no targets and it never appears.

`acadus.execution.timeoutSeconds` (300 by default) applies to runs on a target that runs on this machine. A remote
or Slurm run can wait in a queue for hours, so it has no timeout from Acadus; cancel it from its progress
notification or the Runs view.

## What happens during a run

1. Acadus starts `acadus-exp -q run PRODUCER --detach`, with `--target`, `--param NAME=VALUE`, and `--seed` when given.
   A failure here (an unknown producer or target, invalid parameters, a lock held by another run) has a stable
   code, which the result and the notification show; no run exists yet.
2. It polls `acadus-exp status RUN` with a growing delay (0.5 s up to 5 s) and reads `acadus-exp logs RUN` from its
   last offset, so the progress text shows the latest output line.
3. When the run settles (`finished`, `failed`, `cancelled`, or `lost`), the final record and the log files become the
   result propagation reads: exit code, stdout, stderr, and the `.out` and `.err` files.
4. Cancelling from the progress notification sends `acadus-exp cancel RUN` once and waits for the run to end.

A remote host that cannot be reached (`host-unreachable`, `auth-failed`, or `host-key` from `status`) is a
connection problem and the job keeps running there. The progress text says so, the run is not marked failed, and
polling goes on with a delay that grows to 30 s until the host answers or you cancel. If acadus-exp stops
answering in another way (no output, output that is not JSON, 30 polls in a row), Acadus stops watching and
says that it lost contact. The run is left as it is, and **Refresh Run Status** in the Runs view asks acadus-exp where it stands.
A run can stay `queued` for hours on a cluster; the watch waits for as long as that takes.

When a producer fails, a notification names it with the exit code and an **Open stderr** button. A timeout
names `acadus.execution.timeoutSeconds`.

The fingerprint propagation records after a run is Acadus's own, computed from the files as they are. acadus-exp
computes the inputs hash of its record by the same specification, and a test runs the real acadus-exp and compares
the two.

## Runs that outlive the editor

A detached run keeps going when the window closes. Its handle is in `.acadus/jobs/`. Closing the window does not
send a cancel. When a folder with a manifest opens, Acadus asks acadus-exp for the runs in progress
(`acadus-exp runs --active`, or `status` with no run for an acadus-exp that predates the flag) and follows each
one under a progress notification with a Cancel button. When such a run ends, a notification says how; for a
finished run it offers **Propagate from Current Outputs**, which writes the new values into the manuscript. Nothing is
propagated without that click. A `lost` run (its job is gone without a result) is shown in the Runs view and not followed.

## The Runs view

| Column | Meaning |
|---|---|
| Producer, Started | The producer and when the run was created |
| State | `queued`, `running`, `finished`, `failed` (with the exit code), `timed out`, `cancelled`, or `lost` |
| Runner | `acadus-exp` or `built-in` |
| Target | The target's name; `local` for the built-in runner |
| Detail | What a scheduler reports, when the record has it: any key that starts with `scheduler_` or has `slurm` or `pending` in its name, such as `scheduler_state` (`PENDING`, `RUNNING`, and for an ended job `COMPLETED` or `TIMEOUT`) and `scheduler_detail` (why a job is pending, such as `Priority`). Acadus does not know the keys in advance |
| Duration | How long the run took |

**Open Run Logs** opens a run's stderr, else its stdout, in an editor. The context menu has **Cancel Run** and
**Refresh Run Status** (for acadus-exp runs) and **Export Run for acadus-kb**. The view reloads when files in
`.acadus/runs` change.

A sweep of one producer over parameters and seeds is an [experiment](experiments.md), with a view of its own.

## Regenerating on save

With `acadus.autoRegen.onSave` on (it is off by default), saving an input of a producer reruns the stale
producers that depend on it, if their last run took at most `acadus.autoRegen.maxSeconds` seconds (30 by default).

## Producers that only acadus-exp can run

A producer with a `run:` block of kind `command` (or another kind an acadus-exp plugin adds) has no Python script.
The built-in runner refuses it with a message that points here. A run with parameters (`--param`) or a seed is refused
the same way. [Manifest](manifest.md#version-2) describes the fields.

## Agents

`acadus_regenerate` and `acadus_regenerate_all_stale` use the project's runner and report which one ran each
producer. With acadus-exp they take a `target`, and `acadus_regenerate` takes `params`. `acadus_targets` lists
the targets and `acadus_check_target` runs the checks of one. See [Agents](agents.md).

## Differences from PyCharm

- The runner is chosen by `acadus.runner.kind` per folder, with `acadus.runner.default` as the user default,
  and the executable by `acadus.runner.acadusExpExecutable`. The runner choice stored in
  `.idea/acadus-runner.xml` is not read; **Acadus: Import Settings from PyCharm…** carries it over.
- The target dialog is a quick pick with a **Check target** button; the check lines appear in the quick pick
  under the targets instead of in a text area.
- The interpreter for `project` comes from the Python extension, not the IDE's SDK. A relative
  `interpreter` path counts from the project root.
- **Acadus: Install acadus-exp** asks for confirmation before it installs. **Acadus: Detect acadus-exp**
  replaces the **Found** line of the settings page, and the Windows locations (`Scripts` in a virtual
  environment, `PATHEXT` extensions) are searched too.
- Closing the window leaves followed runs and experiments going, and the next start follows them again.
  PyCharm cancelled a detached run when the project closed during a regenerate.
- With remote development, runs start on the remote machine. In an untrusted workspace no program starts.
