# Templates

A manuscript can start from a real venue template instead of a bare
`article` skeleton, and move to a different venue later, for instance to
resubmit after a rejection.

## Bundled templates

| Template | Class or style | Notes |
|---|---|---|
| **Plain** | `article` | A minimal skeleton with no venue conventions |
| **ACM** | `acmart` (`sigconf`) | ACM conference proceedings |
| **IEEE** | `IEEEtran` (`conference`) | IEEE conferences |
| **NeurIPS** | `neurips_2026` | Includes the mandatory paper checklist |
| **ICML** | `icml2026` | With `algorithm` and `algorithmic` support |
| **ICLR** | `iclr2026_conference` | In the NeurIPS lineage |
| **AAAI** | `aaai2026` | Strict about packages and commands; its style skill lists the forbidden ones |

Each template's class, style, and bibliography files come unmodified from the
venue's official author kit, and each was compiled end to end, in both its
anonymous and camera-ready modes, before it was bundled.
`src/main/resources/templates/<id>/guidelines.md` has the research notes
behind each one, including the places where a venue's own instructions
disagreed with what its class file does.

## Picking one

Choose a template in the **New Project** wizard, or in **Tools > Acadus > Initialize
Research Project…** for an existing repository. A venue template also
scaffolds:

- a style-adherence skill at `.claude/skills/style-<id>/SKILL.md`: a
  checklist of the venue's formatting rules (caption placement, forbidden
  packages and commands, anonymization, page limits) for AI agents to follow
  before they edit the manuscript;
- a short section in `CLAUDE.md` pointing at that skill.

The project remembers its template. It is not a Settings field; change it
with **Change Paper Template…**.

## Changing the template

**Tools > Acadus > Change Paper Template…** migrates the manuscript to another bundled
template.

1. **Uncommitted changes.** With a dirty git working tree, Acadus asks you to
   commit first or to proceed anyway, since Claude Code is about to rewrite
   manuscript content and a clean tree keeps the change easy to review and
   revert.
2. **Preparation**, in the background. Acadus copies the manuscript to a
   shadow folder, swaps the old venue's class, style, and bibliography style
   files for the new venue's, and asks Claude Code (the **Claude CLI path**
   from Settings) to reconcile `main.tex` and the files it includes with the
   new venue. Your content (title, abstract, sections, tables, figures,
   citations) is kept; only what the venue requires changes (the preamble,
   caption placement, author macros, anonymization, bibliography commands).
   The result is compiled as a check.
3. **Review.** The venue's own files are applied as they are, since they
   follow from the choice of template. Each changed content file (`main.tex`,
   included `.tex` files, `references.bib`) gets an interactive diff: the
   current content is editable, the reconciled content is a read-only
   reference, and the diff viewer's transfer arrows pull in the hunks you
   want. You can accept none, all, or any mix.
4. **Apply or discard.** Applying writes the reviewed result, swaps the style
   skill and the `CLAUDE.md` section for the new venue's, records the new
   template, and recompiles. Discarding deletes the shadow copy and leaves
   the project as it was.

[Overleaf](overleaf.md) pull conflicts use the same review.

Agents run the migration as `acadus_prepare_template_migration`, then
`acadus_apply_template_migration` (all content changes, or a chosen subset) or
`acadus_discard_template_migration`; see [Agents](agents.md).
