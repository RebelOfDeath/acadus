---
title: Acadus Overview
---

# Acadus Overview

Acadus is a PyCharm plugin that tracks provenance between your Python scripts and your research manuscript.

When your code changes, Acadus detects which figures and numbers in the manuscript depend on those outputs, marks them stale, regenerates the artifacts, propagates updated values, and proposes reviewable prose rewrites — all inside the IDE.

## The propagation loop

```
Python script → artifact (figure / value)
                         ↓
               manuscript binding (Markdown / LaTeX)
                         ↓
               stale detection → regenerate → rewrite proposal
```

## Scope

Acadus supports:
- **Producers**: Python scripts that write output files
- **Artifacts**: figures (PDF/PNG/SVG) and scalar values (numbers, strings from CSV or JSON)
- **Manuscripts**: Markdown (`.md`, `.qmd`) and LaTeX (`.tex`)

## Key concepts

| Term | Meaning |
|------|---------|
| Producer | A script declared in `.acadus/manifest.yaml` |
| Artifact | An output file or value extracted from one |
| Binding | A reference inside the manuscript that tracks an artifact |
| Fingerprint | A hash record that says "this script produced this output at this commit" |
| Staleness | The state when inputs changed but the artifact has not been regenerated |
