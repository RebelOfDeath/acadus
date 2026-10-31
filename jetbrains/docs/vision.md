---
title: Acadus Vision
---

# Acadus Vision

**Written:** 2026-10-04. A reference note for the long-term direction, kept short on purpose.

Acadus helps an academic get from a thought to a published result faster, inside one IDE, with every step traceable. Today it covers the end of that loop (results to paper). The vision is to cover the whole loop.

## The research loop

```
literature ─▶ ideation ─▶ implementation ─▶ experimentation ─▶ analysis ─▶ writing
    ▲          ▲ ▲ ▲            │                  │              │           │
    │          │ │ └────────────┘                  │              │           │
    │          │ └─────────────────────────────────┘              │           │
    │          └──────────────────────────────────────────────────┘           │
    └──────────────────────────── new questions ◀─────────────────────────────┘
```

Each stage hands the next one structured, linked material. Implementation, experimentation, and analysis also feed back into ideation: what turned out to be hard to build, what the experiments showed, and what the analysis revealed all reshape the idea before the next round. A paper's claim can point back to the experiment that produced it, the code that ran it, the idea that motivated it, and the literature that idea was grounded in.

## The pieces

| Piece | What it does | Status |
|---|---|---|
| **Acadus** (the plugin) | Provenance from code to paper: values and figures bound into LaTeX, staleness, propagation, citations, Overleaf, venue templates, MCP tools for agents. Also the IDE side of the stages below: the agent job layer, plans and implementations, the Experiments tab, and the idea trajectory | Shipped (0.2.0, 2026-10-31), including the implementation, experiment, and trajectory features |
| **acadus-kb** | A knowledge graph of the papers you read: concepts, claims, open challenges, typed links, each backed by a verified quote. CLI, web UI, MCP server, and an org server for shared knowledge bases | Shipped (2.1.0, 2026-10-31); integrated in the plugin: local folder, command, and server connections, subscriptions, editor tab, `acadus_kb_*` agent tools. Its MCP server has a read-only mode, which the implementing agent uses. Manuscript bridges (`\cite` hover, not-in-KB inspection) not built yet |
| **acadus-ideation** | The `ideation` extension of acadus-kb: ideas with versions and statuses, grounding in the literature, sessions with a conversation partner, results that cite runs, the trajectory of an idea, proposals that a person accepts | Shipped in acadus-kb. The plugin reads ideas, files suggestions and edits, records results, shows the trajectory, and starts sessions. Voice is not built |
| **Implementation** | A plan from an idea, drafted by an agent and approved by a person, then built by an agent on its own branch in its own worktree, checked against a definition of done, and recorded in `.acadus/implementations/` | Built in the plugin, with Claude Code, Codex CLI, and an OpenAI-compatible engine for plans. Never pushes or merges. Container sandboxing and the `acadus-agent` engine are not built |
| **acadus-experimentation** (acadus-exp) | A separate repository, `JetBrains-Research/acadus-exp`: runs, experiments (sweeps over parameters and seeds), targets on this machine, over SSH, and on Slurm, environments, the run format, exports for acadus-kb | Released as v0.1.0 and v0.2.0; the plugin uses it as its default runner. A Weights & Biases tracker, verification on a multi-node cluster, and more schedulers are not built |
| **Analysis and writing** | Results flow into the manuscript with provenance, an experiment's aggregate is promoted into a value, a value from a superseded result is flagged, and the paper stays in sync | Shipped for numbers and figures. Claims checked against both the literature and the computations is not built |

## Principles

- **Optional pieces.** Each piece is useful alone. A project that never starts a knowledge base pays nothing for it.
- **Files and git as the source of truth.** Every piece stores plain, reviewable files in the project, so a human can read, edit, and commit them.
- **Humans decide the judgment calls.** Machines propose; the researcher approves merges, status changes, rewrites, and conflict resolutions.
- **Agents are first-class users.** Everything a person can do in Acadus, an agent connected to the IDE can do too, scoped to the right project.
- **Grounded, never invented.** Literature claims carry quotes, results carry provenance, and anything without a source says so.

## Decisions

Decided 2026-10-18: ideation came before experimentation. An experiment exists to test a hypothesis, so idea records had to exist before runs could link to them, and acadus-kb already had most of the machinery ideation needed: model providers, the tool-calling harness, MCP, Markdown records with an index, proposals, and the org server with groups and roles. Ideation was built on acadus-kb as an optional extension, so a knowledge base that never enables it carries none of it, and its design (`acadus-kb/design/ideation.md`) took three problems in order:

1. **Extensions.** How acadus-kb hosts optional modules that add record types, pipeline stages, tools, web views, and server routes.
2. **Multi-tenancy.** Shared ownership of ideas within a group, ideas that come out of a meeting (an ingested transcript, with attribution), and ideation sessions that several people share and iterate on.
3. **Idea provenance.** Each idea's trajectory, kept traceable: the literature and conversation behind it, its versions, the code and runs that tested it, what the results showed, and what it turned into next. The plugin's artifact and run provenance links into this model, and neither side owns the other.

The plugin consumes ideation the way it consumes the knowledge base: through the CLI, an editor tab, and agent tools. Implementation and experimentation followed, as planned in `implementation-experimentation-plan.md`.

## What "done" looks like

A researcher talks through an idea, sees it set against what their papers say, agrees on a plan, has an agent build it, runs the experiments on whatever compute they have, and watches the results land in a paper whose every number and every cited claim can be traced back to its origin.

## Next

- Use the loop on real projects and let what breaks decide the order of the rest.
- The `acadus-agent` engine (our own tool loop with swappable models) and container sandboxing for agent jobs.
- A tracker for runs (Weights & Biases), verification of Slurm job arrays on a multi-node cluster, and more schedulers.
- Claims in the manuscript checked against the literature and the computations at once, from the trajectory.
