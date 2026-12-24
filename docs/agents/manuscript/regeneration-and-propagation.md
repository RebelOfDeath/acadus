---
title: Regeneration and propagation
order: 150
description: What Regenerate and Propagate do, how staleness is detected and ordered, how the dependency graph works, and the editor features that show and fix stale results.
section: Manuscript
---

Regeneration reruns producers whose results are stale. Propagation carries the new results into the manuscript. This page covers both, how Acadus decides what is stale and when it looks, and the editor features (hover, gutter, inspections, quick fixes) that expose it. Terms are in [concepts.md](concepts.md).

## Detecting staleness

Staleness is computed per artifact in a fixed order, which is listed with the fixes in [concepts.md](concepts.md#staleness): `NEVER_PRODUCED`, `OUTPUT_MISSING`, `FINGERPRINT_VERSION`, `INPUT_CHANGED`, `OUTPUT_DRIFTED`, `VALUE_MISMATCH`, then fresh. The first reason that applies is reported.

### What triggers a check

Acadus watches the project files and processes changes after a debounce of 300 ms.

| Change | Effect |
|---|---|
| Any `.tex` file | The graph is rebuilt, since bindings moved |
| `.acadus/manifest.yaml` or `.acadus/acadus.conf` | The graph is rebuilt |
| A `.tex` or `.sty` file | PDF sync is told the inputs changed |
| A file that is an `inputs` entry, a `script`, or matches a glob input of some producer | Staleness is recomputed for those producers only |
| `.acadus/graph.json`, `.acadus/latex-state.json`, `.acadus/text-check.json`, `.acadus/runs/*`, `.acadus/exports/*`, `.acadus/agent-jobs/*` | Ignored |

Nothing is tracked until the project has a manifest. An `args` entry that names a file is part of the inputs hash, so a change to that file makes the producer stale on the next check, but it does not trigger an immediate recompute through the dependents lookup.

### The dependency graph

Producers form a graph. There is an edge from producer A to producer B when one input string of B equals an artifact path of A, character for character, and A is not B. No glob is expanded for this edge, so `data/*.csv` creates none.

- Ordering. `Regenerate All Stale` runs the stale producers and everything downstream of them, upstream first. The order is Kahn's algorithm with ready producers taken in sorted id order, which makes runs repeatable.
- Cycles. A cycle is reported as a problem, `Producers X, Y depend on each other's outputs in a cycle, so Regenerate All Stale runs them in manifest order.` Members of a cycle run in the order the manifest declares them.
- Dependents of a path. A producer depends on a changed file when the path is in its `inputs`, equals its `script`, or matches a glob input. Producers that write the path as an artifact count as affected too.

The graph and fingerprints live in `.acadus/graph.json` (see [concepts.md](concepts.md#the-graph-file)).

## Regenerate

`Regenerate and Propagate` (the editor quick fix, the Provenance view menu and `acadus_regenerate`) runs one producer through the configured runner (see [running-producers.md](running-producers.md)). The steps after a successful run:

1. Compute the new output hashes and the new formatted values.
2. Find the values that changed and had a previous rendered text, and, when the setting `acadus.ai.rewriteOnRegenerate` is on (it is off by default), ask the AI backend for a rewrite proposal for each affected paragraph (see [rewrites.md](rewrites.md)).
3. Write the generated values file, if the manuscript has any bindings.
4. Record the fingerprint: the inputs hash, the output hashes, the commit, the time and the dirty flag.
5. Rebuild the graph and recompute staleness for all artifacts.
6. Tell PDF sync that values were written. In `notify` mode it offers a compile, in `auto` mode it compiles, and in `off` mode it does nothing. A PDF sync error never fails propagation.
7. Test the [text rules](text-rules.md) of the manuscript and name the claims that no longer hold. No model is called, unless the setting `acadus.rules.onBroken` is `suggest`.

If the run fails, nothing is propagated and no fingerprint is recorded. A timeout names the setting to raise: `<id> timed out after N s` with the hint `Raise acadus.execution.timeoutSeconds in the Settings editor if the script needs longer.` A cancel reports `<id> was cancelled`.

The author's `.tex` files are not edited by propagation. Only an approved rewrite edits prose.

### Regenerate All Stale

Runs every producer that has a stale artifact plus every producer downstream of one, in the dependency order above.

- A producer that was not stale at the start and has not become stale because of an upstream run is skipped.
- When a producer fails or does not run, each downstream producer is reported as not run: `Not run because upstream producer '<id>' did not finish.`
- A cancel ends the loop.
- With nothing to do, VS Code shows `Nothing is stale.`
- In VS Code the summary reads like `Regenerated 1 producer, 1 artifact updated, 1 rewrite proposed`, or `AI rewrite checked 1 passage, no wording change needed`. In PyCharm it reads like `Regenerated 1 producer, 8 results updated, 1 of 4 proposed rewrites approved.` or `... no wording change needed in 5 passages.`, and when the AI rewrite was asked and failed (the engine could not run, or its reply was refused) it says `the AI rewrite failed for N passages, which keep their wording` as a warning, next to the notification that gives the reason. With the AI rewrite backend set to none the summary says nothing about rewrites. A failure produces one notification per failed producer. Producers that fail the same way (for example because acadus-exp is missing) get one notification in both IDEs, and in VS Code the summary is left out next to a failure when the producers that ran changed no artifact and proposed no rewrite. The agent tool is `acadus_regenerate_all_stale`.

### Propagate from Current Outputs

Use it when the output is right and the fingerprint is wrong, which is the case for `OUTPUT_DRIFTED` and `VALUE_MISMATCH`, for example after a script ran in a terminal or a notebook. It rehashes the current outputs, writes the values file and records the fingerprint, without running anything and without proposing rewrites.

| | |
|---|---|
| PyCharm | The action **Propagate from Current Outputs**, in the context menus of the Provenance and Issues tabs |
| VS Code | The command `acadus.propagateFromOutputs`, shown in the UI as **Use current outputs**, a hover link and a CodeLens |
| Agents | `acadus_propagate_from_outputs` |

An acadus-exp run that finished while the IDE was closed offers the same action in its notification.

The values file is also written when a compile starts and the file is missing, so scripts that ran outside Acadus do not leave `\acadusvalue` unresolved.

## Explain Freshness

**Explain Freshness** answers why one producer is stale. Its report:

- Title `Acadus: Freshness for '<producer>'`.
- One line per artifact, `<id>: fresh` or the reason label.
- The inputs line, `Inputs hash: MATCH (fingerprint version N)` or `Inputs hash CHANGED (fingerprint version N)`, with the recorded and current hash each cut to 20 characters followed by an ellipsis.
- A table of each tracked input (glob entries excluded) and the script, sorted, each with a 20 character hash prefix or `missing`.

Two notes can follow. For a version 1 fingerprint it explains that the version 1 hash depends on the interpreter path and may differ from the other IDE. For a version 2 fingerprint with a different environment identity it says `The environment changed since this fingerprint was recorded: it was X, and it is Y now. ...`. In both cases, and when the fingerprint version is not supported, the dialog offers to regenerate. An unsupported version reads `This fingerprint was written by a newer version of Acadus (fingerprint version N) and cannot be checked here. Regenerate the artifact, or update the plugin.` The tool for agents is `acadus_explain_freshness`.

## Editor features

PyCharm needs the optional TeXiFy IDEA plugin for most of these (see [latex-and-templates.md](latex-and-templates.md)). VS Code needs no other extension.

![A stale value in VS Code with the hover, gutter marker and CodeLens](../../images/vscode/editor/hover-stale-light.png)

### Gutter marker and highlight

A fresh or stale icon appears in the gutter, once per line, with stale taking precedence. Only artifacts declared in the manifest get one. In VS Code a stale value macro also gets a background tint from the theme colour `acadus.staleValueBackground`, and a dotted outline in high-contrast themes.

### Hover

| Over | Shows |
|---|---|
| A value macro | `**id** = <value>` and `Value from <path>`. A value not yet computed shows `**id**: value not yet computed.` and `Not yet computed, run Regenerate All Stale` |
| A figure binding | `Figure from <path>` |
| An unknown id | `Unknown artifact, check manifest.yaml` |

A provenance block follows: `Produced by: <script or run summary>`, `Inputs: ...`, `Output: <path>`, `Last produced at commit: <short sha or unknown>`, `Produced: <local date and time>`, and the reason label as the last line if the artifact is stale. VS Code adds the links Regenerate and Propagate, Use current outputs, Update to the latest result, Explain Freshness and Go to Producer. PyCharm provides the documentation popup, which also works in plain text files without TeXiFy.

### Inlay hint

VS Code shows `= <value>` after the closing brace of a value macro, with white space collapsed and the text cut at 40 characters (the full value is in the tooltip). It follows `editor.inlayHints.enabled`. In PyCharm the inlay provider needs TeXiFy.

### Problems and inspections

In the editor, stale bindings and unknown ids are warnings. In VS Code they appear in the Problems panel, with the source `Acadus`, from a collection named `acadus`, 250 ms after an edit. PyCharm uses two inspections in the group Acadus, both warnings, available with TeXiFy: **Acadus: stale or mismatched LaTeX managed element** (`LaTeXStaleArtifactInspection`) and **Acadus: value from a superseded experiment result** (`LaTeXSupersededResultInspection`).

| Message in VS Code | Code | When |
|---|---|---|
| `Unknown artifact id: <id>` | `unknown_artifact` | The id is not in the manifest |
| `<id> is out of date: <reason>. Its producer is <P>; regenerate it from ...` (PyCharm ends with `the Acadus tool window or the Tools > Acadus menu.`, VS Code with `the Acadus view or the Regenerate code lens.`) | `input_changed`, `fingerprint_version`, `output_missing`, `never_produced` | The matching reason |
| `Value does not match its source artifact: <id> (producer <P>)` | `value_mismatch` | `VALUE_MISMATCH` |
| `Output changed outside Acadus: <id> (producer <P>)` | `output_drifted` | `OUTPUT_DRIFTED` |
| A superseded-result warning | | A value of an experiment has newer finished runs of the same configuration (see [../ide/experiments.md](../ide/experiments.md)) |

PyCharm uses the same texts without the `<id> (producer <P>)` suffix.

### Quick fixes and intentions

| Fix | Command | Offered when |
|---|---|---|
| **Regenerate and Propagate** | `acadus.editor.regenerate`. PyCharm intention on Alt+Enter | The caret line has a binding whose status is not fresh. The preferred fix |
| **Propagate from Current Outputs** (**Use current outputs** in lenses) | `acadus.propagateFromOutputs` | `OUTPUT_DRIFTED` only |
| **Update to the latest result** | `acadus.updateToLatestResult` | The value is superseded by a newer run of its experiment |
| **Bind as Figure** | `acadus.bindFigure` | An `\includegraphics` line that is not bound by a `% acadus:figure` comment on the line above |

The first three are offered anywhere on the line of the problem. Regenerate and Propagate runs the producer of the binding on the line.

### CodeLens

The VS Code setting `acadus.editor.codeLens` (window scope) takes `attention` (default), `all` or `off`.

- A stale binding gets **Regenerate** (`$(sync) Regenerate`), **Use current outputs** (`OUTPUT_DRIFTED`), **Update to latest result** (superseded), **Explain Freshness** and **Go to Producer**.
- A figure comment always gets **Explain Freshness** and **Go to Producer** in attention mode.
- In attention mode the lenses are grouped per producer and paragraph. In `all` mode they are per line.

### Bind as Figure

Binds an `\includegraphics` to a figure artifact by inserting a comment above it.

- VS Code. The picker is titled `Bind Image to Figure Artifact` and lists `<id> (<path>)`. The command inserts `% acadus:figure id=<id>` above the line with the same indentation, in one undoable edit, then saves.
- PyCharm. The action `Acadus.BindFigure`, titled **Acadus: Bind as Figure**.
- Messages: `No figure artifacts declared. Use the Quick Fix on a Python call to declare one first.` (PyCharm: `... Use Alt+Enter on a Python call to declare one first.`), `Line N is already bound: <comment>`, and `No Acadus project is open. Open a folder with .acadus/manifest.yaml, or run Acadus: Initialize Research Project.`
- Agents use `acadus_bind_figure`.

## Views

![The Issues tab of the PyCharm tool window listing stale artifacts](../../images/jetbrains/issues.png)

The Issues view lists, in this order:

1. Manifest and graph problems (error).
2. Stale artifacts (warning). The label is the id and the description is the reason label.
3. Unknown ids (error), described as `used in <file>, but not declared in the manifest`.
4. Unbound artifacts (information), described as `declared, but nothing in the manuscript uses it`.

In VS Code, two or more stale artifacts of one producer are one row named for the producer, described as `N results stale, <reason>` (the reason only when all share it), with the artifacts below it.

With none of these, VS Code shows `Everything up to date. Nothing is stale, unbound, or broken.` The count is the badge on the view. The VS Code status bar shows `Acadus`, `Acadus: N stale` or `Acadus: N runs`. In PyCharm the row menus offer Explain Freshness, Go to Manuscript and Propagate from Current Outputs. The other tabs and views are described in [../ide/pycharm-and-vscode.md](../ide/pycharm-and-vscode.md).

## Agent tools

| Tool | Purpose |
|---|---|
| `acadus_status` | The state of the project: manifest, graph and staleness summary |
| `acadus_list_artifacts` | Artifacts with status. Parameters `staleOnly` and `producerId` |
| `acadus_list_bindings` | Bindings in the manuscript |
| `acadus_verify_values` | Compares the values the manuscript shows with the current values |
| `acadus_explain_freshness` | The Explain Freshness report |
| `acadus_regenerate`, `acadus_regenerate_all_stale` | Run producers. Rewrite proposals are kept in the session and never applied by themselves |
| `acadus_propagate_from_outputs` | Propagate from current outputs |

Parameters and results are in [../ide/mcp-tools.md](../ide/mcp-tools.md). Use [troubleshooting.md](troubleshooting.md) when a status does not clear.
