# acadus

Acadus on the command line. It keeps a LaTeX manuscript in step with the code that produced its results,
without an IDE, and it serves the Acadus tools to coding agents such as Claude Code over MCP.

It runs the same engine as the VS Code extension and the JetBrains plugin, so a project works in all of them.

## Install

Node 20 or newer is needed. Nothing else is installed with it.

```sh
npx @acadus-io/cli status
# or
npm install --global @acadus-io/cli
```

### Diagram editing

To let the CLI read and edit the TikZ figures of a paper, install the diagram engine next to it:

```sh
npm install --global @acadus-io/cli @acadus-io/tikz
# or, without installing
npx -p @acadus-io/cli -p @acadus-io/tikz acadus mcp
```

It is a separate package of about 5 MB. Without it the `acadus_tikz_*` tools are not offered. Both packages
have the same version, and `acadus tool check_environment` says whether the engine is there.

## Commands

| Command                              | What it does                                                        |
| ------------------------------------ | ------------------------------------------------------------------- |
| `acadus setup [name] [--json]`       | List every part of Acadus with its state, or set up one part.       |
| `acadus init [--template <name>]`    | Set up an Acadus project in the current folder.                     |
| `acadus status [--json] [--check]`   | Show stale results with the reason, unbound results and problems.   |
| `acadus regenerate [artifact-id...]` | Rerun the producers of the named results and update the manuscript. |
| `acadus regenerate --all-stale`      | Rerun every producer with stale results and what depends on them.   |
| `acadus submit-check [main.tex]`     | Check the manuscript against a venue's rules before submitting.     |
| `acadus mcp`                         | Serve the Acadus tools over MCP on stdin and stdout.                |

Every command takes `-C <dir>` to name the project folder. Without it, the folder is `ACADUS_PROJECT_DIR`,
then `CLAUDE_PROJECT_DIR`, then the nearest folder at or above the current one that has `.acadus/`
(`init` uses the current folder). `setup overleaf` reads the git token from `ACADUS_OVERLEAF_TOKEN`. `acadus <command> --help` and `acadus --help` list the options.

`regenerate` uses acadus-exp when it is installed and the built-in local runner otherwise. Set
`ACADUS_RUNNER_DEFAULT=built-in` or `acadus-exp` to choose. It ends with the text
rules that the new values break. When a setting asks for rewrites, pass `--apply-rewrites` to apply each
proposal, or answer the question on a terminal. `--no-ai` replaces only the value and calls no model.

Exit code 0 means success, 1 means the work failed or `--check` found something, and 2 means the command line was wrong.

## Use with Claude Code

```sh
claude mcp add acadus -- npx -y @acadus-io/cli mcp
```

The Claude Code plugin in this repository does this for you and adds skills and commands. See
[claude/README.md](https://github.com/RebelOfDeath/acadus/blob/main/claude/README.md).

### Tools served by `acadus mcp`

`acadus mcp` serves 81 tools, and 87 with `@acadus-io/tikz`. They are the 98 tools of the VS Code extension's MCP server under the same names,
with the same arguments and the same results, including, with that package, 6 `acadus_tikz_*` tools for TikZ figures that the
JetBrains plugin does not have. The 7 `acadus_slides_*` tools for Beamer decks are not in that plugin either. These 11 are left out, since they need an editor or belong to the IDE's own agent runner:

- `acadus_agent_jobs`, `acadus_agent_engines`: the job runner of the IDE. The agent that calls the tools is the agent.
- `acadus_plan_idea`, `acadus_plans`, `acadus_approve_plan`, `acadus_implement_plan`,
  `acadus_implementation_feedback`, `acadus_review_implementation`, `acadus_mark_plan_implemented`:
  the implementation flow, which runs an agent in a git worktree and is reviewed in the IDE.
- `acadus_kb_open`: opens a knowledge base page in an editor tab.
- `acadus_set_secret`: writes to the IDE key store. Set tokens in the environment or in `~/.acadus/secrets.json`.

`acadus_check_citations` is one of the served tools. It checks the manuscript's `.bib` file with
`acadus-kb cite-check`, so `acadus-kb` 3.0.0 or later must be installed.

Two defaults differ from the IDE because the client is an agent with its own approval step. Brave mode is on, so
tools that run code do not ask a second time. Prose rewrites are plain value substitutions, so the agent writes
the prose. Set `ACADUS_MCP_BRAVE_MODE=false` to have the server ask through MCP elicitation instead, and
`ACADUS_AI_BACKEND=claude-cli` to let Acadus call a model for text checks and suggested wording. Changing a setting that chooses which
program runs always needs the person to answer a question or to edit the settings file.

## Settings

The IDEs keep settings in the editor. The CLI reads them from, highest first:

1. Environment variables. The name is `ACADUS_` plus the key without `acadus.`, in capitals with underscores
   between words: `acadus.latex.rootDocument` is `ACADUS_LATEX_ROOT_DOCUMENT`.
2. `.acadus/settings.json` in the project, a flat object with the full keys such as `"acadus.manuscript.root": "paper/"`.
3. `~/.acadus/settings.json`, in the same format.
4. The defaults of the running mode, then the built-in defaults.

A setting that only the user may set, or that chooses a program to run (the paths of `claude`, `codex`,
`acadus-kb` and `acadus-exp`), is never read from the project file. The CLI has no workspace trust prompt, so a
repository cannot pick which program runs.

| Setting                            | Default                       | Meaning                                     |
| ---------------------------------- | ----------------------------- | ------------------------------------------- |
| `acadus.manuscript.root`           | `paper/`                      | Manuscript folder, relative to the project. |
| `acadus.runner.default`            | `acadus-exp`, else `built-in` | Runner when `acadus.runner.kind` is empty.  |
| `acadus.latex.engine`              | `latexmk`                     | LaTeX engine for compiling.                 |
| `acadus.latex.generatedValuesPath` | `acadus-values.tex`           | File that receives the propagated values.   |
| `acadus.ai.backend`                | `claude-cli` (`none` in MCP)  | How sentence rewrites are made.             |
| `acadus.execution.timeoutSeconds`  | `300`                         | Time a producer may run.                    |
| `acadus.mcp.braveMode`             | `false` (`true` in MCP)       | Run tools that execute code without asking. |

`acadus_get_settings` lists every key with its current value. Other variables: `ACADUS_PROJECT_DIR`,
`ACADUS_LOG_LEVEL` (`trace` to `error`, default `warn`, logs go to stderr), `ACADUS_API_KEY` for an HTTP model
backend.

Remembered choices (the template a project was set up with, the last target of a producer) are kept in
`~/.acadus/cli-state.json`. Secrets such as an Overleaf token are kept in `~/.acadus/secrets.json` with mode 0600.
Neither file lives in the project.

## Develop

The package is part of the `vscode/` npm workspace and bundles `@acadus/core` with esbuild.

```sh
cd vscode
npm ci
npm run build -w packages/cli      # dist/acadus.cjs and dist/resources
node packages/cli/dist/acadus.cjs --help
npm test -- --project cli
```

## License

Apache-2.0. See the repository `LICENSE`.
