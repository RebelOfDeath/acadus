---
title: Paper Templates
---

# Paper Templates

Instead of always scaffolding a bare `\documentclass{article}` skeleton, Acadus can start a new
manuscript from a real, unmodified venue template — and later migrate an existing manuscript to a
different venue if you need to resubmit after a rejection.

## Bundled templates

| Template | Class / style | Notes |
|---|---|---|
| **Plain** | `article` | The original minimal skeleton, no venue conventions |
| **ACM** | `acmart` (`sigconf`) | ACM conference proceedings format |
| **IEEE** | `IEEEtran` (`conference`) | IEEE conference format |
| **NeurIPS** | `neurips_2026` | Includes the mandatory paper checklist |
| **ICML** | `icml2026` | Bundled `algorithm`/`algorithmic` support |
| **ICLR** | `iclr2026_conference` | NeurIPS-lineage format |
| **AAAI** | `aaai2026` | Notably strict — see its style-adherence skill for the forbidden-package/command list |

Each template's class, style, and bibliography files come from the venue's official author kit,
unmodified, and are test-compiled end to end (including both anonymous/review and camera-ready
modes) before being bundled. See `src/main/resources/templates/<id>/guidelines.md` in the plugin
source for the research notes behind each one, including anywhere an official venue's own
instructions turned out to be misleading and had to be corrected against what the class file
actually does.

## Picking a template

Choose a template in the **New Project** wizard, or in **Tools → Initialize Research Project…**
for an existing repository. Picking a non-plain template additionally scaffolds:

- A style-adherence skill at `.claude/skills/style-<id>/SKILL.md` — a checklist covering that
  venue's real formatting rules (caption placement, forbidden packages/commands, anonymization
  mechanics, page limits) for AI coding agents to consult before editing the manuscript.
- A short section in `CLAUDE.md` pointing at that skill.

The chosen template is remembered per project. It is not shown in Settings: change it with
**Change Paper Template…** below (see also [Settings Reference](settings-reference.md)).

## Changing template later (resubmitting to a different venue)

**Tools → Change Paper Template…** migrates an existing manuscript to a different bundled
template — typically after a rejection, to resubmit elsewhere.

1. **Uncommitted-changes check.** If the project has a dirty git working tree, you're asked to
   commit first or explicitly proceed anyway. Claude Code is about to rewrite manuscript content;
   a clean tree keeps the change trivially reviewable and revertible.
2. **Preparation (background).** Acadus builds a throwaway shadow copy of the manuscript, swaps
   the old venue's class/style/bibliography-style files for the new venue's, and asks Claude Code
   (the **Claude CLI path** from Settings, so the Claude Code CLI is required) to reconcile
   `main.tex` and the files it includes against the new venue's conventions, preserving your actual content
   (title, abstract, sections, tables, figures, citations) and only touching what the new venue
   actually requires (preamble, caption placement, author macros, anonymization mechanism,
   bibliography commands). The result is compiled as a sanity check.
3. **Review.** A dialog shows the venue infrastructure changes (applied automatically — they're a
   deterministic consequence of the template choice) alongside an interactive diff for each changed content file (`main.tex`, included `.tex` files,
   `references.bib`):
   the current content is editable, the incoming (reconciled) content is a read-only reference, and
   you use the diff viewer's own transfer arrows to pull in exactly the hunks you want. Nothing is
   applied wholesale — you can accept none, all, or a hand-picked mix.
4. **Apply or discard.** Applying writes your reviewed result, swaps the style skill and CLAUDE.md
   section for the new venue, updates the remembered template, and recompiles. Discarding deletes
   the shadow copy; nothing in the project changes.

This same partial-accept review UI is also used for [Overleaf pull conflicts](overleaf-sync.md).

AI agents run the same migration in three steps: `acadus_prepare_template_migration`, then
`acadus_apply_template_migration` (all content changes, or a chosen subset) or
`acadus_discard_template_migration` (see [Driving Acadus from AI Agents](agent-mcp.md)).
