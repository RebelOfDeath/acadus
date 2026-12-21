# Claude Code plugins

This folder holds the Claude Code plugins of Acadus. The marketplace file is `../.claude-plugin/marketplace.json`,
and each plugin is a folder here.

| Plugin | What it adds | It needs |
|---|---|---|
| `acadus` | The `acadus` MCP server (64 tools), the skills `acadus` and `citations`, and the commands `/acadus:init`, `/acadus:status`, `/acadus:regenerate`. | Node 20 or newer. The server runs `npx -y @acadus/cli mcp`. The `citations` skill also needs `acadus-kb` 3.0.0 or later (`uv tool install acadus-kb`). |
| `acadus-pane` | A pane next to the chat in the Claude desktop app with tabs for results, runs, citations, Overleaf, experiments and the knowledge base, and `/acadus` to open it. See [acadus-pane/README.md](acadus-pane/README.md). | The Claude desktop app and the `acadus` command on your `PATH` (`npm install -g @acadus/cli`). |
| `acadus-kb` | The `acadus-kb` MCP server and the skill for answering from your paper knowledge base. | `acadus-kb` on your `PATH` (`uv tool install acadus-kb`). Asks for the knowledge base folder when you enable it. |
| `acadus-exp` | The `acadus-exp` MCP server and a skill for running experiments and reading results. | `acadus-exp` with its MCP extra (`uv tool install 'acadus-exp[mcp]'`). |
| `overleaf` | Overleaf's official MCP server at `https://mcp.overleaf.com/mcp` and a skill for pushing Acadus values and rewrites to an Overleaf project. | An individual Overleaf premium plan. Overleaf offers its server only to a short list of clients, and Claude Code is one. |

## Install

In Claude Code:

```
/plugin marketplace add RebelOfDeath/acadus
/plugin install acadus@acadus
/plugin install acadus-pane@acadus
/plugin install acadus-kb@acadus
/plugin install acadus-exp@acadus
/plugin install overleaf@acadus
```

Install the ones you use. Then open a project that has a `.acadus/` folder, or run `/acadus:init` in a folder
that has none.

## Layout

```
.claude-plugin/marketplace.json     the marketplace (name: acadus)
claude/
  acadus/
    .claude-plugin/plugin.json      manifest and the MCP server
    skills/acadus/SKILL.md          the manuscript loop
    skills/citations/SKILL.md       checking a .bib file with acadus-kb
    commands/{init,status,regenerate}.md
  acadus-kb/                        the knowledge base plugin (its skill is also packaged into the acadus-kb wheel)
  acadus-exp/
  overleaf/
```

The `acadus` plugin calls the CLI in `vscode/packages/cli`. The CLI and the VS Code extension share one
engine, `vscode/packages/core`, so the tools behave the same in both.

## Test the plugins from a checkout

Run these from the repository root.

```
claude plugin validate .claude-plugin/marketplace.json
claude plugin validate claude/acadus
claude plugin validate claude/acadus-pane
claude plugin test claude/acadus-pane
claude plugin validate claude/acadus-kb
claude plugin validate claude/acadus-exp
claude plugin validate claude/overleaf
```

To use the checkout as the marketplace, start Claude Code in any project and run:

```
/plugin marketplace add /path/to/acadus
/plugin install acadus@acadus
```

To load one plugin for a single session without installing it, run `claude --plugin-dir claude/acadus`.
Run `/reload-plugins` after you edit a file.

## Use the CLI from the checkout until `@acadus/cli` is on npm

The `acadus` plugin starts its server with `npx -y @acadus/cli mcp`. Until that package is published, build the CLI
and point Claude Code at it by hand:

```
cd vscode
npm ci
npm run build -w packages/cli
claude mcp add acadus -- node "$PWD/packages/cli/dist/acadus.cjs" mcp
```

This registers a server named `acadus` for your user. Do not install the `acadus` plugin at the same time, or
the tools appear twice. Run `npm link` in `vscode/packages/cli` to get an `acadus` command on your `PATH`,
which is handy for `acadus status` in a terminal.

## Edit a plugin

- A plugin's `version` in `plugin.json` is what Claude Code compares to decide whether to update. Raise it with
  every release. Every plugin has the version of the repository (see `scripts/check-versions.py`), and a test in
  `kb/tests/test_docs.py` checks that `acadus-kb` equals the version in `kb/pyproject.toml`.
- Skills and commands are plain Markdown. Keep the descriptions specific, since Claude reads them to decide when to
  use a skill.
- The prose rules of the repository apply: no dashes as punctuation, no marketing words, short sentences.
- The 64 tool names of the `acadus` server come from `vscode/packages/cli/src/mcp/tools.ts`. When the tool list
  changes, update the skills that name tools.
