---
title: Agents and the acadus-kb skill
order: 470
description: Installing the acadus-kb skill and MCP server for Claude Code, Codex, and other agents.
section: Literature
---

The MCP server gives an agent the tools; the `acadus-kb` skill tells it
when to reach for them and how to answer with them. The skill lives in
[claude/acadus-kb/skills/acadus-kb/](https://github.com/RebelOfDeath/acadus/blob/main/claude/acadus-kb/skills/acadus-kb/SKILL.md) in the
[Agent Skills](https://agentskills.io) format, which Claude Code and Codex
both read:

```
claude/acadus-kb/skills/acadus-kb/
├── SKILL.md                 when to use the knowledge base, which tool answers what,
│                            the citation format, what the agent may and may not write
├── references/tools.md      every tool's arguments and result shape, every proposal patch
├── references/sql.md        the index schema and query recipes
└── agents/openai.yaml       display metadata for Codex
```

The skill triggers on questions about the user's own papers: what they say,
which challenges are open, where they disagree, how two ideas connect, what
to read next. It asks the agent to answer only from the tools, to cite claims
as `[[<paper_id>#cN]]`, to flag evidence from abstract-only papers as thin,
and to suggest (not run) commands that change the knowledge base.

## Install with acadus-kb

From inside a knowledge base (or with `--kb`):

```sh
acadus-kb agent install claude                 # skill in ~/.claude/skills/acadus-kb, server in your user config
acadus-kb agent install claude --scope project # skill in ./.claude/skills, server in ./.mcp.json
acadus-kb agent install claude --scope local   # skill in ./.claude/skills, server for this directory only, in your own config
acadus-kb agent install codex                  # skill in ~/.agents/skills/acadus-kb, server via codex mcp add
acadus-kb agent install codex --scope project  # skill in ./.agents/skills (the server stays user-wide)
```

| Option | Meaning |
|---|---|
| `--scope user\|project\|local` | Where the skill and server go. `project` writes the knowledge base's absolute path into `./.mcp.json`, which is shared when committed; `local` keeps the server private to you and to this directory, which suits a knowledge base that belongs to one project |
| `--docker CONTAINER` | Register `docker exec -i CONTAINER acadus-kb --kb /kb serve mcp` instead of a local process |
| `--name NAME` | The server's name, to register several knowledge bases side by side (`acadus-kb-thesis`, `acadus-kb-team`) |
| `--read-only` | `install` only: register the server as `serve mcp --read-only`, so the agent can read the knowledge base and cannot write to it or spend model budget ([mcp.md](mcp.md#read-only-mode)). It suits an engine that cannot deny a tool by name |
| `--dry-run` | Print the steps without doing them |

`agent install` copies the skill and calls `claude mcp add` or `codex mcp
add`; if the agent's CLI is not on `PATH`, it prints the command to run
later. `agent uninstall claude|codex` removes both again. The registered
command uses the Python that runs acadus-kb (`python -m acadus_kb`), so it
keeps working whatever `PATH` the agent starts with.

## Install as a Claude Code plugin

The monorepo is a Claude Code plugin marketplace named `acadus`. Its `acadus-kb`
plugin bundles the skill and the MCP server (see [the Claude Code plugin](../integrations/claude-code-plugin.md)):

```
/plugin marketplace add RebelOfDeath/acadus
/plugin install acadus-kb@acadus
```

Claude Code asks for the knowledge base folder when the plugin is enabled.
The plugin's server runs `acadus-kb serve mcp`, so `acadus-kb` must be on
`PATH` (`uv tool install` puts it there).

## What the agent can change

Two tools write. `mark` sets a paper's reading status. `propose` files a
proposal (a merge, an alias, a duplicate, a status change) in
`proposals/open/`, where it waits for you on the web UI's Review page or in
`acadus-kb proposals`. Nothing an agent does through the server changes a
record's extracted content, and the skill tells it not to edit files in the
knowledge base directly.

## Without an external agent

`acadus-kb ask "<question>"` and the web UI's Ask page run an agent of their
own over the same tools, using the same system prompt (`prompts/ask.md`). With
`provider.kind` set to `anthropic-sdk` or `openai-compatible` that agent is
acadus-kb's harness, which needs no Claude CLI; with `claude-cli` it is
`claude -p`. Both can only read: `mark` and `propose` are not offered to
Ask. The tool names in the prompt (`search`, `get`, and the rest) are the
registry's names for both engines. See [web-ui.md](web-ui.md#ask) for the
limits and [cli.md](cli.md) for the command.

An agent on another machine can attach to a knowledge base over HTTP; see
[mcp.md](mcp.md#over-http).

## Other agents

Any agent that reads Agent Skills can use the skill folder as is: copy
`claude/acadus-kb/skills/acadus-kb` into its skills directory and register the server
command from [mcp.md](mcp.md). Agents without skill support get the server's
own instructions, which summarize the data model and the tools.
