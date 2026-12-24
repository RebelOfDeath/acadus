---
title: Vision and scope
order: 610
description: What Acadus is for, the research loop it covers from idea to checked manuscript, its design principles, and what it does not try to do.
section: Project
---

Acadus helps a researcher get from a thought to a published result with every step traceable. A number in a paper points to the run that produced it, the code and commit of that run, the experiment and idea behind the code, and the literature the idea was grounded in. The pieces are separate programs that work alone and fit together through plain files.

This page describes the purpose and the shape of the project. The pages that follow its links describe each piece in detail. [Overview](../overview.md) is the entry point for those.

## The loop

Acadus is organized around a loop that a research project goes through many times.

```
idea ─▶ plan ─▶ implement ─▶ run ─▶ bind ─▶ write ─▶ check
  ▲                            │                        │
  └──────── what the work and the results taught ◀──────┘
```

| Step | What happens | Where it lives |
|---|---|---|
| **Idea** | A question or hypothesis, grounded in papers, with versions and a status that a person decides | acadus-kb ideation ([Ideation](../kb/ideation.md)) |
| **Plan** | An agent drafts a plan for an idea version, and a person edits and approves it | The IDE plugins ([Implementation plans](../ide/implementation-plans.md)) |
| **Implement** | An agent builds the plan on its own git branch in its own worktree and meets a definition of done. Nothing is merged for you | The IDE plugins |
| **Run** | A producer runs on this machine, over SSH or on Slurm. Experiments sweep over parameters and seeds. Each run records a fingerprint of its inputs, outputs, code and commit | acadus-exp ([Experiments](../exp/experiments.md), [Running](../exp/running.md)) |
| **Bind** | Values and figures that a run produced are declared as artifacts in `.acadus/manifest.yaml` and bound into the LaTeX source | Manuscript tooling ([Artifacts and bindings](../manuscript/artifacts-and-bindings.md)) |
| **Write** | The manuscript takes the numbers and figures from the artifacts. When a value changes, rules in the text show which sentences became false, an agent can propose new wording, and a person approves it | Manuscript tooling ([Rewrites](../manuscript/rewrites.md)) |
| **Check** | Acadus reports which results are stale, which bound values no longer match their source, and which values come from a superseded experiment. acadus-kb has a citation check: `acadus-kb cite-check <file.bib>` (see [Citation check](../kb/citation-check.md)) | Manuscript tooling ([Regeneration and propagation](../manuscript/regeneration-and-propagation.md)) |

The loop closes in two places. Implementation and experiments teach something about the idea: what was hard to build, which assumption failed, what the numbers showed. That goes back to the knowledge base as proposals for a person to accept. Writing and checking raise new questions that become new ideas.

## The pieces

| Piece | Purpose | Documentation |
|---|---|---|
| Manuscript tooling | Provenance from code to paper: artifacts, bindings, staleness, regeneration, venue templates, Overleaf sync, references from Zotero | [Concepts](../manuscript/concepts.md) |
| acadus-kb | A knowledge graph of the papers you read: concepts, claims, open challenges and typed links, each backed by a verified quote. It has a command line, a web UI, an MCP server and a server for shared knowledge bases. Its ideation extension holds ideas, sessions, results and trajectories | [Getting started](../kb/getting-started.md) |
| acadus-exp | Runs and experiments: sweeps over parameters and seeds, targets on this machine, over SSH and on Slurm, environments, the run format, and exports for acadus-kb | [Getting started](../exp/getting-started.md) |
| IDE plugins | PyCharm and VS Code. They show provenance, host the knowledge base and experiment views, run agent jobs and expose the MCP tools | [Getting started](../ide/getting-started.md) |
| Claude Code plugin and headless CLI | Use Acadus from Claude Code or a terminal without an IDE | [Claude Code plugin](../integrations/claude-code-plugin.md), [Headless CLI](../integrations/headless-cli.md) |

Each piece is optional. A project that never starts a knowledge base runs no acadus-kb code. A project that uses the built-in runner does not need acadus-exp.

## How the pieces connect

The pieces share ids and files, not code. Each side holds the other's id and neither reads the other's storage.

| Link | Held by the project | Held by the other piece |
|---|---|---|
| A producer tests an idea version | `tests: [{idea, version, kb}]` in `.acadus/manifest.yaml` | The idea, its versions and its status in acadus-kb |
| A run backs a result | The run record and its export in `.acadus/runs/` and `.acadus/exports/` | A result in acadus-kb that cites `acadus:<project>/<producer id>/<run id>` |
| A plan implements an idea | `.acadus/plans/<id>.md` with `idea: <idea id>@<version>` | The idea, and the proposals filed from the implementation summary |
| An implementation ran on a branch | `.acadus/implementations/<id>.json` and the branch `acadus/<plan id>` | The trajectory of the idea, which joins both sides |
| A value comes from an experiment | A value artifact whose selector reads the experiment's aggregate | acadus-exp's experiment file and run records |

The details of each link are in [Ideas and results](../ide/ideation.md), [Implementation plans](../ide/implementation-plans.md) and [Experiments in the IDE](../ide/experiments.md).

## Design principles

- **Optional pieces.** Each piece is useful alone, and a project pays nothing for a piece it does not use.
- **Files and git as the source of truth.** Every piece stores plain, reviewable files in the project, so a person can read, edit and commit them. The manifest, plans, implementation records, run records and experiment files are all text. See [The .acadus folder](acadus-folder.md).
- **Humans decide the judgment calls.** Machines propose. The researcher approves merges, status changes, rewrites and conflict resolutions. Acadus never changes an idea's status, never merges a branch and never pushes.
- **Agents are first-class users.** Everything a person can do in the IDE, an agent connected to it can do through MCP tools, with the same confirmations ([MCP tools](../ide/mcp-tools.md)). Tools that spend money or run project code ask the user first.
- **Grounded, never invented.** Literature claims carry quotes. Results carry provenance. A value in the paper is computed from an artifact and not typed by hand. Anything without a source says so.
- **Reproducibility is recorded, not assumed.** A run keeps the hash of its inputs, the hash of its outputs, the commit and whether the tree was dirty, so a later check can say whether a result still stands.
- **No lock-in.** Formats are documented and versioned (`acadus-run/2`, `acadus-implementation/1`, `acadus-agent-job/1`).

## What done looks like

A researcher talks through an idea, sees it set against what their papers say, agrees on a plan, has an agent build it, runs the experiments on whatever compute they have, and watches the results land in a paper whose every number and every cited claim can be traced back to its origin.

## What Acadus does not try to do

- It is not an autonomous researcher. Agents build, run and draft inside limits, and a person decides what counts as a finding.
- It does not write the paper. It keeps the numbers, figures and the prose that depends on them consistent with their sources, and proposes edits for review.
- It does not replace a reference manager or a paper reader. It reads from Zotero and keeps a graph of papers you add.
- It does not replace a workflow engine or an experiment tracker. It records runs and sweeps.
- It does not publish, push or merge for you.
- It does not judge whether a result is true. It tells you whether a result is current, reproducible from what is recorded, and grounded in what it cites.

## Compatibility and known limits

[Compatibility](compatibility.md) lists the supported IDE versions, Python and acadus-kb versions, and platforms. [Known issues](known-issues.md) lists limits and open problems.
