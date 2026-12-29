---
title: Claude Code plugin
order: 510
description: The Acadus plugin marketplace for Claude Code, covering its four plugins, their MCP servers, skills and commands, and requirements.
section: Integrations
---

The repository is a Claude Code plugin marketplace named `acadus`. It has four plugins. Each plugin bundles an MCP server declaration, one or more skills, and sometimes slash commands. The marketplace manifest is `.claude-plugin/marketplace.json` at the repository root, and the plugins live in `claude/`. The same repository is a Codex marketplace too, generated from these plugins ([Codex plugin](codex-plugin.md)).

## Install

```
/plugin marketplace add RebelOfDeath/acadus
/plugin install acadus@acadus
/plugin install acadus-kb@acadus
/plugin install acadus-exp@acadus
/plugin install overleaf@acadus
```

Install only the plugins you need. Run `/reload-plugins` or restart Claude Code after installing.

## The plugins

| Plugin | Folder | MCP server | Skills | Commands | Needs |
|---|---|---|---|---|---|
| `acadus` | `claude/acadus` | `acadus`, started by `bin/acadus-mcp.mjs` as `acadus mcp --project ${CLAUDE_PROJECT_DIR}` | `acadus`, `citations` | `/acadus:setup`, `/acadus:init`, `/acadus:status`, `/acadus:regenerate` | Node 20 or later and the Acadus CLI (`npm install -g @acadus-io/cli`). For `citations`, the `acadus-kb` program. |
| `acadus-kb` | `claude/acadus-kb` | `acadus-kb`, started as `acadus-kb serve mcp` with `ACADUS_KB_ROOT` set to the knowledge base folder | `acadus-kb` | none | `acadus-kb` installed and on `PATH` (`uv tool install acadus-kb`). Claude Code asks for the knowledge base folder when the plugin is enabled (`kb_path`). |
| `acadus-exp` | `claude/acadus-exp` | `acadus-exp`, started as `acadus-exp --project ${CLAUDE_PROJECT_DIR} serve mcp` | `acadus-exp` | none | `acadus-exp` installed with its `mcp` extra (`uv tool install 'acadus-exp[mcp]'`). |
| `overleaf` | `claude/overleaf` | `overleaf`, Overleaf's own server at `https://mcp.overleaf.com/mcp` (HTTP) | `overleaf` | none | An individual Overleaf premium plan. See [Overleaf MCP](overleaf-mcp.md). |

## The acadus plugin

The `acadus` MCP server is the headless CLI in MCP mode (see [Headless CLI](headless-cli.md)). It serves 81 IDE-independent `acadus_*` tools, the same tools and arguments as the IDE servers ([IDE MCP tools](../ide/mcp-tools.md)) minus the 11 that need an editor ([the list](headless-cli.md#mcp-defaults)) and the 6 diagram tools. The server needs no API key.

The diagram tools make it 87. To get them, install both packages globally with `npm install -g @acadus-io/cli @acadus-io/tikz` and restart Claude Code, so that the launcher finds that `acadus` on `PATH`. The `npx` fallback fetches the CLI alone. A CLI named in the plugin option needs `@acadus-io/tikz` installed where Node finds it from that CLI, and a built checkout already has the engine.

The plugin starts the server with `bin/acadus-mcp.mjs`, which tries in order: the plugin option "Acadus command" (`ACADUS_CLI`, a command split on spaces, or a path to `acadus.cjs`), an `acadus` command on `PATH`, then `npx -y @acadus-io/cli`. Set the option with `/plugin configure acadus@acadus`. When none of them starts, the launcher serves one tool, `acadus_status`, and MCP `instructions`. Both say what it tried and how to install the CLI, so Claude can tell the person. `ACADUS_MCP_NO_NPX=1` skips the `npx` step.

Skill `acadus` teaches the loop for a project with a `.acadus/` folder: look (`acadus_status`), explain (`acadus_explain_freshness`), tell the person what will run, regenerate (`acadus_regenerate`, `acadus_regenerate_all_stale`, `acadus_propagate_from_outputs`), check each sentence listed in the result's `valueChanges` and rewrite the ones the new value contradicts, settle any proposed rewrites (`acadus_apply_rewrite`, `acadus_discard_rewrite`), verify (`acadus_verify_values`, `acadus_compile_manuscript`), and report. It also covers binding a new value or figure, when to ask first (slow, costly or remote runs; rewrites that change what a sentence claims; settings that choose a program; pushing to Overleaf), and what to do when a tool fails, including a missing CLI.

Skill `citations` checks a `.bib` file and explains the result ([Citation check](../kb/citation-check.md)). It can use the tool `acadus_check_citations` of the `acadus` server, which checks the manuscript's bibliography (or `bibPath`) and returns the acadus-kb report, the tool `cite_check` of the `acadus-kb` plugin, or the command `acadus-kb cite-check`. All three run `acadus-kb`, so it must be installed (version 3.0.0 or later for the `acadus` tool).

Skill `tikz-diagrams` makes and fixes TikZ figures with the [diagram tools](../ide/mcp-tools.md#diagrams): inspect the picture, edit it, compile it, look at the PNG and fix what is off. It also gives default sizes, spacing and colours for paper figures.

Skill `slides` makes a talk from a paper as a Beamer deck with the [slide tools](../ide/mcp-tools.md#slides). It starts from the claims and the bound values, writes one message for each slide, looks at the rendered slides, fixes the findings, and names what became a picture in a PowerPoint export.

Skill `figure-options` proposes figures for a method. It reads the implementation and the paper, lists the parts and flows with `file:line`, and asks the person to confirm the list. Its script `scripts/new-options.mjs` (Node, no dependencies) then writes `.acadus/figure-options/<name>/options.tex` with the preamble of the paper and one `tikzpicture` per option, two to four as a rule and at most six, each begun from a [starter figure](../../guide/diagrams.md#blocks-and-starter-figures) or empty. The file defines every style of the block library in one of its five palettes (`--palette`), so the agent can paste in any drawing of the skill's `components/`, which `components.md` lists. The skill asks for a drawing for each part and keeps plain boxes for what nothing depicts. The agent fills and checks each picture with the diagram tools, compiles the file with `latexmk` to one PDF at printed size, and asks which one to use. The paper changes only after that choice. Then `scripts/take-option.mjs` copies the chosen picture into a file of its own, with the styles it uses in its options and the colors it uses defined before it, and names the TikZ libraries it needs. Neither script replaces an existing file. The skill's `starters/`, `components/`, `styles/` and `components.md` are copies of the block library, and a test in `vscode/packages/webview-ui` fails when they differ.

Skill `plain-writing` is a reading pass over prose for the patterns that make it sound generic or written by a chatbot, such as inflated importance, unsourced attributions, trailing `-ing` commentary, negate-then-correct framing, lists of three and leftover chat text. The patterns are adapted from Wikipedia's [Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing), rewritten for research papers. It fixes content before wording and proposes edits for the person to accept.

Skill `style-counts` compares a draft with published measurements of how LLM writing differs from human writing (Reinhart et al. 2025, Rallapalli et al. 2026, Kobak et al. 2025, cited in the skill). Its script `scripts/style_counts.py` (Python 3.9 or newer, standard library only) takes `.tex` files, skips the preamble, comments, math, code, tables, TikZ, quotations, citations, references and the bibliography, and prints per 1,000 words the `-ing` participial clauses, nominalizations, pairs joined by "and" and overused words, with line numbers, and the mean word length. `--json` prints the same as one object. It does not follow `\input`. It exits 0, or 2 for a file that is not `.tex` or cannot be read. The matching is rough and has no threshold.

Neither skill changes numbers, citations, `\acadusvalue` commands or the strength of a claim. Neither tells whether a text was written by AI, and neither is meant to get text past a detector. The venue's disclosure rules still apply.

Commands:

| Command | What it does |
|---|---|
| `/acadus:setup [name]` | Runs `acadus setup --json` and asks what the person wants to do, or takes the part named. Then it sets up that part alone. The table of parts in the command is written by `scripts/sync-setup-catalogue.py` from `jetbrains/src/main/resources/setup/features.json`. |
| `/acadus:init [template]` | Stops with the install steps when the CLI is missing, shows a dry run of `acadus_initialize_project`, creates the project after confirmation, detects artifacts in the project's scripts, and registers the confirmed ones. |
| `/acadus:status` | Calls `acadus_status` and `acadus_verify_values`, then reports stale results by producer with reasons, mismatching values, problems and the PDF state, or one line when all is current. Regenerates nothing. |
| `/acadus:regenerate [ids]` | Says which producers will run (and asks for slow, paid or remote ones), runs the named producers or everything stale, checks the sentences listed in `valueChanges`, settles proposed rewrites and compiles. |

Two defaults of the MCP mode differ from the IDEs because the client is an agent with its own approval step: brave mode is on (tools that run code do not ask again), and prose rewrites are plain value substitutions that the agent then rewrites. See [Headless CLI](headless-cli.md#mcp-defaults).

## The acadus-kb plugin

Skill `acadus-kb` answers questions from the knowledge base with citations in the form `[[<paper_id>#cN]]`, and covers marking papers read and filing vocabulary proposals. It is the same skill that `acadus-kb agent install claude` copies into `~/.claude/skills/` ([Agents](../kb/agents.md)). The tool reference is in `claude/acadus-kb/skills/acadus-kb/references/tools.md`, and a SQL reference that mirrors [Querying the index](../kb/queries.md) is in `references/sql.md`. Use the plugin for a knowledge base you choose at install time, and `acadus-kb agent install` for a knowledge base you work inside.

## The acadus-exp plugin

Skill `acadus-exp` covers starting a producer as a recorded run, following a run (a run survives the end of the session), reading logs, running and comparing experiments, targets, and exporting a run for the knowledge base. The server is `acadus-exp serve mcp` ([MCP server](../exp/mcp.md)).

## Develop and test plugins

Run these from the repository root.

```
claude plugin validate .claude-plugin/marketplace.json
claude plugin validate claude/acadus
claude plugin validate claude/acadus-kb
claude plugin validate claude/acadus-exp
claude plugin validate claude/overleaf
```

To use a checkout as the marketplace, run `/plugin marketplace add /path/to/acadus` and `/plugin install acadus@acadus`. To load one plugin for a session without installing it, run `claude --plugin-dir claude/acadus`, and `/reload-plugins` after edits. A plugin's `version` in its `plugin.json` is what Claude Code compares to decide whether to update, so raise it with every release. The `acadus-kb` plugin version equals the version in `kb/pyproject.toml`, and `kb/tests/test_docs.py` checks that. The `acadus-kb` skill is also packaged into the acadus-kb wheel, which `acadus-kb agent install` copies from.

## Without the plugin

Everything the plugins wire up can be done by hand:

```sh
claude mcp add acadus -- acadus mcp
claude mcp add acadus-kb -e ACADUS_KB_ROOT=/path/to/kb -- acadus-kb serve mcp
claude mcp add acadus-exp -- acadus-exp --project . serve mcp
claude mcp add --transport http overleaf https://mcp.overleaf.com/mcp
```

For a project's own knowledge base (the `literature/` folder an Acadus project keeps), `acadus_kb_connect_agents`, `acadus_kb_create` and `acadus_kb_link` write the `acadus-kb` registration for that project only ([IDE MCP tools](../ide/mcp-tools.md)). Reconnect with `/mcp` or restart Claude Code to load it.
