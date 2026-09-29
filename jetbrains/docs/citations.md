---
title: Citations via ARS
---

# Citations via ARS

Acadus integrates with [academic-research-skills](https://github.com/Imbad0202/academic-research-skills) (ARS), a Claude Code plugin, to check that citations in your manuscript are reachable.

## Run a citation check

Click **Check Citations (ARS)** in the Acadus tool window toolbar, or right-click the manuscript
root folder and choose **Acadus → Check Citations (ARS)**. ARS checks each citation key against
the first `.bib` file the root document declares with `\bibliography{}` or `\addbibresource{}`
(falling back to the Zotero bibliography file) and reports unresolved references. If no
bibliography can be found, or ARS fails or can't be reached, the check says so instead of
reporting a result.

## Setup

ARS is bundled out of the box: initializing a project registers the plugin's marketplace in `.claude/settings.json` and defaults `Citation checking (ARS)` to **Claude Code CLI** in Settings > Tools > Acadus, so citation checks work as long as the `claude` CLI is on your `PATH` — no extra setup needed.

> **License note:** academic-research-skills is CC-BY-NC-4.0 (noncommercial). It's bundled here on the basis that Acadus is used as an internal tool only, not distributed commercially.

## Configuration

ARS is configured entirely in **Settings → Tools → Acadus → Citation Checking (ARS)** — not in
`manifest.yaml`:

- **Mode**: `CLAUDE_CLI` (default), `LOCAL_SCRIPTS`, or `OFF`
- **ARS executable path** / **ARS checkout path** — only needed for `LOCAL_SCRIPTS` mode

## Output

Results appear in a dialog when the check finishes. Unresolved references are listed with the reason (key not found, DOI unreachable, etc.).
