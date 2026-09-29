---
title: Troubleshooting
---

# Troubleshooting

## Explain Freshness

Right-click an artifact in the **Stale Artifacts** tab, or a producer or artifact in the
**Provenance Graph** tab, and choose **Explain Freshness** to see why it is stale. The dialog shows
the staleness reason for each of the producer's artifacts (a binding that shows an outdated value
appears as a value mismatch), whether the recorded and current input hashes match, and the current
hash of each input file. Double-clicking a row in the Stale Artifacts tab opens the artifact's
binding in the manuscript.

## Run records

Every producer execution is recorded in `.acadus/runs/`. Each run writes:
- `<producerId>-<timestamp>.json` — metadata (exit code, duration, script, inputs)
- `<producerId>-<timestamp>.out` — stdout
- `<producerId>-<timestamp>.err` — stderr (if any)

Open the **Runs** tab in the Acadus tool window and double-click a failed run to navigate to its log.

## Log locations

| Component | Location |
|-----------|----------|
| Run stdout/stderr | `.acadus/runs/` |
| Plugin log | **Help → Show Log in Finder/Explorer** |
| LaTeX compilation log | `<rootdir>/<rootname>.log` or `out/<rootname>.log` |

## Common issues

**Stale status does not update after regeneration**
: Reindex the graph with the **Reindex Provenance Graph** button in the Acadus tool window toolbar.

**PDF preview is blank**
: Compile the LaTeX document first. Check that `pdflatex`/`latexmk` is on PATH.

**SyncTeX sync does nothing**
: Verify `synctex` is on PATH (`synctex help`). Recompile with Acadus (it passes `-synctex=1`).

**AI rewrite always falls back to substitution**
: Check that your API key is set and the base URL is correct. The notification balloon shows the specific reason.
