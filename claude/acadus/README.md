# acadus plugin

Keeps a LaTeX manuscript in step with the code that produced its results.

It adds the `acadus` MCP server, the skills `acadus`, `citations`, `tikz-diagrams`, `slides`, `figure-options`, `plain-writing`
and `style-counts`, and the commands `/acadus:setup`, `/acadus:init`,
`/acadus:status` and `/acadus:regenerate`. The server runs `acadus mcp` for the project Claude Code was opened in.
It needs Node 20 or newer and the CLI (`npm install -g @acadus-io/cli`). It takes the plugin option "Acadus command"
first (`/plugin configure acadus@acadus`, for example `node /path/to/acadus.cjs`), then `acadus` on your `PATH`,
then `npx -y @acadus-io/cli`. If none starts, the `acadus_status` tool says what it tried and how to install the CLI.
It needs no API key. Claude Code does the writing.
The TikZ tools need the diagram engine too: `npm install -g @acadus-io/cli @acadus-io/tikz`, then restart Claude Code.

Try it: open a project that has a `.acadus/` folder and run `/acadus:status`. In a new project, run
`/acadus:setup`, which shows what Acadus can do and sets up the part you pick. Documentation: https://acadus.io/docs/ai-agents.html
