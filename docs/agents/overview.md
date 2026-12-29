---
title: Overview
order: 1
description: What each part of Acadus is, how the parts connect, and which reference page answers which question.
section: Overview
---

Acadus keeps a research paper in step with the work behind it. It records which script produced each figure and number, notices when a result no longer matches the code or data behind it, regenerates it, and updates the manuscript. Around that core it has an experiment runner, a literature knowledge base, two IDE plugins with a TikZ diagram editor and a Beamer slide editor, a command line, and plugins for Claude Code.

## The parts

| Part | What it is | Language, where | Install |
|---|---|---|---|
| IDE plugin for PyCharm | Provenance, regeneration, rewrites, LaTeX, Zotero, Overleaf, experiments, knowledge base tab, agents, MCP server | Kotlin, `jetbrains/` | JetBrains Marketplace or a release asset |
| IDE extension for VS Code | The same features in VS Code, built on the shared engine `vscode/packages/core` | TypeScript, `vscode/` | VS Code Marketplace or a release asset |
| `acadus` command line | `init`, `status`, `regenerate` and an MCP server without an IDE | TypeScript, `vscode/packages/cli` | `npm install -g @acadus-io/cli` |
| acadus-exp | Runs producers locally or on remote machines, records every run as provenance, runs experiments | Python, `exp/` | `uv tool install acadus-exp` |
| acadus-kb | Turns papers into a knowledge graph with quotes, serves a web UI, an MCP server and an org server, holds ideas and results | Python, `kb/` | `uv tool install acadus-kb` |
| Claude Code plugins | MCP servers, skills and commands for Claude Code | `claude/` | `/plugin marketplace add RebelOfDeath/acadus` |

## The concepts in one paragraph

A **producer** is a script or command. An **artifact** is a figure or a **value** (one number in a JSON or CSV file) that a producer writes. A **binding** is the place in the manuscript that uses an artifact: `\acadusvalue{id}` for a value, a `% acadus:figure id=...` comment for a figure. They are declared in `.acadus/manifest.yaml`. A **fingerprint** hashes a producer's inputs and outputs. When the inputs change, the result is **stale**. **Regeneration** reruns the producer and updates the values file, and the IDE or an agent reviews proposed **rewrites** of sentences that cite a changed value. See [Concepts](manuscript/concepts.md).

## How the parts connect

```
manuscript (LaTeX)  <-- bindings -->  .acadus/manifest.yaml  <-- declares -->  producers (scripts)
        |                                      |                                      |
   IDE plugins, acadus CLI  ---- run ---->  acadus-exp or built-in runner  ---> run records (.acadus/runs/)
        |                                                                             |
   MCP servers, Claude Code plugins                                      acadus-run/2 export
        |                                                                             v
        +------------------------------ ask, cite, record results ----------->  acadus-kb (papers, ideas, results)
```

The parts share files, not code. [How the parts exchange data](integrations/data-exchange.md) lists each carrier, its format and its owner. [Compatibility](project/compatibility.md) lists the guarantees.

## Where to read for what

| You want to | Read |
|---|---|
| Install and set up the IDE plugin | [Getting started in the IDE](ide/getting-started.md), [Settings](ide/settings.md) |
| Understand artifacts, staleness and fingerprints | [Concepts](manuscript/concepts.md), [Artifacts and bindings](manuscript/artifacts-and-bindings.md) |
| Write or read the manifest | [Manifest](manuscript/manifest.md), [Manifest version 2](exp/manifest.md) |
| Run producers and regenerate | [Running producers](manuscript/running-producers.md), [Regeneration](manuscript/regeneration-and-propagation.md), [acadus-exp commands](exp/cli.md) |
| Run on a cluster or over SSH | [Remote hosts](exp/remote.md), [Compute configuration](exp/configuration.md) |
| Run sweeps and compare runs | [Experiments](exp/experiments.md), [Experiments in the IDE](ide/experiments.md) |
| Read or write a run record | [Run format](exp/run-format.md) |
| Handle prose that cites a changed number | [Rewrites](manuscript/rewrites.md) |
| Keep claims in the text true when values change | [Text rules](manuscript/text-rules.md) |
| Comment on the manuscript with co-authors and agents | [Comments](manuscript/comments.md) |
| Build the PDF, use venue templates | [LaTeX and templates](manuscript/latex-and-templates.md) |
| Manage references | [References and Zotero](manuscript/references-and-zotero.md), [Citation check](kb/citation-check.md) |
| Sync with Overleaf | [Overleaf git sync](manuscript/overleaf-git-sync.md), [Overleaf MCP](integrations/overleaf-mcp.md) |
| Build and query a paper knowledge base | [acadus-kb getting started](kb/getting-started.md), [Commands](kb/cli.md), [Configuration](kb/configuration.md), [SQL recipes](kb/queries.md) |
| Track ideas and results | [Ideation](kb/ideation.md), [Ideas and results in the IDE](ide/ideation.md) |
| Share a knowledge base with a team | [Teams](kb/teams.md), [Org server](kb/server.md), [Subscriptions](kb/federation.md), [Deployment](kb/deployment.md) |
| Let an agent use Acadus | [Claude Code plugin](integrations/claude-code-plugin.md), [IDE MCP tools](ide/mcp-tools.md), [Headless CLI](integrations/headless-cli.md), [acadus-kb MCP](kb/mcp.md), [acadus-exp MCP](exp/mcp.md) |
| Run agents from the IDE on plans | [Agents](ide/agents.md), [Implementation plans](ide/implementation-plans.md) |
| Find a file's format or location | [The .acadus folder](project/acadus-folder.md) |
| Debug | [Troubleshooting](manuscript/troubleshooting.md), [acadus-kb troubleshooting](kb/troubleshooting.md), [Known issues](project/known-issues.md) |
| Learn why it is built this way | [Vision](project/vision.md), [acadus-kb architecture](kb/architecture.md), [acadus-exp architecture](exp/architecture.md) |

## Conventions in these pages

- Commands, keys and paths are exact. A setting is written with its key (`acadus.latex.engine`) and, where an IDE shows a label, with the label.
- Where PyCharm and VS Code differ, the page says so under a "PyCharm" or "VS Code" heading or in a table. Text without such a note applies to both.
- Pages for the Python tools mark failures by their stable `code` values, which agents can branch on.
- This reference is for exact facts. The short guide for people is at `https://acadus.io/docs/`.
