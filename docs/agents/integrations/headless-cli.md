---
title: Headless CLI
order: 520
description: The acadus command line from the @acadus-io/cli npm package, covering setup, init, status, regenerate, mcp, settings and exit codes.
section: Integrations
---

The `@acadus-io/cli` npm package is the IDE-free front end of the same engine that the VS Code extension and the JetBrains plugin use. It is built on `vscode/packages/core`, lives in `vscode/packages/cli`, and installs a binary named `acadus`. A project works in the CLI, in both IDEs and in Claude Code without conversion ([Compatibility](../project/compatibility.md)).

## Install

Node 20 or later is needed.

```sh
npx @acadus-io/cli status
npm install --global @acadus-io/cli
```

### Diagram editing

The engine that reads TikZ pictures is a second package, `@acadus-io/tikz`, which you add when you want the
[diagram tools](../ide/mcp-tools.md#diagrams). The CLI declares it as an optional peer dependency, so npm never
installs it unasked, and the CLI never downloads it at run time.

```sh
npm install --global @acadus-io/cli @acadus-io/tikz
# or, without installing
npx -p @acadus-io/cli -p @acadus-io/tikz acadus mcp
# or, in a project
npm install --save-dev @acadus-io/cli @acadus-io/tikz
```

The two packages have the same version. With an engine of another major or minor version the diagram tools are
off, and the message names both versions and the update command. Without the package the five `acadus_tikz_*`
tools are not listed, and calling one by name answers with the install command. `acadus tool check_environment`
reports the state in `diagramEditing`. The VS Code extension has the engine inside it and needs nothing.

## Commands

| Command | What it does |
|---|---|
| `acadus setup [NAME] [--url LINK] [--json]` | Lists every part of Acadus with its state, or sets up one part. |
| `acadus init [--template NAME] [options]` | Sets up an Acadus project in the current folder. |
| `acadus status [--json] [--check] [--reindex]` | Shows stale results with the reason, unbound results, [text rules](../manuscript/text-rules.md) that do not hold and problems. |
| `acadus regenerate [ARTIFACT_ID ...] [--all-stale] [options]` | Reruns the producers of the named results, or every stale producer, and updates the manuscript values. |
| `acadus submit-check [main.tex] [--venue ID] [--offline] [--no-compile] [--json]` | Checks the manuscript against a venue's rules ([Submission check](../manuscript/submission-check.md)). Exit 1 with findings. |
| `acadus tool NAME [JSON]` | Runs one Acadus tool and prints its JSON result. `--list` lists the tools. |
| `acadus mcp` | Serves the Acadus tools over MCP on stdin and stdout. |

Options of every command: `-C DIR` or `--project DIR` names the project folder; `-h`, `--help`; `-v`, `--version`. Without `-C`, the folder is `ACADUS_PROJECT_DIR`, then `CLAUDE_PROJECT_DIR`, then the nearest folder at or above the current one that has `.acadus/`. `init` uses the current folder.

`setup` without a name prints the question, the six jobs (`numbers`, `references`, `figures`, `papers`, `experiments`, `overleaf`) and the other features, each with `ready`, `in use` or what it needs, and the command that starts it. `setup NAME` sets up that job only, prints what it did and what comes next, and exits with 1 when something is missing. It installs no program. `setup overleaf` takes the project's git link in `--url` and the token from the environment variable `ACADUS_OVERLEAF_TOKEN`, so that the token is not on the command line. `--json` prints `{project, question, features}` for the list and `{feature, ok, done, next}` for one job. A folder above the current one counts as the project only when it has `.acadus/manifest.yaml`.

`init` options: `-t`, `--template NAME` (venue template, `plain` by default), `--list-templates`, `--manuscript-root DIR` (default `paper`), `--example-producer` (adds `scripts/example_producer.py`), `--git` (runs `git init` when the folder is not a repository), `--no-requirements` (does not add `acadus-exp` to `requirements.txt`), `--gitignore-artifacts` (adds `results/` and `figures/` to `.gitignore`), `--dry-run` (lists what would be created).

`status` options: `--json`, `--check` (exit 1 when something is stale or reported as a problem), `--reindex` (rebuild the provenance graph first).

`regenerate` options: `--all-stale`, `--target NAME` (an acadus-exp target), `--param K=V` (an acadus-exp parameter, repeatable), `--apply-rewrites` (apply each proposed rewrite of the text around a changed value), `--no-ai` (substitute values only, call no model), `--json`.

`tool` takes the tool's name with or without the `acadus_` prefix and its arguments as one JSON object, for example `acadus tool list_runs '{"limit": 5}'`. The result is the tool's JSON on stdout, the same as over MCP. A tool that reports an error exits with 1 and prints the message on stderr; an unknown tool or arguments that are not a JSON object exit with 2. State that a tool keeps between calls in one MCP session (pending rewrites, Overleaf conflicts under review, a pending template migration) does not outlive one `acadus tool` call. The `acadus-pane` plugin for the Claude desktop app runs its buttons through this command.

`regenerate` uses acadus-exp when it is installed and the built-in local runner otherwise. `ACADUS_RUNNER_DEFAULT=built-in` or `acadus-exp` chooses. The command ends with the text rules that the new values break. When a setting asks for rewrites ([Rewrites](../manuscript/rewrites.md)), `regenerate` asks about each one on a terminal, unless `--apply-rewrites` or `--no-ai` is given.

Exit codes: 0 success, 1 the work failed or `--check` found something, 2 the command line was wrong.

## Settings

The IDEs keep settings in the editor. The CLI reads them from, highest first:

1. Environment variables. The name is `ACADUS_` plus the key without the `acadus.` prefix, in capitals with underscores between words: `acadus.latex.rootDocument` is `ACADUS_LATEX_ROOT_DOCUMENT`.
2. `.acadus/settings.json` in the project, a flat object with full keys such as `"acadus.manuscript.root": "paper/"`.
3. `~/.acadus/settings.json`, same format.
4. The defaults of the running mode, then the built-in defaults.

A setting that only the user may set, or that chooses a program to run (the paths of `claude`, `codex`, `acadus-kb` and `acadus-exp`), is never read from the project file, because the CLI has no workspace trust prompt and a repository must not choose which program runs. The `acadus.conf` files of the IDEs are read as in the IDEs ([Settings](../ide/settings.md#the-acadusconf-files)).

| Setting | Default | Meaning |
|---|---|---|
| `acadus.manuscript.root` | `paper/` | Manuscript folder, relative to the project. |
| `acadus.runner.default` | `acadus-exp` when installed, else `built-in` | Runner when `acadus.runner.kind` is empty. |
| `acadus.latex.engine` | `latexmk` | LaTeX engine for compiling. |
| `acadus.latex.generatedValuesPath` | `acadus-values.tex` | File that receives the propagated values. |
| `acadus.ai.backend` | `claude-cli` (`none` in MCP mode) | How sentence rewrites are made. |
| `acadus.execution.timeoutSeconds` | `300` | Time a producer may run. |
| `acadus.mcp.braveMode` | `false` (`true` in MCP mode) | Run tools that execute code without asking. |

Other variables: `ACADUS_PROJECT_DIR`, `ACADUS_LOG_LEVEL` (`trace` to `error`, default `warn`, logs go to stderr), `ACADUS_API_KEY` (HTTP rewrite backend). Remembered choices (the template a project was set up with, the last target of a producer) are in `~/.acadus/cli-state.json`. Secrets such as an Overleaf token are in `~/.acadus/secrets.json` with mode 0600. Neither file is in the project.

## MCP defaults

`acadus mcp` serves 81 tools, and 87 when [`@acadus-io/tikz`](#diagram-editing) is installed. They are the tools of the IDE MCP servers under the same names, with the same arguments and results ([IDE MCP tools](../ide/mcp-tools.md)), including, with that package, the 6 [diagram tools](../ide/mcp-tools.md#diagrams) that only VS Code has among the IDEs. The 7 [slide tools](../ide/mcp-tools.md#slides) are always there. Eleven of the 98 are left out, and the list is `EXCLUDED_TOOLS` in `vscode/packages/cli/src/mcp/tools.ts`.

| Left out | Reason |
|---|---|
| `acadus_agent_jobs`, `acadus_agent_engines` | They describe the IDE's agent runner. Here the coding agent that calls the tools is the agent. |
| `acadus_plan_idea`, `acadus_plans`, `acadus_approve_plan`, `acadus_implement_plan`, `acadus_implementation_feedback`, `acadus_review_implementation`, `acadus_mark_plan_implemented` | The implementation flow runs an agent in a git worktree and is reviewed in the IDE. |
| `acadus_kb_open` | Opens a knowledge base page in an editor tab. A terminal has none. |
| `acadus_set_secret` | Writes to the IDE key store. Set tokens in the environment or in `~/.acadus/secrets.json`. |

`acadus_get_settings` lists every setting key with its current value.

Three things differ from the IDE servers so that a coding agent reads them right:

- The descriptions drop the IDE's approval wording ("the IDE asks the user first unless MCP brave mode is on") and its window names, since the client asks the person before a call. `forCodingAgent` in `vscode/packages/cli/src/mcp/tools.ts` has the list.
- `acadus_regenerate`, `acadus_regenerate_all_stale` and `acadus_propagate_from_outputs` add `valueChanges` to their result: each value the manuscript uses whose text changed, as `{artifactId, before, after, usedAt}`, with `usedAt` a list of `file:line`. With rewrites as plain substitutions, a value bound with `\acadusvalue` changes without a proposed rewrite, so this list is how the agent finds the sentences to check.
- Next steps that name a tool the server leaves out are dropped or reworded, and the server sends MCP `instructions` that say where to start.

The tool `acadus_check_citations` is served. It runs `acadus-kb cite-check` on the manuscript's `.bib` file (or on `bibPath`), so the `acadus-kb` program must be installed, version 3.0.0 or later ([Check Citations](../manuscript/references-and-zotero.md#check-citations)). The CLI looks for it on `PATH` and in `~/.local/bin`. To use another path, set `ACADUS_KNOWLEDGE_BASE_EXECUTABLE_PATH` or put `acadus.knowledgeBase.executablePath` in `~/.acadus/settings.json`; the project's own settings file is not read for it. The CLI has no command for it, so a terminal user runs `acadus-kb cite-check` directly.

Two defaults differ from the IDEs. Brave mode is on, so tools that run code do not ask a second time. Prose rewrites are plain value substitutions, so the calling agent writes the prose. Set `ACADUS_MCP_BRAVE_MODE=false` to have the server ask through MCP elicitation, and `ACADUS_AI_BACKEND=claude-cli` to let Acadus call a model for **Check Text** and suggested wording. Changing a setting that chooses which program runs always needs the person to answer a question or to edit the settings file.

## Cards in hosts that render MCP Apps

In a host that renders MCP Apps, `acadus_status` shows a status card with buttons to regenerate stale results and explain them, and `acadus_list_pending_rewrites`, `acadus_regenerate` and `acadus_regenerate_all_stale` show a card to approve or reject each proposed rewrite. Hosts that show text, such as Claude Code in a terminal, get the same text results as before ([MCP Apps cards](mcp-apps.md)).

## Use with Claude Code

```sh
claude mcp add acadus -- npx -y @acadus-io/cli mcp
```

The `acadus` plugin does this for you ([Claude Code plugin](claude-code-plugin.md)). Do not install the plugin and register the server by hand at the same time, because the tools then appear twice.

## Build from source

```sh
cd vscode
npm ci
npm run build -w packages/cli      # dist/acadus.cjs
node packages/cli/dist/acadus.cjs --help
npm test -- --project cli
node packages/cli/dist/acadus.cjs mcp          # for `claude mcp add acadus -- node <path> mcp`
```

Until the package is published on npm, build it from a checkout like this and run `npm link` in `vscode/packages/cli` to get an `acadus` command on your `PATH`.
