---
title: Troubleshooting
order: 200
description: Symptoms, causes and fixes for Acadus in PyCharm and VS Code, where the logs are, known limitations and short answers to common questions.
section: Manuscript
---

This page is organized by what you see. Each entry gives the cause and the fix, and says where PyCharm and VS Code differ. Settings named here are listed in [Settings](../ide/settings.md).

## Why is this stale?

Right-click a producer or an artifact in the **Provenance** view (PyCharm tab), or a stale item in the **Issues** view, and choose **Explain Freshness**. In VS Code the command is **Acadus: Explain Freshness...** (`acadus.explainFreshness`), which asks for the producer. A form shows each of the producer's artifacts with its staleness reason (a binding that shows an old value appears as a value mismatch), whether the recorded and current input hashes match, and the current hash of every input. Clicking an issue opens the first place in the manuscript that uses the artifact. With no use it opens the artifact's output file or its producer's script, and a manifest problem opens the manifest. The reasons are listed in [Concepts](concepts.md).

A project last run in PyCharm can show artifacts as changed in VS Code although nothing changed. Version 1 fingerprints contain the PyCharm interpreter's path, which VS Code cannot reproduce. The form says so and offers **Regenerate**, which records a version 2 fingerprint (see [PyCharm and VS Code](../ide/pycharm-and-vscode.md#fingerprints)).

## Where the logs are

| What | Where |
|---|---|
| A producer run's metadata, stdout and stderr | `.acadus/runs/<producer>-<timestamp>.json`, `.out`, `.err`. The **Runs** view or tab opens them (VS Code: **Acadus: Open Run Logs**) |
| The IDE-level log | PyCharm: **Help > Show Log in Finder/Explorer**. VS Code: **Acadus: Show Log** (`acadus.showLog`), the `Acadus` channel of the Output panel. Every notification is written there too, and the startup steps log their order |
| The LaTeX compilation log | `<root>.log` next to the root document. **Show log** in the compile notification opens it |
| LaTeX errors with a line (VS Code) | The Problems panel, source `Acadus LaTeX` |
| Problems in the manifest and the graph (VS Code) | The Problems panel on `.acadus/manifest.yaml`, source `Acadus` |
| Agent job records | `.acadus/agent-jobs/<job id>.json` |
| Knowledge base runs | `.acadus-kb/runs/` inside the knowledge base folder |

## Project and views

| Symptom | Cause and fix |
|---|---|
| Nothing happens when a command runs (VS Code) | Open **Acadus: Show Log** and look for the command's name. Commands that need a project say so when the window has no folder with `.acadus/manifest.yaml`. Run **Acadus: Initialize Research Project...** first. A command that threw shows its error in a notification |
| The Acadus view says nothing about the project (VS Code) | The folder has no `.acadus/manifest.yaml`. Initialize the project, or open the folder that holds the manifest. A bare `.acadus` folder does not count |
| "No Acadus project is open" right after Initialize | A startup race. Run **Reindex Provenance Graph**, or reload the window if that does not help |
| Stale status does not update after regenerating | Run **Reindex Provenance Graph** (the tool window's gear menu in PyCharm, `acadus.reindexProject` in VS Code). It rebuilds the graph from the manifest, run records and `.tex` files |
| A change made in another tool is not seen until you click | The focus refresh does not see inputs added elsewhere until the next event. Reindex |
| The staleness is not recomputed after you change the Python interpreter or the Python extension activates (VS Code) | Reindex, or run the producer once |
| The manifest shows a problem in the Problems panel | The entry sits on the line of the producer or artifact it names. Fix the line and save. A duplicate artifact id is reported on line 1 of the manifest |
| The manifest writer changed the spacing before a trailing comment | The writer keeps comments but normalizes the spacing before trailing comments |
| Double-click on a run row in the Experiments view opens nothing (VS Code) | Use the row's context menu (**Experiments: Open Logs**, **Experiments: Show in View**) |
| The "Register a producer" link in a view only shows a message (VS Code) | It works when an editor with a Python, R, Julia, MATLAB/Octave or Stata script is active. Open the script first |
| The Initialize preview lists a file as left alone and the run changes it | The preview and the run can disagree for files the run extends. The result summary lists what happened |
| Webview forms have no help link (VS Code) | Use **Acadus: Open Acadus Documentation** |

## Running producers

| Symptom | Cause and fix |
|---|---|
| acadus-exp is not found | VS Code: **Acadus: Detect acadus-exp** shows where Acadus looked, then **Acadus: Install acadus-exp**, or set `acadus.runner.acadusExpExecutable`. PyCharm: **Detect** and **Install acadus-exp** in **Settings > Tools > Acadus > Runner**. **Use built-in runner** in the notification (or **Use the built-in runner** in the Experiments tab) switches this project to the local runner |
| A configured acadus-exp path does not run | Acadus does not replace a configured path with another executable. Fix or clear the setting |
| The producer ran with the wrong Python | PyCharm uses the IDE's project interpreter. VS Code uses the Python extension's selection for the folder, then `.venv` or `venv` in the project |
| A producer is killed after a few minutes | The execution timeout (`acadus.execution.timeoutSeconds`, default 300, up to 3600) bounds a run on a local target |

## LaTeX and the PDF

| Symptom | Cause and fix |
|---|---|
| The PDF preview is blank | Compile first. Check that `latexmk` or your engine is on `PATH`. **Validate** next to the LaTeX engine in PyCharm Settings, or **Acadus: Validate LaTeX Toolchain** in VS Code, checks it |
| `LaTeX engine not found` | The engine program is not on `PATH`. In VS Code the notification offers **Install LaTeX...**. Start the IDE from a terminal after changing the path (see "A program is not found" below) |
| `No root document found` | No `.tex` file has a `\documentclass` and no `% !TEX root` or root document setting names one. Set `acadus.latex.rootDocument` or add the `\documentclass` |
| `LaTeX timed out after N seconds` | Raise the execution timeout, or see why a package takes long in `<root>.log` |
| `LaTeX did not produce a PDF; open the log for details.` | TeX stopped on an error before a PDF existed. Open `<root>.log` or the Problems panel |
| `LaTeX could not start: <reason>` | The engine program failed to launch. The reason names the operating system error |
| A compile with no root document shows the previous result, and later results do not appear (VS Code) | A pending notification can suppress the next one. Dismiss it, then compile again |
| Compile fails with "Biber could not start" (macOS) | TeX Live's universal `biber` unpacks itself with `lipo -extract_family`, which Xcode 27's lipo rejects. With the `latexmk` engine Acadus makes a thin copy of biber once (`~/Library/Caches/Acadus/biber/`), checks that it runs and compiles with it. A `.latexmkrc` that sets `$biber` takes precedence. If the notification says Acadus could not work around it, the reason follows. `acadus_check_environment` reports `biber` and `bibtex` as well |
| Compile fails with "Biber failed" or "BibTeX failed" | The bibliography step failed, so the PDF's citations are undefined. The message quotes the tool's error. The full output is in `<root>.blg` |
| `latexmk` keeps failing with "gave an error in previous invocation" | Acadus removes `.fdb_latexmk` and `.fls` and runs once more by itself. If it still fails, delete the other build files next to the root document |
| No compile starts when the folder opens | The compile at startup runs only when the root document has no PDF, PDF sync is not `off` and a LaTeX engine is installed. The `Acadus` log (VS Code) says which condition failed |
| The values in the PDF show `[acadus:id]` | The generated values file has no entry for that artifact. Regenerate. If the values file path was changed, add `\input{<path>}` to the preamble (see [LaTeX and templates](latex-and-templates.md#the-companion-package)) |
| SyncTeX does nothing | Check that `synctex` is on `PATH` (`synctex help`) and recompile with Acadus, which passes `-synctex=1` |
| The SyncTeX highlight is a line off | SyncTeX reports the box of the line and PDF coordinates are rounded. The jump still lands in the right paragraph |
| A different PDF viewer opens in PyCharm | The standalone viewer yields to the Marketplace PDF Viewer plugin when it is installed |
| Another extension uses `Cmd+Shift+B` (VS Code) | Acadus binds the formatting keys in LaTeX editors only. Rebind them in the Keyboard Shortcuts editor (search `Acadus: Toggle`). With LaTeX Workshop installed, set `acadus.latex.pdfSync` to `off` to stop Acadus from compiling by itself. **Acadus: Compile Manuscript** still works |

## AI rewrites and agents

| Symptom | Cause and fix |
|---|---|
| Every rewrite falls back to substitution | With the Claude Code CLI backend, check that `claude` is on `PATH` and logged in. PyCharm: **Check** next to **Claude CLI path** runs a real headless prompt. VS Code: **Acadus: Check Agent Engine...** does. With HTTP, check the endpoint and the key (VS Code: **Acadus: Test AI Rewrite Connection**; PyCharm: **Test connection**). The notification says which backend failed |
| The HTTP backend says no endpoint is configured | There is no built-in endpoint. Set **Endpoint** or `acadus.ai.http.base-url` (see [Settings](../ide/settings.md#the-acadusconf-files)) |
| `Error: HTTP 401` on the connection test | The key is wrong or missing. Check the order in [Settings](../ide/settings.md#secrets). The environment variables win over the stored key |
| `api-key found in .acadus/acadus.conf` warning | The key was removed from the project file because the file is committed. Put it in `~/.acadus/acadus.conf`, or set `ACADUS_API_KEY` |
| A rewrite is wrong about the surrounding text | Rewrites see the whole paragraph around the value. The `acadus.ai.context` key has no effect in regeneration, in both IDEs. See [Rewrites](rewrites.md) |
| A rewrite was skipped, or an old value was not found | The old-value check and the substitution run on text with math, commands, citations and references masked. A value inside such text is not rewritten. Rewrite offsets are computed before the first approval, so a later rewrite in the same file can be skipped. Regenerate again after approving |
| An agent does not see the `acadus_*` tools | PyCharm: enable the bundled MCP Server plugin, turn the server on in **Settings > Tools > MCP Server** and reconnect the agent. VS Code: run **Acadus: Connect Agents**, then restart the agent session. Codex reads the token from `ACADUS_MCP_TOKEN`, so start it in a VS Code terminal of the window, or set the variable yourself. There is no Start or Stop command for the extension's MCP server. **Acadus: Rotate MCP Token** replaces the token |
| Long agent calls time out | Regenerating, compiling, migrating and syncing can take minutes. Raise the client's tool timeout (Claude Code reads `MCP_TOOL_TIMEOUT`, in milliseconds) |
| A job fails naming an engine and a role | The engine is not installed, cannot start, or cannot do what the role needs (an agentic role on `openai-compatible` or `vscode-lm`). Change the engine in the agent settings. See [Settings](../ide/settings.md#agents) |
| "Configure Agent Roles" or "Set Overleaf Token" has no command (VS Code) | The role table is the setting `acadus.agents.roles`. The Overleaf token is set when connecting |
| A knowledge base problem | See [Knowledge base](../ide/knowledge-base.md) and [Knowledge base troubleshooting](../kb/troubleshooting.md) |
| Open Knowledge Base does not report an empty command prefix or a plain `http` server address first (VS Code) | Check the **Connection** settings. A command connection needs a command prefix and a plain `http` address is only accepted for `localhost` |

## Programs are not found

| Symptom | Cause and fix |
|---|---|
| A program works in your terminal and Acadus cannot find it (VS Code) | VS Code gives the extension host the environment it resolved at start. Start VS Code from a terminal (`code .`), or restart it after changing your shell profile. With remote development install the program on the remote machine |
| Acadus starts no programs and ignores executable paths (VS Code) | The workspace is not trusted. Run **Workspaces: Manage Workspace Trust** |
| Python tools are on `PATH` but not found | Acadus looks on `PATH`, `~/.local/bin` (where `uv tool install` puts them) and the project's `.venv/bin` |

## Overleaf

| Symptom | Cause and fix |
|---|---|
| Pull or push asks for a token again | Tokens are per IDE (PyCharm password safe, VS Code secret storage). Connect once in each IDE |
| The git operation fails at once with an authentication error | The token is missing or wrong. Git runs with prompts off. Reconnect with a valid Overleaf git token |
| `Overleaf is not connected` | No remote URL is set. Run **Connect to Overleaf...** |
| `Nothing was pushed: N file(s) changed both here and on Overleaf` | A conflict. Run **Pull from Overleaf** and resolve it in the review (see [Overleaf git sync](overleaf-git-sync.md#conflicts)) |
| `A collaborator pushed to Overleaf while this push was in progress, and retrying didn't resolve it. Please try Push again.` | The remote moved three times during one push. Push again |
| A file named `<name>.overleaf.<ext>` appeared next to a figure or other binary file | The file changed on both sides. Acadus keeps your file and saves the Overleaf bytes under that name until you choose. Run **Pull from Overleaf** and pick **Keep my version** or **Take the Overleaf version**. The copy is deleted when you decide (see [binary files](overleaf-git-sync.md#binary-files)) |
| A push sends nothing and the message names a binary file | A binary conflict is still open. Resolve it as above, or with `acadus_overleaf_resolve_conflicts` using `keep_local` or `take_overleaf`, then push again |
| Pulls and pushes fail after an interrupted sync | Acadus resets the shadow clone at the start of every sync, so the next attempt recovers on its own. If it still fails, read the git error in the message; the cause is then outside the clone (token, network, `git` missing) |
| Figures do not reach Overleaf | A figure outside the synced folder is not included. See the sync root in [Overleaf git sync](overleaf-git-sync.md). The Overleaf MCP server cannot upload figures either |
| Nothing syncs in an untrusted workspace (VS Code) | Acadus starts no programs there. Trust the workspace |

## References and Zotero

| Symptom | Cause and fix |
|---|---|
| `Could not reach Zotero at <url>...` | Zotero is not running, or **Allow other applications on this computer to communicate with Zotero** is off in Zotero's Settings > Advanced, or the base URL is wrong. With remote development forward the port |
| A group library is missing | Add its numeric id to the additional group ids |
| `Citation key '<key>' already exists in <bib> and isn't tracked by Acadus` | The cite key belongs to a hand-written entry. Rename one of them |
| An entry is flagged `modified externally` or `deleted externally` | Resolve it in the review (see [References and Zotero](references-and-zotero.md#conflicts-in-the-bib-file)) |
| Cite keys do not complete in `\cite{}` | Not implemented in either IDE |
| `.acadus/zotero-references.json` was emptied (PyCharm) | An older plugin read a file with extra fields as empty. Restore it from git. The VS Code extension keeps the extra fields |

## Templates

| Symptom | Cause and fix |
|---|---|
| The template migration modal does not proceed when you press Enter (VS Code) | **Cancel** is the default button, so that Enter never proceeds. Choose **Proceed Anyway** |
| The migrated manuscript does not compile | The review header says so. Reject the changes you do not want, or discard and prepare again with another engine or model (`template-migration` role) |
| A closed review tab changed nothing (VS Code) | Closing the tab counts as Discard |
| A review was lost after a restart | Pending reviews, rewrites and template migrations an agent started live in memory. Prepare again |

## Known limitations

| Limitation | Detail |
|---|---|
| Includes are resolved statically | `\include{}`, `\input{}`, `\subfile{}` and `\import{}` are followed as written. Computed paths or includes inside complex conditionals can be missed. The compile check errs toward compiling too often, never too rarely |
| Hidden folders are not searched for `.tex` files (VS Code) | The list of `.tex` files leaves out what `files.exclude` and `search.exclude` hide, and `node_modules`, virtual environments and `.git` |
| Rewrites see one paragraph | The paragraph around the binding, in both IDEs. `acadus.ai.context` does not change that in regeneration |
| SyncTeX highlights can be a line off | See above |
| Pending reviews live in memory | Proposed rewrites, Overleaf conflicts and template migrations started by an agent are lost when the IDE restarts. Regenerating, pulling or preparing again recreates them |
| Virtual workspaces are not supported (VS Code) | Acadus needs files on disk and local processes. Remote development over SSH, WSL and containers works, since the extension runs on the remote machine |
| Closing a review tab discards it (VS Code) | The review editor counts a closed tab as **Discard** and writes nothing |
| No cite-key completion | Neither IDE completes cite keys |
| Initialize `requirements.txt` line | It appends an `acadus-exp` requirement unless a line already names it. Edit the line if you install acadus-exp from PyPI |

## Questions

**Can I use Acadus without an API key?** Yes. The default Claude Code CLI backend needs none, and without any backend rewrites fall back to replacing the number. Provenance tracking works the same either way.

**Can I use a local model?** Yes. Use the `http` backend pointed at a local Ollama or LM Studio endpoint, with any non-empty API key (see [Settings](../ide/settings.md#the-acadusconf-files)). In VS Code the `vscode-lm` engine can also use a language model that another extension offers, for completion jobs.

**What if I delete `.acadus/graph.json`?** Acadus rebuilds the graph from the manifest at the next start. The fingerprints are lost, so every artifact shows as never produced until it is regenerated.

**Does the extension work with LaTeX Workshop installed?** Acadus does not replace it and needs no other extension. Both can compile. See the keybinding entry above.

**Is Acadus on a marketplace?** No. It is released as a plugin ZIP and a VSIX on GitHub (see [Getting started](../ide/getting-started.md#install)).
