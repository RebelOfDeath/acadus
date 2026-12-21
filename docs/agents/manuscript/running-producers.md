---
title: Running producers
order: 140
description: How Acadus runs producer scripts, covering the built-in runner, the acadus-exp runner, targets, fingerprints, run records, the Runs view and auto-regeneration on save.
section: Manuscript
---

Regenerate, Regenerate All Stale and Propagate all start producers through one of two runners. The built-in runner runs Python scripts on the local machine. The acadus-exp runner hands the run to the `acadus-exp` command, which also covers command producers, parameters, seeds and remote or cluster targets. Both write the same run record and the same fingerprint. What happens after a run (values file, rewrites, staleness) is in [regeneration-and-propagation.md](regeneration-and-propagation.md).

Neither IDE defines an IDE run configuration type for producers. A producer runs from the Acadus actions, the editor quick fixes, the Provenance view or an agent tool. A producer cannot be started from the run-configuration dropdown of the IDE.

## Choosing the runner

| Setting | Scope | Values | Default |
|---|---|---|---|
| `acadus.runner.kind` | resource (per project) | empty, `acadus-exp`, `built-in` | empty |
| `acadus.runner.default` | application (user default) | `acadus-exp`, `built-in` | `acadus-exp` |
| `acadus.runner.acadusExpExecutable` | machine, overridable | path | empty |
| `acadus.execution.timeoutSeconds` | application | 1 to 3600 | 300 |

An empty `acadus.runner.kind` uses the user default. Acadus never switches runner by itself. If acadus-exp is selected but not found, the run fails with a message that offers the choice. `acadus.runner.acadusExpExecutable` is restricted and ignored in an untrusted VS Code workspace. All keys and their UI labels are in [../ide/settings.md](../ide/settings.md).

## The built-in runner

It runs Python producers only.

| Aspect | Behavior |
|---|---|
| Producers it accepts | `script` producers and `run: {kind: python}` |
| Refusals | A producer of any other kind (`command`, `r`, `julia`, `matlab`, `octave`, `stata`): `The built-in runner runs Python scripts only, and 'X' runs a <kind> command. Select acadus-exp as the runner in the Acadus settings (acadus.runner.kind).` for `command` and plugin kinds, and `... runs a <Language> script (kind <kind>). ...` for `r`, `julia`, `matlab`, `octave` and `stata` (the language as R, Julia, MATLAB, Octave or Stata). PyCharm ends the message with `Select acadus-exp as the runner in Settings > Tools > Acadus.` Parameters or a seed: `The built-in runner does not take parameters or a seed. ...`. The result code is `not-supported` |
| Interpreter | A declared interpreter path counts from the project root, and a missing one fails with `Interpreter not found: X`. For `project`: the interpreter the IDE knows (PyCharm SDK, VS Code Python extension), then `.venv` or `venv` in the project (`Scripts/python.exe` on Windows), then `python3` or `python` on `PATH`, each probed with `--version` within 15 seconds. Otherwise `No Python interpreter configured` |
| Command | `[interpreter, script, ...args]` |
| Environment | The producer's `env` plus `ACADUS_PROJECT_ROOT=<project root>` |
| Working directory | `cwd` of the producer, else the project root |
| Timeout | `acadus.execution.timeoutSeconds`. The run is stopped when it passes and recorded as timed out |
| Concurrency | One run per producer at a time (later runs wait). Different producers can run at once |
| Run id | Claimed before the start by creating an empty record, so two runs never share a name |
| Records | A `running` record is written first, then replaced atomically by the final one. A process ended by a signal is recorded as 128 plus the signal number (143 for SIGTERM, 137 for SIGKILL). A process that never started is recorded as -1 |
| Logs | `.out` and `.err` next to the record. Empty streams leave no file |

A run that cannot close cleanly is marked failed or cancelled in its record.

## The acadus-exp runner

Install it with `uv tool install acadus-exp` (the PyPI package is `acadus-exp`; a project can list `acadus-exp` in `requirements.txt` instead). The Python helper `acadus_exp.artifact` needs Python 3.12 or later.

The command line is:

```
acadus-exp -q --project ROOT run PRODUCER --detach [--target T] [--param NAME=VALUE ...] [--seed N] [--timeout SECONDS]
```

- `--param` entries are sorted by name.
- `--timeout` carries `acadus.execution.timeoutSeconds`, and only when the run is local (no target, or a target on the local host). Remote and Slurm runs get none.
- The start itself has a 15 minute limit. A failure before a run exists is reported with a stable code after the message: `unknown-target`, `lock-held`, `run-not-found`, `host-unreachable`, `auth-failed`, `host-key`, `no-answer`, `lost`, and others.

### Run kinds that need a newer acadus-exp

The run kinds `r`, `julia`, `matlab`, `octave` and `stata`, and the fields `build` and `toolchain` of a `command` producer, need acadus-exp 3.0.0 or later. An older acadus-exp (0.2.0 and before) refuses such a producer with the code `invalid-producer` and a reason that contains `has unknown kind '<kind>'` or `has unknown field 'build'` (or `'toolchain'`) `for kind 'command'`. Both IDEs add a sentence to that reason: `This needs acadus-exp 3.0.0 or later. Upgrade with uv tool upgrade acadus-exp.` The sentence is added to the failure message of any acadus-exp command, which includes runs. Reasons about other fields get no sentence. The Python producers and the `command` producers that do not use `build` or `toolchain` run with acadus-exp 0.2.0.

### Finding the executable

| Order | Source | Label |
|---|---|---|
| 1 | The configured path (`acadus.runner.acadusExpExecutable`). A configured but broken path is never replaced by another | `configured` |
| 2 | `PATH` | `PATH` |
| 3 | `~/.local/bin/acadus-exp` (uv tool) | `uv tool` |
| 4 | The project's `.venv/bin` or `venv/bin` (`Scripts` on Windows) | `project venv` |

`acadus-exp --version` prints `acadus-exp X`. When nothing is found the run fails with the code `acadus-exp-missing` and the message `acadus-exp is the selected runner, but no acadus-exp executable was found. Install it (uv tool install acadus-exp) or choose the built-in runner in the Acadus settings (acadus.runner.kind).` The notification **acadus-exp is not installed** offers **Install**, **Use built-in runner** and **Settings**, and shows once however many producers a regeneration tried.

### Watching a run

The run is started detached, and Acadus follows it.

| Behavior | Detail |
|---|---|
| Status polling | `acadus-exp ... status RUN`, first after 0.5 s, then growing by a factor of 1.6 up to 5 s |
| Logs | `logs RUN [--stderr] --offset N --limit 65536`, read as the run goes |
| Command timeout | Each watch command has 120 seconds |
| Connection problems | The codes `host-unreachable`, `auth-failed` and `host-key` do not count as failures. The delay grows to 30 s, the notice reads `Connection problem (<code>), the job is still running. Trying again.`, and the run is not marked failed |
| Other failures | 30 failures in a row end the watch with `Lost contact with run <id>: ... The run was left as it is; Refresh status in the Runs tab shows where it stands.` The record stays as it was |
| `run-not-found` | Stops the watch |
| Cancel | `cancel RUN` is sent once. After a 90 second grace the watch stops waiting (`the run did not stop after it was asked to cancel`) |
| Lost run | `Run <id> is lost: its job is gone without a result.` A lost run can still turn out finished, failed or cancelled |
| Failed run without stderr | The reason, or `Run <id> failed.` |

The detached run's handle is kept in `.acadus/jobs/`. When a project or folder opens, Acadus asks `acadus-exp runs --active` (or `status` with no run, for older acadus-exp versions) and follows runs that are still going, with a cancellable progress display. A run that finished while the IDE was closed offers **Propagate from Current Outputs** in its notification. Nothing is propagated until it is clicked. Closing the VS Code window does not cancel a detached run. In PyCharm, closing the project during a regenerate cancelled a detached run.

Remote hosts, Slurm and authentication are set up in acadus-exp (see [../exp/remote.md](../exp/remote.md) and [../exp/configuration.md](../exp/configuration.md)).

## Targets

A target is a named place to run: the local machine, an SSH host or a Slurm cluster. Targets live in:

| File | Use |
|---|---|
| `.acadus/compute.yaml` | Shared with the project |
| `.acadus/compute.local.yaml` | Personal, git-ignored |
| `~/.config/acadus/compute.yaml` | User-wide |

When acadus-exp is the runner and more than one valid target exists, **Regenerate and Propagate** asks for one before it starts: a quick pick titled `Run <producer> on a target` in VS Code, the `TargetPicker` dialog in PyCharm. The preselection is the last choice for this producer, else the manifest's `target`, else the default. The last choice is kept per producer in workspace state, not in `settings.json` or git.

| Case | Behavior |
|---|---|
| No target configured | An implicit local target is used and nothing is asked |
| Built-in runner | No prompt. A target or parameters give an error that names the runner setting |
| Regenerate All Stale | Uses the remembered target per producer, else the manifest's, else the default. No prompt |
| **Regenerate on Target...** | Provenance view menu item that always asks |
| **Check Target...** | Runs `acadus-exp targets check` for the target and shows the result. Each check is `ok`, `warning` or `failed`. The heading is `All checks passed.` or `N check(s) failed.` |

The target check is also the agent tool `acadus_check_target`, and `acadus_targets` lists targets (see [../ide/mcp-tools.md](../ide/mcp-tools.md)). The check command is described in [../exp/cli.md](../exp/cli.md#targets-check).

## Fingerprints

A finished run records a fingerprint for its producer, and a later change to any input shows up as `INPUT_CHANGED`. The full rules are in [../exp/run-format.md](../exp/run-format.md#fingerprint-rules). The parts that affect daily use:

- The inputs hash covers the input files (including glob matches), the script, `args`, `env`, the parameters and seed, and an environment identity. It does not cover the interpreter's path.
- The environment identity names the environment, for example `python=3.12.4` plus the lockfile hash, so two machines with the same environment compute the same hash. See [../exp/run-format.md](../exp/run-format.md#environment-identity).
- For a producer of kind `r`, `julia`, `matlab`, `octave` or `stata` the identity is `<kind>=<version>` plus the hash of the language's lock file (`renv.lock`, `Manifest.toml`), and for a `command` producer with a `toolchain` it has a `tool<N>` pair for each toolchain command. The IDE runs the version commands itself (the interpreter named in the run block, else `Rscript`, `julia`, `matlab`, `octave`) in the producer's working directory, once per session and with the time limits acadus-exp uses (300 seconds, 900 for MATLAB), and gets the string acadus-exp records for a local `bare` run. Upgrading R, Julia, a compiler or a lock file then marks the artifacts stale. A version that cannot be read is `unknown`. Stata is not probed, and its version is the `interpreter_version` of the run block.
- The outputs hash is per artifact: the file bytes for a figure or a value without a selector, and the formatted value for a value with one.
- The fingerprint also keeps `producedAtCommit`, `producedAtIso` and `producedDirty` from the run's version control state.

Fingerprint versions. The current version is 2. A fingerprint recorded as version 1 hashed the interpreter's path, and it stays valid under version 1 rules until the producer next runs. After an upgrade nothing turns stale for that reason. A version 1 hash is never compared with a version 2 hash. A version 1 fingerprint recorded in PyCharm can show `INPUT_CHANGED` in VS Code because the interpreter path differs between machines. **Explain Freshness** points this out and offers to regenerate. A fingerprint with a version newer than the running build reports `FINGERPRINT_VERSION` (regenerate, or update Acadus).

## Run records

Each run writes up to three files to `.acadus/runs/`: `<run id>.json`, `<run id>.out` and `<run id>.err`. The run id is `<producer id>-<UTC time>`, for example `train-2026-10-31T12-30-45-123`, with `-2`, `-3` and so on added when the name is taken. Records are replaced atomically, and keys Acadus does not know are kept. The full specification is [../exp/run-format.md](../exp/run-format.md). Both runners write record version 2:

| Field | Holds |
|---|---|
| `schema_version`, `runner` | `2`, and `built-in` or `acadus-exp`. acadus-exp records add `target`, `job_id`, `params`, `seed` and `scheduler_*` keys |
| `state`, `state_history` | `queued`, `running`, `finished`, `failed`, `cancelled` or `lost`, each change with its time |
| `producer_id`, `script`, `inputs`, `artifacts`, `tests` | The producer as it was when the run started |
| `exit_code`, `duration_ms`, `timed_out`, `cancelled` | How the run ended. `exit_code` is absent while running or when the command never started |
| `timestamp`, `started_at`, `ended_at` | UTC times |
| `command`, `cwd`, `host_name` | What ran, where, on which machine. Kept in the record, not exported |
| `environment_identity`, `env_signature` | The environment, without machine paths |
| `fingerprint_version`, `inputs_hash`, `outputs_hash` | The fingerprint right after the run |
| `produced_at_commit`, `produced_at`, `produced_dirty`, `in_git`, `repo_root`, `patch_hash` | Version control state. `patch_hash` is set when the tree was dirty |
| `stdout_file`, `stderr_file`, `stdout_hash`, `stderr_hash` | The logs and the hashes of their bytes |

Records without `schema_version` are version 1. Their state is derived from `cancelled`, `timed_out` and `exit_code`, their runner is `built-in`, and their fingerprint version is 1. They are never rewritten. Records written by PyCharm and VS Code are plain files in the same folder, and each reads the other's.

State changes follow a fixed table: `queued` goes to `running`, `failed`, `cancelled` or `lost`. `running` goes to `finished`, `failed`, `cancelled` or `lost`. `lost` goes to `finished`, `failed` or `cancelled`. `finished`, `failed` and `cancelled` are final. A timed-out run ends as `failed`.

## The Runs view

The Runs tab (PyCharm) or Runs view (VS Code) lists the run records, newest first. VS Code shows the newest 200 and refreshes when run events arrive or `.acadus/runs/` changes, with no polling.

| Column | Content |
|---|---|
| Producer, Started | Producer id, and the start time as `Nov 26, 14:05` in the local zone |
| State | `queued`, `running`, `finished`, `failed, exit N`, `timed out`, `cancelled`, `lost` |
| Runner | `acadus-exp` or `built-in` |
| Target | Target name, `local` for the built-in runner |
| Detail | Any record key that starts with `scheduler_` or contains `slurm` or `pending`, shown as the record has it |
| Duration | Seconds with one decimal, for example `1.5 s` |

Row actions.

| Action | Notes |
|---|---|
| Cancel Run | Active runs |
| Refresh Run Status | acadus-exp runs only. PyCharm labels it **Refresh Status**. Use it after a connection loss |
| Export Run | Writes `.acadus/exports/<run id>.json` for acadus-kb (see [../ide/experiments.md](../ide/experiments.md)). Only finished, failed and cancelled runs can be exported |
| Open Run Logs | The error output if there is one, else the output. In VS Code, double-clicking a failed run does the same. Messages: `Run <id> has no log files yet.` and `Run <id> was not found.` |

Agents read runs with `acadus_list_runs`, `acadus_read_run_log` and `acadus_export_run`.

## Auto-regenerate on save

| Setting | Scope | Default | Meaning |
|---|---|---|---|
| `acadus.autoRegen.onSave` | application | `false` | Regenerate a stale producer when one of its files is saved |
| `acadus.autoRegen.maxSeconds` | application | 30, range 1 to 300 | Only producers whose last finished run took at most this long run automatically |

A saved file counts when it is an input or the script of a producer. The producer runs when it is stale and its last finished run was quick enough. A producer with no finished run counts as slow and is never run automatically.

| | PyCharm | VS Code |
|---|---|---|
| When | Before the save is written, so Acadus sees the previous content of the file | After the save, debounced by 300 ms |
| Order | Not ordered by dependency | In dependency order, one at a time, with no cancel button. Each result goes through the rewrite review |

Auto-regeneration runs project code on save, so enable it only for fast producers.

## Agent access

`acadus_regenerate` and `acadus_regenerate_all_stale` run producers with the configured runner and take optional `target` and parameters. Running project code needs the user's approval in the IDE unless MCP brave mode is on. With the built-in runner, a target or parameters give `A target or parameters need the acadus-exp runner, and this project uses the built-in runner (VS Code setting acadus.runner.kind).` The tool list is in [../ide/mcp-tools.md](../ide/mcp-tools.md). Headless runs are in [../integrations/headless-cli.md](../integrations/headless-cli.md).

In an untrusted VS Code workspace no program starts, and executable path settings are ignored.
