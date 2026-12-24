---
description: Show which numbers and figures in the paper are out of date, and why
---

Show the state of the Acadus project. Do not regenerate anything.

Call `acadus_status` with `reindex: true`, then `acadus_verify_values`. If `acadus_status` answers that the
Acadus CLI could not be started, show the person the steps from its answer and stop.

Report briefly, in this order, and skip the parts that are empty:

- Stale results, grouped by producer: how many, and the reason in plain words (the script changed, an input
  changed, never produced, output missing). For `input_changed`, `acadus_explain_freshness` names the file.
- Values in the text that no longer match their result (`acadus_verify_values`).
- Claims in the text that the values contradict, when `textRules` counts any that do not hold
  (`acadus_check_rules` lists them).
- Manifest or binding problems, and whether the PDF matches the manuscript.

When nothing is stale and nothing mismatches, say so in one line. End with one suggested next step, usually
`/acadus:regenerate`.
