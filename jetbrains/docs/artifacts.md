# Artifacts

An artifact is something a producer writes that the manuscript shows: a
figure, or a value read out of a JSON or CSV file. This page covers the ways
to declare producers and artifacts, how values are selected and formatted,
and what to do with results that were produced outside the IDE.

## Declaring them

| Way | How |
|---|---|
| Register as Producer | Right-click a Python script in the Project view, **Acadus > Register as Producer**. The dialog lists the output-writing calls it detected; check the ones to declare and edit each id, kind, path, selector, and format |
| The intention | Put the caret on a call that writes an output (`plt.savefig(...)`, `json.dump(...)`) and press Alt+Enter, **Acadus: Declare as artifact**. It fills in the kind and path from the call |
| The manifest | Edit `.acadus/manifest.yaml` directly, with schema validation and completion; see [Manifest](manifest.md) |
| The Python helper | Declare artifacts in the script itself (below) |
| An agent | `acadus_detect_artifacts`, `acadus_declare_artifact`, and `acadus_register_producer`; see [Agents](agents.md) |

A minimal manifest:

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

## Kinds

| Kind | Path | Notes |
|---|---|---|
| `figure` | Any image or PDF | Included in the manuscript as it is |
| `value` | A JSON or CSV file | Extracted with `selector`, which a value needs: without one it renders nothing |

## Selectors

| Form | Example | Selects |
|---|---|---|
| `json:<path>` or `$<path>` | `json:.results.f1`, `$.results[0].f1` | Dotted keys and `[i]` indexes; no wildcards or filters |
| `csv:col=<name or index>,row=<index or last>` | `csv:col=accuracy,row=last` | A column by name (case-insensitive) or 0-based index, and a 0-based row after the header, or `last` |

`format` turns the value into text: `.2%` (a percentage with 2 decimals),
`.3f` (3 decimals), or a printf pattern such as `%.4f`. See
[Manifest](manifest.md#artifact-fields) for the details.

## Inputs

`inputs` lists the files whose changes make the producer's artifacts stale.
Globs track whole directories:

```yaml
inputs:
  - data/**/*.csv
  - src/*.py
```

The script itself, and any `args` that name existing files, are always
tracked as well.

## The Python helper

The optional `acadus-provenance` package declares artifacts from inside the
script, so the manifest does not have to be kept by hand:

```python
import acadus

@acadus.run_context(producer_id="train", inputs=["data/raw.csv"])
def main():
    # ... training code ...
    acadus.figure(id="fig_loss", path="figures/loss.png")
    acadus.value(id="acc", path="results/metrics.json",
                 selector="$.accuracy", format=".2%")
```

Install it from the `python/` folder of this repository with
`pip install ./python`; initializing a project can add it to
`requirements.txt`.

## Runs outside the IDE

A long job on a cluster writes new outputs that you copy into the project.
The inputs did not change, but the outputs did, so Acadus reports
`OUTPUT_DRIFTED`.

**Propagate from Current Outputs**, on the artifact in the **Stale
Artifacts** tab (or from Find Action with the caret on its binding):

1. reads the current output files without running the script;
2. writes the new values into the manuscript's generated values file;
3. records a fingerprint for these outputs.

Use it when you trust the files on disk. For `INPUT_CHANGED`, regenerate
instead, so the outputs come from the current inputs.
