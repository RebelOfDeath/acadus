# Claude Code experience study

Date: 2026-12-21. Branch `oss/uxclaude`.

## Method

- Installed the marketplace from the checkout into an isolated Claude Code config (`CLAUDE_CONFIG_DIR` in a
  scratch folder): `claude plugin marketplace add <worktree>`, then all five plugins.
- Built the CLI (`npm ci && npm run build -w packages/cli`).
- Drove `acadus mcp` with an MCP client script, the way Claude Code does, on an empty folder and on a copy of
  `examples/iris-classification`. Measured tool list size, result sizes and times.
- Read the commands, skills, READMEs and the pane code and tests. Ran `claude plugin validate` and
  `claude plugin test`.
- Not done: real `claude -p` sessions. The nested `claude` in this environment has no credentials of its own
  ("Not logged in", then "Invalid API key"), so natural language prompts ("which numbers in my paper are out of
  date?", "rerun what's stale", "check my citations", "sync with Overleaf") were traced by hand: the tools the
  skill sends Claude to, and what they return.

Timings on the iris copy: `acadus_status` 25 ms, `acadus_regenerate_all_stale` 3.2 s for two producers,
`acadus_compile_manuscript` 2.6 s, `acadus_check_citations` offline 0.8 s. Speed is not a problem.

## Findings, ranked

Severity: **blocks** (the flow does not work), **slows** (works with detours, extra calls or wrong turns),
**polish**.

### 1. The plugin's server cannot start before `@acadus/cli` is on npm, and says nothing (blocks, fixed)

Where: `claude/acadus/.claude-plugin/plugin.json` ran `npx -y @acadus/cli mcp`.

What a user sees: `claude mcp list` prints
`plugin:acadus:acadus: npx -y @acadus/cli mcp ... ✘ Failed to connect`. The reason is only in npm's stderr,
which Claude Code does not show: `npm error 404 Not Found - GET https://registry.npmjs.org/@acadus%2fcli`.
The commands and skills load and tell Claude to call `acadus_status`, which does not exist, so Claude guesses.
A locally built CLI is ignored unless the user registers a second server by hand, and the README then warns that
the tools appear twice if the plugin is also installed.

Fix: `claude/acadus/bin/acadus-mcp.mjs` starts the server. It tries the plugin option "Acadus command"
(`/plugin configure acadus@acadus`, for example `node /path/to/acadus.cjs`), then `acadus` on `PATH`, then
`npx -y @acadus/cli`. When none starts, it still connects and serves one tool, `acadus_status`, plus MCP
`instructions`, both saying what it tried and how to install:

```
Tried:
- the plugin option "Acadus command" (/nope/acadus): not found
- npx -y @acadus/cli: @acadus/cli is not on the npm registry yet
```

The commands and the skill now say to show these steps and stop.

### 2. Rewrites of captions came back with a placeholder in place of the value (blocks, fixed)

Where: `vscode/packages/core/src/latex/LaTeXRewriteProtector.ts` (and the Kotlin original).

What a user sees: after changing `MAX_EPOCHS`, `acadus_regenerate` proposed

```
"proposed": "... \\caption{Training loss over «P2» epochs for the best\n    configuration.} ..."
```

Applying it would have written `«P2»` into the paper. `\acadusvalue{max_epochs}` was masked as `«P2»`, then the
whole `\caption{...}` as `«P3»`, and restoring in insertion order left `«P2»` inside the restored caption. The
spans now go back newest first, in TypeScript and Kotlin, with a test.

### 3. After a regeneration Claude cannot tell which sentences to check (slows, fixed)

Where: `acadus_regenerate` and `acadus_regenerate_all_stale` results, the `acadus` skill and `/acadus:regenerate`.

What happens: in MCP mode rewrites are substitutions (the agent writes the prose), and a value bound with
`\acadusvalue` updates by itself, so `proposedRewrites` is empty after nearly every run. The result only lists
artifact ids: `"changedArtifacts":["fig_loss","fig_confusion","fig_hparam","acc","f1",...]`. It has no old
or new value and no location. The skill told Claude to "go through every proposed rewrite", which finds nothing,
and to report "old and new values", which it cannot without having called `acadus_list_artifacts` (9 KB on the
iris project) before the run. A drop in accuracy that makes a claim false goes unnoticed.

Fix: `acadus mcp` adds `valueChanges` to the three regeneration results:

```
"valueChanges":[{"artifactId":"acc","before":"84.44%","after":"80.00%",
  "usedAt":["paper/main.tex:52","paper/main.tex:149","paper/main.tex:163","paper/main.tex:185"]}, ...]
```

The skill and the command now tell Claude to read each `usedAt` line and rewrite the sentences the new value
contradicts. The pane got the matching button (item 9).

### 4. Next steps send Claude to tools the server does not have (slows, fixed)

Where: `acadus_status` and `acadus_kb_status` next steps, `EXCLUDED_TOOLS` in `vscode/packages/cli/src/mcp/tools.ts`.

What Claude reads: `"Claude Code is not connected to the literature knowledge base: acadus_kb_connect_agents."`
and `"...; acadus_kb_open shows a record to the user."`. Both tools were left out of `acadus mcp`; the stated
reason, "The acadus-kb plugin does that", is wrong for a project's own `literature/` knowledge base, since the
plugin takes one fixed folder.

Fix: `acadus_kb_connect_agents` is served (it does what `acadus_kb_link` already did from the CLI). Next steps
that name a tool the server leaves out are dropped or reworded, for example the review step now points at the
acadus-kb web UI.

### 5. Tool descriptions are written for the IDE (slows, fixed)

Where: descriptions from `vscode/packages/core/src/ops/toolSpecs.ts`, as served by `acadus mcp`.

What Claude reads: "The IDE asks the user first unless MCP brave mode is on." (13 tools),
"as shown in the Runs tab", "what approving it in the review dialog does", "stores its git token in the IDE
password safe", and for `acadus_regenerate` "the AI rewrite backend proposes an updated version of the
surrounding paragraph". In Claude Code brave mode is on, there is no IDE, secrets are in
`~/.acadus/secrets.json`, and there is no rewrite backend. The server sent no `instructions`.

Fix: `forCodingAgent` rewords the served descriptions (a test checks no description mentions brave mode or the
IDE asking), and the server sends short `instructions` that say where to start and what to do with
`valueChanges`.

### 6. `acadus tool read_run_log` crashed, so the pane's Log button showed a stack frame (blocks, pane, fixed)

What a user sees: `acadus: SyntaxError: Unexpected token 'B', "Best param"... is not valid JSON`. The pane shows the
last stderr line, which was `at async runCli (.../acadus.cjs:82994:25)`. `read_run_log` answers with plain text
and `acadus tool` parsed every result as JSON. The pane test passed because its fake returned
`{ "text": ... }`. Both now handle text, and the fake returns plain text like the real tool.

### 7. Two `acadus` skills after `/acadus:init` (slows, mitigated)

Where: `acadus_initialize_project` writes `.claude/skills/acadus/SKILL.md` (pinned byte for byte to the Kotlin
scaffolder) next to the plugin's `acadus:acadus` skill.

What happens: both load. The project copy says "When you are connected to the IDE's MCP server" and "Prefer the
IDE actions", and uses `json:.accuracy` selectors, while the plugin skill uses `$.accuracy`. The plugin skill
now says the project copy covers manifest syntax and the plugin skill covers the loop. Left: the scaffolded
text is shared with PyCharm and VS Code and pinned by a hash test, so changing it needs the Kotlin side too.

### 8. Commands asked for more calls than they needed, and said little about the missing CLI (polish, fixed)

`/acadus:status` called `acadus_list_bindings` (3 KB on iris) to report unused results, which no one asked for;
it now calls `acadus_status` and `acadus_verify_values`, groups stale results by producer, and answers in one
line when all is current. `/acadus:regenerate` and `/acadus:init` were shortened, use `valueChanges`, and stop
with the install steps when the CLI is missing. `/acadus:init` lists the template names in its hint. The skill kept
its length (104 lines) but now matches what the tools return, and names the Overleaf tools.

### 9. Pane: raw tool text and a regeneration that changes the paper silently (polish, fixed)

- Next steps showed agent text: "26 artifact(s) are stale: acadus_regenerate_all_stale reruns their producers
  in dependency order." They now read "26 artifact(s) are stale."
- The sync estimate showed "papers: 0, cards: 6, estimatedCostUsd: 0.5889, budgetUsd: 5". It now reads
  "0 new papers, 6 cards to compute, about $0.59 (budget $5)."
- "Regenerate all" reported "Regenerated 2 producers." and nothing else. It now says
  "Regenerated eda, train: 26 results changed." (and which failed), lists the changed results, and offers
  **Ask Claude to check the text**, which puts a request to review those sentences in the prompt box.
- A missing CLI showed the error with "Loading..." under it forever. The error now stands alone, and it names
  `npm link` and the "Acadus command" setting as ways to get the CLI before it is on npm.

### 10. 65 tools cost about 12,600 tokens of descriptions (slows, open)

`tools/list` is 50,507 characters. Claude Code defers large MCP tool sets, so this mostly costs tool search
round trips. A toolset filter (manuscript loop only, about 25 tools) or shorter descriptions for the knowledge
base and ideation tools would help. Left: the descriptions are shared with both IDE servers.

### 11. `acadus_status` lists every stale artifact (polish, open)

26 entries of `{"artifactId":...,"producerId":"eda","reason":"never_produced"}` on iris (2.8 KB). Grouping by
producer would halve it. Left because the result shape is shared with the IDEs and the pane.

### 12. The `acadus-kb` plugin requires one knowledge base folder at install (slows, open)

`claude plugin install acadus-kb@acadus` prints "1 userConfig option not yet set (1 required)". An Acadus project
keeps its own knowledge base in `literature/`, and `acadus-kb serve mcp` finds a knowledge base only at or
above its working folder, so the plugin cannot follow the project. Per project, `acadus_kb_connect_agents` now
writes a local registration instead (it runs `claude mcp add --scope local`, which needs `/mcp` reconnect).
With both, the tools appear twice. A fix needs acadus-kb to find a project's knowledge base from
`.acadus/acadus.conf`.

### 13. Smaller things (open)

- `onboarding.regenerated` stays `false` after a successful regeneration through the CLI.
- `acadus_explain_freshness` returns full SHA-256 hashes for every input (1.7 KB on iris); the useful part is
  which file changed. The skill now tells Claude to leave the hashes out of its answer.
- The pane plugin's install prints "2 userConfig options not yet set" though both have defaults.
- `acadus_discuss_result` still says "the IDE shows acadus-kb's estimate and asks again"; I did not verify what
  the CLI does there.
