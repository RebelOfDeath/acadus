---
description: Set up Acadus in this folder (manifest, manuscript, agent instructions)
argument-hint: "[template: plain, acm, ieee, neurips, icml, iclr, aaai]"
---

Set up Acadus in the current project.

1. Call `acadus_status`. If it answers that the Acadus CLI could not be started, show the person the steps from
   its answer and stop. If the project already has a `.acadus/` folder, say so, summarize the status and stop.
2. Use the template named in "$ARGUMENTS". Without one, use `plain` and say that `/acadus:init neurips` (or
   another venue from `acadus_list_templates`) sets up a venue template.
3. Call `acadus_initialize_project` with `dryRun: true` and the template, and show the list of files it would
   create in a few lines. Pass `initGit: true` only when the folder is not a git repository and the person
   wants one.
4. After the person agrees, call it again without `dryRun`.
5. If the project has scripts that write results a paper could use, run `acadus_detect_artifacts` on each,
   show the suggested ids, and register the ones the person confirms with `acadus_register_producer`.
6. End with the next step, usually: write `\acadusvalue{id}` in `paper/main.tex` where a number belongs, then
   `/acadus:regenerate`.
