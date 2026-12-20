# acadus plugin

Keeps a LaTeX manuscript in step with the code that produced its results.

It adds the `acadus` MCP server, the skills `acadus` and `citations`, and the commands `/acadus:init`,
`/acadus:status` and `/acadus:regenerate`. The server runs `npx -y @acadus/cli mcp` for the project Claude Code
was opened in, so Node 20 or newer must be installed. It needs no API key. Claude Code does the writing.

Try it: open a project that has a `.acadus/` folder and run `/acadus:status`. In a new project, run
`/acadus:init`. Documentation: https://acadus.io/docs/ai-agents.html
