# Troubleshooting

## Why is this stale?

Right-click an artifact in the **Issues** tab, or a producer or artifact in
the **Provenance** tab, and choose **Explain Freshness**. It
shows each of the producer's artifacts with its staleness reason (a binding
that shows an old value appears as a value mismatch), whether the recorded and
current input hashes match, and the current hash of every input.
Double-clicking an artifact in the Issues tab opens its binding.
[Concepts](concepts.md#staleness) lists the reasons.

## Where the logs are

| What | Where |
|---|---|
| A producer run's metadata, stdout, and stderr | `.acadus/runs/<producer>-<timestamp>.json`, `.out`, `.err`; the **Runs** tab opens them |
| The plugin's log | **Help > Show Log in Finder/Explorer** |
| The LaTeX compilation log | `<root>.log`, next to the root document |
| Knowledge base runs | `.acadus-kb/runs/` inside the knowledge base folder |

## Common problems

| Problem | Fix |
|---|---|
| Stale status does not update after regenerating | **Reindex Provenance Graph**, in the tool window's gear menu, rebuilds the graph from the manifest, run records, and `.tex` files |
| The PDF preview is blank | Compile first. Check that `latexmk` or your engine is on PATH; **Validate** next to the LaTeX engine in Settings checks it |
| Compile fails with "Biber could not start" (macOS) | TeX Live's universal biber unpacks itself with `lipo -extract_family`, which Xcode 27's lipo rejects. With the `LATEXMK` engine, Acadus makes a thin copy of biber once (`~/Library/Caches/Acadus/biber/`), checks that it runs, and compiles with it; a `.latexmkrc` that sets `$biber` still takes precedence. If the notification says Acadus could not work around it, the reason follows. `acadus_check_environment` reports biber and bibtex too |
| Compile fails with "Biber failed" or "BibTeX failed" | The bibliography step failed, so the PDF's citations are undefined. The message quotes the tool's error; the full story is in `<root>.blg` |
| SyncTeX does nothing | Check that `synctex` is on PATH (`synctex help`) and recompile with Acadus, which passes `-synctex=1` |
| Every rewrite falls back to substitution | With the Claude Code CLI backend, check that `claude` is on PATH and logged in; **Validate** next to **Claude CLI path** runs a real headless prompt. With HTTP, check the API key and the base URL. The notification says which it is |
| An agent does not see the `acadus_*` tools | Enable the bundled MCP Server plugin, turn the server on in **Settings > Tools > MCP Server**, and reconnect the agent |
| Long agent calls time out | Regenerating, compiling, migrating, and syncing can take minutes; raise the client's tool timeout (Claude Code reads `MCP_TOOL_TIMEOUT`, in milliseconds) |
| A knowledge base problem | See [Knowledge base](knowledge-base.md#troubleshooting) |

## Known limitations

| Limitation | Detail |
|---|---|
| Includes are resolved statically | `\include{}`, `\input{}`, `\subfile{}`, and `\import{}` are followed as written; computed paths or includes inside complex conditionals may be missed. The compile check errs toward compiling too often, never too rarely |
| Rewrites see one sentence | By default the model sees only the sentence with the value; `acadus.ai.context = "paragraph"` adds the paragraph as read-only context ([AI rewrites](ai-rewrites.md)) |
| SyncTeX highlights can be a line off | SyncTeX reports PDF point coordinates, and rounding can move the band by a line; the jump still lands in the right paragraph |
| Pending reviews live in memory | Proposed rewrites, Overleaf conflicts, and template migrations started by an agent are lost when the IDE restarts; regenerating, pulling, or preparing again recreates them |

## Questions

**Can I use Acadus without an API key?** Yes. The default Claude Code CLI
backend needs none, and without any backend rewrites fall back to replacing
the number. Provenance tracking works the same either way.

**Can I use a local model?** Yes: the HTTP backend pointed at a local Ollama
or LM Studio endpoint, with any non-empty API key. See
[AI rewrites](ai-rewrites.md#endpoints).

**What if I delete `.acadus/graph.json`?** Acadus rebuilds the graph from the
manifest at the next start. The fingerprints are lost, so every artifact shows
as never produced until it is regenerated.

**Is Acadus on JetBrains Marketplace?** No. It is an internal JetBrains
Research tool, released as a ZIP on GitHub; see
[Getting started](getting-started.md#2-install).
