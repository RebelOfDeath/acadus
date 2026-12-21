---
name: acadus-exp
description: Run a research project's producers and experiments with acadus-exp, locally or on a remote machine, and read the results. Use when the user wants to run a script as a recorded run, start or compare an experiment sweep over parameters and seeds, check on a run in progress, read run logs, or export a run for the knowledge base. Needs the acadus-exp MCP server.
---

# Running experiments with acadus-exp

acadus-exp runs the producers declared in `.acadus/manifest.yaml` and records each run as provenance: the
command, the machine, the environment, the inputs and the outputs. A run goes on without you. The server starts
it, returns a run id and leaves, so a run survives the end of the session.

A project can also have a compute file, `.acadus/compute.yaml`, that names targets. A target says where a
producer runs (this machine or an ssh host), how it starts and inside what (a virtual environment, uv, conda,
docker or podman). An experiment is a sweep of one producer over parameters and seeds, declared in
`.acadus/experiments/<id>.yaml`.

## Setup in Codex

The Codex plugin carries this skill only. A plugin's server starts in the plugin's own folder, so the person
registers the server once. It then serves the folder Codex was started in:

```sh
codex mcp add acadus-exp -- acadus-exp serve mcp
```

If the tools below are missing, show the person that command and stop. They take effect in a new session, started
in the project folder.

## Order of work

1. `doctor` for versions, the project, the tools on `PATH` and configuration problems.
2. `manifest_check` for the producers and the manifest problems.
3. `targets_list` for the targets, then `targets_check` with a target name before the first run on it. For a
   container target the check may contact the image registry.
4. `run` to start a producer, or `experiment_run` to start a sweep.
5. Follow it with `status` and read output with `logs`.
6. `runs` lists the records, newest first. `export` writes the `acadus-run/2` export of a finished run.

## Ask before you start work

`run`, `cancel`, `experiment_run` and `experiment_cancel` start and stop work on a machine. Before any of them,
tell the person the producer or experiment, the target and the parameters, and wait for a yes. For an experiment,
call `experiment_run` with `dry_run: true` first, report how many runs it plans, and confirm that number and the
target. Registering this server lets you start jobs on every target in the project, including ones with GPUs or
cluster accounts, so treat a remote target with extra care.

## Following a run

`run` returns `status: success`, `detached: true` and a `run_id`. Poll `status` with that id until `state` is
`finished`, `failed`, `cancelled` or `lost`. Read output with `logs`. The first call uses `offset` 0 and each
result carries a `next_offset` for the next page. An empty `text` while the run is in progress means there is no
new output yet. Pause between polls, since most runs take minutes.

A producer's runs take turns, so `run` on a busy producer fails with `lock-held`. Wait for the earlier run or
cancel it, with the person's approval.

## Experiments

`experiment_list` shows the experiment files, their problems and their state. After `experiment_run`, poll
`experiment_status` until `state` is `complete` or `incomplete` with a stop reason. `experiment_compare` gives the
mean, sample standard deviation, minimum, maximum and the number of finished runs for each configuration and value
artifact. Report the number of runs next to every mean, and say when runs failed or were cancelled.

`experiment_export` writes the aggregate, the run exports and a bundle, and returns the exact `acadus-kb
ideation result add` command. The outcome and the statement are the person's words. Pass `outcome` and
`statement` only when they gave them. Show the returned command and let the person run it or approve it, since
it files a result in their knowledge base.

## Results and failures

Every result has a `status`: `success`, `failure` with a `reason` and sometimes a `code`, or `no-op`. A failed
call returns that JSON as a normal result, so read the `reason` before you retry. Common codes are
`unknown-producer`, `lock-held` and `run-not-found`.

## Tying results to the manuscript

When a run finishes and the producer writes artifacts that the paper uses, the `acadus` plugin takes over:
`acadus_propagate_from_outputs` adopts the outputs of a finished run into the manuscript values. Without that
plugin, tell the person which artifacts changed.

Documentation: https://acadus.io/docs/experiments.html
