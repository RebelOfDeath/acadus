---
title: Overleaf MCP
order: 30
description: Using Overleaf's official MCP server with Acadus through Claude Code, covering its tools, limits, and how it relates to the git sync of the IDEs.
section: Integrations
---

This section describes a feature added in the monorepo; check `claude/`, `vscode/packages/cli/` or `acadus-kb cite-check --help` for the exact interface.

Overleaf publishes an MCP server. The `overleaf` plugin of the Acadus marketplace declares it for Claude Code and adds a skill that uses it in the Acadus loop. Overleaf documents the server at `https://docs.overleaf.com/integrations-and-add-ons/overleaf-mcp`.

## Facts about the server

- Endpoint `https://mcp.overleaf.com/mcp`, streamable HTTP, OAuth 2.1 with an interactive Overleaf sign-in. There are no API keys or bearer tokens. Claude Code opens the sign-in the first time a tool is used.
- Only individual premium plans, and Overleaf is rolling it out step by step. Group subscriptions and Overleaf Commons are not covered.
- Only allow-listed clients can authorize: the Claude app, Claude Code, ChatGPT, Codex and Google Antigravity. Other MCP clients are rejected, so the VS Code extension and the PyCharm plugin cannot call it. Agent jobs that the IDEs run through the `claude` CLI can.
- It reaches projects the user owns. `overleaf_list_projects` returns at most 10.
- No comments, no history, no binary files. Figures cannot be uploaded through it.

Tools:

| Tool | What it does |
|---|---|
| `overleaf_get_account` | The signed-in account. |
| `overleaf_list_projects` | Up to 10 owned projects. |
| `overleaf_create_project` | Creates a project. |
| `overleaf_fetch_project` | Settings, and every file path with whether it is editable. |
| `overleaf_compile_project` | Compiles; returns the PDF, parsed log problems and output URLs. |
| `overleaf_update_project` | Compiler, TeX Live image, main document, name, spell-check language. |
| `overleaf_fetch_file` | A text file and its version. |
| `overleaf_create_file` | Creates a text file. |
| `overleaf_edit_file` | Ordered exact replacements. Keeps collaborators' edits and becomes tracked changes when the project is in Reviewing mode. |
| `overleaf_replace_file` | Replaces a whole file, with optimistic concurrency on the version. |

## How the skill uses it

The `overleaf` skill follows these rules.

1. After regeneration and propagation are clean (`acadus_regenerate`, `acadus_verify_values`), push the generated values file (`acadus-values.tex`) with `overleaf_replace_file`, passing the `version` from `overleaf_fetch_file`. A version conflict means a co-author changed the file: fetch again, merge, retry. It never retries blindly with a newer version number. A missing remote file is created with `overleaf_create_file`.
2. Prose rewrites go through `overleaf_edit_file` with the original sentence as the text to find, one replacement per sentence, in file order. In Reviewing mode, co-authors see tracked changes and accept or reject each one. The skill asks the person to switch Reviewing mode on first, since it cannot see the mode. Whole-file replacement is not used for prose.
3. `overleaf_compile_project` compiles on Overleaf and the skill reports the parsed problems.
4. Figures are binary. The skill tells the person to sync them with the git sync or to upload them in Overleaf.

The manuscript folder of the Acadus project (`acadus.manuscript.root`, `paper/` by default) corresponds to the root of the Overleaf project.

## Relation to the git sync

The git sync of the IDEs ([Overleaf git sync](../manuscript/overleaf-git-sync.md), and the `acadus_overleaf_pull` and `acadus_overleaf_push` tools) stays. It is the path for figures, for accounts without a premium plan, and for clients that Overleaf's server does not accept. The two can be used on the same project.

## Install

```
/plugin marketplace add RebelOfDeath/acadus
/plugin install overleaf@acadus
```

Or by hand: `claude mcp add --transport http overleaf https://mcp.overleaf.com/mcp`.
