---
title: AI agents
order: 9
description: Let Claude Code, Codex or another agent use Acadus, and see which jobs agents run for you.
section: Connect
---

# AI agents

Anything you can do in Acadus, an AI agent can do too. An agent can check what is stale, regenerate results, compile the paper and answer questions about your papers.

## Claude Code

The simplest route is the plugin marketplace ([Install](install.md)). After `/plugin install acadus@acadus`, Claude Code gets Acadus tools and three commands:

- `/acadus:setup` shows what Acadus can do in the folder and sets up the part you pick.
- `/acadus:init` creates a project.
- `/acadus:status` lists stale results.
- `/acadus:regenerate` reruns them.

The plugin runs the `acadus` command, so install it first with `npm install -g @acadus-io/cli` (Node 20 or newer). If Claude Code cannot find it, `/acadus:status` says so and shows how to get it. The plugin does not need an editor to be open. In Claude Code, its own permission prompt is where you approve a tool that runs your scripts.

In the Claude desktop app, `/plugin install acadus-pane@acadus` adds a pane next to the chat. It shows stale results, runs and their logs, citations, Overleaf, experiments and your knowledge base, with buttons for the common actions. Type `/acadus` to open it.

## Codex

Codex installs the same plugins from the same repository:

```sh
codex plugin marketplace add RebelOfDeath/acadus
codex plugin add acadus@acadus
```

The `acadus` plugin gives Codex the Acadus tools and the skills `acadus:setup`, `acadus:init`, `acadus:status`, `acadus:regenerate`, `acadus:tikz-diagrams`, which makes and fixes TikZ figures, `acadus:figure-options`, which proposes several figures to choose from, `acadus:slides`, which makes a [talk](slides.md#ask-a-coding-agent) from the paper, and the two [writing skills](manuscript.md#plainer-writing), `acadus:plain-writing` and `acadus:style-counts`. Type `$` in Codex and pick one. It needs the `acadus` command too (`npm install -g @acadus-io/cli`).

To let either agent measure and edit TikZ figures, also install the diagram engine: `npm install -g @acadus-io/cli @acadus-io/tikz`, then restart the agent.

The `acadus-kb` and `acadus-exp` plugins add their skills. Codex cannot tell their servers which folder to use, so you add each server once:

```sh
codex mcp add acadus-kb -- acadus-kb --kb /path/to/knowledge-base serve mcp
codex mcp add acadus-exp -- acadus-exp serve mcp
```

Start Codex in your project folder. The details are in the [Codex plugin](../agents/integrations/codex-plugin.md) reference.

## The tools behind it

Agents talk to Acadus through MCP, a standard way for AI tools to call programs. All Acadus tools start with `acadus_`, for example `acadus_status`.

| Where | How to connect |
|---|---|
| Claude Code | Install the plugin, or run `acadus mcp` |
| Codex | Install the plugin, or `codex mcp add acadus -- acadus mcp` |
| VS Code | Run **Acadus: Connect Agents**. It also works with Copilot and Codex |
| JetBrains IDEs | Turn on the bundled MCP Server plugin in **Settings > Tools > MCP Server** |

In apps that show interactive cards for MCP tools, such as ChatGPT and Claude, the status and the proposed rewrites appear as cards with buttons to regenerate, approve or reject ([MCP Apps cards](../agents/integrations/mcp-apps.md)).

The tools that run code or publish ask you first, unless you turn on brave mode in your user settings. It is off by default.

Starting a project also writes a `CLAUDE.md` section and an `acadus` skill. They teach agents the rules, such as how to bind a number.

## Agent jobs

Whenever Acadus calls a model itself, it runs a job with a role:

| Role | What it does |
|---|---|
| `rewrite` | Rewords a sentence that new numbers make false |
| `plan` | Drafts a plan from an idea |
| `implement` | Writes code on a branch |
| `template-migration` | Moves your paper to another journal template |
| `text-check` | Finds claims in your text and proposes rules that keep them true |

Each role uses an engine: the Claude Code CLI (default), the Codex CLI, or any OpenAI-compatible endpoint, which can plan and rewrite but cannot write code. Acadus never switches engines by itself. Every job is saved in `.acadus/agent-jobs/` with its cost.

## What agents cannot do

Agents never push or merge your code, and they cannot raise a spending limit. Plans, rewrites and status changes wait for you.

## Next

- [Overleaf](overleaf.md)
- [Settings](settings.md)

Full reference: [agent docs](../agents/index.md)
