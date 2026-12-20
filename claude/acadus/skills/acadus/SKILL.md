---
name: acadus
description: Keep a LaTeX manuscript in step with the code that produced its results. Use when a project has a .acadus/ folder and the user changes a script, data or setting that feeds the paper, asks whether the paper is up to date, wants numbers or figures regenerated, or wants a new result tied to the text. Covers finding stale results, regenerating them, reviewing proposed rewrites, binding new values and figures, and when to ask the person first.
---

# Keeping the manuscript in step with the code

Acadus links three things. A producer is a script. An artifact is a file the script writes, either a value
(one number in a JSON or CSV file) or a figure. A binding is the place in the manuscript that uses an artifact:
`\acadusvalue{id}` in the text or a `% acadus:figure id=...` comment above an `\includegraphics`. The links live
in `.acadus/manifest.yaml`. Acadus hashes the inputs and outputs of each producer, so it knows when a result no
longer matches the code and data behind it. Such a result is stale.

The `acadus` MCP server gives you the tools. Their names start with `acadus_`. Use them instead of editing
generated files or recomputing numbers yourself, because they keep the provenance graph current.

## Files you do not edit

- `acadus-values.tex` (or the path in the setting `generatedValuesPath`) is written by Acadus. An edit there is lost on the next regeneration.
- Anything in `.acadus/` except `manifest.yaml` and `acadus.conf`. These are caches and run records.
- A number in the text that comes from a producer. Write `\acadusvalue{id}` and let Acadus fill it.

## The loop

1. **Look.** Call `acadus_status`. It reports the stale artifacts, manifest and binding problems, pending rewrites and suggested next steps. If a
   file changed outside the tools (a git pull, an editor), pass `reindex: true`.
2. **Explain what is unclear.** `acadus_explain_freshness` with a producer id shows which input changed.
   `acadus_list_artifacts` with `staleOnly` lists the affected results with their bindings.
3. **Tell the person what will run.** A regeneration executes their scripts. Name the producers, say how long
   they usually take if the run records show it (`acadus_list_runs`), and wait for a go when a run is long,
   costs money, or uses a remote target (see "When to ask").
4. **Regenerate.** `acadus_regenerate` for one producer (pass `producerId` or `artifactId`),
   `acadus_regenerate_all_stale` for everything stale in dependency order. Read each run in the answer. A failed
   run comes with the tail of stderr, and `acadus_read_run_log` shows more. Fix the script or data and rerun. Do
   not edit a result file to make a number appear.
   Use `acadus_propagate_from_outputs` when the results were produced elsewhere, for example on a cluster, and
   the files are already on disk.
5. **Review rewrites.** When a bound value changes, Acadus proposes a new version of the sentence around it.
   `acadus_list_pending_rewrites` lists them with the original and the proposal. For each one:
   - Apply it with `acadus_apply_rewrite` when the proposal only swaps the number and the claim still holds.
   - Pass `replacementText` when the claim needs different words. A drop from 93% to 71% turns "improves on the
     baseline" into a false sentence, so rewrite the sentence yourself and say what you changed.
   - Discard it with `acadus_discard_rewrite` when the sentence should stay as written.
   Proposals live in the server's memory. They are gone when the server restarts, so settle them in the same
   session. If they are gone, `acadus_verify_values` lists every binding whose text no longer matches its result.
6. **Check.** `acadus_verify_values` should return no mismatches. Then `acadus_compile_manuscript` and read the
   errors it returns with their file and line. `acadus_status` should show nothing stale.
7. **Report.** Say which results changed (old and new value), which sentences you rewrote and why, and anything
   you left for the person.

A rewrite that flips the direction of a finding, removes a claim, or touches the abstract needs the person's
decision. Show the old sentence, the new result and your proposed text, and wait.

## Binding a new value or figure

1. Make the script write the result to a file. For a value, a JSON file with one key per number or a CSV is enough.
2. `acadus_detect_artifacts` with the script path suggests ids and kinds from the output calls it finds.
   Review the suggestions, since detection works on names.
3. Register the script with `acadus_register_producer`, or add one artifact with `acadus_declare_artifact`. A
   value needs a selector: `$.accuracy` for JSON, `csv:col=accuracy,row=last` for CSV. A value also takes a
   format such as `.2%` or `.3f`. Ids are unique across the manifest and stay stable, because renaming an id
   orphans its bindings.
4. Put the binding in the text. For a value, write `\acadusvalue{id}` where the number belongs, and keep
   `\usepackage{acadus}` in the preamble. For a figure, call `acadus_bind_figure` with the `.tex` file, the line of the
   `\includegraphics` and the artifact id. It inserts the comment above the line.
5. Run the producer (`acadus_regenerate`), then compile.
6. `acadus_list_bindings` shows artifacts that nothing uses and bindings whose id the manifest does not know.

## When to ask the person first

- Before running a producer that is slow, uses a GPU, spends API credits or runs on a remote target. Say which
  producer and target. `acadus_targets` lists the targets when the project uses acadus-exp.
- Before applying a rewrite that changes what a sentence claims.
- Before registering a script as a producer when its outputs are unclear.
- Before pushing to Overleaf. Use the `overleaf` skill for that.
- Before changing a setting that chooses which program Acadus runs. The server refuses these unless the person
  approves.
- When a producer keeps failing for a reason in the data or the environment that you cannot fix from the project.

Ask once, with the concrete choice, and carry on with the rest of the work meanwhile.

## Tools in short

| Question | Tool |
|---|---|
| Is the paper up to date? | `acadus_status`, `acadus_verify_values` |
| Why is this stale? | `acadus_explain_freshness` |
| What produces what, and where is it used? | `acadus_list_producers`, `acadus_list_artifacts`, `acadus_list_bindings` |
| Rerun | `acadus_regenerate`, `acadus_regenerate_all_stale`, `acadus_propagate_from_outputs` |
| Rewrites | `acadus_list_pending_rewrites`, `acadus_apply_rewrite`, `acadus_discard_rewrite` |
| Add a result | `acadus_detect_artifacts`, `acadus_register_producer`, `acadus_declare_artifact`, `acadus_bind_figure` |
| Build the PDF | `acadus_compile_manuscript` |
| Past runs | `acadus_list_runs`, `acadus_read_run_log` |
| References | `acadus_bib_status`, `acadus_bib_add_references`, `acadus_zotero_search`, `acadus_check_citations` (see the `citations` skill) |
| Set up | `acadus_initialize_project`, `acadus_list_templates`, `acadus_get_settings`, `acadus_check_environment` |

Pass `projectPath` only when the session works with several Acadus projects.

## If something does not work

- A tool answers that the folder is not an Acadus project. Run `/acadus:init` or call `acadus_initialize_project`.
- Regeneration fails with `acadus-exp-missing`. A setting names acadus-exp as the runner and it is not
  installed. Install it (`pip install acadus-exp`) or set `ACADUS_RUNNER_KIND=built-in` in the environment of the
  server. Without a setting, the server uses the local runner when acadus-exp is absent.
- The PDF compile fails because LaTeX is missing. `acadus_check_environment` says which tool is absent.
- The reference for every setting is `acadus_get_settings`. Documentation: https://acadus.io/docs/ai-agents.html
