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
`packages/core/resources/templates/<id>/guidelines.md` in the source
repository has the research notes behind each one, including the places where
a venue's own instructions disagreed with what its class file does.

## Picking one

Choose a template in the form of **Acadus: Initialize Research Project…**,
which runs in the open folder, new or existing. The form lists what it will
create next to what is already there. A venue template also scaffolds:

- a style-adherence skill at `.claude/skills/style-<id>/SKILL.md`: a
  checklist of the venue's formatting rules (caption placement, forbidden
  packages and commands, anonymization, page limits) for AI agents to follow
  before they edit the manuscript;
- a short section in `CLAUDE.md` pointing at that skill.

The project remembers its template. It is not a setting; change it with
**Acadus: Change Paper Template…**. The choice is kept in the workspace state
of the folder. A folder that has none recorded, such as a fresh clone, uses the
template whose class or style file sits in the manuscript folder.

## Changing the template

**Acadus: Change Paper Template…** migrates the manuscript to another bundled
template. It is in the Command Palette once the folder has an `.acadus/`
folder, and in the Acadus menu.

1. **Uncommitted changes.** With a dirty git working tree, Acadus asks you in a
   modal to commit first or to proceed anyway, since Claude Code is about to
   rewrite manuscript content and a clean tree keeps the change easy to review
   and revert. The modal's default button is **Cancel**; **Proceed Anyway**
   continues. Then a quick pick lists every template except the current one.
2. **Preparation**, under a progress notification. Acadus copies the
   manuscript to a shadow folder, `.acadus/migration-shadow/`, swaps the old
   venue's class, style, and bibliography style files for the new venue's, and
   asks Claude Code to reconcile `main.tex` and the files it includes with the
   new venue. The engine and model come from the `template-migration` row of
   `acadus.agents.roles`, and `claude-cli` (the default) runs the program in
   `acadus.agents.claudeCli.executablePath`. Your content (title, abstract,
   sections, tables, figures, citations) is kept; only what the venue requires
   changes (the preamble, caption placement, author macros, anonymization,
   bibliography commands). The result is compiled as a check. Moving to Plain
   skips the Claude Code step.
3. **Review.** A tab named "Acadus: Review Template Migration" opens in the
   [review editor](#the-review-editor). The header shows whether the migrated
   manuscript compiles, which venue files are applied as they are (they follow
   from the choice of template), and the summary Claude Code wrote. Each
   changed content file (`main.tex`, included `.tex` files, `references.bib`)
   lists its changes, and you accept or reject each one. You can accept none,
   all, or any mix.
4. **Apply or discard.** **Apply Selected Changes** writes the reviewed result,
   swaps the style skill and the `CLAUDE.md` section for the new venue's,
   records the new template, deletes the shadow copy, and recompiles.
   **Discard** deletes the shadow copy and leaves the project as it was.
   Closing the tab counts as Discard.

[Overleaf](overleaf.md) pull conflicts use the same review.

Agents run the migration as `acadus_prepare_template_migration`, then
`acadus_apply_template_migration` (all content changes, or a chosen subset) or
`acadus_discard_template_migration`; see [Agents](agents.md).

<!-- verify: E7 -->

## The review editor

The review editor is an Acadus tab with the changed files in a list on the
left and the changes of the selected file in the middle, side by side or inline.
Each change has **Accept** and **Reject**, each file has **Accept all in file**
and **Reject all in file**, and the toolbar has **Accept All** and **Reject All**.
A file that is added or removed as a whole has one **Add this file** or **Delete
this file** control, off by default. Changes you do not accept stay as they are.
The keys are J and K for the next and previous change, A and R to accept and
reject, I to switch the layout, and Ctrl+Enter to apply. **Apply Selected
Changes** and **Discard** are also in the editor title bar.

## Differences from PyCharm

- There is no New Project wizard. **Acadus: Initialize Research Project…** sets
  up the open folder.
- The review accepts or rejects each change. The plugin shows the current text as
  an editable side of the diff viewer with transfer arrows, so you can type into
  it. In the review editor you accept the changes you want and edit the file
  afterwards.
- A file with binary content is listed but never changed by the review.
- The recorded template lives in the workspace state of VS Code, which PyCharm
  does not read. **Acadus: Import Settings from PyCharm** copies it once.
- The uncommitted-changes modal puts **Cancel** first, so pressing Enter does
  not proceed.
- Style skills and `CLAUDE.md` are shared with PyCharm unchanged, so a project
  can move between the two IDEs after a migration.
