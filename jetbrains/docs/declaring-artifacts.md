---
title: Declaring Artifacts
---

# Declaring Artifacts

## Using the UI

Right-click a Python script in the **Project** view and choose **Acadus > Register as Producer**. The dialog lists the output-writing calls it detected; check the ones to declare and edit each one's id, kind, path, selector and format.

Alternatively, place the caret on a call site that looks like it writes an output (e.g. `plt.savefig(...)`, `json.dump(...)`) and press **Alt+Enter** for the **Acadus: Declare as artifact** intention. It pre-fills the artifact kind and path from the call site.

An AI agent connected to the IDE can do the same through the `acadus_detect_artifacts`,
`acadus_declare_artifact` and `acadus_register_producer` MCP tools (see
[Driving Acadus from AI Agents](agent-mcp.md)).

## The manifest file

Acadus stores producer declarations in `.acadus/manifest.yaml`. A minimal example:

```yaml
version: 1
producers:
  - id: train
    script: train.py
    inputs:
      - data/train.csv
      - config.yaml
    artifacts:
      - id: accuracy
        kind: value
        path: out/metrics.json
        selector: "json:.accuracy"
        format: ".4f"
      - id: loss_curve
        kind: figure
        path: figures/training_loss.pdf
```

## Artifact kinds

| Kind | Path must be | Notes |
|------|--------------|-------|
| `figure` | Any image/PDF | Inserted as-is into the manuscript |
| `value` | JSON or CSV file | Extracted via `selector`, which is required |

## Selectors

| Selector format | Example | Description |
|-----------------|---------|-------------|
| `json:<path>` or `$<path>` | `json:.results.f1`, `$.results[0].f1` | Dotted keys and `[i]` indexes; no wildcards or filters |
| `csv:col=<name_or_index>,row=<index_or_last>` | `csv:col=accuracy,row=last` | Column name (case-insensitive) or 0-based index, and 0-based row after the header, or `last` |

A value artifact without a selector renders nothing.

See [Manifest Reference](manifest-reference.md) for the `format` syntax: `.2%`, `.3f`, or a
printf pattern such as `%.4f`.

## Input globs

Use glob patterns in `inputs` to track whole directories:

```yaml
inputs:
  - data/**/*.csv
  - src/*.py
```
