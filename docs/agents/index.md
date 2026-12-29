---
title: Acadus reference for agents
order: 0
description: Entry point to the detailed Acadus reference, with every page grouped by area.
section: Overview
---

This is the detailed reference for Acadus. It gives exact commands, flags, settings, file formats, tool signatures and error messages, for AI agents and for expert users. Start with the [Overview](overview.md), which says what each part is and which page answers which question. A short guide for people is at `https://acadus.io/docs/`.

Machine-readable copies: `https://acadus.io/llms.txt` lists every page with its description, and `https://acadus.io/llms-full.txt` holds the full text.

## Manuscript

- [Concepts](manuscript/concepts.md): The provenance model behind Acadus in exact terms, covering producers, artifacts, values, figures, bindings, fingerprints, staleness and provenance records.
- [Artifacts and bindings](manuscript/artifacts-and-bindings.md): How artifacts are declared and how values and figures bind into LaTeX, covering selectors, formats, ids, the generated values file and acadus.sty.
- [The manifest](manuscript/manifest.md): Complete reference for .acadus/manifest.yaml as the JetBrains plugin and the VS Code extension read it, with every key, default and validation message.
- [Running producers](manuscript/running-producers.md): How Acadus runs producer scripts, covering the built-in runner, the acadus-exp runner, targets, fingerprints, run records, the Runs view and auto-regeneration on save.
- [Regeneration and propagation](manuscript/regeneration-and-propagation.md): What Regenerate and Propagate do, how staleness is detected and ordered, how the dependency graph works, and the editor features that show and fix stale results.
- [AI rewrites](manuscript/rewrites.md): How Acadus proposes new wording for prose that cites a changed value, covering the backends, configuration layers, API keys, protection of LaTeX, validation, review and agent tools.
- [Text rules](manuscript/text-rules.md): The acadus:holds comments that state what a sentence claims about its values, with the language, the states, the accepted rules file, where results show and the agent tools.
- [Comments](manuscript/comments.md): Comment threads on .tex files that are committed with the project, with the file format, how threads merge in Git, how a comment follows its text, links, authors and the agent tools.
- [LaTeX and templates](manuscript/latex-and-templates.md): The acadus.sty package, root documents, compiling, the PDF preview, SyncTeX, latex-state.json, the bundled venue templates and the template migration review.
- [References and Zotero](manuscript/references-and-zotero.md): How Acadus reads a Zotero library through the local API, adds references to the .bib file, tracks them in zotero-references.json and handles conflicts.
- [Submission check](manuscript/submission-check.md): Checking a manuscript against a venue's rules before submitting, with the venues, every check and its label, the report format and the command.
- [Overleaf git sync](manuscript/overleaf-git-sync.md): Connecting an Overleaf project through its git bridge, the shadow copy, the three-way compare, conflict review, excluded files, tokens and the differences between the IDEs.
- [Troubleshooting](manuscript/troubleshooting.md): Symptoms, causes and fixes for Acadus in PyCharm and VS Code, where the logs are, known limitations and short answers to common questions.

## IDE plugins

- [Getting started with the IDE plugins](ide/getting-started.md): Requirements, installation, project initialization, the first regeneration and compile, onboarding and the Acadus views in PyCharm and VS Code.
- [Settings](ide/settings.md): Every Acadus setting in PyCharm and VS Code with key, default, scope and meaning, the acadus.conf files, secret storage and environment variables.
- [PyCharm and VS Code](ide/pycharm-and-vscode.md): What PyCharm and VS Code share, what each IDE keeps to itself, the settings import, and the differences in UI, commands and features between the plugin and the extension.
- [Agent jobs](ide/agents.md): How the JetBrains plugin and the VS Code extension run models and agents as jobs, with roles, engines, permission profiles, job records, prompt templates, and the agent files they write into a project.
- [MCP tools](ide/mcp-tools.md): The acadus_* MCP tools that the JetBrains plugin and the VS Code extension expose to agents, with arguments, results, confirmations and error cases.
- [Experiments in the IDE](ide/experiments.md): The Experiments tab of PyCharm and the Experiments view of VS Code, which run, follow, compare, promote and record acadus-exp experiments.
- [Knowledge base in the IDE](ide/knowledge-base.md): How the JetBrains plugin and the VS Code extension set up, connect, browse, sync and share an acadus-kb literature knowledge base, and how they connect agents to it.
- [Ideas and results in the IDE](ide/ideation.md): How a run in PyCharm or VS Code reaches an acadus-kb idea version, covering the tests declaration, run export, recording a result, the idea trajectory and discussing a result.
- [Implementation plans](ide/implementation-plans.md): How PyCharm and VS Code turn a knowledge base idea into a plan, run an agent on its own git branch, check a definition of done, and send what the work taught back to the idea.

## Diagram editor

- [Diagram editor](diagrams/overview.md): How the TikZ diagram editor of VS Code and the JetBrains plugin is built, with its commands, settings, files, programs and security limits.
- [Diagram editor protocol](diagrams/protocol.md): The messages between the diagram editor page and its host, and the rules of an editing session.
- [Diagram editor development](diagrams/development.md): How to build and test the diagram editor and how to update the engine copied from TikZ Editor.

## Slide editor

- [Slide editor](slides/overview.md): How the editor for Beamer decks is built, with its commands, settings, templates, PowerPoint export, presentation, programs and security limits.
- [Decks in LaTeX](slides/decks.md): What the slide editor reads in a Beamer file, how free placement, overlays, values and themes are written, and what each edit operation does.
- [Slide components](slides/components.md): The ready-made parts of a talk that the slide editor and the agent tools insert, and the count of real talks they were chosen from.
- [Slide editor protocol](slides/protocol.md): The messages between the slide editor page and its host, and the rules of an editing session.
- [Slide editor development](slides/development.md): How to build and test the slide editor and how to change its engine, its templates and its tools.

## Experiments

- [Getting started with acadus-exp](exp/getting-started.md): Installing acadus-exp, checking the project, and recording a first run.
- [acadus-exp commands](exp/cli.md): Every acadus-exp command, option, JSON output key, and failure code.
- [Compute configuration](exp/configuration.md): Targets, hosts, schedulers, and environments in the layered compute configuration files.
- [The manifest (version 2)](exp/manifest.md): The Python-side reference for .acadus/manifest.yaml version 2.
- [Running a producer](exp/running.md): How acadus-exp runs a producer, writes run records, and handles status, logs, and cancellation.
- [Remote hosts and schedulers](exp/remote.md): Running producers over SSH, code shipping, data mappings, Slurm, and reconnecting.
- [Experiments](exp/experiments.md): Sweeps of a producer over parameters and seeds covering files, planning, resume, compare, aggregate, and export.
- [Implementation records](exp/implementations.md): The record of what an agent built for a plan, and how acadus-exp reads it.
- [Trackers](exp/trackers.md): Mirroring runs to MLflow and other experiment tracking services.
- [Run format](exp/run-format.md): The specification of run record version 2, fingerprint rules, and the acadus-run/2 export.
- [Artifacts in scripts](exp/artifacts.md): Declaring figures and values from a script with acadus_exp.artifact.
- [acadus-exp MCP server](exp/mcp.md): The MCP server of acadus-exp covering tools, arguments, and results.
- [Support matrix](exp/support.md): Which combinations of host, scheduler, and environment are supported and tested.
- [acadus-exp architecture](exp/architecture.md): The design of acadus-exp covering parts, interfaces, and how a run flows.

## Literature

- [Getting started with acadus-kb](kb/getting-started.md): Installing acadus-kb, creating a knowledge base, adding papers, syncing, and connecting an agent.
- [acadus-kb commands](kb/cli.md): Every acadus-kb command, option, and exit behavior.
- [Citation check](kb/citation-check.md): Checking the entries of a BibTeX file against Crossref, arXiv and OpenAlex with acadus-kb cite-check and the cite_check MCP tool.
- [acadus-kb configuration](kb/configuration.md): Every key of acadus-kb.toml with its default and meaning, and the environment variables.
- [Querying the index with SQL](kb/queries.md): The index schema and worked SQL recipes for the sql command and MCP tool.
- [Vocabulary mappings](kb/vocabulary.md): Mapping concepts and challenges between knowledge bases covering predicates, suggestions, review, and SSSOM export.
- [Ideation](kb/ideation.md): Ideas, sessions, transcripts, results, and the trajectory in a knowledge base covering records, roles, commands, and web views.
- [Agents and the acadus-kb skill](kb/agents.md): Installing the acadus-kb skill and MCP server for Claude Code, Codex, and other agents.
- [acadus-kb MCP server](kb/mcp.md): The MCP server of acadus-kb covering connecting, read-only mode, HTTP, every tool, resources, and ids.
- [The web UI](kb/web-ui.md): The local web interface of acadus-kb covering views, layers, adding papers, healing, promotion, Ask, and the JSON API.
- [The org server](kb/server.md): Hosting knowledge bases for an organization covering server.toml, roles, sign-in, tokens, admin CLI, JSON API, jobs, export, backup, and limits.
- [Subscriptions and federation](kb/federation.md): Reading shared knowledge bases as upstreams covering configuration, pulling, layers, copying papers, and contributing back.
- [Teams and organizations](kb/teams.md): How groups, roles, and shared knowledge bases fit together on an org server, with an example organization.
- [The paper cache](kb/paper-cache.md): Sharing paper cards between knowledge bases covering exact and near hits, backends, plans, the ledger, and privacy.
- [Deployment](kb/deployment.md): Running acadus-kb on a machine, in a container, with Docker Compose, and on Kubernetes.
- [acadus-kb troubleshooting](kb/troubleshooting.md): Symptoms, causes, and fixes for model calls, papers, vocabulary, the org server, and the knowledge base.
- [acadus-kb architecture](kb/architecture.md): The design of acadus-kb covering files on disk, records, the pipeline, proposals, the index, extensions, and costs.

## Integrations

- [Claude Code plugin](integrations/claude-code-plugin.md): The Acadus plugin marketplace for Claude Code, covering its four plugins, their MCP servers, skills and commands, and requirements.
- [Codex plugin](integrations/codex-plugin.md): The Acadus plugin marketplace for Codex, covering its four plugins, their skills and MCP servers, the servers you register yourself, and how codex/ is generated.
- [Headless CLI](integrations/headless-cli.md): The acadus command line from the @acadus-io/cli npm package, covering init, status, regenerate, mcp, settings and exit codes.
- [MCP Apps cards](integrations/mcp-apps.md): The status card and the rewrite review card that acadus mcp shows in hosts that render MCP Apps, with their resources, tool calls and fallbacks.
- [Overleaf MCP](integrations/overleaf-mcp.md): Using Overleaf's official MCP server with Acadus through Claude Code, covering its tools, limits, and how it relates to the git sync of the IDEs.
- [How the parts exchange data](integrations/data-exchange.md): Which files and commands carry data between the IDE plugins, acadus-exp, acadus-kb, the headless CLI, and agents, with owners and formats.

## Project

- [Vision and scope](project/vision.md): What Acadus is for, the research loop it covers from idea to checked manuscript, its design principles, and what it does not try to do.
- [Compatibility guarantees](project/compatibility.md): Which on-disk formats and identifiers are shared between the IDEs, the CLI, acadus-exp and acadus-kb, and the rules that keep them compatible.
- [Known issues and limits](project/known-issues.md): Open defects and deliberate limits of the IDE plugins, with the cases where the two IDEs behave differently.
- [The .acadus folder and project files](project/acadus-folder.md): Every file and folder that Acadus reads or writes in a project and in the user's home, with owner, format, and whether it is committed.
- [Install from source](project/build-from-source.md): How to install every part of Acadus from a clone of the repository, to run the current main or a change of your own, with the exact commands, the output files and how it differs from the published packages.
