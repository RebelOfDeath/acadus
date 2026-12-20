---
title: How the parts exchange data
order: 540
description: Which files and commands carry data between the IDE plugins, acadus-exp, acadus-kb, the headless CLI, and agents, with owners and formats.
section: Integrations
---

The parts of Acadus do not call each other's internals. They exchange files with fixed formats and a few commands. Each format has one owner and the other parts read it.

## Overview

| From | To | What | Carrier | Owner of the format |
|---|---|---|---|---|
| Project author, IDEs, CLI | all | Producers, artifacts, bindings | `.acadus/manifest.yaml` | Version 1: Acadus. Version 2: acadus-exp ([manifest](../exp/manifest.md)) |
| IDE built-in runner, `acadus-exp run` | IDEs, CLI, acadus-kb | A record of each run | `.acadus/runs/<run id>.json` and logs | acadus-exp ([Run format](../exp/run-format.md)) |
| IDEs, CLI | IDEs, CLI | Fingerprints, staleness cache | `.acadus/graph.json` | Acadus |
| IDEs, `acadus-exp export` | acadus-kb | A finished run, as evidence for an idea | `.acadus/exports/<run id>.json`, format `acadus-run/2` | acadus-exp |
| acadus-exp | acadus-kb | An experiment, its runs and its aggregate | experiment bundle, `acadus-experiment-bundle/1` | acadus-exp ([Experiments](../exp/experiments.md)) |
| acadus-kb | IDEs, agents | Papers, concepts, claims, ideas, results | The knowledge base folder, the web UI, the MCP server | acadus-kb ([Architecture](../kb/architecture.md)) |
| IDEs (implementation flow) | acadus-exp, acadus-kb | What an agent built for a plan | `.acadus/implementations/<id>.json` | acadus-exp ([Implementation records](../exp/implementations.md)) |
| IDEs, CLI | agents | Every Acadus tool | MCP servers | IDEs and CLI ([IDE MCP tools](../ide/mcp-tools.md)) |
| Agent jobs | IDEs | Status and result of an agent run | `.acadus/agent-jobs/<job id>.json`, `acadus-agent-job/1` | IDEs ([Agents](../ide/agents.md)) |

## Run to idea

A producer can declare `tests: [{idea, version, kb}]` in the manifest. Each run record copies it when the run starts. The export of the run (`acadus-run/2`) carries the declaration, the command, the inputs, the hashes and the commit. `acadus-kb ideation result add --run FILE` reads one or more exports and stores a result against the idea version, citing the run as `acadus:<project>/<producer id>/<run id>`. A result files a status proposal that a person approves. Neither side writes into the other's folder: the IDE runs the `acadus-kb` program on the exported file, and acadus-kb never reads the project. Details: [Ideas and results in the IDE](../ide/ideation.md), [Ideation](../kb/ideation.md), [Run format](../exp/run-format.md#the-acadus-run2-export).

## Plan to run

An idea version becomes a plan (`.acadus/plans/<plan id>.md`), an agent implements it on branch `acadus/<plan id>` in a worktree, and the implementation record lists the producers it added or changed and the checks it ended with. Runs of those producers carry the same idea version. The feedback step files ideation suggestions for changed assumptions. See [Implementation plans](../ide/implementation-plans.md).

## Project to knowledge base

A project names its knowledge base in `acadus.knowledge-base.path` (default `literature`, in `.acadus/acadus.conf`) and the IDEs open it, run `acadus-kb` against it, and write a knowledge base section into `CLAUDE.md` and a skill into `.claude/skills/acadus-kb/` ([Knowledge base in the IDE](../ide/knowledge-base.md)). A remote knowledge base on an org server is reached with a token kept in the IDE secret store ([org server](../kb/server.md)).

## Bibliography

References live in the manuscript's `.bib` file. The IDEs fill it from Zotero ([References and Zotero](../manuscript/references-and-zotero.md)). `acadus-kb cite-check` checks it against Crossref, arXiv and OpenAlex and against the knowledge base ([Citation check](../kb/citation-check.md)). The IDEs and the tool `acadus_check_citations` run that command for the manuscript ([Check Citations](../manuscript/references-and-zotero.md#check-citations)).

## Agents

Three routes reach an agent. The IDE MCP servers expose all IDE tools. `acadus mcp` exposes the IDE-independent subset ([Headless CLI](headless-cli.md)). The Claude Code plugins bundle server declarations and skills for Acadus, acadus-kb, acadus-exp and Overleaf ([Claude Code plugin](claude-code-plugin.md)). Each of acadus-kb and acadus-exp also has its own MCP server ([kb](../kb/mcp.md), [exp](../exp/mcp.md)).
