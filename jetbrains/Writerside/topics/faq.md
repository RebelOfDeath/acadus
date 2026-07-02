---
title: FAQ and Known Limitations
---

# FAQ and Known Limitations

## Known limitations

**Include-closure approximation**
: Acadus resolves `\include{}`, `\input{}`, `\subfile{}`, and `\import{}` statically. Dynamic includes (computed paths, conditional includes in complex macros) may not be detected. The compile-inputs hash errs toward over-notifying, so a false positive (unnecessary compile) is possible but a missed update is not.

**Single-sentence rewrite scope**
: By default the AI sees only the sentence containing the changed value. Set `acadus.ai.context = "paragraph"` in `.acadus/acadus.conf` to give the model the surrounding paragraph as read-only context.

**SyncTeX y-axis**
: SyncTeX reports coordinates in PDF point space. Rounding differences of a few points can shift the highlight band by one line. This is expected behavior; the jump still lands in the correct paragraph.

## FAQ

**Can I use Acadus without an AI API key?**
: Yes. The AI rewrite step degrades to a plain value substitution (old number replaced with new number, no prose rewrite). The rest of the provenance tracking works fully without a key.

**Does Acadus work with Quarto?**
: Markdown binding works with `.qmd` files. The LaTeX output of a Quarto render is not yet supported.

**Can I use a local model?**
: Yes. Point `acadus.ai.http.base-url` at your local Ollama or LM Studio endpoint and set `model` to the local model name.

**What happens if I delete `.acadus/graph.json`?**
: Acadus rebuilds the graph from `manifest.yaml` on the next startup. Fingerprints (staleness history) are lost; all artifacts will show as `NEVER_PRODUCED` until you regenerate them.
