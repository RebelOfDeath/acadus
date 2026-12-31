---
title: Literature
order: 7
description: Build a searchable knowledge base from your papers with acadus-kb, and check your bibliography.
section: Use
---

# Literature

`acadus-kb` turns the papers you read into a knowledge base. For each paper it records the concepts, the claims and the open challenges. Every claim keeps a quote from the paper, and the quote is checked against the paper's text before it is stored. A claim without a real quote is rejected.

The knowledge base is a folder of Markdown files. You can read it, edit it, put it in git and open it in Obsidian.

![The Papers page of the acadus-kb web interface](../images/kb/papers.png)

## Set it up

```
uv tool install acadus-kb
acadus-kb init my-kb --name "My thesis"
cd my-kb
acadus-kb add 10.1145/3597503.3639226 2308.10620
acadus-kb sync --plan
acadus-kb sync
acadus-kb serve web --open
```

- `add` takes DOIs, arXiv ids, URLs, `.bib` files, or PDFs. You can also drop PDFs in the `inbox/` folder.
- `sync --plan` shows what will run and the estimated cost. Reading a paper uses an AI model, and a paper costs about 25 cents. `--budget-usd 5` stops spending at five dollars.
- `serve web` opens a local web page with search, open challenges, disagreements between papers and a list of what to read next. It also works on a phone, where you can add it to the home screen.

Models are called through the Claude Code CLI by default. Zotero libraries can feed the sync automatically.

## In your editor

- **In VS Code,** run **Acadus: Set Up Literature Knowledge Base**.
- **In PyCharm,** use **Tools > Acadus > Literature Knowledge Base**.

This works in any folder. You do not need to set up an Acadus project first. Both create a `literature/` folder in the project, open the knowledge base in an editor tab and connect your AI agents to it.

## Ask an agent

Run `acadus-kb agent install claude` in the folder, or install the `acadus-kb` Claude Code plugin (see [Install](install.md)). Then ask Claude what your papers say. Answers cite claims by id, so you can check them.

## Check your bibliography

```
acadus-kb cite-check paper/references.bib
```

Each entry is looked up in Crossref, OpenAlex and arXiv. Acadus reports entries it cannot find or whose details do not match. With a knowledge base, it also tells you whether the paper is in it. Agents can run the same check with the `cite_check` tool.

In VS Code and PyCharm, run **Check Citations** (the Command Palette in VS Code, **Tools > Acadus** in PyCharm). It checks the `.bib` file of your paper and lists the entries with problems. Choose one to jump to it in the file. It needs `acadus-kb` 3.0.0 or later (see [Install](install.md)).

## Next

- [Ideas](ideas.md)
- [AI agents](ai-agents.md)

Full reference: [agent docs](../agents/index.md)
