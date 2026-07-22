---
title: Citations via ARS
---

# Citations via ARS

Acadus integrates with [academic-research-skills](https://github.com/Imbad0202/academic-research-skills) (ARS), a Claude Code plugin, to check that citations in your manuscript are reachable.

## Run a citation check

Use **Acadus → Check Citations (ARS)** from the toolbar or Tools menu. ARS checks each citation key against your bibliography and reports unresolved references.

## Setup

ARS is bundled out of the box: initializing a project registers the plugin's marketplace in `.claude/settings.json` and defaults `Citation checking (ARS)` to **Claude Code CLI** in Settings > Tools > Acadus, so citation checks work as long as the `claude` CLI is on your `PATH` — no extra setup needed.

> **License note:** academic-research-skills is CC-BY-NC-4.0 (noncommercial). It's bundled here on the basis that Acadus is used as an internal tool only, not distributed commercially.

## Configuration

ARS is configured in `.acadus/manifest.yaml` under the `ars` section (see the [Manifest Reference](manifest-reference.md) for details).

## Output

Results appear in a dedicated **Citations** tab in the Acadus tool window. Unresolved references are listed with the reason (key not found, DOI unreachable, etc.).
