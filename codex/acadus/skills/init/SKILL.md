---
name: init
description: Set up Acadus in the current folder with a manifest, a manuscript from a venue template and the agent instructions. Use when the person asks to start or initialize an Acadus project, in a folder that has no .acadus/ folder yet.
---

In Codex, pass `projectPath`, the absolute path of the folder you work in, on every `acadus_*` call. The plugin's server starts in the plugin's own folder and does not know the project.

Set up Acadus in the current project.

1. Call `acadus_status`. If it answers that the Acadus CLI could not be started, show the person the steps from
   its answer and stop. If the project already has a `.acadus/` folder, say so, summarize the status and stop.
2. Use the template the person named. Without one, use `plain` and say that asking for a venue template
   (`neurips`, or another venue from `acadus_list_templates`) sets one up.
3. Call `acadus_initialize_project` with `dryRun: true` and the template, and show the list of files it would
   create in a few lines. Pass `initGit: true` only when the folder is not a git repository and the person
   wants one.
4. After the person agrees, call it again without `dryRun`.
5. If the project has scripts that write results a paper could use, run `acadus_detect_artifacts` on each,
   show the suggested ids, and register the ones the person confirms with `acadus_register_producer`.
6. End with the next step, usually: write `\acadusvalue{id}` in `paper/main.tex` where a number belongs, then
   `$acadus:regenerate`.
