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

A producer is a Python script declared in the [manifest](manifest.md). When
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
| `inputsHash` | SHA-256 over the declared inputs, the script, its `args` and `env`, and the interpreter's path and version |
| `outputsHash` | One hash per artifact: of the output file, or for a value with a selector, of its formatted value |
| `producedAtCommit` | The git commit at the time of the run |
| `producedAtIso` | When it ran |
| `producedDirty` | Whether the working tree had uncommitted changes |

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

**Explain Freshness**, on any producer or artifact in the tool window, shows
the reason and the hashes behind it; see [Troubleshooting](troubleshooting.md).

## The regeneration loop

1. **Regenerate** reruns the producers of stale artifacts in dependency
   order and records each run in `.acadus/runs/`.
2. **Propagate** writes the new values into the generated values file and
   updates the fingerprints.
3. **Rewrite**: for each value that changed, the AI backend proposes a new
   wording of the sentence around it, for you to approve or reject. See
   [AI rewrites](ai-rewrites.md).
4. **Compile**, on request or automatically, depending on **PDF sync**.

## Where things show up

The **Acadus** tool window, on the right of the IDE:

| Tab | Shows |
|---|---|
| Provenance Graph | Producers with their inputs, artifacts, and bindings; right-click for **Explain Freshness** |
| Stale Artifacts | Every stale artifact and why; double-click opens its binding, right-click propagates from current outputs |
| Unbound | Declared artifacts nothing binds, and bindings whose id is not declared |
| Runs | Producer run history; double-click opens a run's log |
| Overleaf | Sync status with Connect, Pull, and Push |
| Zotero | Search, browse, and tracked references; see [References](references.md) |
| Skill Registry | Curated agent skills to install into `.claude/skills/` |

A **Get Started** checklist above the tabs walks a new project through its
first loop. With TeXiFy installed, `.tex` files also get gutter markers, hover
documentation and inlay hints for each bound value, and a staleness
inspection.

## The code

The plugin has four layers: IDE integration (tool window, gutter markers,
inspections, actions), an engine of plain services (graph, manifest,
bindings, staleness, propagation), adapters to the outside (the interpreter,
git, Overleaf, Zotero, the AI backends, ARS, acadus-kb), and the agent tools
on the IDE's MCP server. `CLAUDE.md` in the repository describes them.
