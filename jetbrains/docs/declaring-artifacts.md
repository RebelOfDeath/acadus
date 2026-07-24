---
title: Declaring Artifacts
---

# Declaring Artifacts

## Using the UI

Right-click a Python script in the **Project** view and choose **Register as Producer**. The dialog lets you declare what files the script writes and what kind of artifact each one is.

Alternatively, place the caret on a call site that looks like it writes an output (e.g. `plt.savefig(...)`, `json.dump(...)`) and press **Alt+Enter** for the **Declare artifact** intention — it pre-fills the artifact kind and path from the call site.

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
| `value` | JSON, CSV, or text file | Extracted via `selector` |

## Selectors

| Selector format | Example | Description |
|-----------------|---------|-------------|
| `json:<path>` or `$<path>` | `json:.results.f1` | JSONPath expression |
| `csv:col=<name_or_index>,row=<index_or_last>` | `csv:col=accuracy,row=last` | Column name or 0-based index, and row index or `last` |
| (none) | | Entire file content, trimmed |

See [Manifest Reference](manifest-reference.md) for the `format` spec syntax (no leading `%`).

## Input globs

Use glob patterns in `inputs` to track whole directories:

```yaml
inputs:
  - data/**/*.csv
  - src/*.py
```
