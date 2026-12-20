---
description: Show which results in the manuscript are stale and why
---

Show the state of the Acadus project.

Call `acadus_status` with `reindex: true`. Then call `acadus_list_bindings` and `acadus_verify_values`.

Report, in this order and briefly:

- Stale results: the artifact, its producer and the reason in plain words. Use `acadus_explain_freshness` for
  a producer when the reason is `input_changed` and the person should know which input changed.
- Values in the text that no longer match their result.
- Results that no part of the manuscript uses, and bindings with an id the manifest does not know.
- Manifest problems and whether the PDF matches the manuscript.

End with one suggested next step. Do not regenerate anything.
