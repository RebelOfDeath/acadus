---
title: Implementation and Experimentation Plan
---

# Implementation and experimentation: plan

**Written:** 2026-10-31. A feature plan, kept out of the documentation site like `vision.md`. Details are decided while each phase is built and recorded here with their reasons.
**Context:** [vision.md](vision.md). Ideation and the run-to-result link are built (acadus-kb `design/ideation.md`, units 1 to 10). This plan covers the two stages of the loop that are still missing: implementation (idea to code) and experimentation (code to runs), and the agent layer that implementation needs.

## Status

Updated 2026-10-31. Every phase below is built. The worked example of `vision.md` runs end to end on a scratch project in the
opt-in `TrajectoryExpIntegrationTest`, with the real acadus-exp and acadus-kb and a fake agent engine.

| Phase | Built in | Notes |
|---|---|---|
| 0: shared run format | plugin #71; acadus-exp #1 | `acadus-run/2`, fingerprint version 2, `acadus-provenance` removed |
| 1: acadus-exp core, local | acadus-exp #2 and direct commits; release v0.1.0 | |
| 2: SSH, then Slurm | acadus-exp #3 and #4; release v0.2.0 | Slurm checked on a single host; a multi-node cluster is not verified |
| 3: experiments | acadus-exp #5 and direct commits; plugin #73 and #75; acadus-kb #20 and #21 | The Experiments tab, promotion into the manuscript, results with the experiment block |
| 4: the agent job layer | plugin #70 and #72 | `claude-cli`, `codex-cli`, `openai-compatible` |
| 5: implementation | plugin #74; acadus-kb #22 | Plans, branch and worktree, definition of done, feedback proposals |
| 6: results in the KB, and one trajectory | acadus-kb #21; plugin #76 | The idea trajectory and "Discuss this result". acadus-kb's read-only MCP mode (#23) is used by the implement job |

The implementing agent's acadus-kb MCP server starts with `--read-only` (acadus-kb #23, now merged), for every engine and with no
deny list; an acadus-kb without the flag falls back to the earlier rule (`claude-cli` only, write tools denied, a warning for the
others).

Not built, and listed under "Later" below: a Weights & Biases tracker, verification of Slurm job arrays on a multi-node
cluster, container sandboxing for agent jobs, and the `acadus-agent` engine. acadus-kb cannot seed an ideation session, so
"Discuss this result" sends the seed as a first turn, with a confirmation that names the cost.

## Where things stand

- A producer can declare `tests: idea@v`. A local run writes a run record with a run id and fingerprint. The run exports as `acadus-run/1`, and `acadus-kb ideation result add` turns it into a result and a status proposal.
- Runs are local Python only (`ExecutionService`), tied to the IDE, one at a time.
- Nothing records how an idea became code. The only link is a producer's `tests` line.
- Run records and fingerprints are defined by the Kotlin code alone. `acadus-provenance` (`python/acadus/`) writes partial run records from inside scripts.
- Four places call Claude Code directly through `ClaudeCli.buildCommand`, each with its own timeout, parsing, and error text: `ClaudeCliCheck` (availability), `ClaudeCliBackend` (value rewrites, a single completion), `ArsAdapter` (citation check through a Claude Code skill), and `TemplateMigrationService` (an agentic edit in a shadow copy, with `bypassPermissions`). `RewriteBackend` already abstracts rewrites over Claude CLI and an OpenAI-compatible HTTP backend; nothing else is abstracted.
- acadus-kb already has a model provider interface (`claude-cli`, `codex-cli`, `anthropic-sdk`, `openai-compatible`, `scripted`) and its own tool-calling harness for Ask (`agent.py`), with per-role model and effort keys.

## Decisions

- **Experimentation** is a new repository, **acadus-exp**: a Python package (3.12, like acadus-kb) with a CLI and an MCP server. It is the default runner of every producer, local or remote, and replaces `acadus-provenance`. The plugin's `python/` folder goes away.
- **Runner fallback.** The plugin keeps its built-in local runner (local host, Python, no scheduler) and writes the same run record v2. Which runner is used is a setting the person chooses (`acadus-exp` or `built-in`). The plugin never switches on its own: when acadus-exp is selected and missing, it says so and offers to install it or to switch the setting.
- **Implementation** lives in the plugin and uses its existing flows (manifest, Runs tab, review diffs, MCP tools). It calls acadus-exp for the runs it needs.
- **Agent jobs.** Every model or agent call in the plugin goes through one interface: a caller submits a job, and an engine runs it. Claude Code becomes the first engine. Changing the engine or the model for a role changes every feature that uses that role, with the same prompts and the same results contract. Our own agent, with a swappable model, is a later engine behind the same interface.
- **Sandboxing** for now is git and a defined system prompt: an implementing agent works on its own branch in its own worktree, under a versioned system prompt and a permission profile, and a person reviews the diff before anything merges.
- **Reuse.** acadus-exp takes no runtime dependency on another job tool. It uses the system `ssh` and `rsync` for transport and writes its own `sbatch` scripts. It copies proven designs: PSI/J's job states and its naming of scheduler attributes, slurmpilot's per-cluster settings and mock mode, srunx's local-to-remote mounts and rsync lock, ClearML's commit-plus-patch shipping and its venv and container modes. Reasons are under "Prior work".
- **Ownership of records.** acadus-exp owns the run record format (JSON Schema, fingerprint rules, reference implementation); the plugin conforms through shared fixtures. Plans and implementation records stay project files. Results of runs and of experiments go into the knowledge base as result records. The KB never reads the project; writes into it go through the `acadus-kb` CLI after a person confirms, as `acadus_record_result` does today.
- **Extension points.** In acadus-exp, Python entry points (as acadus-kb extensions). In the plugin, IntelliJ extension points.

## Prior work

Checked 2026-10-31.

- **PSI/J** (`psij-python`, ExaWorks): one job API over Slurm, PBS, LSF, Flux, Cobalt, and a local executor, with a plugin system. It calls the scheduler's commands on the machine it runs on and has no SSH layer, so using it would mean installing it on every host. We copy its job states and attribute names, and a later PBS or LSF scheduler can wrap it where a host already has it.
- **slurmpilot** (MIT): SSH plus Slurm from per-cluster YAML (host, remote path, partition, account), ships source files, has a mock mode. Slurm only, with no containers and no direct runs.
- **srunx** (Apache-2.0): SSH profiles with mounts, rsync under a lock, `sbatch` on the remote, Apptainer and Pyxis, sweeps, an MCP server. Slurm only, and young.
- **submitit** (Meta): pickled Python functions on Slurm with a shared filesystem. Our producers are scripts and commands shipped over SSH, so it does not fit.
- **Parsl**: removed its SSH channels and ad-hoc provider in late 2024.
- **ClearML agent**: venv and Docker or Podman modes, commit plus uncommitted diff. Needs a ClearML server; Slurm support is in the enterprise plan.
- **Containers without root**: Apptainer runs Docker images as an ordinary user; rootless Podman needs `subuid` and `subgid` set once by an admin; udocker also runs without root.

None covers host, scheduler, and environment as independent choices, and the closest are Slurm-only. The part we write is the composition and the record keeping; the heavy lifting stays with `ssh`, `rsync`, `sbatch`, and the container tools.

## The target model (acadus-exp)

A target is a combination of three independent choices, plus settings.

| Axis | Options | What it does |
|---|---|---|
| Host | `local`, `ssh` | Where commands run and files go. `ssh` names a host alias from `~/.ssh/config`, so ProxyJump, keys, and the agent work unchanged |
| Scheduler | `direct`, `slurm` (later PBS, LSF) | How the job starts and is tracked. `direct` starts a detached process with a PID and an exit file; `slurm` writes an `sbatch` script |
| Environment | `bare` (a given or the system interpreter), `venv`, `uv`, `conda`, `modules`, `docker`, `podman`, `apptainer` | What the producer's command runs inside |

- They nest: the scheduler starts the environment, which runs the producer. `ssh` + `slurm` + `apptainer` is an `sbatch` script on the remote that runs `apptainer exec image.sif python scripts/train.py`.
- Validity is checked on the real host by `targets check NAME`: `slurm` needs `sbatch` (in practice a remote login node; local `slurm` only where `sbatch` exists), `docker` needs access to the daemon, and the workdir must be writable.
- Settings per target:
  - `workdir`: where runs live on the host. Each run gets `<workdir>/<project>/<run id>/`.
  - `code`: `sync` (rsync of the tree at the run's commit, plus the dirty patch, recorded), `clone` (git clone at the commit on the host), or `shared` (the host sees the same filesystem).
  - `setup`: shell lines run before the environment starts (`module load ...`).
  - `env_vars`: names passed through; values come from the OS keychain, the local environment, or the host's own environment.
  - `data`: inputs that already live on the host, mapped from project paths to host paths, so large datasets are never copied. Their hashes are computed on the host.
  - Scheduler settings (partition, account, time, GPUs, CPUs, memory, extra directives) and environment settings (image, mounts, GPU flags, cache directory, interpreter).
- Nothing needs root on the host. The host needs `ssh`, `bash`, and `python3` (standard library only, for a small helper that writes status and computes hashes by the reference rules); a container target can run the helper inside the container. acadus-exp is never installed on the host.

Configuration is layered, and later layers override earlier ones key by key:

1. `~/.config/acadus/compute.yaml`: a person's own targets and defaults, for every project.
2. `.acadus/compute.yaml` (in git): the targets a project shares. Hosts appear only as `~/.ssh/config` aliases, and personal paths use `$USER` or are left to the next layer.
3. `.acadus/compute.local.yaml` (git-ignored): personal overrides for this project.

```yaml
# .acadus/compute.yaml
targets:
  laptop:
    host: local
    scheduler: direct
    env: {kind: uv}
  gpu-box:
    host: {ssh: gpu-box}
    workdir: /data/$USER/acadus
    scheduler: direct
    env: {kind: docker, image: ghcr.io/lab/train:2026-10, gpus: all}
  cluster:
    host: {ssh: delftblue}
    workdir: /scratch/$USER/acadus
    code: sync
    setup: ["module load 2025 cuda/12.4"]
    scheduler: {kind: slurm, partition: gpu-a100, time: "04:00:00", gpus: 1}
    env: {kind: apptainer, image: "docker://ghcr.io/lab/train:2026-10", cache: /scratch/$USER/sif}
    data: {data/imagenet: /scratch/shared/imagenet}
default: laptop
```

### acadus-exp interfaces

Each is versioned, has an entry point group, and is checked by `doctor`.

- **Runner** (`acadus_exp.runners`): producer to command. Built in: `python`, `command`. Later: `notebook`, R, Julia.
- **Host** (`acadus_exp.hosts`): `run`, `put`, `get`, `exists`. Built in: `local`, `ssh` (OpenSSH with a shared control connection, rsync for files).
- **Scheduler** (`acadus_exp.schedulers`): `submit`, `status`, `cancel`, `logs`, on one set of job states. Built in: `direct`, `slurm`.
- **Environment** (`acadus_exp.environments`): wraps a command and reports its identity (image digest, lockfile hash, interpreter version). Built in: the eight kinds above.
- **Tracker** (`acadus_exp.trackers`, optional): mirrors params and metrics to MLflow or W&B, and imports from them.

## The agent job layer (plugin)

One interface for every model and agent call, replacing the direct `ClaudeCli` calls.

- **`AgentJob`**: what a caller submits.
  - `role`: which feature asks (`rewrite`, `citation-check`, `template-migration`, `plan`, `implement`, `health-check`). The role picks the engine and model from settings.
  - `kind`: `completion` (one answer, no tools) or `agentic` (a tool loop in a workspace).
  - `prompt` and `systemPrompt`, from versioned prompt templates in the plugin's resources (one per role), so every engine gets the same instructions.
  - `workspace`: a directory (the project, a shadow copy, a worktree) or none.
  - `permissions`: a profile (`read-only`, `edit-workspace`, `edit-and-run`) with allowed and denied tools; each engine maps it to its own flags.
  - `mcp`: the MCP servers the job may use (the IDE's `acadus_*` tools, acadus-kb, acadus-exp).
  - `output`: plain text, or a JSON Schema the result must satisfy (checked by the layer, whatever the engine).
  - `limits`: timeout, turns, cost.
- **`AgentEngine`** (extension point `com.jetbrains.acadus.agentEngine`):
  - `capabilities`: completion, agentic, MCP, structured output, streaming, Claude Code skills.
  - `check()`: availability and login, replacing `ClaudeCliCheck`.
  - `submit(job): AgentHandle` with `events` (text, tool calls, file changes, usage), `cancel()`, and `await(): AgentResult` (status, text or parsed JSON, usage and cost, changed files, a transcript reference).
- **`AgentService`** (project service): resolves role to engine and model, refuses a job whose needs the engine lacks (with the reason), runs jobs as background tasks in the task view, persists a record per job in `.acadus/agent-jobs/` (local), and keeps one place for timeouts, cancellation, and error messages.
- **Engines**, in order:
  1. `claude-cli`: today's `ClaudeCli` behind the interface. Permission profiles map to `--tools`, `--allowedTools`, `--disallowedTools`, and `--permission-mode`; MCP to `--mcp-config` with `--strict-mcp-config`.
  2. `codex-cli` and `openai-compatible` (the second absorbs `OpenAiHttpBackend`; completion only until it has a tool loop).
  3. `acadus-agent`, our own: one tool loop with a model provider underneath, so a person picks any model and keeps the same tools, prompts, and permission profiles. Engine and provider names follow acadus-kb's (`claude-cli`, `codex-cli`, `anthropic-sdk`, `openai-compatible`), and its harness design (`agent.py`, `provider.chat`) is the starting point.
- **Callers move onto it**: `ClaudeCliBackend` and `OpenAiHttpBackend` become `rewrite` completion jobs (`RewriteBackend` and its validation stay); `ArsAdapter` becomes a `citation-check` job that needs the Claude Code skills capability; `TemplateMigrationService` becomes a `template-migration` agentic job on its shadow copy with `edit-workspace`; `ClaudeCliCheck` becomes `check()`.
- **Settings**: one table of role to engine and model, with a default engine. The person is in charge of it; nothing changes engine on its own.

## Data model (project files)

| File | In git | Holds |
|---|---|---|
| `.acadus/manifest.yaml` (version 2) | yes | Producers gain a `run:` block (runner kind and its fields), declared `params`, and an optional default `target`. `script:` stays as shorthand for the Python runner. Migrated from version 1 automatically |
| `.acadus/compute.yaml`, `.acadus/compute.local.yaml` | first yes, second no | Targets, as above |
| `.acadus/runs/<run id>.json` (run record v2) | no | v1 fields plus schema version; runner (`acadus-exp` or `built-in`); target name with its resolved host, scheduler, and environment; job id; command; cwd; host name; params; seed; experiment id; environment identity (in place of the interpreter path); stdout and stderr hashes; the dirty patch's hash; lifecycle state (`queued`, `running`, `finished`, `failed`, `cancelled`, `lost`) |
| `.acadus/jobs/` | no | Handles for runs in flight, so the CLI and the IDE reconnect after a restart |
| `.acadus/experiments/<id>.yaml` | yes | Producer, the idea version it tests, a parameter grid or list, seeds, target, concurrency, budget |
| `.acadus/agent-jobs/` | no | One record per agent job: role, engine, model, prompt template version, status, usage, transcript reference |
| `.acadus/plans/<id>.md` | yes | An idea version, the brief, acceptance criteria, status (`draft`, `approved`, `implemented`, `abandoned`) |
| `.acadus/implementations/<id>.json` | yes | Plan id, agent job id, engine and model, branch, base and head commits, producers added or changed, the definition-of-done checks, suggestions filed to the KB |
| `.acadus/exports/` | no | `acadus-run/2` exports, and multi-run bundles for one result |

## Phases

Phases 0 to 3 (acadus-exp) and phase 4 (agent jobs) touch different code and can run in parallel. Phase 5 needs phases 1 and 4.

### Phase 0: the shared run format and the move off acadus-provenance

- JSON Schema for run record v2 and `acadus-run/2`, with written fingerprint rules: the inputs hash, output hashes, and environment identity kept apart from machine paths.
- Reference implementation in acadus-exp, and the stdlib-only host helper. The plugin's built-in runner conforms, and the same fixtures run in both repositories' CI.
- `acadus_exp.artifact` takes over the `acadus.artifact` decorators; one release keeps an `acadus` import shim with a deprecation warning.
- The scaffolder, new-project wizard, and docs (`artifacts.md`, `getting-started.md`) switch to acadus-exp; `python/` is removed.
- v1 run records and manifests still load; manifest migration follows P0.4 (backlog).
- acadus-kb accepts `acadus-run/2` next to `/1`.
- Done when: the built-in runner and `acadus-exp run` at the same commit and environment write the same fingerprint, and existing projects open unchanged.

### Phase 1: acadus-exp core, local

- CLI: `run PRODUCER [--target] [--param k=v]`, `status`, `logs`, `cancel`, `runs`, `export RUN`, `targets list | check`, `doctor`.
- MCP server with the same operations; writes ask first.
- Host `local`; scheduler `direct`; environments `bare`, `venv`, `uv`, `conda`, `docker`, `podman`.
- The three configuration layers, with validation of every combination.
- Plugin: the runner setting (`acadus-exp` or `built-in`), with the missing-tool prompt; `ExecutionService` hands runs to the selected runner; the Runs tab shows runner, target, and lifecycle state; the `acadus_*` tools that run producers follow the setting.
- Done when: Regenerate runs through acadus-exp on a `uv` target and a Docker target, the same project runs on the built-in runner after a change of setting, and the plugin's existing tests pass.

### Phase 2: SSH, then Slurm on a remote host

- Host `ssh`: control connection, rsync with excludes and a per-workdir lock, the workdir layout, `code: sync | clone | shared`, `data` mappings.
- Scheduler `direct` over SSH: detached process, PID and exit files, logs tailed back. Then `slurm`: the `sbatch` script from the target's settings, state from `squeue` and `sacct`, job arrays.
- Environments `apptainer` and `modules`; every environment kind works on a remote host.
- Commit plus recorded patch, so a remote run is as reproducible as a local one, and says so when it is not.
- Job handles persisted; reconnect and polling from the CLI and the IDE; a run whose job vanished is `lost`.
- Only declared artifacts and logs come back; hashes are computed on the host and checked after the fetch.
- Plugin: runs in the task view across IDE restarts; a target picker on producers and on Regenerate.
- Done when: one producer runs as `ssh` + `direct` + `docker` on a GPU machine and as `ssh` + `slurm` + `apptainer` on a cluster, with no root on either, while the IDE is closed; its artifacts arrive; acadus-kb accepts its export.

### Phase 3: experiments

- `experiment run | status | compare | export`.
- A sweep over parameters and seeds on one target, with concurrency and budget limits (a job array on Slurm). Each run's record carries the experiment id.
- Aggregation of value artifacts across runs (mean, spread, count per configuration), written as an artifact the manuscript can bind.
- `experiment export` writes a bundle that `acadus-kb ideation result add` records as one result citing every run.
- Tracker adapters as optional extras.
- Plugin: an Experiments view with the core of P1.11 (run table, comparison, promoting a run or an aggregate into the manuscript, a warning when the manuscript points at a superseded run).
- Done when: a sweep of 3 configurations with 5 seeds, testing one idea version, runs on the cluster, is compared in the IDE, and becomes one result citing 15 runs.

### Phase 4: the agent job layer

- `AgentJob`, `AgentEngine`, `AgentService`, the job records, and the role settings table.
- Versioned prompt templates per role in the plugin's resources; the existing rewrite prompt (`prompts/rewrite_system.txt`) is the first.
- Engine `claude-cli`, then `openai-compatible` (absorbing `OpenAiHttpBackend`) and `codex-cli`.
- The four existing callers moved onto the layer, each with its current behaviour and tests kept.
- An MCP tool to list agent jobs and their status, so an agent connected to the IDE sees the same as a person.
- Done when: no code outside the `claude-cli` engine calls `ClaudeCli`, and switching the `rewrite` role from Claude Code to an OpenAI-compatible endpoint changes the model with no other change in behaviour.

### Phase 5: implementation

- **Plan from idea**: an action on an idea in the knowledge base tab, and an `acadus_*` tool. A `plan` job reads the idea, its grounding, and its trajectory through acadus-kb, plus the manifest, and writes `.acadus/plans/<id>.md` with a brief and acceptance criteria. A person edits and approves it.
- **Implement plan**: opens a branch in its own worktree (Git4Idea) and submits an `implement` job (`agentic`, `edit-and-run`, the IDE's `acadus_*` tools, acadus-kb, and acadus-exp over MCP) under the role's system prompt, with time and cost limits. Progress shows in the task view.
- **The implement system prompt** sets the rules: work only in the worktree, commit in small steps, never push or merge, never touch `.acadus/runs/` or the manuscript, declare producers in the manifest with `tests: idea@v`, run the smoke configuration through acadus-exp, and end with a summary of what changed against the plan.
- **Definition of done**, checked by the plugin: the manifest validates; a producer declares `tests: idea@v`; the smoke run succeeds through the selected runner on the default target. The outcome and every check go into the implementation record.
- **Feedback into ideation**: from the job's summary the plugin drafts `ideation-edit` or `ideation-suggest` proposals (what changed, what turned out hard); after a person confirms, it files them through the acadus-kb CLI.
- **Review**: the branch diff opens in the plugin's review UI. Merging is the person's call, through a PR or the IDE.
- Done when: from an active idea, a person approves a plan, an agent builds a producer on a branch, the smoke run passes, and the idea has a suggestion describing what the implementation changed; and the same flow runs with a second engine.

### Phase 6: results in the KB, and one trajectory

- acadus-kb: a result from an experiment records the experiment id, its aggregate, and every run. A run entry may carry the commit range of the implementation behind its producer, so a reader of the KB sees which code tested an idea without opening the project.
- Plugin: an idea's full trajectory, joining what acadus-kb returns (literature, versions, sessions, results, status) with what the project holds (plans, implementations, experiments, runs), by idea id.
- After a result is recorded, the plugin offers a new ideation session seeded with the result (acadus-kb `session_new`), the "new questions" edge of the loop.
- Done when: the worked example of `vision.md` ("What done looks like") runs end to end on one project.

## Later

- The `acadus-agent` engine (our own tool loop with swappable models), once phase 5 has shown which tools and permission profiles an implementing agent needs.
- Container sandboxing for agent jobs, as a permission profile that runs the job inside an acadus-exp environment.
- More schedulers (PBS, LSF, possibly through PSI/J on hosts that have it) and cloud hosts.

## Out of scope

- A hosted experiment tracker, a scheduler of our own, or cloud provisioning.
- An unattended loop. Plans, merges, outcomes, statements, and status changes stay with a person.
- Plans and implementation records as KB records.
