# Artifacts

An artifact is something a producer writes that the manuscript shows: a
figure, or a value read out of a JSON or CSV file. This page covers the ways
to declare producers and artifacts, how values are selected and formatted,
and what to do with results that were produced outside the editor.

## Declaring them

| Way | How |
|---|---|
| Register as Producer | Right-click a Python script in the Explorer or in its editor and choose **Register as Producer**, or run **Acadus: Register as Producer** with the script active (with no Python file active it opens a file picker for the script). The form lists the output-writing calls it detected; check the ones to declare and edit each id, kind, path, selector, and format |
| Declare as Artifact | Put the caret on a call that writes an output and names it with a string literal (`plt.savefig("figures/loss.png")`, `df.to_csv("results/r.csv")`, `open("results/m.json", "w")`) and run **Acadus: Declare as Artifact**. The form fills in the kind and path from the call. A quick fix on the call offers the same action |
| The manifest | Edit `.acadus/manifest.yaml` directly; see [Manifest](manifest.md) |
| The Python helper | Declare artifacts in the script itself (below) |

<<<<<<< HEAD
The quick fix **Acadus: Declare as artifact** appears under the lightbulb (Cmd+. on macOS, Ctrl+.
elsewhere) when the caret is inside such a call. A call whose path is a variable, as in `json.dump(obj, f)`, is not offered: put the caret on the `open("results/m.json", "w")` that names the file, or use Register as Producer.
=======
The quick fix **Acadus: Declare as Artifact** appears under the lightbulb (Cmd+. on macOS, Ctrl+.
elsewhere) when the caret is inside such a call.
>>>>>>> ws/e1-shell

An agent can do the same with `acadus_detect_artifacts`, `acadus_declare_artifact`, and
`acadus_register_producer`; see [Agents](agents.md).

The Register as Producer form is titled **Register Script as Producer**: a producer id (the file name
by default) and one row per detected call with a checkbox, id, kind (`figure` or `value`), path,
selector, and format. If the script has no such calls, a notification says so and nothing is
written. The Declare Artifact form has the producer id, artifact id, kind, output path, selector,
format, and a comma-separated list of extra inputs. After a declaration, Acadus copies the binding
snippet to the clipboard (`\acadusvalue{id}` for a value, a `% acadus:figure` comment and an
`\includegraphics` line for a figure) and shows it in the notification. An id that already exists
gets a `_2` suffix. Both flows write `.acadus/manifest.yaml` and keep its comments and layout.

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

The optional `acadus_exp.artifact` module, from
[acadus-exp](https://github.com/JetBrains-Research/acadus-exp), declares artifacts from inside
the script, so the manifest does not have to be kept by hand:

```python
from acadus_exp.artifact import run_context, figure, value

@run_context(producer_id="train", inputs=["data/raw.csv"])
def main():
    # ... training code ...
    figure(id="fig_loss", path="figures/loss.png")
    value(id="acc", path="results/metrics.json",
          selector="$.accuracy", format=".2%")

main()
```

Install acadus-exp in the project's environment with the line
`acadus-exp @ git+ssh://git@github.com/JetBrains-Research/acadus-exp.git` in
`requirements.txt`, which initializing a project can add. It needs Python 3.12 or later.
The `ACADUS_PROJECT_ROOT` variable that Acadus sets for every run tells the helper where
the project's `.acadus/` folder is. Projects that still `import acadus` keep working
through acadus-exp's `acadus` shim.

### Formats of a value

A value artifact's `format` is `.2%`, `.3f`, or a printf pattern such as `%.4f`
or `%8.2f|`, applied under the root locale (a `.` decimal separator whatever the
machine's language). Hashing a value covers the formatted text, so a format must
be one another tool could reproduce: literal text, `%%`, and
`%[flags][width][.precision]f` with the flags `-`, `+`, a space, `0`, `,`, and `(`. A
pattern with another conversion (`%e`, `%g`, `%s`) still renders in the manuscript, but its
artifact gets no output hash, so `OUTPUT_DRIFTED` cannot be reported for it.

## Runs outside the editor

A long job on a cluster writes new outputs that you copy into the project.
The inputs are unchanged and the outputs differ, so Acadus reports
`OUTPUT_DRIFTED`.

**Acadus: Propagate from Current Outputs** works on the producer of an artifact. Run it from the
context menu of a stale artifact in the Issues view or of a producer or artifact in the Provenance view,
or from the Command Palette: with the caret on the artifact's binding it uses that binding's
producer, and otherwise it asks which producer. It

1. reads the current output files without running the script;
2. writes the new values into the manuscript's generated values file;
3. records a fingerprint for these outputs.

Use it when you trust the files on disk. For `INPUT_CHANGED`, regenerate
instead, so the outputs come from the current inputs.

## Differences from PyCharm

- **Acadus: Declare as Artifact** and the Register as Producer form are webview forms and replace
  the PyCharm dialogs. The kind is a list with `figure` and `value`; PyCharm has a free-text cell.
- The Declare as Artifact quick fix replaces the Alt+Enter intention.
- Writing the manifest keeps comments, key order, quoting, and line endings. The plugin rewrites
  the whole file and drops comments.
- **Propagate from Current Outputs** asks for a producer when it is run without a binding or a
  view item; in PyCharm it needs the caret on a binding.
