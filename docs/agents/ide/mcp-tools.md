---
title: MCP tools
order: 250
description: The acadus_* MCP tools that the JetBrains plugin and the VS Code extension expose to agents, with arguments, results, confirmations and error cases.
section: IDE plugins
---

The JetBrains plugin and the VS Code extension expose `acadus_*` tools to AI agents: 85 in both, and 6 [diagram tools](#diagrams) and 7 [slide tools](#slides) in VS Code only. An agent connected to the IDE can do what a person does from the Acadus menus, tabs and settings: inspect provenance, declare artifacts, regenerate stale results, review prose rewrites, compile the manuscript, sync with Overleaf, manage references, run experiments, plan and implement ideas, and change settings. This page is the reference for every tool. [Agent jobs](agents.md) covers the jobs Acadus itself starts, and [Settings](settings.md) covers the settings the tools read and write.

A third server, the IDE-independent `acadus mcp` of the headless CLI, offers 81 of these tools without an IDE, and 87 with the diagram package `@acadus-io/tikz`. It is described in [Headless CLI](../integrations/headless-cli.md). The knowledge base and experiment runner have their own servers: [acadus-kb MCP](../kb/mcp.md) and [acadus-exp MCP](../exp/mcp.md).

## How the server starts and how an agent connects

### PyCharm

The tools are registered as MCP toolsets of the IDE's bundled MCP Server plugin (`com.intellij.mcpServer`), through the optional plugin descriptor `acadus-mcp.xml`. There is no separate Acadus server.

1. Enable the bundled **MCP Server** plugin (Settings > Plugins). Without it Acadus registers no tools.
2. Enable the server in **Settings > Tools > MCP Server**. The same page can write the client configuration for Claude Code and other agents.
3. In the agent, list the MCP tools. In Claude Code, `/mcp` shows the connected servers.

The IDE's server serves every open project. It takes the project of a call from the client's project path, and asks when several projects are open and the client named none. The server adds an optional `projectPath` argument to every tool; the Kotlin signatures do not declare it. The IDE's MCP server must be running for an `implement` job to receive the Acadus tools (see [Implementation plans](implementation-plans.md)).

Confirmations are Acadus's own Allow or Deny dialogs. The MCP Server plugin's **brave mode** skips them, as it does for the IDE's terminal tool. Acadus reads that setting by reflection. When it cannot be read, Acadus asks.

### VS Code

VS Code has no MCP server to extend, so the extension runs one.

| Property | Value |
|---|---|
| Transport | Stateless Streamable HTTP at `http://127.0.0.1:<port>/mcp` (a new protocol server for each POST, no session ids; GET and DELETE answer 405) |
| Interface | `127.0.0.1` only. A request with an `Origin` header gets 403 `Origin not allowed`, and a `Host` other than `127.0.0.1:<port>` or `localhost:<port>` gets 403 `Host not allowed` |
| Authentication | `Authorization: Bearer <token>` on every request, otherwise 401 `Unauthorized` with `WWW-Authenticate: Bearer realm="acadus"`. The token is 32 random bytes, base64url, compared in constant time |
| Body limit | 4 MiB (413 above that, 400 `Parse error` for invalid JSON, 404 for any path but `/mcp`) |
| Scope | One server per VS Code window, shared by all workspace folders of the window. In a remote window the server and the agents run on the remote machine |
| Server name | `acadus`, so Claude Code lists the tools as `mcp__acadus__acadus_status` and so on |
| Port | The port is kept in workspace state across reloads when it is free, otherwise a free port is chosen |
| Token | Kept in VS Code secret storage under `acadus.mcp.token:<workspace key>` and reused across reloads |
| Minimum VS Code | 1.101 |
| Cancellation | A client that sends `notifications/cancelled` for an in-flight call stops it. A cancellable progress notification titled "Acadus: ..." also shows what the agent started |

The server starts with the extension. Three ways connect an agent:

- **Acadus: Connect Agents** (`acadus.mcp.connectAgents`, also the **Connect agents** link of the Overview) asks which agents to connect. For Claude Code it writes `projects["<project>"].mcpServers.acadus` in Claude Code's own configuration file (`~/.claude.json`, or `.claude.json` in `CLAUDE_CONFIG_DIR`) as an HTTP server with the literal bearer token, so the entry is private to the user and never in a committed `.mcp.json`. The file is replaced atomically and keeps its permissions (a new one is mode 0600). A file that is not a JSON object is left alone and reported. For Codex it runs `codex mcp remove acadus` and then `codex mcp add acadus --url <url> --bearer-token-env-var ACADUS_MCP_TOKEN`, which Codex keeps for all projects. Codex reads the token from the variable, so start it in an integrated terminal of the window or export `ACADUS_MCP_URL` and `ACADUS_MCP_TOKEN` where you start it.
- GitHub Copilot and the other VS Code agents need no step. The extension registers the server as an MCP server definition provider (`acadus.mcpServers`), VS Code lists it under **MCP: List Servers**, and the token is added when VS Code resolves the definition.
- Integrated terminals of the window get `ACADUS_MCP_URL` and `ACADUS_MCP_TOKEN` (not persistent across reloads).

**Acadus: Rotate MCP Token** (`acadus.mcp.rotateToken`) makes a new token. The old one answers 401 from then on, so run Connect Agents again.

The setting `acadus.mcp.braveMode` (boolean, default false, scope `machine`) skips the confirmations. Only the user value counts. A value in `.vscode/settings.json` is ignored, so a repository cannot switch it on.

With several workspace folders every tool accepts `projectPath`, an absolute path of a folder or of any path inside it. Without it the call uses the only folder, else the folder that contains the active editor's file. Errors: `projectPath must be an absolute path, not '<path>'. Open projects: ...`, `No open Acadus project contains '<path>'. Open projects: ...`, `Several Acadus projects are open: .... Pass projectPath.`, and `No Acadus project is open. Open a folder that contains .acadus/manifest.yaml, or run Acadus: Initialize Research Project.`

In an untrusted workspace Acadus starts no programs, so tools that run programs fail until the workspace is trusted.

## Which tools exist where

85 tools exist in both IDEs with the same names, arguments and result fields. The 6 `acadus_tikz_*` tools exist in VS Code and in `acadus mcp` with [`@acadus-io/tikz`](../integrations/headless-cli.md#diagram-editing), and the JetBrains plugin does not have them yet. The 7 `acadus_slides_*` tools exist in VS Code and in `acadus mcp`, and the JetBrains plugin does not have them. The argument schemas of the shared tools come from one source, `vscode/tools/parity/mcp-tools.json`, which `vscode/tools/parity/extract-mcp-tools.mjs` generates from the Kotlin toolsets. The diagram and slide tools are declared by hand in `vscode/tools/parity/mcp-tools-vscode.json`. `acadus mcp` serves 87 of the 98 and leaves out 11 that need an IDE ([Headless CLI](../integrations/headless-cli.md#mcp-defaults)). These points differ.

| Aspect | PyCharm | VS Code |
|---|---|---|
| Server | The IDE's built-in MCP server | The extension's own HTTP server |
| `projectPath` | Added by the IDE server to every tool | Declared on every tool |
| Confirmation switch | MCP Server plugin brave mode | `acadus.mcp.braveMode` |
| `acadus_update_setting` keys | Change IDE settings or project settings | Map to `acadus.*` VS Code settings (see below) |
| `acadus_agent_engines` | `claude-cli`, `codex-cli`, `openai-compatible` | Also `vscode-lm` while VS Code offers a language model |
| `acadus_set_secret` answer | `Stored <name> in the IDE password safe.` | `Stored <name> in VS Code's secret storage.` |
| Wording of "change the runner" in errors | `Settings > Tools > Acadus` | `VS Code setting acadus.runner.kind` |
| Tools given to an `implement` job | The IDE server URL, no credentials | The extension server, token in the job's environment |

## Calling conventions

- **Names.** Every tool name starts with `acadus_`. Argument names are camelCase.
- **Arguments.** An optional argument can be omitted. In VS Code an explicit `null` for a nullable argument counts as omitted, unknown argument names are ignored, and a missing required argument or a wrong type is a protocol error (invalid params) such as `Invalid arguments for acadus_list_runs: limit must be an integer, not a string.`
- **Results.** A tool that returns an object answers with that object (see [Result types](#result-types)). `acadus_read_run_log` and `acadus_set_secret` answer with plain text.
- **Failures.** A failure the agent should read comes back as a tool error with the message verbatim. In VS Code that is a result with `isError: true`. An unexpected failure is `Acadus failed: <message>` and is logged. Failures that are part of the work (a rewrite whose passage changed, an Overleaf conflict, a failed bibliography entry) are normal results with a flag such as `applied: false`, `success: false` or `supported: false`, not tool errors.
- **Confirmation.** A tool that runs project code, spends money, writes into the knowledge base or publishes outside the project shows an Allow or Deny prompt in the IDE. Declining fails the call with `The user declined: <what>.` (the title without the `Acadus: ` prefix). In VS Code, if the client cancels while the prompt is open, a later Allow does not run the action, and the call fails with `The request was cancelled while the confirmation was open, so nothing was run.` Brave mode skips every prompt.
- **Long operations.** Running producers, compiling, template migration, experiments, syncs and implement jobs wait until they finish, which can take minutes. A cancellable IDE progress indicator shows them, and cancelling the call stops the work. If the client gives up early, raise its tool timeout (Claude Code reads `MCP_TOOL_TIMEOUT`, in milliseconds).
- **Session state.** Pending rewrites (`rw1`, `rw2`, ...), outstanding Overleaf conflicts and the one pending template migration live in memory, per project. A restart of PyCharm or a reload of the VS Code window clears them. Pulling, regenerating or preparing again recreates them. In VS Code, rewrites proposed through the tools do not appear in the review editor.
- **Paths.** File arguments are project-relative and resolved inside the project. Anything that escapes it fails with `Path '<path>' is outside the project directory.` The one exception is the folder `acadus_kb_link` points at. Overleaf conflict paths resolve inside the sync root.
- **Initialized project.** Tools marked "needs an initialized project" fail with `This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.` when the project has no `.acadus/` directory. Other messages shared by many tools: `This project has no base directory on disk.` (PyCharm, for a project without a folder) and `The manifest could not be updated: <reason>. Fix .acadus/manifest.yaml and retry.` (a manifest write over an unreadable manifest).
- **Secrets.** No tool returns a secret. `acadus_get_settings` and `acadus_kb_status` only say whether one is stored.
- **Cost.** Tools marked "can start a model or agent call" spend subscription use or money. Those that ask first name the cost in the prompt.

The prose of the tool descriptions that agents see is the `description` of each tool in the MCP `tools/list` answer. This page paraphrases them and adds the arguments, result shapes and error cases from the code.

## Tools by area

The "Required" column says whether the argument must be given. "Default" is what the server fills in when it is omitted.

### Overview and provenance

#### `acadus_status`

Entry point. Reports whether the project is initialized, the manifest and manuscript locations, counts of producers, artifacts and bindings, stale artifacts, manifest and binding problems, whether the PDF matches the manuscript, whether Overleaf is connected, the number of pending rewrites, onboarding progress, a summary of the knowledge base, and suggested next steps. Works before initialization (then `acadusEnabled` is false). With `reindex` it rebuilds the provenance graph from the manifest, run records and `.tex` files and recomputes staleness first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `reindex` | boolean | no | false | Rebuild the provenance graph from the manifest, run records and .tex files first (what the Reindex action does). |

Result: `AcadusStatus` with `acadusEnabled`, `projectDir`, `manifestPath`, `manuscriptRoot`, `rootDocument`, `paperTemplate`, `producerCount`, `artifactCount`, `bindingCount`, `staleArtifacts`, `problems`, `pdfCurrent`, `overleafConnected`, `pendingRewrites`, `onboarding`, `nextSteps`, `knowledgeBase`, `textRules` (the number of [text rules](../manuscript/text-rules.md) per state, or null).

Behavior: no confirmation; read only.

#### `acadus_list_artifacts`

Lists declared artifacts with their producer, freshness status (`fresh`, `input_changed`, `output_missing`, `never_produced`, `value_mismatch`, `output_drifted`, `fingerprint_version`), the formatted current value of value artifacts, every manuscript binding (file and line) and the LaTeX snippet that binds the artifact.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `producerId` | string | no | none | Only artifacts of this producer. |
| `staleOnly` | boolean | no | false | Only artifacts that are not fresh. |

Result: `ArtifactList` with `artifacts`.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- Unknown producer '`<id>`'. acadus_list_producers lists the declared producers.

#### `acadus_list_producers`

Lists producers with script, interpreter, inputs, args, env, cwd, artifacts, downstream producers in the dependency graph, the commit and time of the last production, the stale artifacts, and (with acadus-exp) `runKind`, default `target` and parameter names.

Arguments: none.

Result: `ProducerList` with `producers`.

Behavior: no confirmation; read only; needs an initialized project.

#### `acadus_explain_freshness`

Explains why a producer's artifacts are fresh or stale: the current hash of each input file and of the script, whether the combined inputs hash matches the one recorded at the last run, and the status of each artifact.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `producerId` | string | yes |  | Producer id. |

Result: `FreshnessReport` with `producerId`, `inputs`, `inputsHashMatches`, `recordedInputsHash`, `currentInputsHash`, `artifacts`, `lastProduced`.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- Unknown producer '`<id>`'. acadus_list_producers lists the declared producers.

#### `acadus_list_bindings`

Lists manuscript bindings (`\acadusvalue{id}` macros and `% acadus:figure id=X` comments) with file and line, declared artifacts that nothing in the manuscript binds, and bindings whose id is not declared in the manifest.

Arguments: none.

Result: `BindingsReport` with `bindings`, `unboundArtifacts`, `unknownIds`.

Behavior: no confirmation; read only; needs an initialized project.

#### `acadus_verify_values`

Claim grounding. Compares each value artifact's current output with the text last propagated into the manuscript and lists every binding where they disagree.

Arguments: none.

Result: `ValueMismatches` with `mismatches`.

Behavior: no confirmation; read only; needs an initialized project.

#### `acadus_list_runs`

Run history of producers, newest first: state (`queued`, `running`, `finished`, `failed`, `cancelled`, `lost`), runner, environment kind, exit code, timing, and whether stdout and stderr logs exist. `limit` is not range-checked: values outside 1 to 200 are clamped.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `producerId` | string | no | none | Only runs of this producer. |
| `limit` | integer | no | `20` | Maximum number of runs, 1 to 200. |

Result: `RunList` with `runs`.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- Unknown producer '`<id>`'. acadus_list_producers lists the declared producers.

#### `acadus_read_run_log`

Returns the last `maxChars` characters of a recorded run's stdout or stderr as plain text (a leading ellipsis marks truncation).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `runId` | string | yes |  | Run id from acadus_list_runs. |
| `stream` | string | no | `"stderr"` | 'stderr' or 'stdout'. |
| `maxChars` | integer | no | `20000` | Maximum characters to return, taken from the end. |

Result: plain text.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- Invalid run id '`<id>`'. (the id contains `/`, `\` or `..`)
- No run '`<id>`'. acadus_list_runs lists run ids.
- Run '`<id>`' has no readable record: `<reason>`
- Unknown stream '`<s>`'. Use 'stdout' or 'stderr'.

### Manifest

#### `acadus_detect_artifacts`

Scans a script for calls that write outputs with a relative path literal and suggests artifact ids and kinds, as Register as Producer does. The language comes from the extension: Python (`.py`, `savefig`, `to_csv`, `json.dump` and similar), R (`.R`, `.r`), Julia (`.jl`), MATLAB and Octave (`.m`) and Stata (`.do`). The calls recognised in the last four are listed in [Detection in other languages](../manuscript/artifacts-and-bindings.md#detection-in-other-languages). Detection is name-based, so review the suggestions before registering them.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `script` | string | yes |  | Project-relative path of the script (`.py`, `.R`, `.r`, `.jl`, `.m` or `.do`). |

Result: `DetectedArtifacts` with `script`, `artifacts`.

Behavior: no confirmation; read only.

Errors:
- Script '`<path>`' does not exist.
- Output detection understands Python (.py), R (.R, .r), Julia (.jl), MATLAB and Octave (.m) and Stata (.do) scripts; '`<path>`' is none of those.
- Script '`<path>`' is not visible to the IDE. (PyCharm)

#### `acadus_declare_artifact`

Declares one artifact in `.acadus/manifest.yaml` under the producer of a script, creating the producer when needed. A value artifact needs a `selector` into its output file: `$.key.sub[0]` for JSON or `csv:col=<name|index>,row=<index|last>` for CSV. The optional `format` (`.2f`, `.1%` or a printf pattern) controls how the value is rendered. Writes the manifest and rebuilds the graph synchronously. Returns the snippet that binds the artifact.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `script` | string | yes |  | Project-relative path of the producing script. |
| `artifactId` | string | yes |  | Artifact id: letters, digits and underscores. |
| `kind` | string | yes |  | 'figure' or 'value'. |
| `path` | string | yes |  | Project-relative path of the output file the script writes. |
| `producerId` | string | no | none | Producer id; defaults to the script's file name without extension. |
| `selector` | string | no | none | Selector into the output file, required for value artifacts. |
| `format` | string | no | none | Display format for value artifacts. |
| `extraInputs` | string[] | no | empty list | Extra input files or globs of the producer, used only when the producer is new. |

Result: `ManifestWriteReport` with `producerId`, `createdProducer`, `addedArtifactIds`, `bindingSnippets`, `problems`.

Behavior: no confirmation; changes the project, settings or an external system; needs an initialized project.

Errors:
- Script '`<path>`' does not exist.
- Unknown artifact kind '`<kind>`'. Use 'figure' or 'value'.
- Artifact id '`<id>`' may only contain letters, digits and underscores (the manuscript macros only match those).
- The manifest could not be updated: `<reason>`. Fix .acadus/manifest.yaml and retry.

#### `acadus_register_producer`

Registers a script as a producer with its artifacts. Without explicit `artifacts` it registers every output `acadus_detect_artifacts` finds. For an existing producer id only the artifacts are merged in. A Python script is written as `script:`. An R, Julia, MATLAB/Octave or Stata script is written as a `run:` block of the matching kind (`r`, `julia`, `matlab` or `octave`, `stata`), and the manifest is raised to version 2. A `.m` script is `matlab` unless the setting `acadus.languages.mPreference` is `octave`. `args`, `env` and `cwd` are not settable here; edit `manifest.yaml`.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `script` | string | yes |  | Project-relative path of the script. |
| `producerId` | string | no | none | Producer id; defaults to the script's file name without extension. |
| `artifacts` | ArtifactSpec[] | no | none | Artifacts to declare; omit to use the detected outputs. |
| `inputs` | string[] | no | empty list | Input files or globs whose changes make the artifacts stale. |
| `interpreter` | string | no | none | Interpreter path; omit to use the project's Python SDK, or the language's usual interpreter for an R, Julia, MATLAB, Octave or Stata script. |

Result: `ManifestWriteReport` with `producerId`, `createdProducer`, `addedArtifactIds`, `bindingSnippets`, `problems`.

Behavior: no confirmation; changes the project, settings or an external system; needs an initialized project.

Errors:
- Script '`<path>`' does not exist.
- No outputs were detected in '`<path>`'. Pass the artifacts explicitly (id, kind, path, and a selector for values).
- The manifest could not be updated: `<reason>`. Fix .acadus/manifest.yaml and retry.

### Regeneration and rewrites

#### `acadus_regenerate`

Reruns one producer's script, records the run, propagates the new values into the generated values file and refreshes staleness. `ruleProblems` names the sentences that the new values make false. Rewrites come back only when a setting asks for them (`rulesOnBroken` or `rewriteOnRegenerate`), with ids (`rw1`, `rw2`, ...), and are never applied automatically. Pass `producerId` or `artifactId`. The run goes through the runner of the project settings (acadus-exp or the built-in runner) and each run report names it. `target` and `params` need acadus-exp. The confirmation comes after the runner, target and producer checks pass and before any run starts.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `producerId` | string | no | none | Producer to rerun. |
| `artifactId` | string | no | none | Alternatively, an artifact whose producer should rerun. |
| `target` | string | no | none | acadus-exp target to run on; see acadus_targets. Default: the producer's or the configured default target. |
| `params` | map of string | no | none | acadus-exp parameter overrides, parameter name to value, checked against the producer's declared params. |

Result: `RegenerationReport` with `runs`, `proposedRewrites`, `remainingStale`, `ruleProblems` (the [text rules](#text-rules) that the values break or that cannot be tested).

Behavior: asks the user first when: after the runner/target check and producer resolution have passed; before any run starts (skipped in brave mode); changes the project, settings or an external system; can start a model or agent call; needs an initialized project.

Errors:
- Pass producerId or artifactId.
- Unknown producer '`<id>`'. acadus_list_producers lists the declared producers.
- Unknown artifact '`<id>`'. acadus_list_artifacts lists the declared artifacts.
- A target or parameters need the acadus-exp runner, and this project uses the built-in runner (PyCharm: Settings > Tools > Acadus; VS Code: the setting acadus.runner.kind).
- The user declined: regenerate '`<id>`'.

#### `acadus_regenerate_all_stale`

Reruns every producer with stale artifacts plus the affected downstream producers, in dependency order. Downstream producers of a failed one are skipped with a reason in `notRunReason`. Returns per-producer results, the proposed rewrites and what is still stale.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `target` | string | no | none | acadus-exp target to run every producer on; see acadus_targets. Default: each producer's own. |

Result: `RegenerationReport` with `runs`, `proposedRewrites`, `remainingStale`, `ruleProblems` (the [text rules](#text-rules) that the values break or that cannot be tested).

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system; can start a model or agent call; needs an initialized project.

Errors:
- A target or parameters need the acadus-exp runner, and this project uses the built-in runner (PyCharm: Settings > Tools > Acadus; VS Code: the setting acadus.runner.kind).
- The user declined: regenerate all stale artifacts.

#### `acadus_propagate_from_outputs`

Adopts a producer's outputs as they are on disk without running its script (for results made elsewhere, such as a cluster or CI): rehashes them, writes the values file and records a fresh fingerprint. Proposes no rewrites. No confirmation.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `producerId` | string | yes |  | Producer whose current outputs to adopt. |

Result: `RegenerationReport` with `runs`, `proposedRewrites`, `remainingStale`, `ruleProblems` (the [text rules](#text-rules) that the values break or that cannot be tested).

Behavior: no confirmation; changes the project, settings or an external system; needs an initialized project.

Errors:
- Unknown producer '`<id>`'. acadus_list_producers lists the declared producers.

#### `acadus_list_pending_rewrites`

Lists proposed prose rewrites from `acadus_suggest_wording` and earlier regenerations that are neither applied nor discarded. Rewrites live in memory, so a restart (PyCharm) or window reload (VS Code) clears them.

Arguments: none.

Result: `PendingRewrites` with `rewrites`.

Behavior: no confirmation; read only.

#### `acadus_apply_rewrite`

Applies a proposed rewrite to the manuscript, the equivalent of approving it in the review dialog. `replacementText` writes the agent's own version of the passage instead. When the passage changed since the proposal the result is `applied: false` with a `reason`, not an error.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `rewriteId` | string | yes |  | Rewrite id from a regeneration result or acadus_list_pending_rewrites. |
| `replacementText` | string | no | none | Text to write over the original passage instead of the proposal. |

Result: `RewriteDecision` with `rewriteId`, `applied`, `reason`.

Behavior: no confirmation; changes the project, settings or an external system.

Errors:
- No pending rewrite '`<id>`'. acadus_list_pending_rewrites lists them.

#### `acadus_discard_rewrite`

Discards a proposed rewrite without touching the manuscript. `rewriteId` `all` discards every pending rewrite.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `rewriteId` | string | yes |  | Rewrite id, or 'all'. |

Result: `RewriteDecision` with `rewriteId`, `applied`, `reason`.

Behavior: no confirmation; read only.

Errors:
- No pending rewrite '`<id>`'. acadus_list_pending_rewrites lists them.

### Text rules

A [text rule](../manuscript/text-rules.md) is a comment such as `% acadus:holds acc_ours > acc_base` above the sentence that claims it. An agent writes the comment into the `.tex` file like any other text.

#### `acadus_check_rules`

Tests every rule of the manuscript against the current result files, without a model call. States are `holds`, `broken`, `cannot_check`, `needs_review` and `invalid`.

Arguments: none.

Result: `RuleCheckReport` with `rules` and `problem` (why `.acadus/rules.json` could not be read, or null).

Behavior: no confirmation; read only; needs an initialized project.

#### `acadus_accept_rules`

Records that the person agrees that rules say what their sentences claim, for the sentences as they are now.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `rules` | array of `{file, line}` | yes |  | The rules, by file and line as `acadus_check_rules` returns them. |

Result: `AcceptedRules` with `accepted`. A rule that changed while the prompt was open is left out.

Behavior: asks the person, with every rule and its sentence in the prompt; writes `.acadus/rules.json`; needs an initialized project.

Errors:
- Pass at least one rule.
- No rule that can be accepted at `<file>`:`<line>`. acadus_check_rules lists the rules.

#### `acadus_check_text`

Has the model of the `text-check` role read the paragraphs that use tracked values and propose a rule for each claim it finds, about 15 paragraphs in a call. Only paragraphs whose text or values changed since they were last read are sent. See [Check text](../manuscript/text-rules.md#check-text).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | no | empty | One `.tex` file, relative to the project. Blank reads the whole manuscript. |

Result: `TextCheckInfo` with `findings` (every open finding: `id`, `file`, `line`, `sentence`, `rule`, `claim`, `state`, `values`), `paragraphs`, `read`, `calls`, `unusable` and `failures`. The state is `holds`, `broken` or `cannot_check` for a proposed rule, tested by Acadus, and `unverified` for a claim that the model calls false and that no rule can state.

Behavior: no confirmation; writes only its cache, `.acadus/text-check.json`; calls a model; needs an initialized project.

Errors:
- The AI backend is set to none, so no text is sent to a model. This is the default of `acadus mcp`, where the agent reads the text itself.
- `<file>` is not a .tex file of this project.

#### `acadus_apply_rules`

Writes proposed rules above their sentences and records them as accepted.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `ids` | array of strings | yes |  | Ids of the findings whose rules to write. |
| `dismissIds` | array of strings | no | `[]` | Ids of the findings the person turned down. They are not proposed again. |

Result: `AppliedRulesInfo` with `applied`, `skipped` (`id`, `reason`) and `dismissed`.

Behavior: asks the person, with every rule and its sentence in the prompt; writes `.tex` files and `.acadus/rules.json`; needs an initialized project.

Errors:
- Pass at least one id.
- No open finding '`<id>`'. acadus_check_text lists them.
- '`<id>`' has no rule to write. Fix its sentence, or pass it in dismissIds.
- '`<id>`' is in both lists.

#### `acadus_suggest_wording`

Has the model of the `rewrite` role suggest new wording for sentences whose rule is broken, about 15 sentences in a call. Each proposal has the corrected sentence and the rules that state its new claims, and Acadus has tested that these hold. The proposals wait as pending rewrites for `acadus_apply_rewrite` or `acadus_discard_rewrite`. See [Suggested wording](../manuscript/text-rules.md#suggested-wording).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `rules` | array of `{file, line}` | no | `[]` | The broken rules, by file and line as `acadus_check_rules` returns them. Empty means every broken rule. |

Result: `SuggestedWordingInfo` with `rewrites` and `failures` (each sentence without a proposal, as `file:line: reason`). A new proposal for a sentence replaces the one that waits.

Behavior: no confirmation; writes nothing; calls a model; needs an initialized project.

Errors:
- The AI backend is set to none, so no text is sent to a model. This is the default of `acadus mcp`, where the agent rewords the sentence itself.
- No broken rule at `<file>`:`<line>`. acadus_check_rules lists the rules.

### Comments

[Comment threads](../manuscript/comments.md) on the manuscript. What these tools write is marked as from an agent. Resolving, reopening, editing and deleting are for people, and no tool does them.

#### `acadus_comments_list`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | no | `""` | Only the threads of this `.tex` file, relative to the project. |
| `threadId` | string | no | `""` | Only this thread, open or resolved. |
| `includeResolved` | boolean | no | `false` | Also list resolved threads. |

Result: `CommentThreadList` with `threads` and `problems` (comment files that could not be read).

Behavior: no confirmation; read only; needs an initialized project.

#### `acadus_comments_start`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | yes |  | The `.tex` file, relative to the project. |
| `quote` | string | yes |  | The passage, as the file has it. Line breaks count as spaces. |
| `text` | string | yes |  | The comment. |
| `occurrence` | integer | no | null | Which passage, from 1, when the file has it several times. |

Result: `CommentThreadInfo`.

Behavior: no confirmation; adds one file under `.acadus/comments/`; needs an initialized project.

Errors: the file does not contain the text, or contains it several times and no `occurrence` picks one.

#### `acadus_comments_reply`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `threadId` | string | yes |  | The thread, by its `id`. |
| `text` | string | yes |  | The reply. |

Result: `CommentThreadInfo`.

Behavior: no confirmation; adds one file under `.acadus/comments/`. A reply to a resolved thread leaves it resolved.

Errors: `No comment thread has the id '<id>'.`

### Runner and targets

#### `acadus_targets`

Lists the acadus-exp targets with host, scheduler and environment kinds, validity and the default. With the built-in runner it fails; with acadus-exp missing it fails with the install command.

Arguments: none.

Result: `TargetsReport` with `runner`, `targets`, `defaultTarget`, `problems`, `note`.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- Targets need the acadus-exp runner, and this project uses the built-in runner (PyCharm: Settings > Tools > Acadus; VS Code: the setting acadus.runner.kind).
- acadus-exp was not found. Install it with: uv tool install `<acadus-exp source>`

#### `acadus_check_target`

Runs acadus-exp's checks of one target against this machine and, for an ssh target, the host (connection, work directory, tools, environment). Each check is `ok`, `warning` or `failed` with a message. An empty name means the default target. It may connect to the host, so it asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `target` | string | no | none | Target name from acadus_targets; empty for the default target. |

Result: `TargetCheckReport` with `target`, `ok`, `failed`, `warnings`, `checks`.

Behavior: asks the user first (skipped in brave mode); read only; needs an initialized project.

Errors:
- Targets need the acadus-exp runner, and this project uses the built-in runner (PyCharm: Settings > Tools > Acadus; VS Code: the setting acadus.runner.kind).
- acadus-exp was not found. Install it with: uv tool install `<acadus-exp source>`
- The target check did not run: `<reason>`
- The user declined: check target.

### Manuscript

#### `acadus_compile_manuscript`

Compiles the root document with the configured LaTeX engine and waits. Returns success, exit code, duration, root document, PDF path, errors and warnings with file and line, and the output tail. Records the compile, so the PDF counts as current afterwards. No confirmation.

Arguments: none.

Result: `CompileReport` with `success`, `exitCode`, `durationMs`, `rootDocument`, `pdfPath`, `errors`, `warnings`, `warningCount`, `outputTail`.

Behavior: no confirmation; changes the project, settings or an external system.

Errors:
- No LaTeX root document found (a .tex file with \documentclass, or a '% !TEX root=' comment).
- A compile is already running; call acadus_compile_manuscript again once it finishes.

#### `acadus_submission_check`

Checks the manuscript against a venue's rules before submitting, as **Check Before Submission** does: `acadus-kb submit-check` plus the `results` findings of the project ([Submission check](../manuscript/submission-check.md)). It saves open documents and, unless `compile` is false, compiles when the PDF of the root document is missing or out of date.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `venue` | string | no | none | Venue id, such as `neurips-2026`. Default: guessed from the style file the manuscript loads. |
| `texFile` | string | no | none | Project-relative path of the main `.tex` file. Default: the root document. |
| `offline` | boolean | no | false | Look up the references in the cache only. |
| `compile` | boolean | no | true | Compile first when the PDF is missing or out of date. |

Result: `SubmissionCheckResult` with `status`, `venue`, `project`, `tex`, `files`, `pdf`, `warnings`, `findings`, `notes`, `not_checked`, `summary`, in the shape of the [report](../manuscript/submission-check.md#report). Findings are a normal result.

Behavior: no confirmation; writes build output when it compiles; starts no model; calls Crossref, OpenAlex and arXiv unless `offline` is true.

Errors:
- acadus-kb is not installed, does not run, or has no `submit-check` command.
- No LaTeX root document found (a .tex file with \documentclass, or a '% !TEX root=' comment).
- No such file: `<path>`
- Check Before Submission failed: `<reason>` (for example an unknown venue, or no venue and no venue style to guess from)

#### `acadus_bind_figure`

Binds a figure artifact to an existing `\includegraphics` line by inserting `% acadus:figure id=X` above it. Value artifacts are bound by writing `\acadusvalue{id}` in the text.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `texFile` | string | yes |  | Project-relative path of the .tex file. |
| `line` | integer | yes |  | 1-based line holding the \includegraphics command. |
| `artifactId` | string | yes |  | Id of a declared figure artifact. |

Result: `BindingInfo` with `artifactId`, `file`, `line`, `renderedText`.

Behavior: no confirmation; changes the project, settings or an external system; needs an initialized project.

Errors:
- '`<file>`' is not an existing .tex file.
- Line `<n>` is outside '`<file>`' (1 to `<last>`).
- Line `<n>` of '`<file>`' has no \includegraphics to bind.
- Line `<n>` of '`<file>`' is already bound: `<comment>`
- Unknown artifact '`<id>`'. acadus_list_artifacts lists the declared artifacts.
- '`<id>`' is a value artifact; bind it by writing \acadusvalue{`<id>`} in the text.

### Diagrams

These tools measure and edit TikZ pictures. They are in VS Code and, with the package `@acadus-io/tikz`, in `acadus mcp`. The JetBrains plugin does not have them. Lengths are in cm with y pointing up, and positions are the centres of elements. Measurements come from a TikZ engine that approximates TeX, so `acadus_tikz_render` is the reference for how a picture prints. The `tikz-diagrams` skill of the `acadus` plugin teaches the loop of inspecting, editing, rendering and looking.

An element is named by its node name or by the id `acadus_tikz_inspect` gave it. Ids belong to one state of the file. Node names stay.

Macros, `\foreach` loops, plots, grids and styles that would expand without end are cut off, with a diagnostic that names the cause. A picture that still takes more than 20 s to draw ends in an error, and the server goes on.

The engine reads the definitions of the paper's preamble, without redefinitions of the font size commands such as `\small`, which some venue styles define in terms of themselves.

#### `acadus_tikz_list`

Lists the pictures of the `.tex` and `.tikz` files of the project, or of one file.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | no |  | Only this file, relative to the project. |

Result: `pictures`, each with `file`, `picture` (from 0), `lines`, `caption` and `label` of the surrounding figure when there are any, `widthCm` and `heightCm`. Sizes are measured for the first 40 pictures.

#### `acadus_tikz_inspect`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | yes |  | The `.tex` or `.tikz` file. |
| `picture` | integer | no |  | Which picture, from 0. Needed when the file has several. |
| `columnWidthCm` | number | no |  | The printed width, when the preamble does not tell. |

Result: `hash` of the file, `widthCm`, `heightCm`, `columnWidthCm`, `icons` (name and id of each placed icon), `printScale` (of a `\resizebox` or `\scalebox` around the picture), `elements` (id, kind, `name`, `text`, `x`, `y`, `width`, `height`, `style`, `from`, `to`, `via`, `line`, `group`, `members` of a loop), `findings` and `engineProblems`.

A finding has `check`, `severity` (`problem`, `warning` or `note`), `message`, `elements`, `amount` and, when one operation removes it, `fix`.

| Check | What it reports |
|---|---|
| `too-wide` | The picture is wider than the column. |
| `overlap` | Two nodes overlap and neither contains the other. |
| `text-overflow` | A word wider than the node's text width, or text wider than the rectangle around it. |
| `line-through-node` | An arrow passes through a node it does not connect. |
| `small-text` | Text prints below 7 pt. It is a problem below 6 pt. |
| `nearly-aligned` | Two nodes are less than 1.5 mm off one row or column. |
| `uneven-gaps` | The gaps of a row or column differ without separating groups. |
| `greyscale` | Neighbouring fills of different hue look alike in greyscale. |
| `tight-padding` | The text of a bordered box is less than 2 pt from its sides or 1.5 pt from its top or bottom, as printed. |
| `crowded` | Two bordered boxes of different size or fill are less than 5 pt apart. |
| `small-arrowhead` | An arrowhead such as `Latex` or `Stealth` prints shorter than 3 pt. TikZ's `->` is not judged. |
| `thin-line` | A connector prints below 0.4 pt. Borders, grids and light guide lines are not judged. |

#### `acadus_tikz_edit`

Applies operations in order as one change, which is one undo step in an open editor. When an operation is refused, nothing is written and the error names the operation and the reason. Only the parts of the source an operation needs are changed.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | yes |  | The `.tex` or `.tikz` file. |
| `operations` | array | yes |  | Objects with `op` and its arguments, at most 100. |
| `picture` | integer | no |  | Which picture, from 0. |
| `dryRun` | boolean | no | false | Report the changes and write nothing. |
| `expectedHash` | string | no |  | Refuse when the file no longer has this hash. |
| `columnWidthCm` | number | no |  | The printed width, when the preamble does not tell. |

| `op` | Arguments | Effect |
|---|---|---|
| `move` | `element`, `by` or `position` | Moves by an offset or to a centre. An arrow between nodes moves with its nodes only. |
| `place` | `element`, `relativeTo`, `side`, `gap` (default 1) | Puts it next to another element. With the `positioning` library this writes `right=1cm of name`. |
| `align` | `elements`, `how`, `relativeTo` | `left`, `center`, `right`, `top`, `middle` or `bottom`, to the first element or `relativeTo`. |
| `distribute` | `elements`, `axis`, `gap` | Equal gaps between the outer two, or the given gap. |
| `resize` | `element`, `width`, `height` | Minimum size of a node, size of an image or of a rectangle. |
| `setText` | `element`, `text` | The text of a node. |
| `setStyle` | `element` (or `picture`), `set`, `remove` | Option keys and values. |
| `connect` | `from`, `to`, `arrow`, `route`, `bend`, `label`, `labelSide`, `options` | An arrow between nodes. |
| `addNode` | `text`, `name`, `options`, `position` or `relativeTo` with `side` and `gap`, `width`, `height` | A new node. |
| `addImage` | `image`, `width`, `height` and the arguments of `addNode` | A node with `\includegraphics`. |
| `addIcon` | `icon`, `width` (default 1), `color` (default black), `name`, `position` or `relativeTo` with `side` and `gap` | An icon that `acadus_tikz_search_icons` found, drawn as TikZ paths. `move`, `place`, `align`, `distribute`, `connect` and `delete` take its name, and `setStyle` takes its `color`. |
| `addRaw` | `tikz`, `before` | Statements as written. Statements that read or write files are refused. |
| `delete` | `element` or `elements`, `withConnections` | Refused while other statements refer to a deleted node, unless `withConnections`. |
| `duplicate` | `element`, `by`, `name` | A copy, moved down 1 cm by default. |
| `reorder` | `element` or `elements`, `direction` | `front`, `back`, `forward` or `backward`. |
| `group`, `ungroup` | `elements`, `element` | A `scope` around elements, and its removal. |

Result: `changed`, `hash`, `widthCm`, `heightCm`, `changes` (line, removed and added), `elements` that changed, `newFindings`, `fixedFindings`, `remainingFindings` and `notes` (for example a library the preamble needs).

Behavior: changes the project. No confirmation, except for `addIcon` with an icon that is in no downloaded pack while online icons are off.

#### `acadus_tikz_render`

Compiles one picture with the paper's preamble and returns a PNG.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | yes |  | The `.tex` or `.tikz` file. |
| `picture` | integer | no |  | Which picture, from 0. |

Result: `ok`, `compiledWith` (`TeX` or `engine`), `png`, and the image as MCP image content when it is at most 2 MB. A TeX error gives `ok: false` with `errors` (message and line) and `logTail`. Without TeX, or without `pdftocairo`, the answer is the engine's approximation, says so in `approximate`, and has a PNG only when `rsvg-convert` is installed. TeX runs without shell escape.

#### `acadus_tikz_search_icons`

Searches open icon sets for icons and logos ([where they come from](../diagrams/overview.md#icons)).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `query` | string | yes |  | One or two common English words. |
| `set` | string | no |  | Only this set, such as `lucide` or `healthicons`. |
| `limit` | integer | no | 20 | The most icons to return, up to 64. |

Result: `icons`, each with `icon` (the id for `addIcon`), `set`, `license` and `ownColors` when `color` does not change all of it, `problem` when Iconify could not be reached, and `next`.

Behavior: read only. Downloaded packs are searched first. When online icons are off and no pack has a match, it asks before it sends the words to `api.iconify.design`, unless brave mode is on.

#### `acadus_tikz_import_image`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `image` | string | yes |  | A PNG, JPG, PDF or SVG file, absolute or relative to the project. |
| `file` | string | yes |  | The file that will show it. |
| `name` | string | no |  | File name to store it under. |

Copies the image into the figures folder of the project and returns `includePath`, `file`, `naturalWidthCm` and `naturalHeightCm`. An SVG becomes a PDF, which needs `rsvg-convert` or `inkscape`. A file from outside the project needs a confirmation, unless brave mode is on.

### Slides

These tools read, edit, draw and export Beamer decks. They are in VS Code and in `acadus mcp`. The JetBrains plugin does not have them. Slides are counted from 0. Lengths are in cm from the top left corner of the slide, with y pointing down, and come from TeX. An element has an id such as `3/0`, or `3/1.0` inside columns or a block. Ids belong to one state of the file, so inspect again after an edit. Measuring, drawing and exporting need TeX, and the last two also `pdftocairo` or Ghostscript, except for a PDF export. The `slides` skill of the `acadus` plugin teaches how to make a talk with these tools, and [Decks in LaTeX](../slides/decks.md) says what an element is and what is written.

#### `acadus_slides_list`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | no |  | The slides of this deck. Without it, the decks of the project. |

Result: `decks`, each with `file`, `title`, `slides` (how many) and `partOfAnotherFile` for a file without a preamble. With `file`: `hash`, `title`, `widthCm`, `heightCm`, `theme` and `slides`, each with `slide`, `title`, `section`, `steps`, `lines`, `elements` (their kinds) and `hasNotes`.

#### `acadus_slides_inspect`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | yes |  | The `.tex` file of the deck. |
| `slide` | integer | no |  | Which slide. Without it, only the findings of all slides. |

Result for one slide: `hash`, `lines`, `title`, `subtitle`, `section`, `options`, `steps`, `transition`, `notes`, `values` (id, value and `stale`), `elements`, `findings` and `errors` of TeX. An element has `id`, `kind`, `line`, `x`, `y`, `width`, `height`, `placed` (true when it has a fixed place), `steps`, `text` or `items`, `fontSizePt`, and what its kind has: `style`, `title`, `columnWidth`, `image`, `figure` (the id of a generated figure, with `stale` when it is out of date), `picture` (the number for `acadus_tikz_*`) or `children`.

| Check | What it reports |
|---|---|
| `overflow` | The content is taller than the slide. Slides with a title page are not checked. |
| `outside` | An element goes more than 1 mm beyond an edge. |
| `overlap` | Two elements that show on the same step cover each other by more than 1.5 mm, and at least one has a fixed place. |
| `small-text` | Text below 7.5 pt, also in a TikZ picture. |
| `unknown-value` | An `\acadusvalue` id without a value. |
| `empty-section` | A section without a slide. Only without `slide`, and in the answer of an edit. |
| `placeholder` | Example text, an example table, diagram or image of a built-in template or layout that is still as it came. |

The text inside images is not measured, so look at the rendered slide for that. The sizes in a TikZ picture come from the diagram engine. Without the engine (in the CLI that is the package `@acadus-io/tikz`), and in decks with a class size of 8, 9, 14, 17 or 20 pt, they are not measured either.

#### `acadus_slides_edit`

Applies operations in order as one change, which is one undo step in an open editor. When an operation is refused, nothing is written, and the error names the operation and the reason. Ids and slide numbers in all operations are those before the call.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | yes |  | The deck. |
| `operations` | array | yes |  | Objects with `op` and its arguments, at most 100. |
| `dryRun` | boolean | no | false | Report the changes and write nothing. |
| `expectedHash` | string | no |  | Refuse when the file no longer has this hash. |

| `op` | Arguments | Effect |
|---|---|---|
| `addSlide` | `at`, `layout`, `title`, `body` or `source` | A new slide from a layout, from the LaTeX inside the frame, or from a whole frame. |
| `duplicateSlide`, `deleteSlides`, `moveSlides` | `slide`; `slides`, `emptySections`; `slides` and `at` | Copy, delete and move slides with their notes. With `emptySections`, sections that lose their last slide go too. |
| `setTitle`, `setSubtitle`, `setNotes` | `slide`, `text` | An empty text removes them. |
| `setSlideOption`, `setTransition` | `slide`, `option` and `on`; `slide`, `transition` | A frame option, and a Beamer transition. |
| `addSection` | `slide`, `title` | A section that starts before the slide. |
| `renameSection`, `deleteSection`, `moveSection` | `section` and `title`; `section`; `section` and `at` or `slide` | `deleteSection` keeps the slides. `moveSection` moves the section with its slides to the number `at`, or only its start to before `slide`. |
| `insertElement` | `slide`, `content`, `into`, `after`, or `x`, `y` and `width` | A text, list, image, table, math, code, block, columns, tikz, component, icon or source element. With `x`, `y` and `width` it gets a fixed place. |
| `deleteElements`, `duplicateElements`, `reorderElement` | `elements`; `elements`; `element` and `to` | `to` is `front`, `back`, `forward` or `backward`. |
| `setText`, `formatText`, `insertValue` | `element`, `part`, and `text`; `bold`, `italic`, `color`, `size`; `id` | `part` is an item, a paragraph or a cell. |
| `setSource` | `element`, `source` | The LaTeX of an element. |
| `addItem`, `removeItem`, `indentItem`, `outdentItem`, `moveItem` | `element`, and `text`, `afterItem`, `nested`; `item`; `item` and `to` | The items of a list. |
| `setSteps`, `setOneByOne` | `element`, `item`, `steps`; `element`, `on` | When an element or an item shows. |
| `insertRow`, `deleteRow`, `moveRow` | `element` and `row`, `cells`; `row`; `row` and `at` | The rows of a table. Rows and columns count from 0, in the table as the operations before left it. |
| `insertColumn`, `deleteColumn`, `moveColumn`, `alignColumn` | `element` and `column`, `cells`, `align`; `column`; `column` and `at`; `column` and `align` | The columns of a table. `align` is `left`, `center` or `right`. |
| `setIcon` | `element`, `icon`, `width`, `color` | Puts an icon of `acadus_tikz_search_icons` in the place of a picture. |
| `setBlock`, `setImage`, `setColumnWidth` | `element` and `title`, `style`; `name`, `options`; `columnWidth` | Parts of single kinds. |
| `moveElements`, `placeElement`, `placeSlide`, `resizeElement`, `flowElements` | `elements` and `by`; `element`, `x`, `y`, `width`; `slide`; `element`, `width`, `height`; `elements` | Fixed places. `flowElements` lets TeX arrange elements again. |
| `takeOut` | `element` | Replaces the columns around the element by what is in them, each part placed where it is. |
| `alignElements`, `distributeElements` | `elements`, `edge`, `to`; `elements`, `axis` | Lines up elements with each other or the slide, or makes the gaps equal. |
| `setMetadata`, `setTheme`, `setAspectRatio` | `field`, `text`; `theme`, `colorTheme`, `fontTheme`; `ratio` | The deck. |
| `addTikzLibraries` | `libraries` | Adds a `\usetikzlibrary` line for those that are missing. |

Result: `changed`, `hash`, `slides`, `changedSlides`, `preambleChanged`, `changes` (line, removed and added), `newFindings`, `remainingFindings` (on the slides that were checked) and `errors` of TeX. The changed slides are compiled, or the whole deck when the preamble changed. Without TeX the edit is made and `notChecked` says why nothing was compiled. Operations on places are refused then when they need the position of an element.

An edit that brings a TeX error is written all the same. Read `errors`, or pass `dryRun` first.

Behavior: changes the project. No confirmation.

Errors:
- Operation `<n>` (`<op>`) was refused: `<reason>` Nothing was changed.
- `<file>` changed since you read it (its hash is now `<hash>`). Inspect it again. Nothing was changed.
- At most 100 operations in one call.

The [common reasons](../slides/decks.md#what-is-refused) are listed with what to do.

#### `acadus_slides_render`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | yes |  | The deck. |
| `slide` | integer | yes |  | Which slide. |
| `step` | integer | no | the last | Which step, from 1. |
| `widthPx` | integer | no | 1280 | 200 to 4000. |

Result: `ok`, `step`, `steps`, `png`, `errors` with their lines, and the image as MCP image content when it is at most 2 MB. A slide with an error is still drawn when TeX made a page.

#### `acadus_slides_create`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | yes |  | The new `.tex` file. |
| `template` | string | no | `default` | A template id. |
| `title`, `author` | string | no |  | LaTeX for the title page. |

Result: that of `acadus_slides_list` for the new deck, with `copied` and `warnings` such as a missing package. No file is overwritten.

#### `acadus_slides_templates`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `action` | string | no | `list` | `list`, `apply` or `add`. |
| `template`, `file`, `dryRun` | string, string, boolean | for `apply` |  | Gives the deck the look of the template. |
| `from`, `name`, `description`, `to` | string | `from` for `add` | `to`: `project` | Saves a folder or a `.tex` file as a template of the project or, with `personal`, of the user. |

Behavior: `add` asks for a confirmation before it reads from outside the project and before it writes a personal template, unless brave mode is on. What a template is and what is replaced is in [Slide editor](../slides/overview.md#templates).

#### `acadus_slides_export`

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `file` | string | yes |  | The deck. |
| `format` | string | no | `pptx` | `pptx` or `pdf`. |
| `output` | string | no | beside the deck | The file to write. |
| `pictures` | boolean | no | false | `pptx`: one picture for each step. |
| `handout` | boolean | no | false | `pdf`: one page for each slide. |
| `overwrite` | boolean | no | false | Replace a file that exists. |

Result: `ok`, `output`, `bytes`, and for `pptx` `slides`, `pictures` (slide, element and reason) and `warnings` ([what stays editable](../slides/overview.md#powerpoint-export)). A page that the theme adds, such as one before a section, counts in `slides`. TeX errors give `ok: false` with `errors`, and nothing is written. Writing outside the project, also through a symbolic link, needs a confirmation, unless brave mode is on.

### Settings and environment

#### `acadus_get_settings`

Lists every setting the tools know with its scope (`ide` or `project`), type, current value, allowed values and whether it is writable, plus the effective AI rewrite configuration after `.acadus/acadus.conf` layering, which secrets are stored (never the values) and the `.conf` files in play. See [Settings the tools can change](#settings-the-tools-can-change).

Arguments: none.

Result: `SettingsReport` with `settings`, `effectiveAi`, `secretsConfigured`, `confFiles`.

Behavior: no confirmation; read only.

#### `acadus_update_setting`

Changes one setting by key after validating the value (enums are case-insensitive, booleans `true` or `false`, integers range-checked). It asks first only when the setting chooses a program to run: `claudeCliExecutablePath`, `codexExecutablePath`, `agentDefaultEngine`, `agentEngine.<role>` and `acadusKbExecutablePath`. The check uses the key before validation.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `key` | string | yes |  | Setting key, for example latexEngine or latexPdfSync. |
| `value` | string | yes |  | New value; enums are case-insensitive, booleans are true or false. |

Result: `SettingInfo` with `key`, `scope`, `type`, `value`, `allowedValues`, `writable`, `description`.

Behavior: asks the user first when: only when the setting chooses a program Acadus runs (Setting.choosesExecutable) (skipped in brave mode); changes the project, settings or an external system.

Errors:
- Unknown setting '`<key>`'. acadus_get_settings lists them.
- Setting '`<key>`' is read-only here. `<description>`
- Setting '`<key>`' takes true or false, not '`<v>`'.
- Setting '`<key>`' takes an integer from `<a>` to `<b>`, not '`<v>`'.
- Setting '`<key>`' takes one of `<values>`, not '`<v>`'.
- The user declined: change `<key>`.

#### `acadus_set_secret`

Stores a secret in the IDE secret store, or clears it when `value` is empty. Names: `ai_api_key` (HTTP rewrite backend), `overleaf_token` (git token of the connected remote), `overleaf_account_token` (default token for new remotes). Returns plain text: `Stored <name> in the IDE password safe.` (PyCharm), `Stored <name> in VS Code's secret storage.` (VS Code) or `Cleared <name>.`. No tool reads a secret back.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `name` | string | yes |  | ai_api_key, overleaf_token or overleaf_account_token. |
| `value` | string | yes |  | Secret value; empty clears it. |

Result: plain text.

Behavior: no confirmation; changes the project, settings or an external system.

Errors:
- Unknown secret '`<name>`'. Use ai_api_key, overleaf_token or overleaf_account_token.
- No Overleaf remote is connected; call acadus_overleaf_connect, which also takes the token. (for `overleaf_token`)

#### `acadus_check_environment`

Checks the tools Acadus depends on: the LaTeX engine on PATH (with an install link), `biber` and `bibtex`, the rewrite backend and the Overleaf connection. `includeClaudeCli` adds a real headless Claude call (up to a minute). `includeZotero` tests the Zotero local API.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `includeClaudeCli` | boolean | no | false | Also validate the Claude CLI with a real headless prompt. |
| `includeZotero` | boolean | no | false | Also test the Zotero local API connection. |

Result: `EnvironmentReport` with `latexEngine`, `latex`, `latexInstallUrl`, `biber`, `bibtex`, `aiBackend`, `rewriteBackendAvailable`, `claudeCli`, `overleafConnected`, `zotero`.

Behavior: no confirmation; read only; can start a model or agent call.

### Agent jobs and engines

#### `acadus_agent_jobs`

Lists the records in `.acadus/agent-jobs/`, newest first, with role, engine, model, status, times, duration, permission profile, token use and cost when reported, changed files when known, and the error text of a job that did not succeed. A record holds no prompt, reply or key. `matching` counts the records that matched before `limit`; `unreadable` counts files that were not valid records.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `role` | string | no | none | Only jobs of this role, for example rewrite or template-migration. |
| `status` | string | no | none | Only jobs with this status: succeeded, failed, timed_out, cancelled or invalid_output. |
| `limit` | integer | no | `20` | Most jobs to return, 1 to 200 (default 20). |

Result: `AgentJobsReport` with `matching`, `unreadable`, `jobs`.

Behavior: no confirmation; read only.

Errors:
- limit takes an integer from 1 to 200, not `<n>`.
- Unknown status '`<s>`'. Statuses: succeeded, failed, timed_out, cancelled, invalid_output.

#### `acadus_agent_engines`

Lists the installed engines with their capabilities, the default engine, and the engine and model each role runs on now (`roles`). With `check` each engine also runs its own check (a version and login check for the CLIs, a request to the endpoint for `openai-compatible`). The `claude-cli` check makes a real headless call, so leave `check` off when only the list is needed. In VS Code the list includes `vscode-lm` while the editor offers a language model.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `check` | boolean | no | false | Also run each engine's own check. |
| `engine` | string | no | none | Limit the list, and the check, to this engine id. |

Result: `AgentEnginesReport` with `defaultEngine`, `engines`, `roles`.

Behavior: no confirmation; read only; can start a model or agent call.

`callsModel` is true only with `check`.

Errors:
- No agent engine called '`<id>`'. Installed engines: `<list>`.

### Overleaf

#### `acadus_overleaf_connect`

Links the manuscript to an Overleaf project's git remote and stores the git token in the secret store. `remoteUrl` is a bare project id, the git URL, or a URL with the token embedded. Without `token` it reuses one stored for that remote, then the account token. Writes the project setting `overleafRemoteUrl`. No confirmation.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `remoteUrl` | string | yes |  | Overleaf project id or git URL. |
| `token` | string | no | none | Overleaf git authentication token. |

Result: `OverleafConnection` with `remoteUrl`, `tokenStored`, `syncRoot`.

Behavior: no confirmation; changes the project, settings or an external system.

Errors:
- Pass the Overleaf project's git URL or id (Overleaf menu > Git).

#### `acadus_overleaf_pull`

Pulls the Overleaf project into the manuscript folder. Files changed only on Overleaf are copied in. Files changed on both sides are reported as conflicts and left untouched. A binary file in conflict is never read as text: it is reported with `binary: true`, the local file stays, and the Overleaf bytes are saved next to it as `<name>.overleaf.<ext>` (`overleafCopy`). Conflicts replace the session's outstanding conflicts. Failures come back in `success: false` and `error`, not as tool errors. No confirmation.

Arguments: none.

Result: `OverleafSyncReport` with `success`, `error`, `changedFiles`, `conflicts`, `syncRoot`, `note`.

Behavior: no confirmation; changes the project, settings or an external system.

#### `acadus_overleaf_push`

Pushes the local manuscript to Overleaf after merging Overleaf's changes. If both sides changed a file, binary files included, it pushes nothing and reports the conflicts. It publishes to a shared project, so it asks first.

Arguments: none.

Result: `OverleafSyncReport` with `success`, `error`, `changedFiles`, `conflicts`, `syncRoot`, `note`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system.

Errors:
- The user declined: push to Overleaf.

#### `acadus_overleaf_show_conflict`

Shows the local and Overleaf content of one conflicting file (`null` when that side has no file). For a binary file both contents are `null`, `binary` is `true`, and the answer carries `localSize` and `overleafSize` in bytes (`null` when that side has no file) and `overleafCopy`, the path of the saved Overleaf bytes relative to the sync root.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `path` | string | yes |  | Conflict path, relative to the sync root, as reported by pull or push. |

Result: `OverleafConflictContent` with `path`, `localContent`, `overleafContent`, and for a binary file `binary`, `localSize`, `overleafSize`, `overleafCopy`.

Behavior: no confirmation; read only.

Errors:
- No outstanding Overleaf conflict for '`<path>`'. Conflicts come from the latest acadus_overleaf_pull or acadus_overleaf_push.

#### `acadus_overleaf_resolve_conflicts`

Resolves conflicts by writing each file locally. Each resolution is `{path, action, content?}` with `action` one of `keep_local`, `take_overleaf`, `delete`, `custom` (needs `content`). For a binary file, `keep_local` keeps the local file and `take_overleaf` replaces it with the Overleaf bytes, byte for byte; either one deletes the saved `<name>.overleaf.<ext>` copy and closes the conflict. `custom` is refused for a binary file. Run `acadus_overleaf_push` afterwards, which sends nothing while a binary conflict is open.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `resolutions` | ConflictResolution[] | yes |  | One resolution per conflicting path. |

Result: `ResolutionReport` with `applied`, `remainingConflicts`, `note`.

Behavior: no confirmation; changes the project, settings or an external system.

Errors:
- No outstanding Overleaf conflict for '`<path>`'. Conflicts come from the latest acadus_overleaf_pull or acadus_overleaf_push.
- Resolution 'custom' for '`<path>`' needs content.
- '`<path>`' is a binary file. Use keep_local or take_overleaf, not custom.
- Unknown action '`<a>`'. Use keep_local, take_overleaf, delete or custom.
- Refused paths outside the sync root: `<paths>` (also a `take_overleaf` or `keep_local` for a binary file that is no longer an open conflict)

### References

#### `acadus_zotero_list_libraries`

Lists the Zotero libraries reachable through the Zotero desktop app's local API: the personal library (id `0`) and group libraries.

Arguments: none.

Result: `ZoteroLibraries` with `libraries`.

Behavior: no confirmation; read only.

#### `acadus_zotero_search`

Searches a Zotero library by title, creator and year. `limit` is 1 to 100.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `query` | string | yes |  | Search text. |
| `libraryId` | string | no | `"0"` | Library id; 0 is the personal library. |
| `limit` | integer | no | `25` | Maximum results, 1 to 100. |

Result: `ZoteroItems` with `items`, `truncated`.

Behavior: no confirmation; read only.

Errors:
- Zotero search failed: `<reason>`

#### `acadus_zotero_list_collections`

Lists the collection tree of a library (`parentKey` links children to parents).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `libraryId` | string | no | `"0"` | Library id; 0 is the personal library. |

Result: `ZoteroCollections` with `libraryId`, `collections`.

Behavior: no confirmation; read only.

#### `acadus_zotero_collection_items`

Lists the top-level items of a collection.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `collectionKey` | string | yes |  | Collection key from acadus_zotero_list_collections. |
| `libraryId` | string | no | `"0"` | Library id; 0 is the personal library. |

Result: `ZoteroItems` with `items`, `truncated`.

Behavior: no confirmation; read only.

Errors:
- Could not list collection '`<key>`': `<reason>`

#### `acadus_bib_add_references`

Adds Zotero items to the manuscript's `.bib` file as BibTeX exported from Zotero and tracks them, so later outside edits are detected. Refuses cite-key collisions with untracked entries (as a failed outcome). `bibliographyDeclared` says whether the manuscript declares that `.bib` file at all.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `itemKeys` | string[] | yes |  | Zotero item keys. |
| `libraryId` | string | no | `"0"` | Library the items belong to; 0 is the personal library. |

Result: `ReferenceOutcomes` with `outcomes`, `bibliographyDeclared`.

Behavior: no confirmation; changes the project, settings or an external system.

Errors:
- Pass at least one Zotero item key.

#### `acadus_bib_remove_reference`

Removes a tracked reference from the `.bib` file and stops tracking it. Refuses when the entry was edited outside Acadus unless `force` is true (a failed outcome with `needsConflictResolution`).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `citeKey` | string | yes |  | Cite key of the entry. |
| `force` | boolean | no | false | Remove even if the entry was edited outside Acadus. |

Result: `ReferenceOutcomes` with `outcomes`, `bibliographyDeclared`.

Behavior: no confirmation; changes the project, settings or an external system.

#### `acadus_bib_status`

Shows the bibliography files the manuscript uses, the tracked references, and tracked entries that were edited or deleted outside Acadus (`conflicts`, each with `kind`, `trackedText` and `currentText`).

Arguments: none.

Result: `BibliographyReport` with `bibliographyFiles`, `bibliographyDeclared`, `tracked`, `conflicts`.

Behavior: no confirmation; read only.

#### `acadus_bib_resolve_conflicts`

Settles tracked entries that changed outside Acadus. Each resolution is `{citeKey, action, content?}` with `action` one of `keep_current`, `restore_tracked`, `remove`, `custom` (needs `content`). Conflicts are recomputed from the `.bib` file and the tracked entries, so nothing is parked in the session.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `resolutions` | BibResolution[] | yes |  | One resolution per conflicting cite key. |

Result: `BibliographyReport` with `bibliographyFiles`, `bibliographyDeclared`, `tracked`, `conflicts`.

Behavior: no confirmation; changes the project, settings or an external system.

Errors:
- '`<key>`' has no conflict; acadus_bib_status lists the current ones.
- Resolution 'custom' for '`<key>`' needs content.
- Unknown action '`<a>`'. Use keep_current, restore_tracked, remove or custom.

#### `acadus_check_citations`

Checks that the entries of the manuscript's `.bib` file are real papers with the right title, year, authors and venue, by running `acadus-kb cite-check --json` on it. Each entry is looked up in Crossref, OpenAlex and arXiv and comes back `verified`, `mismatch` (with the fields that differ), `not_found` (with the closest match when there is one) or `skipped`. When the project's knowledge base is a local folder that holds a knowledge base, Acadus passes it as `--kb`, and each entry also says whether the paper is in it. With another kind of connection (command or server) the check runs without `--kb`. The check runs the local `acadus-kb`, found through the setting `acadus.knowledgeBase.executablePath` (VS Code) or **acadus-kb executable** (PyCharm), and needs version 3.0.0 or later. It can take a minute for a long bibliography and runs under a progress task that the client can cancel. The statuses, the report and the lookup order are described in [Citation check](../kb/citation-check.md).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `bibPath` | string | no | none | Project-relative path of the `.bib` file. Default: the first `.bib` file the manuscript's root document declares with `\bibliography{}` or `\addbibresource{}`, else the Zotero bibliography file. |
| `offline` | boolean | no | false | Use only the knowledge base and the cache of earlier lookups; no network. |
| `only` | string[] | no | none | Check only the entries with these citation keys. |

Result: `CitationCheckResult`, which is the JSON report of acadus-kb: `status` (`success`, or `issues` when an entry is a `mismatch` or `not_found`), `file`, `offline`, `knowledge_base`, `summary` (`total`, `verified`, `mismatch`, `not_found`, `skipped`, `in_kb`, `lookup_errors`, `offline_misses`) and `entries` (one object per entry, see [Citation check](../kb/citation-check.md#output)). The field names are acadus-kb's, in snake case, unlike the camelCase of the other tools. A report with problems is a normal result, not a tool error.

Behavior: no confirmation; read only; starts no model; calls Crossref, OpenAlex and arXiv unless `offline` is true.

Errors:
- acadus-kb is not installed. Install it with `uv tool install acadus-kb`, or set its path in the acadus.knowledgeBase.executablePath setting. (PyCharm: `... or set its path in Settings > Tools > Acadus.`)
- acadus-kb at `<path>` does not run (`acadus-kb --version` failed).
- acadus-kb `<version>` has no cite-check command; Check Citations needs acadus-kb 3.0.0 or later. Upgrade with `uv tool upgrade acadus-kb`.
- No bibliography found. Declare the .bib file with `\bibliography{}` or `\addbibresource{}` in the root document.
- Path '`<bibPath>`' is outside the project directory.
- No such file: `<path>`
- Check Citations failed: `<reason>` (acadus-kb printed no report, for example a usage error such as an unknown key in `only`)

### Knowledge base

#### `acadus_kb_status`

Shows the project's knowledge base: whether it exists and where, how it is reached (`connection`: `folder`, `command` or `server`), paper and open-proposal counts, whether Claude Code is connected and whether it needs reconnecting, the acadus-kb version, subscriptions (`upstreams`, with last pull and `stale`) and the org server (`server`: address, signed in, token rejected, account, slug, MCP URL). It never includes a token. To query the knowledge base use the MCP server named in `mcpServerName` (`acadus-kb`).

Arguments: none.

Result: `KnowledgeBaseInfo` with `present`, `path`, `external`, `name`, `papers`, `openProposals`, `agentsConnected`, `agentsNeedReconnect`, `mcpServerName`, `acadusKbVersion`, `acadusKbProblem`, `nextSteps`, `connection`, `connectionDetail`, `upstreams`, `server`, `canContribute`.

Behavior: no confirmation; read only.

#### `acadus_kb_create`

Creates a knowledge base in the configured folder (`literature/` unless `acadus.knowledge-base.path` in `.acadus/acadus.conf` says otherwise) and connects Claude Code to it: the `acadus-kb` skill, the MCP server at Claude Code's local scope, and a CLAUDE.md section. Asks first.

Arguments: none.

Result: `KnowledgeBaseSetupResult` with `knowledgeBase`, `agentSteps`, `agentError`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system.

Errors:
- The user declined: create a knowledge base.
- Problems with the acadus-kb program or connection are returned as tool errors with acadus-kb's own message (not installed, too old, "This project's knowledge base is hosted on a server, so it has no local folder", and so on).

#### `acadus_kb_link`

Points the project at an existing knowledge base folder (one with `acadus-kb.toml`), inside or outside the project, and connects Claude Code. `path` is absolute or relative to the project root. This is the one path argument allowed outside the project. Asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `path` | string | yes |  | The knowledge base folder: absolute, or relative to the project root. |

Result: `KnowledgeBaseSetupResult` with `knowledgeBase`, `agentSteps`, `agentError`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system.

Errors:
- The user declined: link a knowledge base.
- Problems with the acadus-kb program or connection are returned as tool errors with acadus-kb's own message (not installed, too old, "This project's knowledge base is hosted on a server, so it has no local folder", and so on).

#### `acadus_kb_connect_agents`

Connects Claude Code to the knowledge base again: refreshes the skill, registers the MCP server for this project directory only, and adds the CLAUDE.md section. Use it when `acadus_kb_status` reports `agentsNeedReconnect`. Asks first. For a `server` connection it registers the hosted MCP endpoint instead. For a `command` connection it fails and names the terminal command.

Arguments: none.

Result: `KnowledgeBaseSetupResult` with `knowledgeBase`, `agentSteps`, `agentError`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system.

Errors:
- The user declined: connect agents to the knowledge base.
- Problems with the acadus-kb program or connection are returned as tool errors with acadus-kb's own message (not installed, too old, "This project's knowledge base is hosted on a server, so it has no local folder", and so on).

#### `acadus_kb_open`

Shows a paper, concept, challenge or view in the IDE's knowledge base tab, starting the web UI if needed. `kind` is `paper`, `concept`, `challenge` or `view` (default). `id` is a paper id (a claim id opens its paper), a concept or challenge slug, or a view: empty for Today, or `drop`, `papers`, `concepts`, `challenges`, `contradictions`, `traverse`, `ask`, `review`. `subscription` names a subscribed knowledge base to show instead. No confirmation.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `kind` | string | no | `"view"` | paper, concept, challenge, or view. |
| `id` | string | no | empty | A paper id (a claim id opens its paper), a concept or challenge slug, or a view: empty for Today, or drop, papers, concepts, challenges, contradictions, traverse, ask, review. |
| `subscription` | string | no | empty | The name of a subscribed shared knowledge base (from acadus_kb_status upstreams) to show instead of the project's own. Empty shows the project's own. |

Result: `KnowledgeBaseOpened` with `route`.

Behavior: no confirmation; read only.

Errors:
- Unknown kind '`<k>`'. Use paper, concept, challenge, or view.
- Pass the `<kind>`'s id.
- Unknown view '`<v>`'. Use one of: `<views>`.
- No hosted knowledge base '`<name>`'. acadus_kb_status lists the subscriptions.
- The server connection is not set up. The user fills it in under Settings.

#### `acadus_kb_pull`

Fetches the latest snapshot of the shared knowledge bases the personal one subscribes to (`acadus-kb pull`). Free. The stored token goes to that one process through its environment. Each upstream result has a `status` (`pulled`, `stale`, `offline`). Asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `name` | string | no | empty | One subscription's name (acadus_kb_status lists them); empty pulls every subscription. |

Result: `KnowledgeBasePullResult` with `success`, `message`, `upstreams`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system.

Errors:
- The user declined: pull shared knowledge bases.
- Problems with the acadus-kb program or connection are returned as tool errors with acadus-kb's own message (not installed, too old, "This project's knowledge base is hosted on a server, so it has no local folder", and so on).

#### `acadus_kb_contribute`

Contributes a paper or concept of the personal knowledge base to a subscribed shared one (`acadus-kb contribute`) for its maintainers to review. Personal reading state and notes stay out unless `teamNotes` is true (papers only). When the installed acadus-kb has no `contribute` command the result has `supported: false` and nothing is sent. Asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `kind` | string | yes |  | paper or concept. |
| `id` | string | yes |  | The paper id or the concept slug in the personal knowledge base. |
| `upstream` | string | yes |  | The subscription to contribute to (a name from acadus_kb_status upstreams). |
| `teamNotes` | boolean | no | false | For a paper: also send its notes as team notes. Default false. |

Result: `KnowledgeBaseContributeResult` with `success`, `supported`, `message`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system.

Errors:
- The user declined: contribute to a shared knowledge base.
- Problems with the acadus-kb program or connection are returned as tool errors with acadus-kb's own message (not installed, too old, "This project's knowledge base is hosted on a server, so it has no local folder", and so on).

#### `acadus_kb_plan_sync`

Estimates a sync without running it: papers to take in, cards to compute, estimated cost in USD next to the per-run budget. Free.

Arguments: none.

Result: `KnowledgeBasePlanInfo` with `papers`, `cards`, `estimatedCostUsd`, `budgetUsd`.

Behavior: no confirmation; read only.

Errors:
- Problems with the acadus-kb program or connection are returned as tool errors with acadus-kb's own message (not installed, too old, "This project's knowledge base is hosted on a server, so it has no local folder", and so on).

#### `acadus_kb_sync`

Runs a sync over new and stale papers (inbox, Zotero, stale cards). Spends money on model calls, capped by the budget setting. `budgetUsd` can lower the cap for this run and cannot raise it. Can take many minutes. Call `acadus_kb_plan_sync` first. Asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `budgetUsd` | number | no | none | A lower cap for this run, in USD; it cannot exceed the configured budget. |

Result: `KnowledgeBaseRunResult` with `success`, `status`, `message`, `newPapers`, `costUsd`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system; can start a model or agent call.

Errors:
- The user declined: sync the knowledge base.
- Problems with the acadus-kb program or connection are returned as tool errors with acadus-kb's own message (not installed, too old, "This project's knowledge base is hosted on a server, so it has no local folder", and so on).

#### `acadus_kb_plan_add`

Estimates adding papers: how many are new (likely duplicates are skipped) and the cost. Free. `items` are DOIs, arXiv ids, URLs, or project files (`.pdf`, `.bib`, or `.txt` with one id per line).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `items` | string[] | yes |  | DOIs, arXiv ids, URLs, or project files (.pdf, .bib, or .txt with one id per line). |

Result: `KnowledgeBasePlanInfo` with `papers`, `cards`, `estimatedCostUsd`, `budgetUsd`.

Behavior: no confirmation; read only.

Errors:
- Pass at least one DOI, arXiv id, URL, or project file (.pdf, .bib, .txt).
- Problems with the acadus-kb program or connection are returned as tool errors with acadus-kb's own message (not installed, too old, "This project's knowledge base is hosted on a server, so it has no local folder", and so on).

#### `acadus_kb_add`

Adds papers and runs the pipeline on them. Likely duplicates are skipped. Spends money, capped by the budget setting; `budgetUsd` can only lower it. Call `acadus_kb_plan_add` first. Asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `items` | string[] | yes |  | DOIs, arXiv ids, URLs, or project files (.pdf, .bib, or .txt with one id per line). |
| `budgetUsd` | number | no | none | A lower cap for this run, in USD; it cannot exceed the configured budget. |

Result: `KnowledgeBaseRunResult` with `success`, `status`, `message`, `newPapers`, `costUsd`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system; can start a model or agent call.

Errors:
- Pass at least one DOI, arXiv id, URL, or project file (.pdf, .bib, .txt).
- The user declined: add papers to the knowledge base.
- Problems with the acadus-kb program or connection are returned as tool errors with acadus-kb's own message (not installed, too old, "This project's knowledge base is hosted on a server, so it has no local folder", and so on).

### Ideas and results

#### `acadus_export_run`

Writes `.acadus/exports/<run id>.json` for a finished, failed or cancelled run, in the `acadus-run/2` format (`acadus-run/1` when asked), and returns its path, size, project, producer, exit code, commit, dirty flag, artifacts and the idea versions in `tests`. Writes one file inside the project. No confirmation. See [Ideas and results](ideation.md#exporting-a-run).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `runId` | string | yes |  | The run id: the runId acadus_list_runs returns. |
| `format` | string | no | empty | The export format: acadus-run/2 (the default, also when empty) or acadus-run/1, which an acadus-kb from before /2 support reads. |

Result: `RunExportInfo` with `path`, `format`, `bytes`, `project`, `producerId`, `runId`, `exitCode`, `succeeded`, `state`, `inGit`, `commit`, `dirty`, `artifacts`, `tests`.

Behavior: no confirmation; changes the project, settings or an external system; needs an initialized project.

Errors:
- Unknown export format '`<f>`'. Use acadus-run/2 or acadus-run/1.
- The run could not be exported: `<reason>` (a run before fingerprints existed, a run still going, a script or output outside the project, no commit with a clean tree, and the other refusal codes).

#### `acadus_record_result`

Exports the run, then runs `acadus-kb ideation result add` on the project's knowledge base. acadus-kb files a status proposal for a person and never changes an idea's status. `outcome` is `supports`, `contradicts`, `mixed` or `inconclusive`. `tests` is `<idea id>@<version>` or `acadus-kb:<kb id>/<idea id>@<version>`, and may be empty when the run record names exactly one. Needs a knowledge base in a local folder with the ideation extension. Otherwise the result has `supported: false` and a message. Ask the user for the outcome and statement. Asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `runId` | string | yes |  | The run id: the runId acadus_list_runs returns. |
| `outcome` | string | yes |  | supports, contradicts, mixed, or inconclusive. |
| `statement` | string | yes |  | What the run showed, in a person's words. A line cannot start with '## '. |
| `tests` | string | no | empty | The idea version tested, as `<idea id>`@`<version>` or acadus-kb:`<kb id>`/`<idea id>`@`<version>`. Leave empty when the run's record names exactly one. |

Result: `RecordResultInfo` with `success`, `supported`, `message`, `exportPath`, `exportFormat`, `resultId`, `acadusKbResult`, `next`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system; needs an initialized project.

Errors:
- Unknown outcome '`<o>`'. Use one of: supports, contradicts, mixed, inconclusive.
- Pass the statement: what the run showed, in a person's words.
- 'tests' is `<idea id>`@`<version>`, for example idea-trust-calibration-probe-k3x5q2@2, or acadus-kb:`<kb id>`/`<idea id>`@`<version>`.
- Recording the result failed. (acadus-kb's own refusal, for example a failed run)
- The user declined: record a result in the knowledge base.

### Experiments

#### `acadus_experiments`

Lists the files in `.acadus/experiments/` through acadus-exp: id, producer, idea versions tested, state (`not-started`, `running`, `complete`, `incomplete`) and run counts. An invalid file is listed with `valid: false` and its problems.

Arguments: none.

Result: `ExperimentListInfo` with `experiments`.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- Experiments need the acadus-exp runner, and this project uses the built-in runner (PyCharm: Settings > Tools > Acadus; VS Code: the setting acadus.runner.kind).
- acadus-exp did not answer. (or acadus-exp's own error)

#### `acadus_experiment_status`

State of one experiment and of each planned run (configuration, seed, run id, state, `reused`, and on Slurm the job id and scheduler state and detail). `driverAlive` and `stopped` say whether the background driver lives and why the last invocation stopped (`driver-lost` means the driver died and its runs may go on).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `experimentId` | string | yes |  | The experiment id: the id acadus_experiments returns. |

Result: `ExperimentStatusInfo` with `experimentId`, `producer`, `state`, `driverAlive`, `stopped`, `target`, `commit`, `tests`, `startedAt`, `endedAt`, `planned`, `pending`, `queued`, `running`, `finished`, `failed`, `cancelled`, `lost`, `runs`, `warnings`, `message`.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- Experiments need the acadus-exp runner, and this project uses the built-in runner (PyCharm: Settings > Tools > Acadus; VS Code: the setting acadus.runner.kind).
- Pass the experiment id: acadus_experiments lists them.
- acadus-exp's own error for an unknown experiment.

#### `acadus_experiment_compare`

For each configuration and each value artifact of the producer: mean, sample standard deviation (`null` for one run), minimum, maximum and `n`, plus counts of finished, failed, cancelled, lost, running and pending runs. `hasValues` is false when no finished run produced a number.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `experimentId` | string | yes |  | The experiment id: the id acadus_experiments returns. |

Result: `ExperimentCompareInfo` with `experimentId`, `producer`, `commit`, `metrics`, `configurations`, `hasValues`, `warnings`.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- Experiments need the acadus-exp runner, and this project uses the built-in runner (PyCharm: Settings > Tools > Acadus; VS Code: the setting acadus.runner.kind).
- Pass the experiment id: acadus_experiments lists them.

#### `acadus_run_experiment`

Starts the experiment in a background driver that outlives the call and the IDE. Returns the first state, then poll `acadus_experiment_status`. Runs finished at the current commit are reused unless `rerun` is true. `target` names an acadus-exp target (empty uses the experiment's, the producer's, or the default). It runs project code, so it asks first and shows how many runs will start.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `experimentId` | string | yes |  | The experiment id: the id acadus_experiments returns. |
| `target` | string | no | empty | acadus-exp target to run on; see acadus_targets. Leave empty for the experiment's own. |
| `rerun` | boolean | no | false | Plan every run again, also those that finished at this commit. |

Result: `ExperimentStatusInfo` with `experimentId`, `producer`, `state`, `driverAlive`, `stopped`, `target`, `commit`, `tests`, `startedAt`, `endedAt`, `planned`, `pending`, `queued`, `running`, `finished`, `failed`, `cancelled`, `lost`, `runs`, `warnings`, `message`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system; needs an initialized project.

Errors:
- Experiments need the acadus-exp runner, and this project uses the built-in runner (PyCharm: Settings > Tools > Acadus; VS Code: the setting acadus.runner.kind).
- Pass the experiment id: acadus_experiments lists them.
- The user declined: run experiment '`<id>`'.

#### `acadus_cancel_experiment`

Cancels an experiment: the driver stops starting runs and runs in progress are cancelled. Finished runs are kept. Nothing to cancel returns the unchanged state. No confirmation.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `experimentId` | string | yes |  | The experiment id: the id acadus_experiments returns. |

Result: `ExperimentStatusInfo` with `experimentId`, `producer`, `state`, `driverAlive`, `stopped`, `target`, `commit`, `tests`, `startedAt`, `endedAt`, `planned`, `pending`, `queued`, `running`, `finished`, `failed`, `cancelled`, `lost`, `runs`, `warnings`, `message`.

Behavior: no confirmation; changes the project, settings or an external system; needs an initialized project.

Errors:
- Experiments need the acadus-exp runner, and this project uses the built-in runner (PyCharm: Settings > Tools > Acadus; VS Code: the setting acadus.runner.kind).
- Pass the experiment id: acadus_experiments lists them.

#### `acadus_record_experiment_result`

Records an experiment as one result citing every finished run: `acadus-exp experiment export` writes the run exports and a bundle, then `acadus-kb ideation result add` records them. Same limits as `acadus_record_result`. An experiment with unfinished runs is refused by acadus-exp. For an acadus-kb that does not read the bundle or `acadus-run/2`, `experimentIncluded` is false and `attempts` lists the forms tried. `tests` empty uses the idea version named in the experiment file. Asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `experimentId` | string | yes |  | The experiment id: the id acadus_experiments returns. |
| `outcome` | string | yes |  | supports, contradicts, mixed, or inconclusive. |
| `statement` | string | yes |  | What the experiment showed, in a person's words. A line cannot start with '## '. |
| `tests` | string | no | empty | The idea version tested, as `<idea id>`@`<version>` or acadus-kb:`<kb id>`/`<idea id>`@`<version>`. Leave empty to use the one the experiment file names. |

Result: `RecordExperimentResultInfo` with `success`, `supported`, `message`, `resultId`, `runs`, `bundlePath`, `exportFormat`, `experimentIncluded`, `attempts`, `acadusKbResult`, `next`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system; needs an initialized project.

Errors:
- Experiments need the acadus-exp runner, and this project uses the built-in runner (PyCharm: Settings > Tools > Acadus; VS Code: the setting acadus.runner.kind).
- Pass the experiment id: acadus_experiments lists them.
- Unknown outcome '`<o>`'. Use one of: supports, contradicts, mixed, inconclusive.
- Pass the statement ...
- The user declined: record an experiment result in the knowledge base.

### Idea trajectory

#### `acadus_idea_trajectory`

One time-ordered trajectory of an idea that joins acadus-kb (versions, grounding, sessions, related ideas, code, results, status proposals) with the project (plans, implementation records, experiments, runs). An item seen on both sides is one event with `seenIn` naming both. `kinds` is a comma-separated filter of `version`, `grounding`, `session`, `related-idea`, `plan`, `code`, `experiment`, `run`, `result`, `status`. `version` 0 keeps all versions. `limit` is clamped to 1 to 500 and `truncated` says when events were cut. With `open` true the trajectory also opens in the IDE. Without a usable knowledge base only the project side is returned and `notes` says why. Read only.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `ideaId` | string | yes |  | The idea id, like idea-trust-calibration-probe-k3x9q2. |
| `kinds` | string | no | empty | Comma-separated kinds to keep: version, grounding, session, related-idea, plan, code, experiment, run, result, status. Empty keeps all. |
| `version` | integer | no | `0` | Keep only events about this idea version, plus events that name no version. 0 keeps all versions. |
| `limit` | integer | no | `200` | The most events to return, at most 500. |
| `open` | boolean | no | false | True to also open the trajectory tab in the IDE for the user. |

Result: `TrajectoryInfo` with `ideaId`, `title`, `status`, `currentVersion`, `notes`, `total`, `events`, `truncated`.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- Unknown event kind '`<k>`'. Use any of: `<kinds>`.
- The trajectory could not be read: `<reason>` (an idea neither side knows).

#### `acadus_discuss_result`

Starts an ideation session in acadus-kb about a recorded result and opens it in the knowledge base tab. Starting costs nothing. acadus-kb cannot store an opening context with a session, so the result is sent as the first turn, which calls a model. With `send` false the tool only starts the session and returns `seedText`. With `send` true it sends the seed after a second confirmation that names the estimate. `session` sends into an earlier session instead of starting one. Needs a knowledge base reached by folder or command with the ideation extension. Asks first (twice when sending).

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `resultId` | string | yes |  | The result id in the knowledge base, like result-triage-cut-latency-q7m2xa. |
| `send` | boolean | no | false | True to send the seed as the first turn after a second confirmation that names the cost. |
| `session` | string | no | empty | An existing session id to send the seed into. Leave empty to start a new session. |

Result: `DiscussResultInfo` with `success`, `message`, `resultId`, `sessionId`, `route`, `seeded`, `seedSent`, `estimatedCostUsd`, `seedText`.

Behavior: asks the user first when: first prompt when session is empty (starting a session); second prompt only when send is true (sending the seed as a turn, names the estimated cost) (skipped in brave mode); changes the project, settings or an external system; can start a model or agent call; needs an initialized project.

Errors:
- 'resultId' is the id of a result in the knowledge base, like result-triage-cut-latency-q7m2xa.
- The session could not be started: `<reason>`
- The user declined: start an ideation session about a result.

### Plans and implementations

#### `acadus_plan_idea`

Drafts `.acadus/plans/<plan id>.md` (status `draft`) for an idea with a `plan` job and returns the plan. The job reads the idea, the manifest and the project's languages. Uses the plan role's model, so it costs money, and it does not ask first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `ideaId` | string | yes |  | The idea id, like idea-trust-calibration-probe-k3x9q2. |

Result: `PlanInfo` with `id`, `path`, `idea`, `ideaVersion`, `status`, `title`, `approvedBy`, `smoke`, `acceptanceCriteria`.

Behavior: no confirmation; changes the project, settings or an external system; can start a model or agent call; needs an initialized project.

Errors:
- There is no idea to plan from: the knowledge base could not be read ("The knowledge base could not be used: `<reason>`")
- The idea could not be read.
- The plan job `<status>`: `<reason>`
- The plan job named no producer to run as the smoke test.

#### `acadus_plans`

Lists plans in `.acadus/plans/`, newest first, with idea version, status (`draft`, `approved`, `implemented`, `abandoned`), smoke configuration and acceptance criteria. `status` empty lists all.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `status` | string | no | empty | Only plans with this status. Empty lists all. |

Result: `PlanListInfo` with `plans`.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- Unknown status '`<s>`'. Use draft, approved, implemented, or abandoned.

#### `acadus_approve_plan`

Approves a draft plan and records who and when. Only an approved plan can be implemented. Asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `planId` | string | yes |  | The plan id, like plan-trust-probe-m4n8r1. |

Result: `PlanInfo` with `id`, `path`, `idea`, `ideaVersion`, `status`, `title`, `approvedBy`, `smoke`, `acceptanceCriteria`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system; needs an initialized project.

Errors:
- There is no plan `<id>` in .acadus/plans/.
- Plan `<id>` is `<status>`; only a draft can be approved.
- Plan `<id>` has an empty brief. Write what to build before approving.
- The user declined: approve a plan.

#### `acadus_implement_plan`

Implements an approved plan: creates branch `acadus/<plan id>` in a new git worktree outside the project, writes and commits the implementation record (state `running`) on it, runs an `implement` job there, checks the definition of done, and finalizes the record. A cancelled job is recorded as `abandoned`. Nothing is pushed or merged. With `commitPlan` Acadus commits the plan file when it is not committed as on disk. Asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `planId` | string | yes |  | The approved plan's id. |
| `commitPlan` | boolean | no | false | Commit the plan file first when it is not committed as it is on disk. Without it, an uncommitted plan is refused. |

Result: `ImplementationInfo` with `id`, `plan`, `state`, `branch`, `worktree`, `baseCommit`, `headCommit`, `producers`, `checks`, `suggestions`, `summary`, `deviations`, `assumptionsChanged`, `hard`, `warnings`.

Behavior: asks the user first (skipped in brave mode); changes the project, settings or an external system; can start a model or agent call; needs an initialized project.

Errors:
- The user declined: implement a plan.
- There is no plan `<id>` in .acadus/plans/.
- Plan `<id>` is `<status>`. Only an approved plan can be implemented.
- The project is not a git repository, and an implementation needs a branch. Run `git init` and make a first commit.
- The project has no commits yet. ...
- The plan file .acadus/plans/`<id>`.md is not committed as it is on disk ... (without commitPlan)
- The branch acadus/`<id>` already exists ...
- The worktree folder `<path>` is inside the project. ...
- The worktree could not be created: `<git message>`

#### `acadus_implementation_feedback`

Drafts knowledge base proposals from an implementation's summary: one `ideation-edit` when the agent proposed a revised statement, otherwise one `ideation-suggest` of type `assumption` per changed assumption, and one `ideation-suggest` of type `question` per hard thing. Without `confirm` it files nothing and returns the drafts. With `confirm` true it files them with `acadus-kb ideation suggest` and `propose-edit`, stores the proposal ids in the implementation record, and asks first.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `planId` | string | yes |  | The plan id whose implementation to report on. |
| `confirm` | boolean | no | false | True to file the drafts. False (the default) returns them without filing. |

Result: `FeedbackInfo` with `filed`, `message`, `drafts`, `proposalIds`.

Behavior: asks the user first when: only when confirm is true and there is at least one draft (skipped in brave mode); changes the project, settings or an external system; needs an initialized project.

Errors:
- Plan `<id>` has no implementation summary to draft proposals from.
- There is no implementation record for plan `<id>`.
- Filing the proposal '`<label>`' failed: `<reason>`
- The user declined: file proposals in the knowledge base.

#### `acadus_review_implementation`

Returns the branch, base commit and tip, whether the branch is merged into the current branch, the commits and the changed files. Read only.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `planId` | string | yes |  | The plan id. |

Result: `ReviewInfo` with `plan`, `branch`, `baseCommit`, `tip`, `merged`, `commits`, `changedFiles`.

Behavior: no confirmation; read only; needs an initialized project.

Errors:
- There is no implementation record for plan `<id>`.
- The branch `<b>` is gone and the record has no head commit.

#### `acadus_mark_plan_implemented`

Sets a plan to `implemented` once its branch is merged into the current branch.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `planId` | string | yes |  | The plan id. |
| `force` | boolean | no | false | Mark it even though no merge was detected. |

Result: `MarkImplementedInfo` with `plan`, `status`, `merged`.

Behavior: no confirmation; changes the project, settings or an external system; needs an initialized project.

Errors:
- The branch of plan `<id>` is not merged into the current branch. Merge it first, or pass force to mark the plan implemented anyway.

### Project setup

#### `acadus_list_templates`

Lists the bundled paper templates (venue class and style files) and which one the manuscript uses (`current`).

Arguments: none.

Result: `TemplateList` with `templates`.

Behavior: no confirmation; read only.

#### `acadus_initialize_project`

Scaffolds the open repository as an Acadus project: `data/`, `scripts/`, `results/`, `figures/`, the manuscript folder with the chosen template, `.acadus/manifest.yaml`, `.acadus/acadus.conf`, `.claude/skills/acadus/SKILL.md` and a `CLAUDE.md` section, and a style skill and CLAUDE.md section for a venue template. Only creates what is missing. `dryRun` lists what it would create. No confirmation.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `manuscriptRoot` | string | no | `"paper"` | Manuscript folder inside the project. |
| `template` | string | no | `"plain"` | Template id from acadus_list_templates. |
| `createExampleProducer` | boolean | no | false | Add scripts/example_producer.py. |
| `initGit` | boolean | no | false | Run git init when the folder is not a repository. |
| `appendRequirements` | boolean | no | true | Add acadus-exp (the artifact helper and runner) to requirements.txt. |
| `gitignoreArtifacts` | boolean | no | false | Add generated results and figures to .gitignore. |
| `dryRun` | boolean | no | false | Only report what would be created. |

Result: `ScaffoldReport` with `dryRun`, `manuscriptRoot`, `template`, `created`, `skipped`.

Behavior: no confirmation; changes the project, settings or an external system.

Errors:
- The manuscript root must be a folder inside the project.
- Unknown template '`<id>`'. Use one of `<ids>`.

#### `acadus_prepare_template_migration`

Copies the manuscript to a shadow folder, swaps the venue files, lets Claude Code reconcile the content there, and compile-checks the result. Nothing in the real manuscript changes until `acadus_apply_template_migration`. Takes minutes and runs Claude Code, so it asks first. One pending migration at a time. `allowUncommittedChanges` proceeds although git has uncommitted changes, and should be set only when the user agreed.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `toTemplate` | string | yes |  | Target template id from acadus_list_templates. |
| `allowUncommittedChanges` | boolean | no | false | Proceed although git has uncommitted changes; only when the user agreed. |

Result: `MigrationProposal` with `from`, `to`, `compileSucceeded`, `compileErrorSummary`, `claudeSummary`, `infrastructureChanges`, `contentChanges`, `note`.

Behavior: asks the user first (skipped in brave mode); read only; can start a model or agent call; needs an initialized project.

Errors:
- Unknown template '`<id>`'. Use one of `<ids>`.
- The manuscript already uses the `<name>` template.
- A migration to `<id>` is already pending; apply or discard it first.
- Template migration failed: `<reason>`
- The user declined: change paper template. (message also covers uncommitted changes)

#### `acadus_apply_template_migration`

Applies the pending migration: venue infrastructure files always, and the content files you accept (all by default minus `rejectPaths`, or only `acceptPaths` when `acceptAll` is false). Then recompiles.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `acceptAll` | boolean | no | true | Accept every content change except rejectPaths. |
| `acceptPaths` | string[] | no | empty list | Content paths to accept when acceptAll is false. |
| `rejectPaths` | string[] | no | empty list | Content paths to keep as they are. |

Result: `MigrationOutcome` with `applied`, `template`, `acceptedFiles`, `keptFiles`.

Behavior: no confirmation; changes the project, settings or an external system.

Errors:
- No template migration is pending; call acadus_prepare_template_migration first.
- '`<path>`' is not one of the migration's content changes: `<candidates>`

#### `acadus_discard_template_migration`

Discards the pending migration without touching the manuscript.

Arguments: none.

Result: `MigrationOutcome` with `applied`, `template`, `acceptedFiles`, `keptFiles`.

Behavior: no confirmation; read only.

Errors:
- No template migration is pending.

#### `acadus_list_skills`

Lists the curated skills Acadus can install into `.claude/skills/` and whether each is installed.

Arguments: none.

Result: `SkillList` with `skills`.

Behavior: no confirmation; read only.

#### `acadus_install_skill`

Installs (or, with `install` false, removes) a skill from the registry in `.claude/skills/<id>/`.

| Argument | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `skillId` | string | yes |  | Skill id from acadus_list_skills. |
| `install` | boolean | no | true | false removes the skill instead. |

Result: `SkillList` with `skills`.

Behavior: no confirmation; changes the project, settings or an external system.

Errors:
- Unknown skill '`<id>`'. acadus_list_skills lists them.
- Could not install '`<id>`'. / Could not uninstall '`<id>`'.


## Settings the tools can change

`acadus_get_settings` lists these keys. `acadus_update_setting` changes the writable ones. In PyCharm an `ide` key is an application-level setting and a `project` key is stored for the open project. In VS Code `ide` keys change user settings and `project` keys change workspace settings. A read-only key says so in `description` and names the way to change it. The full descriptions of the underlying settings are in [Settings](settings.md).

| Key | Scope | Type and range | VS Code setting | Writable |
|---|---|---|---|---|
| `aiBackend` | ide | enum `CLAUDE_CLI`, `HTTP`, `NONE` | `acadus.ai.backend` | yes |
| `httpEndpointBaseUrl` | ide | string | `acadus.ai.http.baseUrl` | yes |
| `httpModelName` | ide | string | `acadus.ai.http.model` | yes |
| `claudeCliExecutablePath` | ide | string | `acadus.agents.claudeCli.executablePath` | yes, asks first |
| `claudeCliModel` | ide | string | `acadus.ai.claudeCli.model` | yes |
| `codexExecutablePath` | ide | string | `acadus.agents.codex.executablePath` | yes, asks first |
| `latexEngine` | ide | enum `LATEXMK`, `PDFLATEX`, `XELATEX`, `LUALATEX` | `acadus.latex.engine` | yes |
| `executionTimeoutSeconds` | ide | integer 1 to 3600 | `acadus.execution.timeoutSeconds` | yes |
| `autoRegenOnSave` | ide | boolean | `acadus.autoRegen.onSave` | yes |
| `autoRegenMaxSeconds` | ide | integer 1 to 300 | `acadus.autoRegen.maxSeconds` | yes |
| `rulesFindClaims` | ide | enum `ON_REQUEST`, `AUTOMATIC` | `acadus.rules.findClaims` | yes |
| `rulesOnBroken` | ide | enum `FLAG`, `SUGGEST` | `acadus.rules.onBroken` | yes |
| `rewriteOnRegenerate` | ide | boolean | `acadus.ai.rewriteOnRegenerate` | yes |
| `agentDefaultEngine` | ide | string | `acadus.agents.defaultEngine` | yes, asks first |
| `agentEngine.<role>` | ide | string | the `engine` of `acadus.agents.roles.<role>` | yes, asks first |
| `agentModel.<role>` | ide | string | the `model` of `acadus.agents.roles.<role>` | yes |
| `acadusKbExecutablePath` | ide | string | `acadus.knowledgeBase.executablePath` | yes, asks first |
| `knowledgeBaseBudgetUsd` | ide | number | `acadus.knowledgeBase.budgetUsd` | no, only the user changes it |
| `manuscriptRoot` | project | string, normalized to end in `/` | `acadus.manuscript.root` | yes |
| `latexRootDocument` | project | string | `acadus.latex.rootDocument` | yes |
| `generatedValuesPath` | project | string | `acadus.latex.generatedValuesPath` | yes |
| `latexPdfSync` | project | enum `OFF`, `NOTIFY`, `AUTO` | `acadus.latex.pdfSync` | yes |
| `paperTemplate` | project | string | none | no, use `acadus_prepare_template_migration` |
| `overleafRemoteUrl` | project | string | `acadus.overleaf.remoteUrl` | no, use `acadus_overleaf_connect` |
| `overleafLastSyncedCommit` | project | string | `acadus.overleaf.lastSyncedCommit` | no |
| `overleafAutoPullMinutes` | project | integer 0 to 1440 (0 is off), applies on the next open | `acadus.overleaf.autoPullMinutes` | yes |
| `zoteroLocalApiBaseUrl` | project | string | `acadus.zotero.localApiBaseUrl` | yes |
| `zoteroAdditionalGroupIds` | project | string, comma separated | `acadus.zotero.additionalGroupIds` | yes |
| `zoteroBibPath` | project | string | `acadus.zotero.bibPath` | yes |
| `knowledgeBaseExternalPath` | project | string | `acadus.knowledgeBase.externalPath` | no, use `acadus_kb_link` |
| `knowledgeBaseConnection` | project | `folder`, `command` or `server` | `acadus.knowledgeBase.connection` | no, only the user changes it |
| `knowledgeBaseServerUrl` | project | string | `acadus.knowledgeBase.serverUrl` | no, only the user changes it |

`<role>` is one of `rewrite`, `template-migration`, `plan`, `implement`, `text-check`, `health-check`. A blank engine means the default engine and a blank model means the engine's own model. `agentDefaultEngine` falls back to `claude-cli` when set blank.

The description text of `acadus_update_setting` in the Kotlin source lists the program-choosing keys as the Claude CLI and Codex paths. The code also treats `agentDefaultEngine`, `agentEngine.<role>` and `acadusKbExecutablePath` as program-choosing, and the VS Code description says so for the acadus-kb program. The prompt appears for all five kinds in both IDEs.

Secrets (`ai_api_key`, `overleaf_token`, `overleaf_account_token`) are not settings. Set them with `acadus_set_secret`. `acadus_get_settings` reports only whether each is stored.

Settings that exist in the IDEs but that no tool exposes: onboarding flags and dismissed hints, SyncTeX and the PDF viewer, `args`, `env` and `cwd` of a producer (edit `.acadus/manifest.yaml`, see [Manifest](../manuscript/manifest.md)), and AI options beyond the keys above, which live in `.acadus/acadus.conf` (see [Rewrites](../manuscript/rewrites.md)).

## Result types

Every tool except `acadus_read_run_log` and `acadus_set_secret` returns one of these objects (PyCharm as structured content, VS Code as the same object serialized to JSON text). A trailing `?` marks a field that can be `null` or absent. `T[]` is an array of `T`.

| Type | Fields |
|---|---|
| `AcadusStatus` | `acadusEnabled`: boolean, `projectDir`: string, `manifestPath`: string, `manuscriptRoot`: string, `rootDocument`: string?, `paperTemplate`: string, `producerCount`: integer, `artifactCount`: integer, `bindingCount`: integer, `staleArtifacts`: StaleArtifactInfo[], `problems`: string[], `pdfCurrent`: boolean?, `overleafConnected`: boolean, `pendingRewrites`: integer, `onboarding`: OnboardingStatus, `nextSteps`: string[], `knowledgeBase`: KnowledgeBaseSummary? |
| `AgentEngineInfo` | `id`: string, `capabilities`: string[], `available`: boolean?, `detail`: string? |
| `AgentEnginesReport` | `defaultEngine`: string, `engines`: AgentEngineInfo[], `roles`: AgentRoleInfo[] |
| `AgentJobSummary` | `id`: string, `role`: string, `kind`: string, `engine`: string, `model`: string?, `status`: string, `startedAt`: string, `finishedAt`: string, `durationMs`: integer, `permissionProfile`: string, `costUsd`: number?, `inputTokens`: integer?, `outputTokens`: integer?, `cacheReadTokens`: integer?, `cacheCreationTokens`: integer?, `changedFiles`: string[]?, `error`: string? |
| `AgentJobsReport` | `matching`: integer, `unreadable`: integer, `jobs`: AgentJobSummary[] |
| `AgentRoleInfo` | `role`: string, `engine`: string, `model`: string?, `engineInstalled`: boolean |
| `ArtifactInfo` | `id`: string, `kind`: string, `path`: string, `selector`: string?, `format`: string?, `producerId`: string, `status`: string, `currentValue`: string?, `bindings`: BindingInfo[], `bindingSnippet`: string |
| `ArtifactList` | `artifacts`: ArtifactInfo[] |
| `ArtifactSpec` | `id`: string, `kind`: string, `path`: string, `selector`: string?, `format`: string? |
| `BibConflictInfo` | `citeKey`: string, `kind`: string, `trackedText`: string, `currentText`: string? |
| `BibResolution` | `citeKey`: string, `action`: string, `content`: string? |
| `BibliographyReport` | `bibliographyFiles`: string[], `bibliographyDeclared`: boolean, `tracked`: TrackedReferenceInfo[], `conflicts`: BibConflictInfo[] |
| `BindingInfo` | `artifactId`: string, `file`: string, `line`: integer?, `renderedText`: string? |
| `BindingsReport` | `bindings`: BindingInfo[], `unboundArtifacts`: UnboundArtifact[], `unknownIds`: BindingInfo[] |
| `CheckInfo` | `check`: string, `status`: string, `message`: string? |
| `CheckResult` | `ok`: boolean, `detail`: string |
| `CitationCheckResult` | `status`: string, `file`: string?, `offline`: boolean, `knowledge_base`: string?, `summary`: JSON object, `entries`: JSON array |
| `CommentMessageInfo` | `id`: string, `author`: string, `agent`: boolean, `at`: string, `text`: string, `edited`: boolean, `deleted`: boolean |
| `CommentThreadInfo` | `id`: string, `file`: string, `line`: integer?, `status`: string (`open` or `resolved`), `textRemoved`: boolean, `textChanged`: boolean, `quote`: string (the text as commented on), `currentText`: string? (what stands there now, when changed), `messages`: CommentMessageInfo[] |
| `CommentThreadList` | `threads`: CommentThreadInfo[], `problems`: string[] |
| `CompileReport` | `success`: boolean, `exitCode`: integer, `durationMs`: integer, `rootDocument`: string, `pdfPath`: string?, `errors`: LogEntryInfo[], `warnings`: LogEntryInfo[], `warningCount`: integer, `outputTail`: string |
| `ConflictResolution` | `path`: string, `action`: string, `content`: string? |
| `DetectedArtifact` | `suggestedId`: string, `kind`: string, `path`: string, `line`: integer? |
| `DetectedArtifacts` | `script`: string, `artifacts`: DetectedArtifact[] |
| `DiscussResultInfo` | `success`: boolean, `message`: string, `resultId`: string, `sessionId`: string?, `route`: string?, `seeded`: boolean?, `seedSent`: boolean?, `estimatedCostUsd`: number?, `seedText`: string? |
| `DraftInfo` | `kind`: string, `ideaId`: string, `type`: string, `label`: string, `statement`: string, `rationale`: string |
| `EffectiveAiConfig` | `providerOverrideFromConf`: string?, `httpBaseUrl`: string, `httpModel`: string, `claudeCliPath`: string, `claudeCliModel`: string, `rewriteContext`: string, `rewriteBackendAvailable`: boolean |
| `EnvironmentReport` | `latexEngine`: string, `latex`: CheckResult, `latexInstallUrl`: string?, `biber`: CheckResult, `bibtex`: CheckResult, `aiBackend`: string, `rewriteBackendAvailable`: boolean, `claudeCli`: CheckResult?, `overleafConnected`: boolean, `zotero`: CheckResult? |
| `ExperimentCompareInfo` | `experimentId`: string, `producer`: string?, `commit`: string?, `metrics`: string[], `configurations`: ExperimentConfigurationInfo[], `hasValues`: boolean, `warnings`: string[] |
| `ExperimentConfigurationInfo` | `id`: string, `key`: string, `params`: string, `finished`: integer, `failed`: integer, `cancelled`: integer, `lost`: integer, `pending`: integer, `running`: integer, `metrics`: ExperimentMetricInfo[] |
| `ExperimentInfo` | `id`: string, `valid`: boolean, `problems`: string[], `producer`: string?, `tests`: string[], `state`: string?, `planned`: integer?, `finished`: integer, `running`: integer, `pending`: integer, `failed`: integer, `cancelled`: integer, `lost`: integer |
| `ExperimentListInfo` | `experiments`: ExperimentInfo[] |
| `ExperimentMetricInfo` | `metric`: string, `n`: integer, `mean`: number?, `std`: number?, `min`: number?, `max`: number? |
| `ExperimentRunInfo` | `index`: integer, `configuration`: string, `seed`: integer?, `state`: string, `runId`: string?, `reused`: boolean, `error`: string?, `jobId`: string?, `schedulerState`: string?, `schedulerDetail`: string? |
| `ExperimentStatusInfo` | `experimentId`: string, `producer`: string?, `state`: string, `driverAlive`: boolean, `stopped`: string?, `target`: string?, `commit`: string?, `tests`: string[], `startedAt`: string?, `endedAt`: string?, `planned`: integer, `pending`: integer, `queued`: integer, `running`: integer, `finished`: integer, `failed`: integer, `cancelled`: integer, `lost`: integer, `runs`: ExperimentRunInfo[], `warnings`: string[], `message`: string? |
| `FeedbackInfo` | `filed`: boolean, `message`: string, `drafts`: DraftInfo[], `proposalIds`: string[] |
| `FreshnessReport` | `producerId`: string, `inputs`: InputHash[], `inputsHashMatches`: boolean, `recordedInputsHash`: string?, `currentInputsHash`: string, `artifacts`: StaleArtifactInfo[], `lastProduced`: LastProduced? |
| `ImplementationInfo` | `id`: string, `plan`: string, `state`: string, `branch`: string, `worktree`: string, `baseCommit`: string, `headCommit`: string?, `producers`: string[], `checks`: CheckInfo[], `suggestions`: string[], `summary`: string?, `deviations`: string[], `assumptionsChanged`: string[], `hard`: string[], `warnings`: string[] |
| `InputHash` | `path`: string, `currentHash`: string |
| `KnowledgeBaseContributeResult` | `success`: boolean, `supported`: boolean, `message`: string |
| `KnowledgeBaseInfo` | `present`: boolean, `path`: string, `external`: boolean, `name`: string?, `papers`: integer, `openProposals`: integer, `agentsConnected`: boolean, `agentsNeedReconnect`: boolean, `mcpServerName`: string, `acadusKbVersion`: string?, `acadusKbProblem`: string?, `nextSteps`: string[], `connection`: string?, `connectionDetail`: string?, `upstreams`: KnowledgeBaseUpstreamInfo[]?, `server`: KnowledgeBaseServerInfo?, `canContribute`: boolean? |
| `KnowledgeBaseOpened` | `route`: string |
| `KnowledgeBasePlanInfo` | `papers`: integer, `cards`: integer, `estimatedCostUsd`: number, `budgetUsd`: number |
| `KnowledgeBasePullResult` | `success`: boolean, `message`: string, `upstreams`: KnowledgeBasePullUpstream[] |
| `KnowledgeBasePullUpstream` | `name`: string, `status`: string, `reason`: string?, `papers`: integer?, `concepts`: integer? |
| `KnowledgeBaseRunResult` | `success`: boolean, `status`: string?, `message`: string, `newPapers`: integer?, `costUsd`: number? |
| `KnowledgeBaseServerInfo` | `url`: string, `signedIn`: boolean, `tokenRejected`: boolean, `account`: string?, `slug`: string?, `mcpUrl`: string? |
| `KnowledgeBaseSetupResult` | `knowledgeBase`: KnowledgeBaseInfo, `agentSteps`: string[], `agentError`: string? |
| `KnowledgeBaseSummary` | `path`: string, `papers`: integer, `openProposals`: integer, `agentsConnected`: boolean |
| `KnowledgeBaseUpstreamInfo` | `name`: string, `source`: string, `hosted`: boolean, `tokenEnv`: string?, `pulledAt`: string?, `stale`: boolean, `staleReason`: string?, `papers`: integer?, `concepts`: integer? |
| `LastProduced` | `commit`: string?, `at`: string?, `dirtyWorkingTree`: boolean |
| `LogEntryInfo` | `message`: string, `file`: string?, `line`: integer? |
| `ManifestWriteReport` | `producerId`: string, `createdProducer`: boolean, `addedArtifactIds`: string[], `bindingSnippets`: map of string, `problems`: string[] |
| `MarkImplementedInfo` | `plan`: string, `status`: string, `merged`: boolean |
| `MigrationFileChange` | `path`: string, `change`: string, `currentFile`: string?, `proposedFile`: string? |
| `MigrationOutcome` | `applied`: boolean, `template`: string, `acceptedFiles`: string[], `keptFiles`: string[] |
| `MigrationProposal` | `from`: string, `to`: string, `compileSucceeded`: boolean, `compileErrorSummary`: string?, `claudeSummary`: string, `infrastructureChanges`: MigrationFileChange[], `contentChanges`: MigrationFileChange[], `note`: string |
| `OnboardingStatus` | `initialized`: boolean, `producerRegistered`: boolean, `valueBound`: boolean, `regenerated`: boolean, `rewriteApproved`: boolean, `pdfCompiled`: boolean |
| `OverleafConflictContent` | `path`: string, `localContent`: string?, `overleafContent`: string?, `binary`: boolean?, `localSize`: integer?, `overleafSize`: integer?, `overleafCopy`: string? |
| `OverleafConflictInfo` | `path`: string, `existsLocally`: boolean, `existsOnOverleaf`: boolean, `binary`: boolean?, `overleafCopy`: string? |
| `OverleafConnection` | `remoteUrl`: string, `tokenStored`: boolean, `syncRoot`: string? |
| `OverleafSyncReport` | `success`: boolean, `error`: string?, `changedFiles`: string[], `conflicts`: OverleafConflictInfo[], `syncRoot`: string?, `note`: string? |
| `PendingRewrites` | `rewrites`: RewriteInfo[] |
| `PlanInfo` | `id`: string, `path`: string, `idea`: string, `ideaVersion`: integer, `status`: string, `title`: string, `approvedBy`: string?, `smoke`: SmokeInfo, `acceptanceCriteria`: string[] |
| `PlanListInfo` | `plans`: PlanInfo[] |
| `ProducerInfo` | `id`: string, `script`: string, `interpreter`: string, `inputs`: string[], `args`: string[], `env`: map of string, `cwd`: string?, `artifactIds`: string[], `downstreamProducers`: string[], `lastProduced`: LastProduced?, `staleArtifacts`: string[], `runKind`: string?, `target`: string?, `paramNames`: string[]? |
| `ProducerList` | `producers`: ProducerInfo[] |
| `ProducerRunReport` | `producerId`: string, `succeeded`: boolean, `exitCode`: integer, `timedOut`: boolean, `cancelled`: boolean, `durationMs`: integer, `notRunReason`: string?, `changedArtifacts`: string[], `unchangedArtifacts`: string[], `stderrTail`: string, `stderrFile`: string?, `runner`: string?, `runId`: string?, `state`: string?, `failureCode`: string? |
| `RecordExperimentResultInfo` | `success`: boolean, `supported`: boolean, `message`: string, `resultId`: string?, `runs`: integer?, `bundlePath`: string?, `exportFormat`: string?, `experimentIncluded`: boolean?, `attempts`: string[]?, `acadusKbResult`: string?, `next`: string? |
| `RecordResultInfo` | `success`: boolean, `supported`: boolean, `message`: string, `exportPath`: string?, `exportFormat`: string?, `resultId`: string?, `acadusKbResult`: string?, `next`: string? |
| `ReferenceOutcome` | `subject`: string, `success`: boolean, `message`: string, `needsConflictResolution`: boolean? |
| `ReferenceOutcomes` | `outcomes`: ReferenceOutcome[], `bibliographyDeclared`: boolean |
| `RegenerationReport` | `runs`: ProducerRunReport[], `proposedRewrites`: RewriteInfo[], `remainingStale`: StaleArtifactInfo[], `ruleProblems`: RuleInfo[] |
| `RuleInfo` | `file`: string, `line`: integer, `rule`: string, `state`: string, `message`: string, `warnings`: string[], `sentence`: string or null |
| `RuleCheckReport` | `rules`: RuleInfo[], `problem`: string or null |
| `AcceptedRules` | `accepted`: RuleInfo[] |
| `RuleCounts` | `holds`, `broken`, `cannotCheck`, `needsReview`, `invalid`: integer |
| `ResolutionReport` | `applied`: string[], `remainingConflicts`: string[], `note`: string |
| `ReviewInfo` | `plan`: string, `branch`: string, `baseCommit`: string, `tip`: string, `merged`: boolean, `commits`: string[], `changedFiles`: string[] |
| `RewriteDecision` | `rewriteId`: string, `applied`: boolean, `reason`: string? |
| `RewriteInfo` | `rewriteId`: string, `artifactId`: string, `file`: string, `line`: integer?, `original`: string, `proposed`: string |
| `RunExportInfo` | `path`: string, `format`: string, `bytes`: integer, `project`: string, `producerId`: string, `runId`: string, `exitCode`: integer, `succeeded`: boolean, `state`: string?, `inGit`: boolean, `commit`: string?, `dirty`: boolean, `artifacts`: string[], `tests`: RunExportTestInfo[] |
| `RunExportTestInfo` | `kb`: string?, `idea`: string, `version`: integer |
| `RunInfo` | `runId`: string, `producerId`: string, `exitCode`: integer?, `state`: string, `runner`: string, `environmentKind`: string?, `succeeded`: boolean, `timestamp`: string?, `durationMs`: integer?, `timedOut`: boolean, `cancelled`: boolean, `hasStdout`: boolean, `hasStderr`: boolean |
| `RunList` | `runs`: RunInfo[] |
| `ScaffoldReport` | `dryRun`: boolean, `manuscriptRoot`: string, `template`: string, `created`: string[], `skipped`: string[] |
| `SecretPresence` | `aiApiKey`: boolean, `overleafToken`: boolean, `overleafAccountToken`: boolean |
| `SettingInfo` | `key`: string, `scope`: string, `type`: string, `value`: string, `allowedValues`: string[]?, `writable`: boolean, `description`: string |
| `SettingsReport` | `settings`: SettingInfo[], `effectiveAi`: EffectiveAiConfig, `secretsConfigured`: SecretPresence, `confFiles`: string[] |
| `SkillInfo` | `id`: string, `name`: string, `summary`: string, `installed`: boolean, `source`: string?, `license`: string? |
| `SkillList` | `skills`: SkillInfo[] |
| `SmokeInfo` | `producer`: string, `target`: string?, `params`: map of string |
| `StaleArtifactInfo` | `artifactId`: string, `producerId`: string?, `reason`: string |
| `SuggestedWordingInfo` | `rewrites`: RewriteInfo[], `failures`: string[] |
| `TargetCheckInfo` | `check`: string, `status`: string, `message`: string |
| `TargetCheckReport` | `target`: string, `ok`: boolean, `failed`: integer, `warnings`: integer, `checks`: TargetCheckInfo[] |
| `TargetInfo` | `name`: string, `valid`: boolean, `default`: boolean, `host`: string, `scheduler`: string, `environment`: string, `problems`: string[] |
| `TargetsReport` | `runner`: string, `targets`: TargetInfo[], `defaultTarget`: string?, `problems`: string[], `note`: string? |
| `TemplateInfo` | `id`: string, `name`: string, `manuscriptFiles`: string[], `current`: boolean |
| `TemplateList` | `templates`: TemplateInfo[] |
| `TrackedReferenceInfo` | `citeKey`: string, `zoteroKey`: string, `library`: string |
| `TrajectoryEventInfo` | `at`: string, `kind`: string, `version`: integer?, `seenIn`: string[], `id`: string?, `title`: string, `detail`: string, `targets`: string[] |
| `TrajectoryInfo` | `ideaId`: string, `title`: string?, `status`: string?, `currentVersion`: integer?, `notes`: string[], `total`: integer, `events`: TrajectoryEventInfo[], `truncated`: boolean? |
| `UnboundArtifact` | `artifactId`: string, `path`: string |
| `ValueMismatch` | `artifactId`: string, `file`: string, `line`: integer?, `expected`: string, `actual`: string |
| `ValueMismatches` | `mismatches`: ValueMismatch[] |
| `ZoteroCollectionInfo` | `key`: string, `name`: string, `parentKey`: string? |
| `ZoteroCollections` | `libraryId`: string, `collections`: ZoteroCollectionInfo[] |
| `ZoteroItemInfo` | `key`: string, `itemType`: string, `title`: string, `creators`: string, `date`: string, `doi`: string, `libraryId`: string, `link`: string |
| `ZoteroItems` | `items`: ZoteroItemInfo[], `truncated`: boolean? |
| `ZoteroLibraries` | `libraries`: ZoteroLibraryInfo[] |
| `ZoteroLibraryInfo` | `id`: string, `name`: string, `isGroup`: boolean |
