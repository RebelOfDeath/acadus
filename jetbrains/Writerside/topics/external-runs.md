---
title: Working with External Runs
---

# Working with External Runs

## Scenario

You ran a long training job on a cluster and copied the output files into the project directory. The inputs have not changed, but the outputs did (new run). Acadus detects this as `OUTPUT_DRIFTED`.

## Propagate from Current Outputs

Use **Acadus → Propagate from Current Outputs** (or the action in the tool window) to:

1. Read the current output files without re-running the script
2. Update the manuscript bindings with the new values
3. Record a fingerprint for the current outputs

This is safe to use when you trust the on-disk outputs are correct.

## OUTPUT_DRIFTED vs INPUT_CHANGED

| Reason | When | Action |
|--------|------|--------|
| `INPUT_CHANGED` | An input file was modified | Run the script with `Regenerate` |
| `OUTPUT_DRIFTED` | Inputs unchanged, outputs changed | Use `Propagate from Current Outputs` if the external run is valid |
