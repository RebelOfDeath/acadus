---
description: Rerun stale producers, then review the proposed prose rewrites
argument-hint: "[artifact or producer id ...]"
---

Regenerate results for the Acadus project and bring the manuscript up to date. Follow the `acadus` skill.

1. Call `acadus_status` with `reindex: true`.
2. Decide what to run. If "$ARGUMENTS" names artifact or producer ids, run those with `acadus_regenerate`
   (use `producerId` for a producer id, `artifactId` for an artifact id). Without arguments, run everything
   stale with `acadus_regenerate_all_stale`. If nothing is stale, say so and stop.
3. Before running, tell the person which producers will run. Ask first when one is slow, uses a GPU or API
   credits, or runs on a remote target.
4. Run it. For a failed producer, show the end of its stderr and stop on that producer.
5. Go through every proposed rewrite with `acadus_list_pending_rewrites`. Apply the ones that only swap a
   number. Rewrite the sentence with `replacementText` when the finding changed direction. Ask the person
   before changing a claim.
6. Run `acadus_verify_values` and `acadus_compile_manuscript`, and report what changed (old and new values),
   which sentences you rewrote and anything left open.
