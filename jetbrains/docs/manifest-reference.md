---
title: Manifest Reference
---

# Manifest Reference

Full specification of `.acadus/manifest.yaml`.

## Top-level

```yaml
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
| `selector` | string | none | Extraction expression (`json:`, `csv:`) for `value` kind |
| `format` | string | none | Python-style format string (e.g. `"%.4f"`, `"%d"`) |

## Values shorthand

A producer with a single values file can use the `values` shorthand:

```yaml
- id: metrics
  script: eval.py
  values:
    path: out/metrics.json
    artifacts:
      - id: f1
        selector: "json:.f1"
        format: "%.3f"
      - id: precision
        selector: "json:.precision"
        format: "%.3f"
```
