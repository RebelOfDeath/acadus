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
               manuscript binding (LaTeX)
                         ↓
               stale detection → regenerate → rewrite proposal
```

## Scope

Acadus supports:
- **Producers**: Python scripts that write output files
- **Artifacts**: figures (PDF, PNG, JPG, SVG, EPS, PGF, TikZ) and scalar values (numbers, strings from CSV or JSON)
- **Manuscripts**: LaTeX (`.tex`)
- **AI agents**: an agent connected to the IDE's MCP server can run the same loop through the
  `acadus_*` tools (see [Driving Acadus from AI Agents](agent-mcp.md))

## Key concepts

| Term | Meaning |
|------|---------|
| Producer | A script declared in `.acadus/manifest.yaml` |
| Artifact | An output file or value extracted from one |
| Binding | A reference inside the manuscript that tracks an artifact |
| Fingerprint | A hash record that says "this script produced this output at this commit" |
| Staleness | The state when inputs changed but the artifact has not been regenerated |

## Where things show up

The **Acadus** tool window (right sidebar) has these tabs:

| Tab | Shows |
|-----|-------|
| Provenance Graph | Producers with their inputs, artifacts and bindings; right-click for **Explain Freshness** |
| Stale Artifacts | Every stale artifact and why; double-click to open its binding, right-click to propagate from current outputs |
| Unbound | Declared artifacts nothing in the manuscript binds, and bindings whose id isn't declared |
| Runs | Producer run history; double-click a run to open its log |
| Overleaf | Sync status with Connect, Pull and Push |
| Zotero | Search, browse and tracked references (see [Zotero Integration](zotero-integration.md)) |
| Skill Registry | Curated agent skills to install into `.claude/skills/` |

A **Get Started** checklist walks a new project through its first loop until dismissed. With
TeXiFy installed, `.tex` files also get gutter markers, hover documentation and inlay hints
showing each bound value, and a staleness inspection.
