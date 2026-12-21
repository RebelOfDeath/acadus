# overleaf plugin for Codex

Connects Codex to Overleaf through Overleaf's own MCP server (`https://mcp.overleaf.com/mcp`) and adds a skill
for pushing Acadus values and prose rewrites to an Overleaf project as tracked changes.

Overleaf offers the server on individual premium plans only, and it decides which clients may sign in. Run
`codex mcp login overleaf` to sign in. The server cannot change binary files, so figures need the Overleaf git
bridge or a manual upload.

Generated from `claude/overleaf` by `scripts/sync-codex-plugins.py`. Documentation: https://acadus.io/docs/overleaf.html
