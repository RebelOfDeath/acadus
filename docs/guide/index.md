---
title: What Acadus is
order: 1
description: A short introduction to Acadus and the research problem it solves.
section: Start
---

# What Acadus is

Acadus keeps the numbers and figures in your paper tied to the code that produces them.

Here is a common case. Your training script prints an accuracy of 92%, and you type "92%" into your paper. A week later you change the learning rate. The script now gives 94%, but the paper still says 92%. Nothing warns you.

With Acadus, the number in the paper is a link to the script that made it. When the script or its data changes, Acadus marks the number as stale. You rerun the script with one click, the paper gets the new number, and Acadus can propose a reworded sentence around it for you to approve.

## What you get

- **Fresh results.** Every value and figure in a LaTeX paper knows which script produced it.
- **A record of every run.** Acadus stores the git commit, the inputs and the outputs of each run, so you can say where a number came from.
- **Optional extras.** A knowledge base of the papers you read, an experiment runner for sweeps and clusters, and AI agents that can do all of the above for you.

Each extra is optional. You can start with the first two and add the rest later.

## The pieces

| Piece | What it is |
|---|---|
| Acadus for VS Code and JetBrains IDEs | The editor plugins. They show what is stale, update the paper, [draw TikZ figures](diagrams.md) on a canvas and [edit Beamer slides](slides.md) like in PowerPoint. The JetBrains plugin installs in PyCharm, IntelliJ IDEA, CLion, RustRover and other IntelliJ-based IDEs. |
| `acadus` command line | The same checks from a terminal or a script. |
| Claude Code plugins | Let Claude Code check, regenerate and explain results. |
| `acadus-kb` | A searchable knowledge base built from your papers. |
| `acadus-exp` | Runs scripts and parameter sweeps on your laptop or a cluster. Scripts can be Python, R, Julia, MATLAB, Octave or Stata, and compiled programs work through a build step. |

Everything is stored as plain files in your project and in git. You can read, edit and review all of it.

## You stay in charge

Acadus and its agents prepare the work, and you approve it. Rewritten sentences, plans and status changes wait for your decision. Agents never push or merge your code.

## Next

- [Install Acadus](install.md)
- [Try the ten minute quickstart](quickstart.md)
- [See which languages run](languages.md)

Full reference: [agent docs](../agents/index.md)
