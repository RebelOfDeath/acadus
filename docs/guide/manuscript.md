---
title: Manuscript
order: 5
description: Bind numbers and figures in LaTeX, regenerate them and approve rewrites.
section: Use
---

# Manuscript

Acadus works with LaTeX papers. New numbers go into a separate file, `acadus-values.tex`, and new figures replace the old figure files on disk. Your own `.tex` text changes only when you approve a rewrite.

## Start a project

Run **Initialize Research Project** (the Command Palette in VS Code, **Tools > Acadus** in PyCharm), or `acadus init` in a terminal. It creates the `.acadus/` folder, `data/`, `scripts/`, `results/` and `figures/` folders, and a `paper/` folder with a starter `main.tex`. Running it again overwrites nothing.

## Numbers

Load the helper package once, in the preamble:

```latex
\usepackage{acadus}
```

Then replace a typed number with a reference to the result:

```latex
The model reaches an accuracy of \acadusvalue{acc}.
```

Before the first run, the paper prints `[acadus:acc]`, so it still compiles.

## Figures

Put a comment on the line before the figure:

```latex
% acadus:figure id=fig_loss
\includegraphics{figures/loss.pdf}
```

You can also use the editor action **Bind as Figure** on an `\includegraphics` line.

## See what is stale

![A stale value in the VS Code editor](../images/vscode/editor/hover-stale-light.png)

- **In VS Code,** stale bindings get a warning underline. Hover over one for the cause, a **Regenerate and Propagate** link and **Explain Freshness**. The status bar shows how many results are stale.
- **In PyCharm,** open the Acadus tool window. The **Issues** tab lists every stale result and why. With the TeXiFy plugin you also get markers and hover text in `.tex` files.

## Regenerate

- Everything stale: **Regenerate All Stale Artifacts**, or `acadus regenerate --all-stale` in a terminal.
- One result: put the cursor on the binding and choose **Regenerate and Propagate**.

## Approve rewrites

When a number changes, a sentence can become false. Acadus finds those sentences with the rules of the next section, without a model. Click **Suggest Wording** on one, and a model proposes a new sentence. Acadus shows the old and the new sentence as a diff, and you approve or reject it. Citations and references stay as they are. The default model is the Claude Code CLI with your own login.

Two settings make this automatic: one suggests wording as soon as a run breaks a claim, the other has a model reread every paragraph with a changed number.

## Keep claims true

A sentence can claim more than a number, for example that one model beats another. State the claim in a comment above the sentence:

```latex
% acadus:holds acc_ours > acc_base
Our model beats the baseline.
```

Acadus tests these rules after every run, without a model. When new results break one, the editor marks it and `acadus status` lists it. A new rule, or one whose sentence you changed, asks for your review: use the quick fix **Accept Rule**, or **Review Text Rules** for all of them. Your agent adds rules when it writes a sentence that compares values, if you use the Acadus skill for Claude Code or Codex.

For text that has no rules yet, click **Check Text** above the editor. A model reads the paragraphs that use your numbers and proposes rules, with the claims that are already false first. Tick the ones that say what their sentences claim, and Acadus writes them above the sentences. A second check reads only what changed.

The [text rules reference](../agents/manuscript/text-rules.md) has the whole language.

## Plainer writing

The `acadus` plugin for Claude Code and Codex has two skills for prose. Ask "read the introduction for generic writing" and `plain-writing` marks inflated or empty sentences and proposes others. Ask "count the style features of my draft" and `style-counts` counts grammar and word choices that studies found more often in model text, with line numbers.

Both only propose edits, and leave your numbers, citations and claims as they are. They do not tell who wrote a text and are no way to get past an AI detector. Your venue's rules on disclosing AI use still apply.

## Comment on the text

Select a passage in a `.tex` file and use **Comment on Selection**. Co-authors reply at the same place, and you resolve the thread when it is settled. A comment can point to a run (`@run:`), a tracked value or figure (`@value:`, `@figure:`), a paper (`@paper:`), a commit (`@commit:`), a file (`@file:`) or a web page. Your agent can read the threads and answer them.

A comment stays with its sentence when you edit it, and is marked **text changed** with the old words in the thread.

The comments are small files under `.acadus/comments/`. Commit them with your project, and Git merges the replies of different branches. Names and deleted comments remain in the Git history. Co-authors who only use Overleaf do not see the comments.

The [comments reference](../agents/manuscript/comments.md) has the details.

## Compile

After new numbers arrive, Acadus can compile the PDF for you. The **PDF sync** setting picks the behavior: ask, always compile, or never. Both editors show the PDF next to the source. Moving the cursor scrolls the PDF to the matching place, and you can jump from the PDF back to the source.

## Check before submitting

**Check Before Submission** checks the paper against the rules of NeurIPS, ICML, ICLR or ACL. Pick the venue, and Acadus compiles the PDF if it is out of date. One report lists what it found: the page limit and margins, anonymity, required sections, references, leftover TODOs, values that differ from their results, and numbers you typed by hand. Each finding links to the line and to the venue's rule.

Read the labels. `wrong` was measured exactly, `looks wrong` needs your judgment, and `could not be verified` was not tested. A report without findings does not mean that the paper meets every rule. It needs a newer [acadus-kb](../agents/kb/getting-started.md) than 3.2.0.

## Next

- [Experiments](experiments.md)
- [Overleaf](overleaf.md)

Full reference: [agent docs](../agents/index.md)
