---
title: Concepts
---

# Concepts

## The provenance model

Acadus maintains a provenance graph: a set of *producers*, their *artifacts*, and the *bindings* that connect artifacts to manuscript locations.

### Producers

A producer is a Python script declared in `.acadus/manifest.yaml`. When it runs, it writes one or more output files (artifacts). Acadus records a *fingerprint*: a hash of the inputs, a hash of the outputs, and the git commit at which they were produced.

### Artifacts

An artifact is a specific output of a producer. Two kinds:

| Kind | Description |
|------|-------------|
| `figure` | An image or vector file (PDF, PNG, JPG, SVG, EPS, PGF, TikZ) inserted into the manuscript |
| `value` | A scalar (number, string) extracted from a JSON or CSV file through a selector |

### Bindings

A binding is a link between an artifact and a location in the manuscript. Acadus uses `\acadusvalue{}` macros for values and `% acadus:figure id=` comments for figures to mark binding points.

### Fingerprints

Acadus stores a JSON fingerprint per producer in `.acadus/graph.json`. The fingerprint records:
- `inputsHash`: SHA-256 of all declared input files, the script, its `args` and `env`, and the
  path and version of the interpreter the producer runs under
- `outputsHash`: per-artifact hash of the output file (for a value with a selector, of its
  formatted extracted value)
- `producedAtCommit`: the git commit at time of production
- `producedAtIso`: when it was produced
- `producedDirty`: whether the working tree was dirty

## Staleness reasons

| Reason | Meaning | Action |
|--------|---------|--------|
| `INPUT_CHANGED` | An input file changed since last run | Regenerate |
| `OUTPUT_MISSING` | The output file was deleted | Regenerate |
| `NEVER_PRODUCED` | The producer has never run | Regenerate |
| `VALUE_MISMATCH` | The manuscript binding shows a different value than the artifact | Propagate |
| `OUTPUT_DRIFTED` | Inputs unchanged but output hash changed (external run) | Propagate from Current Outputs |
