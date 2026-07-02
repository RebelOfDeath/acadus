---
title: Declaring Artifacts
---

# Declaring Artifacts

## Using the UI

Right-click a Python script in the **Project** view and choose **Register as Producer**. The dialog lets you declare what files the script writes and what kind of artifact each one is.

## The manifest file

Acadus stores producer declarations in `.acadus/manifest.yaml`. A minimal example:

```yaml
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
        format: "%.4f"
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
| `json:<path>` | `json:.results.f1` | JSONPath expression |
| `csv:<col>:<row>` | `csv:accuracy:last` | Column name, row index or `last` |
| (none) | | Entire file content, trimmed |

## Input globs

Use glob patterns in `inputs` to track whole directories:

```yaml
inputs:
  - data/**/*.csv
  - src/*.py
```
