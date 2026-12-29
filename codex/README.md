# Codex plugins

This folder holds the Codex plugins of Acadus. The marketplace file is `../.agents/plugins/marketplace.json`,
and each plugin is a folder here in the [Agent Plugins](https://agent-plugins.org) layout: `plugin.json`,
`skills/` and, for `acadus` and `overleaf`, `mcp.json`.

Everything here except the README files is written by `scripts/sync-codex-plugins.py` from the Claude Code
plugins in `../claude/`. Edit `claude/`, then run `python3 scripts/sync-codex-plugins.py`. The `versions`
workflow runs it with `--check`.

| Plugin | What it adds | It needs |
|---|---|---|
| `acadus` | The `acadus` MCP server and the skills `acadus`, `citations`, `tikz-diagrams`, `slides`, `figure-options`, `plain-writing`, `style-counts`, `setup`, `init`, `status` and `regenerate`. | Node 20 or newer on `PATH` and the Acadus CLI (`npm install -g @acadus-io/cli`, with `@acadus-io/tikz` added for the TikZ tools). |
| `acadus-kb` | The `acadus-kb` skill. | `acadus-kb` (`uv tool install acadus-kb`) and its server: `codex mcp add acadus-kb -- acadus-kb --kb /path/to/knowledge-base serve mcp`. |
| `acadus-exp` | The `acadus-exp` skill. | `acadus-exp` with its MCP extra (`uv tool install 'acadus-exp[mcp]'`) and its server: `codex mcp add acadus-exp -- acadus-exp serve mcp`. |
| `overleaf` | Overleaf's MCP server at `https://mcp.overleaf.com/mcp` and the `overleaf` skill. | An individual Overleaf premium plan. Overleaf decides which clients may sign in. |

## Install

```sh
codex plugin marketplace add RebelOfDeath/acadus
codex plugin add acadus@acadus
codex plugin add acadus-kb@acadus
codex plugin add acadus-exp@acadus
codex plugin add overleaf@acadus
```

Codex starts a plugin's server in the plugin's own folder and does not tell it the session's folder. The
`acadus` server therefore asks for `projectPath` on each tool call, and the skills tell Codex to pass it. To
serve the folder Codex runs in, replace the plugin's server with your own: `codex mcp add acadus -- acadus mcp`.
The reference is `docs/agents/integrations/codex-plugin.md`.
