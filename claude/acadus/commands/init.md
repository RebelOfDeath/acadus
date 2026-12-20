---
description: Set up Acadus in this project (manifest, manuscript folder, agent skill)
argument-hint: "[template, for example plain, neurips, acm]"
---

Set up Acadus in the current project.

1. Call `acadus_list_templates` and `acadus_status`. If the project already has a `.acadus/` folder, say so, show
   the status and stop.
2. Pick the template from "$ARGUMENTS" when the person gave one. Without one, use `plain` and mention that
   `acadus_list_templates` lists venue templates.
3. Call `acadus_initialize_project` with `dryRun: true` and the template. Show the person what it would create.
4. After they agree, call it again without `dryRun`. Pass `initGit: true` only when the folder is not a git
   repository and the person wants one.
5. Look at the scripts in the project. For each script that writes results a paper could use, run
   `acadus_detect_artifacts`, show the suggested ids, and register the ones the person confirms with
   `acadus_register_producer`.
6. Finish with `acadus_status` and name the next step, usually binding a value in the manuscript with
   `\acadusvalue{id}`.
