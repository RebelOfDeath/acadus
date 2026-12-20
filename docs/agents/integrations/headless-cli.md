---
title: Headless CLI
order: 20
description: The acadus command line from the @acadus/cli npm package, covering init, status, regenerate, mcp, settings and exit codes.
section: Integrations
---

This section describes a feature added in the monorepo; check `claude/`, `vscode/packages/cli/` or `acadus-kb cite-check --help` for the exact interface.

`@acadus/cli` is the IDE-free front end of the same engine that the VS Code extension and the PyCharm plugin use. It is built on `vscode/packages/core`, lives in `vscode/packages/cli`, and installs a binary named `acadus`. A project works in the CLI, in both IDEs and in Claude Code without conversion ([Compatibility](../project/compatibility.md)).

## Install

Node 20 or later is needed.

```sh
npx @acadus/cli status
npm install --global @acadus/cli
```

## Commands

| Command | What it does |
|---|---|
| `acadus init [--template NAME] [options]` | Sets up an Acadus project in the current folder. |
| `acadus status [--json] [--check] [--reindex]` | Shows stale results with the reason, unbound results and problems. |
| `acadus regenerate [ARTIFACT_ID ...] [--all-stale] [options]` | Reruns the producers of the named results, or every stale producer, and updates the manuscript values. |
| `acadus mcp` | Serves the Acadus tools over MCP on stdin and stdout. |

Options of every command: `-C DIR` or `--project DIR` names the project folder; `-h`, `--help`; `-v`, `--version`. Without `-C`, the folder is `ACADUS_PROJECT_DIR`, then `CLAUDE_PROJECT_DIR`, then the nearest folder at or above the current one that has `.acadus/`. `init` uses the current folder.

`init` options: `-t`, `--template NAME` (venue template, `plain` by default), `--list-templates`, `--manuscript-root DIR` (default `paper`), `--example-producer` (adds `scripts/example_producer.py`), `--git` (runs `git init` when the folder is not a repository), `--no-requirements` (does not add `acadus-exp` to `requirements.txt`), `--gitignore-artifacts` (adds `results/` and `figures/` to `.gitignore`), `--dry-run` (lists what would be created).

`status` options: `--json`, `--check` (exit 1 when something is stale or reported as a problem), `--reindex` (rebuild the provenance graph first).

`regenerate` options: `--all-stale`, `--target NAME` (an acadus-exp target), `--param K=V` (an acadus-exp parameter, repeatable), `--apply-rewrites` (apply each proposed rewrite of the text around a changed value), `--no-ai` (substitute values only, call no model), `--json`.

`regenerate` uses acadus-exp when it is installed and the built-in local runner otherwise. `ACADUS_RUNNER_DEFAULT=built-in` or `acadus-exp` chooses. When a changed value sits in a sentence, the engine proposes a rewrite. On a terminal, `regenerate` asks about each one unless `--apply-rewrites` or `--no-ai` is given.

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

`acadus mcp` serves the tools of the IDE MCP servers under the same names, with the same arguments and results ([IDE MCP tools](../ide/mcp-tools.md)), except these 12, which need an editor or belong to the IDE's agent runner:

- `acadus_agent_jobs`, `acadus_agent_engines`
- `acadus_plan_idea`, `acadus_plans`, `acadus_approve_plan`, `acadus_implement_plan`, `acadus_implementation_feedback`, `acadus_review_implementation`, `acadus_mark_plan_implemented`
- `acadus_kb_open`, `acadus_kb_connect_agents`, `acadus_set_secret`

Two defaults differ from the IDEs. Brave mode is on, so tools that run code do not ask a second time. Prose rewrites are plain value substitutions, so the calling agent writes the prose. Set `ACADUS_MCP_BRAVE_MODE=false` to have the server ask through MCP elicitation, and `ACADUS_AI_BACKEND=claude-cli` to let Acadus call a model for rewrites. Changing a setting that chooses which program runs always needs the person to answer a question or to edit the settings file.

## Build from source

```sh
cd vscode
npm ci
npm run build -w packages/cli      # dist/acadus.cjs
node packages/cli/dist/acadus.cjs --help
npm test -- --project cli
```
