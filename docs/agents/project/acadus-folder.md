---
title: The .acadus folder and project files
order: 640
description: Every file and folder that Acadus reads or writes in a project and in the user's home, with owner, format, and whether it is committed.
section: Project
---

A folder is an Acadus project when it has a `.acadus/` folder. Background work (graph rebuilds, staleness passes, focus refreshes, run resuming) starts only when `.acadus/manifest.yaml` exists, because the graph cache can create a bare `.acadus/` by itself. The IDEs offer to initialize a folder without `.acadus/` that holds both a `.py` and a `.tex` file within three levels.

The files below are shared by the IDEs, the CLI, acadus-exp and acadus-kb unless the table says otherwise ([Compatibility](compatibility.md)).

## Inside .acadus

| Path | Format | Written by | Commit it |
|---|---|---|---|
| `manifest.yaml` | YAML, version 1 or 2 ([manifest](../manuscript/manifest.md), [version 2](../exp/manifest.md)) | You, the IDEs (Declare Artifact, Register Producer, promotion), agents, `acadus-exp emit-manifest` | Yes |
| `acadus.conf` | HOCON: `acadus.ai.*`, `acadus.agents.*`, `acadus.knowledge-base.path`. A `api-key` here is ignored with a warning ([Settings](../ide/settings.md#the-acadusconf-files)) | You, the IDEs | Yes |
| `rules.json` | `acadus-rules/1`: the text rules a person accepted, each with a hash of its sentence ([Text rules](../manuscript/text-rules.md#accepting-a-rule)) | The IDEs, the CLI | Yes |
| `comments/<thread id>/<event id>.json` | `acadus-comment/1`: one file for each comment, reply, edit, delete, resolve and reopen, never changed afterwards ([Comments](../manuscript/comments.md)) | The IDEs, the CLI, agents through them | Yes |
| `slide-templates/<id>/` | A slide template: `main.tex`, `template.json`, `preview.png` and the files the theme needs ([Slide editor](../slides/overview.md#templates)) | The IDEs, the CLI, you | Yes |
| `settings.json` | Flat JSON of full setting keys, read by the headless CLI only ([Headless CLI](../integrations/headless-cli.md#settings)) | You | Yes |
| `graph.json` | JSON, camelCase: `producers`, `bindings`, `fingerprints`. Only fingerprints are read back. An unreadable file is copied to `graph.json.corrupt` and rebuilt. Written through `graph.json.tmp` | IDEs, CLI | No |
| `text-check.json` | JSON, `acadus-text-check/1`: which paragraphs **Check Text** has read, what it found, and what you turned down ([Text rules](../manuscript/text-rules.md#check-text)). Safe to delete | IDEs, CLI | No |
| `latex-state.json` | JSON, snake_case: `compile_inputs_hash`, `compiled_at_iso`, `pdf_path`. Decides whether the PDF is out of date | IDEs, CLI | No |
| `runs/<run id>.json` | Run record, version 2 ([Run format](../exp/run-format.md)). The run id is `<producer id>-<UTC yyyy-MM-ddTHH-mm-ss-SSS>`, with `-2`, `-3` on collision | acadus-exp, the built-in runner | Usually not |
| `runs/<run id>.out`, `.err` | Raw logs | The runner | No |
| `jobs/<run id>.json` | Handle of a detached run | acadus-exp | No |
| `exports/<run id>.json`, `exports/<experiment id>/` | `acadus-run/2` export, experiment bundle | `acadus-exp export`, the IDEs | As needed |
| `experiments/<id>.yaml` | An experiment ([Experiments](../exp/experiments.md)) | You, acadus-exp, the IDEs | Yes |
| `experiments/<id>.state.json` | Driver state | acadus-exp | No |
| `experiments/<id>/aggregate.json` | The aggregate | acadus-exp | As needed |
| `experiments/<id>/runs/<run id>.json` | A run pinned to the experiment | IDEs | As needed |
| `plans/<plan id>.md` | Plan, Markdown with YAML ([Implementation plans](../ide/implementation-plans.md)) | The IDEs, you | Yes |
| `implementations/<id>.json` | Implementation record ([Implementation records](../exp/implementations.md)) | The IDEs | Yes |
| `agent-jobs/<job id>.json`, `<job id>.summary.json` | Agent job record, `acadus-agent-job/1`, and its summary ([Agents](../ide/agents.md)) | The IDEs | No |
| `compute.yaml`, `compute.local.yaml` | acadus-exp compute configuration, project layer and personal layer ([Configuration](../exp/configuration.md#layers)) | You | `compute.yaml` yes, `compute.local.yaml` no |
| `zotero-references.json` | The Zotero items the project tracks ([References and Zotero](../manuscript/references-and-zotero.md)) | The IDEs | Yes |
| `overleaf-shadow/` | A git clone used as the base of the Overleaf sync ([Overleaf git sync](../manuscript/overleaf-git-sync.md)) | The IDEs | No |
| `migration-shadow/manuscript/` | Transient copy during a template migration | The IDEs | No |

The `.gitignore` entries that Initialize adds are `.acadus/runs/`, `.acadus/exports/`, `.acadus/agent-jobs/`, `.acadus/graph.json`, `.acadus/latex-state.json`, `.acadus/text-check.json` and `.acadus/migration-shadow/` ([Getting started](../ide/getting-started.md)). `.acadus/compute.local.yaml` is meant to be git-ignored; add it yourself.

## Next to .acadus

| Path | What it is |
|---|---|
| `<manuscript root>/` | The LaTeX manuscript, `paper/` by default (`acadus.manuscript.root`). |
| `<manuscript root>/acadus.sty`, `acadus-values.sty` | The companion LaTeX packages. Copied unchanged from the plugin ([LaTeX and templates](../manuscript/latex-and-templates.md)). |
| `<manuscript root>/references.bib` | The bibliography. |
| `acadus-values.tex` | The generated values file, at `acadus.latex.generatedValuesPath`. Written by Acadus, committed, never edited by hand. |
| `scripts/`, `results/`, `figures/` | The scaffold's folders for producers and their outputs. |
| `CLAUDE.md` | Your file, with sections that the IDEs add for Acadus and for the knowledge base. |
| `.claude/skills/acadus/SKILL.md`, `.claude/skills/style-<template>/SKILL.md`, `.claude/skills/<id>/` for each skill added from the Skill Registry, `.claude/skills/acadus-kb/SKILL.md` | Agent skills the IDEs write ([Agents](../ide/agents.md)). |
| `requirements.txt` | Receives an `acadus-exp` line when the project is initialized (unless disabled). |
| `.acadus-worktrees/<project>/<plan id>/` (in the parent of the project) | The git worktree of an implementation, on branch `acadus/<plan id>`. |
| The knowledge base folder, `literature/` by default | `acadus-kb.toml`, `papers/`, `ideas/`, `results/`, `sessions/`, `proposals/`, `.acadus-kb/` ([acadus-kb architecture](../kb/architecture.md)). |

## In the user's home

| Path | What it is |
|---|---|
| `~/.acadus/acadus.conf` | The user layer of `acadus.conf`. The only file that may hold `acadus.ai.http.api-key`. |
| `~/.acadus/settings.json` | The user layer of the CLI settings. |
| `~/.acadus/cli-state.json`, `~/.acadus/secrets.json` | CLI state and secrets (mode 0600). |
| `~/.acadus/slide-templates/` | Your own slide templates, for every project ([Slide editor](../slides/overview.md#templates)). |
| `~/.acadus/icons/` | The choice to search icons online and the downloaded icon packs ([Diagram editor](../diagrams/overview.md#icons)). |
| `~/.config/acadus/compute.yaml` (`$XDG_CONFIG_HOME/acadus/compute.yaml` when set to an absolute path) | The user layer of the acadus-exp compute configuration ([Configuration](../exp/configuration.md)). |
| `~/.cache/acadus-kb/` | acadus-kb caches, including the citation check ([Citation check](../kb/citation-check.md)). |

## Not shared

`.idea/acadus.xml`, `.idea/acadus-runner.xml`, `.idea/workspace.xml` and the IDE's `options/acadus*.xml` belong to PyCharm. `.vscode/settings.json` and VS Code workspace state belong to VS Code. Neither IDE reads the other's files. Secrets live in the IDE's credential store. See [PyCharm and VS Code](../ide/pycharm-and-vscode.md).
