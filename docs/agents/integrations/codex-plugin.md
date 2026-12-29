---
title: Codex plugin
order: 515
description: The Acadus plugin marketplace for Codex, covering its four plugins, their skills and MCP servers, the servers you register yourself, and how codex/ is generated.
section: Integrations
---

The repository is also a Codex plugin marketplace named `acadus`. Its manifest is `.agents/plugins/marketplace.json` at the repository root, and the plugins live in `codex/`. Each plugin is an [Agent Plugins](https://agent-plugins.org) 1.0.0 package: a root `plugin.json`, a `skills/` folder and, for two of them, an `mcp.json`. The Codex settings (display name, descriptions, icon, brand color) are under `extensions["com.openai"].interface` in `plugin.json`. The plugins carry the same skills as the [Claude Code plugins](claude-code-plugin.md), and Codex has no `acadus-pane`.

## Install

```sh
codex plugin marketplace add RebelOfDeath/acadus
codex plugin add acadus@acadus
codex plugin add acadus-kb@acadus
codex plugin add acadus-exp@acadus
codex plugin add overleaf@acadus
```

Install only the plugins you need. `codex plugin list` shows them with their status and version, and `codex mcp list` shows the servers they declare. Start a new Codex session after installing. Codex copies each plugin into `~/.codex/plugins/cache/acadus/<plugin>/<version>/` and runs it from there.

## The plugins

| Plugin | Folder | MCP server | Skills | Needs |
|---|---|---|---|---|
| `acadus` | `codex/acadus` | `acadus`, declared in `mcp.json`, started as `node ${PLUGIN_ROOT}/bin/acadus-mcp.mjs` | `acadus:acadus`, `acadus:citations`, `acadus:setup`, `acadus:init`, `acadus:status`, `acadus:regenerate` | Node 20 or later on `PATH` and the Acadus CLI (`npm install -g @acadus-io/cli`). For `citations`, the `acadus-kb` program. |
| `acadus-kb` | `codex/acadus-kb` | none in the plugin. Register `acadus-kb` yourself (below). | `acadus-kb:acadus-kb` | `acadus-kb` on `PATH` (`uv tool install acadus-kb`). |
| `acadus-exp` | `codex/acadus-exp` | none in the plugin. Register `acadus-exp` yourself (below). | `acadus-exp:acadus-exp` | `acadus-exp` with its `mcp` extra (`uv tool install 'acadus-exp[mcp]'`). |
| `overleaf` | `codex/overleaf` | `overleaf`, Overleaf's own server at `https://mcp.overleaf.com/mcp` (`streamable-http`) | `overleaf:overleaf` | An individual Overleaf premium plan. Overleaf decides which clients may sign in, and a Codex sign-in has not been tested. `codex mcp login overleaf` starts it. |

Codex lists plugin skills as `<plugin>:<skill>`. Type `$` in the composer to pick one, for example `acadus:status`. The four commands of the Claude Code plugin (`/acadus:setup`, `/acadus:init`, `/acadus:status`, `/acadus:regenerate`) are skills here, since Codex plugins have no commands. They take no arguments: name a template or ids in the same message instead.

## How Codex starts plugin servers

These points were checked with `codex-cli` 0.166.0 and decide the shape of the plugins:

- A stdio server in `mcp.json` starts in the plugin's own folder, the cached copy. Codex does not pass the session's folder in any form: no argument, no environment variable, and no MCP roots.
- The server gets a short list of environment variables (`HOME`, `LOGNAME`, `PATH`, `SHELL`, `TMPDIR`, `USER` on macOS), plus `PLUGIN_ROOT`, `PLUGIN_DATA` and the `env` of `mcp.json`. `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` expand in `args`, `env` and `cwd`. Variables from your shell, such as `ACADUS_CLI`, do not reach it.
- Codex has no plugin options like Claude Code's `userConfig`, so a plugin cannot ask for a folder.
- A server you add to `~/.codex/config.toml` with `codex mcp add` starts in the folder the Codex session runs in, with the variables you give with `--env`. When it has the same name as a plugin's server, it replaces the plugin's server.

So the `acadus` server comes with its plugin and asks for the project on each call, and the `acadus-kb` and `acadus-exp` servers, which serve one fixed folder, are registered by you.

## The acadus plugin

The server is the headless CLI in MCP mode, with the same 81 tools as the Claude Code plugin ([Headless CLI](headless-cli.md)). For the 6 diagram tools, which make 87, install both packages globally with `npm install -g @acadus-io/cli @acadus-io/tikz` and start a new session. The `npx` fallback fetches the CLI alone. `bin/acadus-mcp.mjs` is a copy of the Claude Code launcher, and `mcp.json` sets `ACADUS_MCP_CLIENT=codex`. The launcher tries an `acadus` command on `PATH`, then `npx -y @acadus-io/cli`, and serves one tool, `acadus_status`, with the install steps when neither starts. `ACADUS_CLI` is honored too, but Codex passes it only to a server you register yourself.

In Codex the launcher does not know the project, so every tool call must carry `projectPath`, the absolute path of the project folder. Every `acadus_*` tool accepts it. A call without it gets an error result that says so, without reaching the CLI, and the server's MCP `instructions` end with the same rule. The skills tell the agent to pass it on every call. The CLI behind the launcher runs with `--project ${PLUGIN_DATA}`, a folder no call reaches.

To have the server serve the folder Codex runs in, with `projectPath` optional, register the CLI under the same name. It replaces the plugin's server, and the launcher's fallbacks no longer apply:

```sh
codex mcp add acadus -- acadus mcp
codex mcp add acadus -- node /path/to/acadus/vscode/packages/cli/dist/acadus.cjs mcp   # a build of your own
```

The skills `acadus:acadus`, `acadus:citations`, `acadus:tikz-diagrams`, `acadus:slides`, `acadus:figure-options`, `acadus:plain-writing` and `acadus:style-counts` are the Claude Code skills. The skills `acadus:setup`, `acadus:init`, `acadus:status` and `acadus:regenerate` are the Claude Code commands, with front matter for a skill and the wording changed where a command took arguments.

## The acadus-kb and acadus-exp plugins

Each carries its skill. The skill starts with a section that gives the command to register the server, and tells the agent to show it when the tools are missing.

```sh
codex mcp add acadus-kb -- acadus-kb --kb /path/to/knowledge-base serve mcp
codex mcp add acadus-exp -- acadus-exp serve mcp
```

`acadus-exp serve mcp` serves the project at or above the folder Codex was started in, so start Codex in the project. `acadus-kb agent install codex` does the `acadus-kb` registration and copies the skill to `~/.agents/skills/` ([Agents](../kb/agents.md)). With the plugin installed you need only the registration.

## How codex/ is made

`claude/` is the one source of the skills, the commands and the launcher. `scripts/sync-codex-plugins.py` writes `codex/*/plugin.json`, `mcp.json`, `skills/`, `bin/`, `assets/` and `.agents/plugins/marketplace.json` from it:

- It copies each skill folder and the launcher, and the icon of `.claude-plugin/icon.png` to `assets/icon.png`.
- It turns each command into a skill and adds a sentence about `projectPath` to the `acadus` plugin's skills.
- It applies a short list of reviewed text substitutions, for example `/acadus:init` to `$acadus:init`, and inserts the setup sections of `acadus-kb` and `acadus-exp`. A substitution that no longer matches its source stops the script with an error, so a change to a Claude Code skill gets a second look for Codex.
- It takes the version, author, license and keywords from the Claude Code `plugin.json`.

`README.md` files in `codex/` are written by hand. After editing anything in `claude/`, run:

```sh
python3 scripts/sync-codex-plugins.py            # rewrite codex/
python3 scripts/sync-codex-plugins.py --check    # exit 1 when codex/ is stale (the versions workflow runs it)
python3 -m unittest discover -s scripts          # manifests against the Agent Plugins rules, the marketplace
```

`scripts/check-versions.py` includes every `codex/*/plugin.json`, so they share the release version. `vscode/packages/cli/test/pluginLauncher.test.ts` tests the launcher in Codex mode, and `pluginSkills.test.ts` checks that the Codex skills name only tools that `acadus mcp` serves.

## Test from a checkout

Use a scratch Codex home so your own configuration stays untouched:

```sh
export CODEX_HOME=$(mktemp -d)
codex plugin marketplace add /path/to/acadus
codex plugin add acadus@acadus
codex plugin list
codex mcp list
```

`codex mcp get acadus` shows the command, arguments and working folder Codex will use. Codex runs the cached copy, so after an edit run `python3 scripts/sync-codex-plugins.py`, then `codex plugin remove acadus@acadus` and add it again.
