# acadus plugin for Codex

Keeps a LaTeX manuscript in step with the code that produced its results.

It adds the `acadus` MCP server and the skills `acadus:acadus`, `acadus:citations`, `acadus:tikz-diagrams`, `acadus:figure-options`,
`acadus:plain-writing`, `acadus:style-counts`, `acadus:setup`, `acadus:init`,
`acadus:status` and `acadus:regenerate`. The server runs `acadus mcp` through `bin/acadus-mcp.mjs`, which uses
`acadus` on your `PATH`, else `npx -y @acadus-io/cli`. Install the CLI with `npm install -g @acadus-io/cli`
(Node 20 or newer). The TikZ tools need `@acadus-io/tikz` installed with it. If neither starts, the `acadus_status` tool says what it tried and how to install the CLI.

Codex does not tell the server which folder the session works in, so each tool call names it with
`projectPath`. To use a CLI of your own, or to serve the folder Codex runs in, register it under the same name,
which replaces this server: `codex mcp add acadus -- node /path/to/acadus.cjs mcp`.

Generated from `claude/acadus` by `scripts/sync-codex-plugins.py`. Documentation: https://acadus.io/docs/ai-agents.html
