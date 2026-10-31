# Concepts

Acadus keeps a provenance graph of a research project: the scripts that
produce results, the results themselves, and the places in the manuscript
that show them. This page describes that graph, how Acadus decides what is
stale, and where each part shows up in the IDE.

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

The rules are the shared run format that acadus-exp specifies and the plugin follows, so a
fingerprint means the same in both: [Run format](https://github.com/JetBrains-Research/acadus-exp/blob/main/docs/run-format.md).

A fingerprint is always checked under the rules that wrote it. After an upgrade your existing
fingerprints (version 1) keep checking as before and nothing turns stale; each producer moves to
version 2 the next time it runs. A version 1 hash is never compared with a version 2 hash.

`graph.json` is a cache. Deleting it loses the fingerprints, so every
artifact shows as never produced until it is regenerated.

## Staleness

| Reason | Meaning | What to do |
|---|---|---|
| `INPUT_CHANGED` | An input changed since the last run | Regenerate |
| `OUTPUT_MISSING` | The output file is gone | Regenerate |
| `NEVER_PRODUCED` | The producer has never run | Regenerate |
| `VALUE_MISMATCH` | The manuscript shows a different value than the artifact holds | Propagate |
| `OUTPUT_DRIFTED` | Inputs unchanged, but the output changed, as after a run elsewhere | Propagate from Current Outputs; see [Artifacts](artifacts.md#runs-outside-the-ide) |
| `FINGERPRINT_VERSION` | The fingerprint was written by a newer Acadus, whose rules this one does not know | Regenerate, or update the plugin |

![The Issues tab after a change to the training script](images/issues.png)

**Explain Freshness**, on any producer or artifact in the tool window, shows
the reason and the hashes behind it; see [Troubleshooting](troubleshooting.md).

## The regeneration loop

1. **Regenerate** reruns the producers of stale artifacts in dependency
   order and records each run in `.acadus/runs/`. Who runs them is the
   **runner** setting: acadus-exp (default), locally or on a remote target, or
   the plugin's built-in local runner. See [Running producers](running.md).
2. **Propagate** writes the new values into the generated values file and
   updates the fingerprints.
3. **Rewrite**: for each value that changed, the AI backend proposes a new
   wording of the sentence around it, for you to approve or reject. See
   [AI rewrites](ai-rewrites.md).
4. **Compile**, on request or automatically, depending on **PDF sync**.

## Where things show up

The **Acadus** tool window, on the right of the IDE:

![The Overview tab next to the manuscript](images/overview.png)

| Tab | Shows |
|---|---|
| Overview | Where the project stands, the **Get Started** checklist for a new project, and every area of Acadus with the action that starts it and a link to its documentation |
| Provenance | Producers with their inputs, artifacts, and the files that use each artifact, with staleness inline; double-click opens it, right-click for **Explain Freshness** |
| Issues | Everything that needs attention: stale artifacts and why, artifacts nothing in the manuscript uses, undeclared ids, and manifest problems |
| Runs | Producer run history with each run's state, runner, target, and scheduler detail; double-click opens its output; cancel and refresh a run from the context menu |
| Zotero | Search, browse, and tracked references; see [References](references.md) |

The header has **Regenerate All Stale Artifacts** and a help button that opens
the documentation page for the open tab; F1 does the same. The gear menu has
**Check Citations**, **Reindex**, the settings, the documentation, and **About
Acadus**. Every action is also under **Tools > Acadus**, and
**Help > Acadus Documentation** opens these pages. With TeXiFy installed, `.tex` files also get gutter markers, hover
documentation and inlay hints for each bound value, and a staleness
inspection.

## The code

The plugin has four layers: IDE integration (tool window, gutter markers,
inspections, actions), an engine of plain services (graph, manifest,
bindings, staleness, propagation), adapters to the outside (the interpreter,
git, Overleaf, Zotero, the AI backends, ARS, acadus-kb), and the agent tools
on the IDE's MCP server. `CLAUDE.md` in the repository describes them.
