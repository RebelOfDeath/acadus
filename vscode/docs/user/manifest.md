# The manifest

`.acadus/manifest.yaml` declares the project's producers and their artifacts.
Acadus validates it against a bundled JSON schema. It completes the artifact kinds after `kind:` and project file paths after `script:`, `path:`, `inputs:` and in list items.
Problems it finds while reading the file appear in the Problems panel, on the line of the producer
or artifact they name, and in a notification that lists the first five.
Optional fields left out take the defaults listed here.

## Top level

```yaml
version: 2      # required: 1, or 2 for the fields below
project: my-paper  # optional: the name acadus-kb run exports use
producers: []   # the producer declarations
```

`project` is optional. Without it, run exports use the project folder's name. Either way the
name is cut down to letters, digits, and `. _ : + -`, the characters acadus-kb allows.

## Producer fields

| Field | Type | Default | Meaning |
|---|---|---|---|
| `id` | string | required | Unique identifier: letters, digits, and underscores |
| `script` | string | required (or `run`) | The Python script, relative to the project root |
| `interpreter` | string | `"project"` | An interpreter path (a relative path counts from the project root), or `"project"` for the project's interpreter: the one the Python extension has selected for the folder, else `.venv` or `venv` in the project |
| `args` | list of strings | `[]` | Command-line arguments for the script |
| `env` | map of strings | `{}` | Environment variables for the run |
| `cwd` | string | project root | Working directory of the run |
| `inputs` | list of strings | `[]` | Input paths or globs (a single string works too); a change makes the artifacts stale. The script and any `args` that name existing files are always tracked as well |
| `artifacts` | list of artifacts | required unless `values` is used | The outputs this producer writes |
| `values` | a values block | none | Several values read from one file (below) |
| `tests` | list of test entries | `[]` | The idea versions in an acadus-kb knowledge base that this producer's runs test (below) |
| `run` | map | none | Version 2: how the producer runs; replaces `script` (below) |
| `params` | map | none | Version 2: declared parameters (below) |
| `params_style` | `args`, `env`, or `both` | `both` | Version 2: how parameters reach the command |
| `target` | string | none | Version 2: the default target, a name from the compute configuration |

## Version 2

Version 2 is the version [acadus-exp](https://github.com/JetBrains-Research/acadus-exp/blob/main/docs/manifest.md)
reads, a superset of version 1: every version 1 field keeps its meaning, and `script:` stays valid. Acadus
reads version 2 and keeps what it does not run itself.

```yaml
version: 2
producers:
  - id: train
    run: {kind: python, script: scripts/train.py, interpreter: .venv/bin/python, args: [--fast]}
    params:
      lr: {default: 0.1}
      epochs: {default: 10, type: int}
    target: cluster
    artifacts: [{id: acc, kind: value, path: out/m.json, selector: "$.acc"}]
  - id: prep
    run: {kind: command, shell: "make data"}
    artifacts: [{id: data, kind: figure, path: out/data.png}]
```

| Field | What Acadus does with it |
|---|---|
| `run: {kind: python, script, interpreter, args}` | Same as the producer-level `script`, `interpreter`, and `args`; both runners run it. Giving `script` and `run` together is reported and `run` is used |
| `run: {kind: command, argv or shell}` | Kept as written. Only acadus-exp runs it; the built-in runner refuses it with a message. The producer has no script, so only its `inputs` are tracked |
| `run` of another kind | Kept as written, for acadus-exp runner plugins |
| `params`, `params_style` | Kept as written and passed to acadus-exp (`--param NAME=VALUE`); Acadus does not validate them |
| `target` | The target a run uses when none is chosen. Only acadus-exp has targets |

An agent sees the parameter names through `acadus_list_producers`.
<!-- verify: E7 -->

Version 1 files with these keys get a problem for each, since they need version 2. Writes by Acadus
(declaring an artifact, registering a producer) keep every key of the file, version 2 ones included, and
keep the file's `version`. `acadus-exp manifest migrate` rewrites a version 1 file as version 2.

Fields that acadus-exp may add to a run record (`scheduler_state`, `scheduler_detail`, a Slurm state, a pending
reason) appear in the Runs view's **Detail** column without Acadus knowing their names.
<!-- verify: E4 -->

## Artifact fields

| Field | Type | Default | Meaning |
|---|---|---|---|
| `id` | string | required | Unique across the whole manifest: letters, digits, and underscores, which is all the manuscript macros match |
| `kind` | `figure` or `value` | required | The artifact's type |
| `path` | string | required | The output path, relative to the project root |
| `selector` | string | none | Required for values: `$.path` or `json:.path` (dotted keys and `[i]` indexes only), or `csv:col=X,row=Y`. Without one, nothing is rendered |
| `format` | string | none | `.2%` (a percentage, 2 decimals), `.3f` (3 decimals), or a printf pattern starting with `%`, such as `%.4f` or `%.1f%%`. Non-numeric values pass through unformatted; other Python format specs such as `.3e` or `,.0f` are not supported |

## The tests list

A producer whose runs test an idea in an acadus-kb knowledge base can say which one, so a run
export names it (see [Ideas and results](ideation.md)):

```yaml
- id: calibration
  script: scripts/calibration.py
  artifacts: [{id: err, kind: value, path: out/calibration.json, selector: "$.error"}]
  tests:
    - idea: idea-trust-calibration-probe-k3x5q2
      version: 2
      kb: kb-01jb3k9x4q8m2r7t5v6w0y1z2a   # optional
```

| Field | Type | Meaning |
|---|---|---|
| `idea` | string, required | The idea's id: `idea-`, lower-case words and digits joined by `-`, and a 6-character suffix |
| `version` | positive integer, required | The version of the idea that is tested |
| `kb` | string | The knowledge base's id (`kb-` and 26 characters, as `acadus-kb id` prints it); optional |

An entry with a wrong id, a version that is not a positive integer, or a missing field is reported as
a manifest problem and left out. At most 100 entries are used. Each run copies the list into its run
record when it starts, so a later edit does not change what an earlier run's export says.

## The values block

A producer whose values all come from one file can declare them with a
`values` block instead of an `artifacts` list:

```yaml
- id: metrics
  script: eval.py
  values:
    path: out/metrics.json
    artifacts:
      - id: f1
        selector: "json:.f1"
        format: ".3f"
      - id: precision
        selector: "json:.precision"
        format: ".3f"
```

## The values shorthand inside `artifacts`

An entry with `kind: values` expands into one value artifact per key of
`entries`, with the id `<prefix><key>`:

```yaml
- id: metrics
  script: eval.py
  artifacts:
    - kind: values
      path: results/metrics.json
      prefix: m_          # optional; without it the keys are the ids
      entries:
        acc: {selector: "$.accuracy", format: ".2%"}
        f1: {selector: "$.f1", format: ".3f"}
```

This declares `m_acc` and `m_f1`. It mixes freely with ordinary
`{id, kind, path, selector, format}` entries in the same list.

## Run records

Every run writes up to three files to `.acadus/runs/`, which the Runs view lists:
<!-- verify: E4 -->
`<producer>-<timestamp>.json` (the record), `.out` (stdout), and `.err` (stderr). A stream
that wrote nothing has no file. The run id is the file's name without `.json`, and the file is
claimed (created empty) before the command starts, so two runs never take the same name.
[Ideas and results](ideation.md) explains how a run is exported for acadus-kb.

The record is **run record version 2**, the format that acadus-exp also writes and that its
[Run format](https://github.com/JetBrains-Research/acadus-exp/blob/main/docs/run-format.md) page specifies. Acadus's built-in runner fills in:

| Field | What it holds |
|---|---|
| `schema_version`, `runner` | `2`, and `built-in` (acadus-exp's records say `acadus-exp`, and add `target`, `job_id`, `params`, and `seed`) |
| `state`, `state_history` | `running` while the command goes, then `finished` (exit code 0), `failed` (a nonzero exit code, a timeout, or a command that never started), or `cancelled`, each with its time |
| `producer_id`, `script`, `inputs`, `artifacts`, `tests` | The producer as the manifest had it when the run started |
| `exit_code`, `duration_ms`, `timed_out`, `cancelled` | How the command ended. `exit_code` is left out while the run is going and when the command never started. A command that a signal ends is recorded as 128 plus the signal number (143 for SIGTERM) |
| `timestamp`, `started_at`, `ended_at` | When the run was created, started, and ended (UTC) |
| `command`, `cwd`, `host_name` | What was run, where, and on which machine. These stay in the record and are not exported |
| `environment_identity`, `env_signature` | The environment the inputs hash holds: `bare` with `python=<version>` and `lock=<hash>` when the project has a lockfile. `env_signature` keeps the Python version and dependency hash for older readers, without the interpreter's path |
| `fingerprint_version`, `inputs_hash`, `outputs_hash` | The fingerprint as it was right after the run, and which rules computed it |
| `produced_at_commit`, `produced_at`, `produced_dirty`, `in_git`, `repo_root`, `patch_hash` | The commit and whether the tree was dirty, from the repository that holds the script. `patch_hash` is there when the tree was dirty: the hash of the uncommitted changes of tracked files and of the untracked or ignored files the producer uses |
| `stdout_file`, `stderr_file`, `stdout_hash`, `stderr_hash` | The log files and the hashes of the exact bytes the command wrote |

The record is replaced atomically (a temporary file in the same folder, then a rename), so a
reader sees the old file or the new one. Keys Acadus does not know are kept when it rewrites a
record.

Records written by earlier versions have no `schema_version` and read as version 1: the state
comes from `cancelled`, `timed_out`, and `exit_code`, the runner is `built-in`, and the
fingerprint version is `1`. They are never rewritten. Records from PyCharm are plain files in the
same folder and read the same way.

## Differences from PyCharm

- The manifest file is the same. Writes from VS Code keep comments, key order, quoting, flow lists
  of strings, line endings, and the layout of the lists. The plugin dumps the whole file again and
  drops comments and blank lines.
- `interpreter: project` means the Python extension's selection for the folder, then `.venv` or
  `venv`; PyCharm uses the IDE's project SDK. A relative `interpreter` path counts from the project
  root.
- Schema validation and completion for the manifest are provided by Acadus. With the Red Hat YAML
  extension installed, the bundled schema is registered with it.
- Manifest problems also go to the Problems panel.
