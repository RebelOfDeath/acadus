# The manifest

`.acadus/manifest.yaml` declares the project's producers and their artifacts.
The IDE validates it against a bundled JSON schema and completes its fields.
Optional fields left out take the defaults listed here.

## Top level

```yaml
version: 1      # required, must be 1
project: my-paper  # optional: the name acadus-kb run exports use
producers: []   # the producer declarations
```

`project` is optional. Without it, run exports use the project folder's name. Either way the
name is cut down to letters, digits, and `. _ : + -`, the characters acadus-kb allows.

## Producer fields

| Field | Type | Default | Meaning |
|---|---|---|---|
| `id` | string | required | Unique identifier: letters, digits, and underscores |
| `script` | string | required | The Python script, relative to the project root |
| `interpreter` | string | `"project"` | An interpreter path, or `"project"` for the project's Python SDK |
| `args` | list of strings | `[]` | Command-line arguments for the script |
| `env` | map of strings | `{}` | Environment variables for the run |
| `cwd` | string | project root | Working directory of the run |
| `inputs` | list of strings | `[]` | Input paths or globs (a single string works too); a change makes the artifacts stale. The script and any `args` that name existing files are always tracked as well |
| `artifacts` | list of artifacts | required unless `values` is used | The outputs this producer writes |
| `values` | a values block | none | Several values read from one file (below) |
| `tests` | list of test entries | `[]` | The idea versions in an acadus-kb knowledge base that this producer's runs test (below) |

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

Every run writes three files to `.acadus/runs/`, which the Runs tab lists:
`<producer>-<timestamp>.json` (run id, exit code, duration, script, inputs, and the fingerprint
as it was after the run), `.out` (stdout), and `.err` (stderr). The run id is the file's name without
`.json`. [Ideas and results](ideation.md) explains how a run is exported for acadus-kb.
