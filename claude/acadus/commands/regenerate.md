---
description: Rerun what is stale, then check the sentences whose numbers changed
argument-hint: "[producer or artifact id ...]"
---

Regenerate results for the Acadus project and bring the manuscript up to date. Follow the `acadus` skill.

1. Call `acadus_status`. If nothing is stale and "$ARGUMENTS" names nothing, say so and stop.
2. Tell the person which producers will run. Ask first when one is slow, uses a GPU or API credits, or runs on
   a remote target. Otherwise go ahead.
3. Run them. With ids in "$ARGUMENTS", call `acadus_regenerate` for each (`producerId` for a producer,
   `artifactId` for an artifact). Without, call `acadus_regenerate_all_stale`. For a failed producer, show the
   end of its stderr and stop on that producer.
4. Settle `ruleProblems` first: each is a sentence that the new values contradict, or a rule that cannot be tested.
   Then, for each entry of `valueChanges`, read the lines in `usedAt`. Leave sentences whose claim still holds.
   Rewrite the ones the new value contradicts, keeping `\acadusvalue{id}`, and ask before changing a claim.
   Settle any `proposedRewrites` with `acadus_apply_rewrite` or `acadus_discard_rewrite`.
5. Run `acadus_compile_manuscript`. Report each changed value as old and new, the sentences you rewrote, and
   anything left open.
