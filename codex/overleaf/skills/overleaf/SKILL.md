---
name: overleaf
description: Push values and text changes from an Acadus project to the user's Overleaf project through Overleaf's official MCP server, as tracked changes their co-authors can review, and compile on Overleaf. Use after regenerating results when the manuscript lives on Overleaf, when the user asks to update, edit or compile their Overleaf project, or to see Overleaf's compile errors. Needs an individual Overleaf premium plan.
---

# Working with Overleaf

This skill uses Overleaf's own MCP server, `overleaf`, at `https://mcp.overleaf.com/mcp`. Overleaf runs it. It
signs the user in through the browser the first time a tool is used, and it needs no API key.

**Requirements.** Overleaf offers this server on individual premium plans only. Group subscriptions and Overleaf
Commons are not covered, and Overleaf is rolling it out step by step. Overleaf admits a short list of clients,
and it may refuse the sign-in from Codex. If the sign-in fails or the tools are missing, the account probably
lacks access. Say so, and
point the person to the git sync that Acadus offers in VS Code and PyCharm (`acadus_overleaf_pull` and
`acadus_overleaf_push` work with an Overleaf git remote and need a git token).

## What the server can and cannot do

Tools: `overleaf_get_account`, `overleaf_list_projects`, `overleaf_create_project`, `overleaf_fetch_project`,
`overleaf_compile_project`, `overleaf_update_project`, `overleaf_fetch_file`, `overleaf_create_file`,
`overleaf_edit_file` and `overleaf_replace_file`.

- It reaches projects the user owns. `overleaf_list_projects` returns at most 10, so ask for the project name
  when it is not in the list.
- Files are text. It cannot upload or change binary files, so figures (PDF, PNG) do not go through it. Tell the
  person to sync figures with the Overleaf git bridge or to upload them in Overleaf.
- It has no tools for comments or history.

## Finding the right project and files

1. `overleaf_list_projects`, then confirm the project with the person if there is any doubt. Use
   `overleaf_fetch_project` to see the settings, the main document and every file path with whether it can be
   edited.
2. Match Overleaf paths to local ones. The manuscript folder of the Acadus project (setting `manuscriptRoot`,
   `paper/` by default) corresponds to the root of the Overleaf project. The values file `acadus-values.tex` is
   the one Acadus writes.

## Pushing regenerated values

Do this after `acadus_regenerate` and `acadus_verify_values` are clean.

1. `overleaf_fetch_file` for the remote copy of `acadus-values.tex`. Keep the `version` it returns.
2. If the remote file is missing, `overleaf_create_file` with the local text.
3. Otherwise `overleaf_replace_file` with the local text and the `version` from step 1. Overleaf checks the
   version, so a change made by a co-author in between is not overwritten. When it reports a version conflict,
   fetch the file again, merge the two (the values file is generated, so the local text wins for the values and
   the remote text wins for anything else), and retry. Never retry blindly with a newer version number.
4. Do the same for each `.tex` file that changed locally, but use `overleaf_edit_file` for those (next section).

## Changing prose

Send rewrites with `overleaf_edit_file`, which takes an ordered list of exact replacements and keeps
co-authors' edits. When the project is in Reviewing mode, the changes arrive as tracked changes, so the people
who wrote the paper accept or reject each one. This fits the rule that a human approves rewrites.

- Use the original sentence as the text to find, so the edit fails loudly when someone already changed it.
- Send one replacement per sentence, in file order.
- Tell the person to switch the project to Reviewing mode in Overleaf before you edit if it is not on. You
  cannot see or change that mode.
- Do not send a whole-file `overleaf_replace_file` for prose. It rewrites the file and hides what changed.

## Compiling

`overleaf_compile_project` compiles on Overleaf and returns the PDF location, the problems parsed from the log and
output URLs. Report the errors with file and line, and the warnings that matter (undefined references, missing
citations, overfull boxes that touch tables or figures). If a compile fails after your push, look at the last
edit first.

## Ask first

Pushing changes a shared project. Before the first push of a session, say which project, which files, and
whether the edits are tracked changes. Wait for a yes. Creating a project (`overleaf_create_project`) and
changing settings (`overleaf_update_project`, such as the compiler or the main document) also need a yes.

## Figures

Figures are binary. After regenerating a figure, say which figure files changed and that they need the git
bridge or a manual upload. Do not report the Overleaf copy as current until the figures are synced.
