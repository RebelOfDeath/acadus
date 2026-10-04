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
| **Acadus** (the plugin) | Provenance from code to paper: values and figures bound into LaTeX, staleness, propagation, citations, Overleaf, venue templates, MCP tools for agents | Shipped (0.1.0) |
| **acadus-kb** | A knowledge graph of the papers you read: concepts, claims, open challenges, typed links, each backed by a verified quote. CLI, web UI, MCP server | Shipped standalone (1.0.0); integration planned |
| **acadus-ideation** | A conversation partner (chat and voice) that draws concepts, ideas, and their connections out of your thoughts, links them to your experiments and infrastructure, and uses the knowledge base to support, contest, or extend your line of thinking with literature | Idea |
| **Implementation** | When ideation settles, Claude Code or other agents implement the plan in the project, with Acadus context (the KB, the manifest, the manuscript) available through MCP | Partly there: agents already reach Acadus through MCP |
| **acadus-experimentation** | Ease-of-life for running experiments: remote servers, Docker, managed GPU platforms (for example Nebius), with runs tracked as provenance | Idea |
| **Analysis and writing** | Results flow into the manuscript with provenance, claims are checked against both the literature and the computations, and the paper stays in sync | Largely shipped; grows with the stages above |

## Principles

- **Optional pieces.** Each piece is useful alone. A project that never starts a knowledge base pays nothing for it.
- **Files and git as the source of truth.** Every piece stores plain, reviewable files in the project, so a human can read, edit, and commit them.
- **Humans decide the judgment calls.** Machines propose; the researcher approves merges, status changes, rewrites, and conflict resolutions.
- **Agents are first-class users.** Everything a person can do in Acadus, an agent connected to the IDE can do too, scoped to the right project.
- **Grounded, never invented.** Literature claims carry quotes, results carry provenance, and anything without a source says so.

## What "done" looks like

A researcher talks through an idea, sees it set against what their papers say, agrees on a plan, has an agent build it, runs the experiments on whatever compute they have, and watches the results land in a paper whose every number and every cited claim can be traced back to its origin.
