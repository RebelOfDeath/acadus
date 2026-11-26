# Troubleshooting

## Why is this stale?

Right-click a producer or an artifact in the **Provenance** view, or a stale item in the **Issues** view, and
choose **Explain Freshness**, or run **Acadus: Explain Freshness…** and pick the producer. A form opens with
each of the producer's artifacts and its staleness reason (a binding that shows an old value appears as a
value mismatch), whether the recorded and current inputs hash match, and the current hash of every input.
Clicking an issue opens the first place in the manuscript that uses the artifact. When nothing uses it, it opens the artifact's output file or its producer's script, and a manifest problem opens the manifest. [Concepts](concepts.md#staleness) lists the reasons.

A project that was last run in PyCharm can show artifacts as changed although nothing changed. Version 1
fingerprints contain the PyCharm interpreter's path, which VS Code cannot reproduce. The form says so and
offers **Regenerate**, which records a version 2 fingerprint; see [Coming from PyCharm](coming-from-pycharm.md).

## Where the logs are

| What | Where |
|---|---|
| A producer run's metadata, stdout, and stderr | `.acadus/runs/<producer>-<timestamp>.json`, `.out`, `.err`; the **Runs** view and **Acadus: Open Run Logs** open them |
| Acadus's own log | **Acadus: Show Log**, the `Acadus` channel of the Output panel. Every notification is written there too, and the startup steps log their order |
| The LaTeX compilation log | `<root>.log`, next to the root document; **Show log** in the compile notification opens it |
| LaTeX errors with a line | The Problems panel, under the source `Acadus LaTeX` |
| Problems in the manifest and the graph | The Problems panel on `.acadus/manifest.yaml`, source `Acadus` |
| Agent job records | `.acadus/agent-jobs/<job id>.json` |
| Knowledge base runs | `.acadus-kb/runs/` inside the knowledge base folder |

## Common problems

| Problem | Fix |
|---|---|
| Nothing happens when a command runs | Open **Acadus: Show Log** and look for the command's name. Commands that need a project say so when the window has no folder with `.acadus/manifest.yaml`; run **Acadus: Initialize Research Project…** first. A command that threw shows its error in a notification |
| The Acadus view says nothing about the project | The folder has no `.acadus/manifest.yaml`. Run **Acadus: Initialize Research Project…**, or open the folder that holds the manifest. A bare `.acadus` folder does not count as a project |
| Stale status does not update after regenerating | Run **Acadus: Reindex Provenance Graph**; it rebuilds the graph from the manifest, run records, and `.tex` files |
| The manifest shows a problem in the Problems panel | The entry sits on the line of the producer or artifact it names. Fix the line and save; the entry disappears at the next rebuild |
| The PDF preview is blank | Compile first (**Acadus: Compile Manuscript**). Check that `latexmk` or your engine is on `PATH`; **Acadus: Validate LaTeX Toolchain** checks it |
| No compile starts when the folder opens | The compile at startup runs only when the root document has no PDF, `acadus.latex.pdfSync` is not `off`, and a LaTeX engine is installed. The `Acadus` log says which condition failed |
| Compile fails with "Biber could not start" (macOS) | TeX Live's universal biber unpacks itself with `lipo -extract_family`, which Xcode 27's lipo rejects. With the `latexmk` engine, Acadus makes a thin copy of biber once (`~/Library/Caches/Acadus/biber/`), checks that it runs, and compiles with it; a `.latexmkrc` that sets `$biber` still takes precedence. If the notification says Acadus could not work around it, the reason follows |
| Compile fails with "Biber failed" or "BibTeX failed" | The bibliography step failed, so the PDF's citations are undefined. The message quotes the tool's error; the full story is in `<root>.blg` |
| SyncTeX does nothing | Check that `synctex` is on `PATH` (`synctex help`) and recompile with Acadus, which passes `-synctex=1` |
| A program is not found although it works in your terminal | VS Code gives the extension host the environment it resolved when it started. Start VS Code from a terminal (`code .`) or restart it after changing your shell profile. With remote development, install the program on the remote machine |
| Acadus starts no programs and ignores executable paths | The workspace is not trusted. Run **Workspaces: Manage Workspace Trust** |
| acadus-exp is not found | Run **Acadus: Detect acadus-exp** to see where Acadus looked, then **Acadus: Install acadus-exp**, or set `acadus.runner.acadusExpExecutable`. **Use the built-in runner** in the notification switches this project to the local runner |
| Every rewrite falls back to substitution | With `claude-cli`, check that `claude` is on `PATH` and logged in; **Acadus: Check Agent Engine…** runs a real headless prompt. With `http`, run **Acadus: Test AI Rewrite Connection**. The notification says which it is |
| An agent does not see the `acadus_*` tools | Run **Acadus: Connect Agents**, then restart the agent session. Codex reads the token from `ACADUS_MCP_TOKEN`, so start it in a VS Code terminal of the window or set the variable yourself; see [Agents](agents.md) |
| Long agent calls time out | Regenerating, compiling, migrating, and syncing can take minutes; raise the client's tool timeout (Claude Code reads `MCP_TOOL_TIMEOUT`, in milliseconds) |
| Pull or push to Overleaf asks for a token again | Overleaf tokens are VS Code secrets and are not shared with PyCharm. Run **Acadus: Connect to Overleaf…** once |
| A knowledge base problem | See [Knowledge base](knowledge-base.md#troubleshooting) |

## Known limitations

| Limitation | Detail |
|---|---|
| Includes are resolved statically | `\include{}`, `\input{}`, `\subfile{}`, and `\import{}` are followed as written; computed paths or includes inside complex conditionals may be missed. The compile check errs toward compiling too often, never too rarely |
| Hidden folders are not searched for `.tex` files | The list of `.tex` files leaves out what `files.exclude` and `search.exclude` hide, and `node_modules`, virtual environments and `.git` |
| Rewrites see one sentence | The model sees only the sentence with the value. The setting `acadus.ai.context` has no effect in the regeneration flow, in the plugin as well ([AI rewrites](ai-rewrites.md)) |
| SyncTeX highlights can be a line off | The band covers the box that SyncTeX reports for the caret line, so it can sit a line or so away from the text you expect |
| Pending reviews live in memory | Proposed rewrites, Overleaf conflicts, and template migrations started by an agent are lost when VS Code restarts; regenerating, pulling, or preparing again recreates them |
| Virtual workspaces are not supported | Acadus needs files on disk and local processes. Remote development over SSH, WSL, and containers works, since the extension runs on the remote machine |
| Closing a review tab discards it | The review editor counts a closed tab as **Discard** and writes nothing |

## Questions

**Can I use Acadus without an API key?** Yes. The default Claude Code CLI backend needs none, and without any
backend rewrites fall back to replacing the number. Provenance tracking works the same either way.

**Can I use a local model?** Yes: the `http` backend pointed at a local Ollama or LM Studio endpoint, with any
non-empty API key. See [AI rewrites](ai-rewrites.md#endpoints). The `vscode-lm` engine can also use a language
model that another VS Code extension offers, for completion jobs.

**What if I delete `.acadus/graph.json`?** Acadus rebuilds the graph from the manifest at the next start. The
fingerprints are lost, so every artifact shows as never produced until it is regenerated.

**Does the extension work with LaTeX Workshop installed?** Acadus does not replace it and needs no
other extension. Acadus binds `Cmd+Shift+B`, `Cmd+I`, `Cmd+U` and `Cmd+Alt+Shift+R` (`Ctrl` on Windows and
Linux) in LaTeX editors, so check the Keyboard Shortcuts editor for clashes. Both can compile; set
`acadus.latex.pdfSync` to `off` to stop Acadus from compiling by itself (**Acadus: Compile Manuscript**
still works).

**Is Acadus on the Marketplace?** No. It is an internal JetBrains Research tool, released as a VSIX on
GitHub; see [Getting started](getting-started.md#2-install).
