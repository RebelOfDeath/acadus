---
title: Quickstart
---

# Quickstart

This walkthrough takes you from a bare Python + LaTeX project to an approved rewrite in about ten minutes.

## 1. Initialize the project

Open **Tools → Initialize Research Project…**.

This creates, where missing:

- `.acadus/manifest.yaml` and `.acadus/acadus.conf`
- `data/`, `scripts/`, `results/` and `figures/` folders
- the manuscript folder with `acadus.sty`, either a plain `main.tex` or a real venue template
  (ACM, IEEE, NeurIPS, ICML, ICLR, AAAI; see [Paper Templates](paper-templates.md))
- a `CLAUDE.md` section and `.claude/skills/acadus/SKILL.md`, which teach AI coding agents the
  binding conventions and the `acadus_*` MCP tools, plus `.claude/settings.json` registering the
  ARS citation-check plugin
- `.gitignore` entries and, optionally, the Acadus helper line in `requirements.txt`, an example
  producer and `git init`

The dialog previews which files it will create and which it will skip.

## 2. Register a producer

Right-click your Python script and choose **Acadus > Register as Producer**. The dialog lists the
output-writing calls it detected (`savefig`, `to_csv`, `json.dump` and similar). Check the ones to
declare and adjust their id, kind and path; a value artifact also needs a selector into its output
file, such as `$.accuracy`, or it renders nothing. If no output call is detected, declare the
artifact with Alt+Enter on the call instead (see [Declaring Artifacts](declaring-artifacts.md)).

## 3. Bind a value in the manuscript

In your `.tex` file, replace a number that comes from the script with `\acadusvalue{<artifact id>}`,
for example `\acadusvalue{accuracy}`, using the artifact id you registered in step 2. See
[Binding the Manuscript](binding-manuscript.md) for figures.

## 4. Regenerate

Click **Regenerate All Stale Artifacts** in the Acadus tool window toolbar. With TeXiFy installed,
you can also press Alt+Enter on a stale binding and choose **Regenerate and Propagate**.

## 5. Approve the rewrite

A dialog appears showing the old and new sentence. Review and approve.

## 6. Compile

By default, Acadus shows a notification that the PDF is out of date after propagation. Click
**Compile now** on it, or **Always compile automatically**, which sets **LaTeX → PDF sync** to
AUTO in **Settings → Tools → Acadus**.

## Next: let an agent do it

Everything above is also available to an AI agent connected to the IDE, through the `acadus_*`
MCP tools. See [Driving Acadus from AI Agents](agent-mcp.md).
