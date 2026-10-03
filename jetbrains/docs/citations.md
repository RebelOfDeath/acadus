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

ARS is bundled out of the box. **Citation checking (ARS)** defaults to **Claude Code CLI** for all projects in Settings > Tools > Acadus, and initializing a project registers the ARS plugin's marketplace in `.claude/settings.json`, so citation checks work as long as the `claude` CLI is on your `PATH`, with no extra setup.

> **License note:** academic-research-skills is CC-BY-NC-4.0 (noncommercial). It's bundled here on the basis that Acadus is used as an internal tool only, not distributed commercially.

## Configuration

ARS is configured entirely in **Settings → Tools → Acadus → Citation Checking (ARS)**, not in
`manifest.yaml`:

- **Mode**: `CLAUDE_CLI` (default), `LOCAL_SCRIPTS`, or `OFF`
- **Claude Code executable path**: the `claude` binary used in `CLAUDE_CLI` mode (default `claude`)
- **ARS checkout path**: the ARS repository whose scripts `LOCAL_SCRIPTS` mode runs

## Output

Results appear in a dialog when the check finishes. Unresolved references are listed with the reason (key not found, DOI unreachable, etc.).

AI agents run the same check with the `acadus_check_citations` MCP tool (see
[Driving Acadus from AI Agents](agent-mcp.md)).
