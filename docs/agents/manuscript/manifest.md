---
title: The manifest
order: 130
description: Complete reference for .acadus/manifest.yaml as the JetBrains plugin and the VS Code extension read it, with every key, default and validation message.
section: Manuscript
---

`.acadus/manifest.yaml` declares the producers of a project and the artifacts each one writes. Both IDEs read the same file with the same rules. The Python side, acadus-exp, reads it too, and [../exp/manifest.md](../exp/manifest.md) is the reference for version 2 behavior (run kinds, parameter types, parameter styles, migration). This page covers every key the IDEs read, the checks they apply, and what the IDEs add on top. Terms are defined in [concepts.md](concepts.md).

## Top level

```yaml
version: 2          # required: 1 or 2
project: my-paper   # optional
producers: []
```

| Key | Type | Default | Meaning |
|---|---|---|---|
| `version` | integer | required | `1` or `2`. Anything else is reported as `Unsupported manifest version: X` and the file is read as version 2. A float such as `2.0` is accepted |
| `project` | string | project folder name | The name acadus-kb run exports use. It is cut down to letters, digits and `. _ : + -` |
| `producers` | list | empty | The producer declarations |

A new manifest created by Acadus starts as `version: 1`. A write that adds a `run:` block raises it to 2, and no other write changes `version`.

## Producer keys

| Key | Type | Default | Meaning |
|---|---|---|---|
| `id` | string | required | Unique producer id |
| `script` | string | required unless `run` is given | The Python script, relative to the project root. A script in another language is declared with a `run` block |
| `interpreter` | string | `project` | A path to a Python interpreter (a relative path counts from the project root), or `project` for the project's interpreter |
| `args` | list of strings | `[]` | Arguments for the script |
| `env` | map | `{}` | Environment variables. Values are turned into strings |
| `cwd` | string | project root | Working directory of the run |
| `inputs` | list of strings, or one string | `[]` | Paths or globs. A change makes the producer's artifacts stale. The script and any `args` entry that names an existing file or folder are tracked as well |
| `artifacts` | list | required unless `values` is given | The outputs of the producer |
| `values` | map | none | Several values read from one file (see [The values block](#the-values-block)) |
| `tests` | list | `[]` | Ideas in an acadus-kb knowledge base that the runs of this producer test |
| `run` | map | none | Version 2. How the producer runs. Replaces `script` |
| `params` | map | none | Version 2. Declared parameters |
| `params_style` | `args`, `env`, `both` | `both` | Version 2. How parameters reach the command |
| `target` | string | none | Version 2. Default target, a name from the compute configuration |

How some keys behave.

- `inputs` as a string or a list. A path containing `*`, `?` or `[` is a glob (JDK `glob:` syntax, for example `data/**/*.csv`). A glob tracks every file it matches, and the glob text itself is not hashed. All other entries are exact project-relative paths. Details are in [../exp/run-format.md](../exp/run-format.md#the-inputs-hash).
- `interpreter: project`. In PyCharm this is the project SDK. In VS Code it is the interpreter the Python extension selected for the folder, then `.venv` or `venv` in the project, then `python3` or `python` on `PATH`. The built-in runner does the lookup (see [running-producers.md](running-producers.md#the-built-in-runner)).
- Edges between producers. A producer depends on another when one of its `inputs` equals an artifact `path` of the other, character for character. Globs create no edge (see [regeneration-and-propagation.md](regeneration-and-propagation.md#the-dependency-graph)).

### Version 2 keys in the IDEs

| Key | What the IDEs do |
|---|---|
| `run: {kind: python, script, interpreter, args}` | Equal to the producer-level `script`, `interpreter` and `args`. Both runners run it. With `script` and `run` together, `run` is used and a problem is reported |
| `run: {kind: r, julia, matlab, octave or stata; script, interpreter, args}` | Read like the python block: the `script` is the producer's script, so it is a fingerprint input, and `interpreter` and `args` are kept. A block without `script` is a problem and the producer is skipped. For `matlab` and `stata`, a `params_style` of `args` or `both` is a problem (`'params_style' in producer 'X' must be 'env' for a matlab run: parameters reach it as environment variables only`), because those two get parameters as environment variables only. Only acadus-exp runs these producers; the built-in runner refuses them |
| `run: {kind: command, argv or shell}` | Kept as written. Only the acadus-exp runner runs it. The producer has no script, so only its `inputs` are tracked |
| `run` of another kind | Kept as written, for acadus-exp runner plugins |
| `params`, `params_style` | Kept as written and passed to acadus-exp as `--param NAME=VALUE`. The IDEs do not validate them. acadus-exp checks types, choices and required values |
| `target` | The target a run uses when none is chosen. Only acadus-exp has targets (see [running-producers.md](running-producers.md#targets)) |

A version 1 file that uses `run`, `params`, `params_style` or `target` gets a problem for each: `Producer 'X' has 'key', which needs manifest version 2`. `acadus-exp manifest migrate` changes only the `version:` line from 1 to 2, and `acadus-exp manifest check` reports problems as JSON (see [../exp/cli.md](../exp/cli.md#manifest-migrate)). An agent sees parameter names through `acadus_list_producers`.

## Artifact keys

| Key | Type | Default | Meaning |
|---|---|---|---|
| `id` | string | required | Unique across the whole manifest. Letters, digits and `_` |
| `kind` | `figure` or `value` | required | Case-insensitive. `values` is a shorthand (below) |
| `path` | string | required | Output path, relative to the project root |
| `selector` | string | none | For values. `json:<path>` or `$<path>`, or `csv:col=...,row=...`. Without one the value renders nothing |
| `format` | string | none | `.2%`, `.3f`, or a printf pattern starting with `%` |

Selector and format rules are in [artifacts-and-bindings.md](artifacts-and-bindings.md#selectors). Python format specs such as `.3e` or `,.0f` are not supported.

### The values block

A producer whose values all come from one file can use `values` in place of an `artifacts` list:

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

`path` is required, and each entry needs an `id`. Every entry becomes a value artifact with that path.

### The values shorthand

An entry with `kind: values` inside `artifacts` expands into one value artifact per key of `entries`. The id is `<prefix><key>`:

```yaml
artifacts:
  - kind: values
    path: results/metrics.json
    prefix: m_          # optional
    entries:
      acc: {selector: "$.accuracy", format: ".2%"}
      f1: {selector: "$.f1", format: ".3f"}
```

This declares `m_acc` and `m_f1`. The shorthand mixes with ordinary entries in the same list, and entries that are not maps are skipped.

### The tests list

```yaml
tests:
  - idea: idea-trust-calibration-probe-k3x5q2
    version: 2
    kb: kb-01jb3k9x4q8m2r7t5v6w0y1z2a   # optional
```

| Key | Type | Meaning |
|---|---|---|
| `idea` | string, required | `idea-` followed by lower-case words joined by `-`, then a 6 character suffix. Pattern `^idea-[a-z0-9-]+-[a-z2-7]{6}$` |
| `version` | positive integer, required | The tested version of the idea |
| `kb` | string, optional | The knowledge base id, `kb-` plus 26 characters, as `acadus-kb id` prints it. Pattern `^kb-[0-9a-hjkmnp-tv-z]{26}$` |

A run copies the list into its record when it starts, so a later edit does not change an earlier run's export. Duplicate entries are dropped without a message. Experiments and ideas are described in [../ide/experiments.md](../ide/experiments.md) and [../ide/ideation.md](../ide/ideation.md).

## Validation

The parser skips a faulty entry, reports it, and reads the rest of the file. Reading never stops at the first problem.

| Case | Result |
|---|---|
| File missing | No producers and no problem |
| File empty | No producers |
| YAML syntax error, or a document that is not a mapping | `Failed to read manifest: <message>`, no producers |
| A byte order mark | Stripped |
| Unknown keys | Ignored by the parser. The bundled JSON schema rejects them in the editor (see below) |

Problems, verbatim, with `P` for a producer id and `A` for an artifact id.

| Message | Cause |
|---|---|
| `Unsupported manifest version: X` | `version` is not 1 or 2 |
| `Producer at index N is not a map` | A list entry that is not a map |
| `Producer at index N missing 'id'` | No `id` |
| `Producer 'X' missing 'script'` | No `script` and no `run` |
| `Artifact in producer 'P' missing 'id'` | |
| `Artifact 'A' has invalid kind: K` | `kind` is not `figure`, `value` or `values` |
| `Artifact 'A' missing 'path'` | |
| `'values' shorthand in producer 'P' missing 'path'` | `kind: values` without `path` |
| `'values' shorthand in producer 'P' missing 'entries'` | `kind: values` without `entries` |
| `'values' block in producer 'P' missing 'path'` | |
| `Artifact in 'values' block of producer 'P' missing 'id'` | |
| `'run' in producer 'P' must be a map` | |
| `Producer 'P' has both 'script' and 'run'; 'run' is used` | |
| `'run' in producer 'P' missing 'kind'` | |
| `'run' of kind python in producer 'P' missing 'script'` | |
| `'params' in producer 'P' must be a map` | |
| `'params_style' in producer 'P' must be one of args, env, both` | |
| `'target' in producer 'P' must be a target name` | |
| `Producer 'X' has 'key', which needs manifest version 2` | A version 2 key in a version 1 file |
| `'tests' in producer 'P' must be a list` | |
| `'tests' entry N of producer 'P' is not a map` | |
| `'tests' entry N of producer 'P' missing 'idea'` | |
| `'tests' entry N of producer 'P' missing 'version'` | |
| `'tests' entry N of producer 'P' has an invalid idea id: 'x' (expected idea-<words>-<6 characters>)` | |
| `'tests' entry N of producer 'P' has an invalid version: V (expected a positive integer)` | |
| `'tests' entry N of producer 'P' has an invalid kb id: V (expected kb- and 26 characters, as acadus-kb id prints it)` | |
| `Producer 'P' declares N 'tests' entries; at most 100 are used` | More than 100 entries |
| `Duplicate producer id: 'X'` | The later declaration wins and keeps the first position |
| `Duplicate artifact id: 'X'` | Across all producers |
| `Failed to parse run record: <error>` | A run record that cannot be read |

A problem for a producer or the graph appears as an error row in the Issues view. In VS Code the schema checks below show in the Problems panel as well.

### Schema validation in the editor

The bundled `acadus-manifest.schema.json` is the same in both IDEs. The rules that matter:

- Required: `version` and `producers`. Each producer needs `id`, `script` or `run`, and `artifacts` or `values`.
- `id` of producers and artifacts matches `^[A-Za-z0-9_]+$`.
- Producers, artifacts, the values block and test entries reject unknown keys (`additionalProperties: false`).
- `tests` allows at most 100 items. The `values` block requires `path` and an `artifacts` list whose entries have `id` and `selector`.

VS Code reports schema violations in the Problems panel (source `Acadus`, collection `acadus.manifest`, 250 ms after the last edit) and ignores them when the Red Hat YAML extension is installed, since that extension validates through the same schema. PyCharm applies the schema through its own JSON Schema mapping for the file.

## Completion and writing

- Completion. After `kind:` the editor offers `figure`, `value` and `values`. After `script:`, `path:`, `inputs:` and in any `- ` list item it offers project file paths.
- Writes by Acadus (declaring an artifact, registering a producer, `acadus_declare_artifact`). A colliding artifact id gets a suffix (`_2`, `_3`). The default producer id is the script's file stem. Writes keep every key, including version 2 keys, and keep the file's `version`.
- Comments and layout. The VS Code write keeps comments, key order, quoting, line endings, indent and flow lists. The JetBrains plugin dumps the whole file again and drops comments and blank lines.
- Safety. Writes are serialized and atomic (temporary file, then rename). An unreadable manifest is never overwritten.

## Run records merged into producers

The graph is built from the manifest and the run records in `.acadus/runs/`.

- A producer that exists only in run records (declared at run time by `acadus_exp.artifact`) comes from the most recent finished record that is not an aggregate.
- For a producer the manifest declares, the manifest wins. The record only adds inputs and artifacts the manifest does not list.
- Records are read with a stat-stamp cache, so unchanged files are not parsed again.

The record format is in [running-producers.md](running-producers.md#run-records) and [../exp/run-format.md](../exp/run-format.md).
