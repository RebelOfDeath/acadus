---
title: Concepts
order: 110
description: The provenance model behind Acadus in exact terms, covering producers, artifacts, values, figures, bindings, fingerprints, staleness and provenance records.
section: Manuscript
---

Acadus keeps a provenance graph of a research project. The graph links the scripts that produce results, the results themselves, and the places in the manuscript that show them. Both IDE integrations (the JetBrains plugin and the VS Code extension), the headless tools and the agent tools read and write the same graph and the same files, so every term below means the same thing everywhere.

## The graph

```
producer (scripts/train.py) ──writes──▶ artifact (fig_loss, acc)
        ▲                                     │
   inputs (data/, config)                bound by
                                              ▼
                              binding (\acadusvalue{acc} in paper/main.tex)
```

| Term | Exact meaning |
|---|---|
| Producer | An entry of `producers` in `.acadus/manifest.yaml`. It has a unique `id`, something to run (a Python `script`, or a `run` block in manifest version 2), optional `inputs`, `args`, `env`, `cwd`, and one or more artifacts |
| Artifact | One declared output of a producer. It has an `id` that is unique across the whole manifest, a `kind` (`figure` or `value`), a project-relative `path`, and for values a `selector` and an optional `format` |
| Value | An artifact of kind `value`. A number or string read out of a JSON or CSV file through its `selector` and rendered through its `format` |
| Figure | An artifact of kind `figure`. A file that the manuscript includes as it is |
| Binding | A place in a `.tex` file that uses an artifact: `\acadusvalue{id}`, a `% acadus:figure id=` comment, or an `acadus=` option of `\includegraphics` |
| Fingerprint | What one producer's last run consumed and produced, stored per producer in `.acadus/graph.json` |
| Staleness | An artifact whose fingerprint no longer matches the inputs, the output file, or the value the manuscript shows. Each case has a reason name |
| Provenance record | A run record in `.acadus/runs/` plus the commit, dirty flag and time kept in the fingerprint |
| Generated values file | The file Acadus writes the rendered values into, `acadus-values.tex` by default. The manuscript reads values from it through `acadus.sty` |

The author's `.tex` files are never rewritten by propagation. Values reach the document through the generated values file and figures through files on disk. The only edit to author text is an approved prose rewrite (see [rewrites.md](rewrites.md)).

### Producers

A producer runs and writes output files. Three forms exist.

- A Python script, declared with `script:` (or `run: {kind: python, script: ...}` in version 2). Both runners can run it.
- A script in R, Julia, MATLAB, Octave or Stata, declared with `run: {kind: r, script: ...}` (`julia`, `matlab`, `octave`, `stata` likewise, version 2). The script is a fingerprint input as for Python. Only the acadus-exp runner runs it.
- A command, declared with `run: {kind: command, argv: [...]}` or `run: {kind: command, shell: "..."}` (version 2). Only the acadus-exp runner runs it. It has no script, so only its `inputs` are tracked.

A producer can come from the manifest or from a run record. A script that declares its artifacts with the Python helper `acadus_exp.artifact` (see [artifacts-and-bindings.md](artifacts-and-bindings.md#the-python-helper)) writes a run record that names the producer, its inputs and its artifacts. Acadus merges the most recent finished record of each such producer into the graph. For a producer that the manifest also declares, the manifest stays authoritative and the record only adds inputs and artifacts the manifest does not list. The full reference is in [manifest.md](manifest.md).

An input is tracked when it is listed in `inputs`, when it is the script, or when it is an entry of `args` that names an existing file. A glob in `inputs` tracks every matching file. Producers depend on each other when an input of one equals, character for character, the `path` of an artifact of the other. That relation orders regeneration (see [regeneration-and-propagation.md](regeneration-and-propagation.md#the-dependency-graph)).

### Artifacts

| Kind | Path points to | Hash recorded in the fingerprint |
|---|---|---|
| `figure` | An image file that the manuscript includes | SHA-256 of the file bytes |
| `value` with a `selector` | A JSON or CSV file | SHA-256 of the UTF-8 bytes of the formatted value |
| `value` without a `selector` | Any file | SHA-256 of the file bytes. The value renders nothing in the manuscript |

An artifact is declared once. The same `id` in two places is a manifest problem (`Duplicate artifact id: '<id>'`).

### Bindings

A binding ties an artifact id to a location. The patterns are exact and the same in both IDEs and the headless tools.

| Form | Pattern | Kind |
|---|---|---|
| `\acadusvalue{id}` | `\\acadusvalue\s*\{([A-Za-z0-9_]+)\}` | value |
| `% acadus:figure id=<id>` followed only by white space and then an `\includegraphics` | `%\s*acadus:figure\s+id=([A-Za-z0-9_]+)` | figure |
| `\includegraphics[..., acadus=<id>, ...]{...}` | `acadus\s*=\s*([A-Za-z0-9_]+)` inside the options | figure |

Text inside `verbatim`, `lstlisting` and `minted` environments is ignored. LaTeX comments are not stripped, so a macro inside a `%` comment still counts. Ids use letters, digits and underscores only, because that is all the patterns match. Details and examples are in [artifacts-and-bindings.md](artifacts-and-bindings.md).

A binding whose id is not declared is an unknown id. A declared artifact with no binding is unbound. Neither stops anything from working, and both are listed as issues.

### Fingerprints

Acadus stores one fingerprint per producer in `.acadus/graph.json`.

| Field | What it holds |
|---|---|
| `producerId` | The producer the fingerprint belongs to |
| `inputsHash` | SHA-256 over the declared inputs, the script, `args`, `env`, the parameters and seed when present (version 2 runs through acadus-exp), and the environment identity. The environment identity is the kind and identity string of the interpreter environment, for example `python=3.12.4` plus `lock=<hash>` when the project has a lockfile. No machine path is hashed, so the same inputs on another machine give the same hash |
| `outputsHash` | One hash per artifact, as in the table above. An artifact whose file is missing or whose selector finds nothing has no entry |
| `producedAtCommit` | The git commit at the time of the run, or `null` |
| `producedAtIso` | When the run was recorded, ISO 8601 UTC, or `null` |
| `producedDirty` | `true` when the working tree had uncommitted changes. Left out when false |
| `fingerprintVersion` | The rules that computed `inputsHash`. The current version is `2`. A fingerprint without the field is version `1` and the field is left out of the file when it is `1` |

The byte-exact rules are specified once, in [../exp/run-format.md](../exp/run-format.md) (fingerprint rules). acadus-exp, the IDEs and the headless tools all follow that specification, so a fingerprint means the same in each.

Rules for versions.

- A fingerprint is always checked under the rules that wrote it. A version 1 fingerprint stays version 1 until its producer next runs, then it becomes version 2. A version 1 hash is never compared with a version 2 hash, so an upgrade marks nothing stale.
- A fingerprint with a version this build does not know cannot be checked. Its artifacts report `FINGERPRINT_VERSION`.
- Version 1 hashed the interpreter path of the machine that ran the producer. A version 1 fingerprint recorded in one IDE can therefore look changed in another environment. Explain Freshness says so and offers to regenerate, which records a version 2 fingerprint.

### The graph file

`.acadus/graph.json` has three top-level keys, `producers`, `bindings` and `fingerprints`, written with a four-space indent and camelCase keys. Both IDEs write it in the same bytes, and a graph written by one loads in the other.

| Behavior | Detail |
|---|---|
| What is read back | Only `fingerprints`. Producers and bindings are rebuilt from the manifest, the run records and the `.tex` files on every rebuild |
| Loss | Deleting the file loses the fingerprints. Every artifact then shows `NEVER_PRODUCED` until its producer runs again |
| Damage | If the file is not valid JSON, has no `fingerprints` object, or holds unreadable entries, a copy is saved as `.acadus/graph.json.corrupt` before the next save, the readable entries are kept, and a problem is reported: `.acadus/graph.json could not be fully read because <reason>. A copy was saved as .acadus/graph.json.corrupt. Artifacts whose fingerprints were lost show as never produced until they are regenerated.` |
| Write | Atomic (temporary file, then rename) |
| Version control | Project setup adds `.acadus/graph.json` to `.gitignore`, so a fresh clone starts with every artifact as `NEVER_PRODUCED` until each producer runs |

## Staleness

For one artifact, Acadus checks in this order and reports the first reason that applies.

| Order | Reason | Check | Fix |
|---|---|---|---|
| 1 | `NEVER_PRODUCED` | The graph has no producer for the artifact, or the producer has no fingerprint | Regenerate |
| 2 | `OUTPUT_MISSING` | The artifact's `path` does not exist | Regenerate |
| 3 | `FINGERPRINT_VERSION` | The fingerprint version is unknown to this build | Regenerate, or update Acadus |
| 4 | `INPUT_CHANGED` | The current inputs hash differs from the recorded one | Regenerate |
| 5 | `OUTPUT_DRIFTED` | Inputs match, but the artifact's current output hash differs from the recorded one. An artifact with no recorded hash is not checked | Propagate from current outputs (see [regeneration-and-propagation.md](regeneration-and-propagation.md#propagate-from-current-outputs)) |
| 6 | `VALUE_MISMATCH` | A value artifact with a selector has a binding whose rendered text (read from the generated values file) differs from the current formatted value, compared after trimming | Propagate or regenerate |
| none | fresh | None of the above | Nothing to do |

`VALUE_MISMATCH` and `OUTPUT_DRIFTED` only appear after the earlier checks pass. A value that was never propagated has no rendered text, so it cannot report `VALUE_MISMATCH`.

The short labels the views show are `Input changed`, `Output file missing`, `Never produced`, `Value mismatch`, `Output changed outside Acadus` and `Fingerprint from a newer Acadus`. Agent tools use the lower-case reason names (`input_changed`, and so on) and `fresh`.

Staleness is recomputed when a file that matters changes. The rules, and everything else that happens after a change, are in [regeneration-and-propagation.md](regeneration-and-propagation.md).

## The regeneration loop

1. Regenerate reruns the producers of stale artifacts, upstream producers first, and writes a run record in `.acadus/runs/` for each. The runner setting chooses who runs them (see [running-producers.md](running-producers.md)).
2. Propagate writes every value into the generated values file and records a new fingerprint.
3. Check the text. The [text rules](text-rules.md) are tested on the new values. For a claim that no longer holds, the AI backend can propose new wording, for the author to approve or reject (see [rewrites.md](rewrites.md)).
4. Compile, on request or automatically, according to the PDF sync setting (see [latex-and-templates.md](latex-and-templates.md)).

## Files involved

| Path | Role |
|---|---|
| `.acadus/manifest.yaml` | Declares producers and artifacts (see [manifest.md](manifest.md)) |
| `.acadus/graph.json` | The fingerprint cache |
| `.acadus/runs/` | Run records (`<run id>.json`) and logs (`.out`, `.err`) |
| `.acadus/acadus.conf` | Project configuration, for example the AI rewrite provider (see [rewrites.md](rewrites.md#configuration-layers)) |
| `.acadus/latex-state.json` | The hash of the root document's included files plus the values file at the last compile. PDF sync compares against it |
| `acadus-values.tex` | The generated values file (path set by `acadus.latex.generatedValuesPath`) |
| `acadus.sty` | The companion LaTeX package |

All `.acadus/` contents are described in [../project/acadus-folder.md](../project/acadus-folder.md). The on-disk formats are shared by both IDEs, acadus-exp and acadus-kb and are listed in [../project/compatibility.md](../project/compatibility.md).

## Where the model shows up

| Surface | PyCharm | VS Code |
|---|---|---|
| Overview, Provenance, Issues, Runs, Zotero | Tabs of the Acadus tool window | Views of the Acadus container in the Activity Bar. An Experiments view is also there |
| Editor features in `.tex` files | Hover documentation, gutter markers, inlay hints and a stale inspection. The markers, hints and inspections need TeXiFy IDEA | Hover, gutter markers, inlay hints, Problems entries, CodeLens and quick fixes, with no other extension |

The editor features are listed in [regeneration-and-propagation.md](regeneration-and-propagation.md#editor-features). The tabs and views are described in [../ide/pycharm-and-vscode.md](../ide/pycharm-and-vscode.md). The agent tools that read the model are `acadus_status`, `acadus_list_producers`, `acadus_list_artifacts`, `acadus_list_bindings`, `acadus_explain_freshness` and `acadus_verify_values`. Their parameters are in [../ide/mcp-tools.md](../ide/mcp-tools.md).
