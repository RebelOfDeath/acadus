---
title: Manifest Reference
---

# Manifest Reference

Full specification of `.acadus/manifest.yaml`.

## Top-level

```yaml
version: 1      # required — must be 1
producers: []   # list of producer declarations
```

## Producer fields

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `id` | string | required | Unique identifier for this producer |
| `script` | string | required | Path to the Python script, relative to the project root |
| `interpreter` | string | `"project"` | Python interpreter path, or `"project"` to use the project SDK |
| `args` | list[string] | `[]` | Command-line arguments passed to the script |
| `env` | map[string, string] | `{}` | Environment variables set for the script run |
| `cwd` | string | project root | Working directory for the script |
| `inputs` | list[string] | `[]` | Input file paths or globs. Changes trigger staleness. |
| `artifacts` | list[artifact] | required | Output artifacts this producer writes |

## Artifact fields

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `id` | string | required | Unique identifier for this artifact |
| `kind` | `figure` \| `value` | required | Type of artifact |
| `path` | string | required | Output path relative to project root |
| `selector` | string | none | Extraction expression (`$.path`/`json:.path`, or `csv:col=X,row=Y`) for `value` kind |
| `format` | string | none | Format spec **without** a leading `%` — e.g. `.2%` (percentage, 2 decimals) or `.3f` (3 decimals). A spec that starts with `%` is not recognized and falls back to the raw unformatted value. |

## Values block (producer-level shorthand)

A producer with a single values file can use the `values` block instead of listing artifacts individually:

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

## Values shorthand (artifact-level)

Inside an `artifacts:` list, a single entry with `kind: values` expands into one VALUE artifact
per key in `entries`, with id `<prefix><key>`:

```yaml
- id: metrics
  script: eval.py
  artifacts:
    - kind: values
      path: results/metrics.json
      prefix: m_          # optional; omit for entries to become bare ids
      entries:
        acc: {selector: "$.accuracy", format: ".2%"}
        f1: {selector: "$.f1", format: ".3f"}
```

This declares two VALUE artifacts, `m_acc` and `m_f1`. It can be mixed freely with regular
`{id, kind, path, selector, format}` artifact entries in the same list.
