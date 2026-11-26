# Concepts

Acadus keeps a provenance graph of a research project: the scripts that
produce results, the results themselves, and the places in the manuscript
that show them. This page describes that graph, how Acadus decides what is
stale, and where each part shows up in VS Code.

## The graph

```
producer (scripts/train.py) ──writes──▶ artifact (fig_loss, acc)
        ▲                                     │
   inputs (data/, config)                bound by
                                              ▼
                              binding (\acadusvalue{acc} in paper/main.tex)
```

| Term | Meaning |
|---|---|
| Producer | A Python script declared in `.acadus/manifest.yaml`, with its inputs |
| Artifact | One output of a producer: a figure, or a value extracted from a JSON or CSV file |
| Binding | A place in the manuscript that shows an artifact |
| Fingerprint | What a producer's last run consumed and produced, and at which commit |
| Staleness | An artifact whose fingerprint no longer matches its inputs, its output, or its binding |

### Producers

A producer is a Python script (or, with acadus-exp, a command) declared in the [manifest](manifest.md). When
it runs it writes one or more output files. Its inputs are the files it
declares, plus the script itself and any arguments that name existing files.

### Artifacts

| Kind | What it is |
|---|---|
| `figure` | An image or vector file (PDF, PNG, JPG, SVG, EPS, PGF, TikZ) included in the manuscript |
| `value` | A number or string extracted from a JSON or CSV file through a selector |

### Bindings

A value binding is a `\acadusvalue{id}` macro; a figure binding is a
`% acadus:figure id=` comment before an `\includegraphics`, or its `acadus=`
option. Propagation writes values into a generated file and figures onto
disk, so the author's `.tex` files are never rewritten. See
[Manuscript](manuscript.md).

### Fingerprints

Acadus stores one fingerprint per producer in `.acadus/graph.json`:

| Field | What it holds |
|---|---|
| `inputsHash` | SHA-256 over the declared inputs, the script, its `args` and `env`, and the environment identity: the interpreter's version and, when the project has a lockfile, its hash. No machine path is hashed, so the same inputs on another machine give the same hash |
| `outputsHash` | One hash per artifact: of the output file, or for a value with a selector, of its formatted value |
| `producedAtCommit` | The git commit at the time of the run |
| `producedAtIso` | When it ran |
| `producedDirty` | Whether the working tree had uncommitted changes |
| `fingerprintVersion` | Which rules computed `inputsHash`: `2` now. A fingerprint written by an earlier version has no such field, and reads as `1` |

The rules are the shared run format that acadus-exp specifies and Acadus follows, so a
fingerprint means the same in both: [Run format](https://github.com/JetBrains-Research/acadus-exp/blob/main/docs/run-format.md).
`graph.json` is shared with the PyCharm plugin, and a graph written by one IDE loads in the other.

A fingerprint is always checked under the rules that wrote it. After an upgrade your existing
fingerprints (version 1) keep checking as before and nothing turns stale; each producer moves to
version 2 the next time it runs. A version 1 hash is never compared with a version 2 hash.

A version 1 fingerprint recorded in PyCharm holds that IDE's interpreter path, which VS Code cannot
reproduce. Such an artifact can show `INPUT_CHANGED` when the inputs did not change. **Explain
Freshness** says that the fingerprint was recorded by another environment and offers to regenerate,
which records a version 2 fingerprint.

`graph.json` is a cache. Deleting it loses the fingerprints, so every
artifact shows as never produced until it is regenerated.

## Staleness

| Reason | Meaning | What to do |
|---|---|---|
| `INPUT_CHANGED` | An input changed since the last run | Regenerate |
| `OUTPUT_MISSING` | The output file is gone | Regenerate |
| `NEVER_PRODUCED` | The producer has never run | Regenerate |
| `VALUE_MISMATCH` | The manuscript shows a different value than the artifact holds | Propagate |
| `OUTPUT_DRIFTED` | Inputs unchanged, but the output changed, as after a run elsewhere | Propagate from Current Outputs; see [Artifacts](artifacts.md#runs-outside-the-editor) |
| `FINGERPRINT_VERSION` | The fingerprint was written by a newer Acadus, whose rules this one does not know | Regenerate, or update Acadus |

**Acadus: Explain Freshness…** opens a form for a producer. It lists each artifact as fresh or with its
reason, says whether the inputs hash matches, and shows a table of the inputs with the start of each
current hash. **Refresh** builds the report again. Run it from the Command Palette (it asks for a
producer), or from the context menu of a producer or artifact in the Provenance view or a row in the
Issues view.
<!-- verify: E4 -->
See [Troubleshooting](troubleshooting.md).

## The regeneration loop

1. **Regenerate** reruns the producers of stale artifacts in dependency
   order and records each run in `.acadus/runs/`. Who runs them is the
   runner (`acadus.runner.kind`): acadus-exp (default), locally or on a remote target, or
   the extension's built-in local runner. See [Running producers](running.md).
2. **Propagate** writes the new values into the generated values file and
   updates the fingerprints.
3. **Rewrite**: for each value that changed, the AI backend proposes a new
   wording of the sentence around it, for you to approve or reject in a diff. See
   [AI rewrites](ai-rewrites.md).
4. **Compile**, on request or automatically, depending on `acadus.latex.pdfSync`.

## Where things show up

The **Acadus** view container, in the Activity Bar, holds six views:
<!-- verify: E4 -->

| View | Shows |
|---|---|
| Overview | Where the project stands, the **Get Started** checklist for a new project, and every area of Acadus with the action that starts it and a link to its documentation |
| Provenance | Producers with their inputs, artifacts, and the files that use each artifact, with staleness inline; click opens it, right-click for **Explain Freshness** |
| Issues | Everything that needs attention: stale artifacts and why, artifacts nothing in the manuscript uses, undeclared ids, and manifest problems; the view shows a count badge |
| Runs | Producer run history with each run's state, runner, target, and scheduler detail; open a run's logs, cancel and refresh a run from the context menu |
| Experiments | Experiments and their runs and comparison; see [Experiments](experiments.md) |
| Zotero | Search, browse, and tracked references; see [References](references.md) |

The Overview's title bar has **Regenerate All Stale Artifacts** and a help button that opens
the documentation page for the view; every view has a help button.
The `...` menu of the Overview holds the **Acadus** submenu with the project, results, manuscript,
literature, ideas, Overleaf, and agent commands, including **Check Citations (ARS)**; the Provenance
view's `...` menu has **Reindex Provenance Graph**. With no Acadus project in the folder, the
Provenance view shows a welcome with **Initialize Research Project** instead.

Outside the views, every command is in the Command Palette under `Acadus:`, and **Acadus: Open Acadus
Documentation** opens these pages in the browser. The status bar item shows `Acadus` when
everything is fresh, `Acadus: N stale` with a warning color when something is stale, and `Acadus: N runs`
while producers run; its tooltip lists each folder, and a click opens the Overview.
In `.tex` files, each binding that the manifest declares gets a gutter marker and hover documentation, and a
value macro whose value can be read gets an inlay hint with that value. A stale binding gets a warning in the
Problems panel and a CodeLens with its actions; the setting `acadus.editor.codeLens` set to `all` gives every
binding a CodeLens.
Manifest and graph problems also appear in the Problems panel, on the line of the manifest entry
they name.

## The code

The extension has three layers. `packages/core` holds the engine of plain services (graph, manifest,
bindings, staleness, propagation), the adapters to the outside (the interpreter, git, Overleaf,
Zotero, the AI backends, ARS, acadus-kb), and the logic of the agent tools; it never imports
`vscode`. `packages/extension` is the VS Code integration (views, commands, editor features,
forms), and `packages/webview-ui` holds the webview forms and views. The agent tools are served by
an MCP server inside the extension host.
<!-- verify: E7 -->
`README.md` and `CONTRIBUTING.md` in the repository describe the layout.

## Differences from PyCharm

- The tool window on the right becomes the Acadus view container in the Activity Bar. Idea
  trajectories and the knowledge base open as editor tabs.
  <!-- verify: E6 -->
- Fingerprints written at version 1 in PyCharm cannot be reproduced in VS Code and show as changed
  until the producer runs again.
- TeXiFy IDEA is not needed for the editor features.
- Manifest and graph problems also go to the Problems panel; the plugin shows them in a
  notification and the Issues tab only.
- The runner is a VS Code setting per folder (`acadus.runner.kind`) with a user-level default
  (`acadus.runner.default`); the PyCharm runner choice is not read, and the import command carries it over.
- The agent tools run on Acadus's own MCP server, since VS Code has no IDE-bundled one.
  <!-- verify: E7 -->
