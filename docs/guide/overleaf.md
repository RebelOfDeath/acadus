---
title: Overleaf
order: 10
description: Keep a paper in Overleaf, with git sync in both editors and Overleaf's MCP server in Claude Code.
section: Connect
---

# Overleaf

If your paper lives in Overleaf, Acadus has two ways to work with it.

## Git sync in VS Code and PyCharm

Every Overleaf project has a git address. Acadus uses it to pull and push your paper.

1. In Overleaf, open the project menu and copy the **Git** address. Create a git token in your Overleaf account settings.
2. Run **Connect to Overleaf** (the Command Palette in VS Code, **Tools > Acadus** in PyCharm). Paste the address and the token. The token goes into your system keychain, never into a project file.
3. Use **Pull from Overleaf** and **Push to Overleaf**.

If you and a co-author both changed a file, Acadus stops and shows a review. You accept or reject each change. Nothing is pushed until the conflicts are settled.

A figure or other binary file cannot be merged line by line. If one changed on both sides, Acadus keeps your file, saves the Overleaf one next to it as `<name>.overleaf.<ext>`, and asks which to keep. Nothing is lost whichever you pick, and nothing is pushed until you decide.

Sync sends figures along with the text, so it is the way to move regenerated figures.

## Overleaf's MCP server in Claude Code

Overleaf publishes its own MCP server, and the `overleaf` plugin in the Acadus marketplace connects Claude Code to it:

```
/plugin install overleaf@acadus
```

The first use opens an Overleaf sign-in in your browser. There are no API keys.

With it, Claude can list your projects, read and edit files, and compile on Overleaf. Edits made in Reviewing mode show up as tracked changes, so your co-authors can approve them.

Limits to know about:

- It needs an individual Overleaf premium plan. Group plans and Overleaf Commons are not supported, and the rollout is gradual.
- Only certain clients are allowed. Claude Code and Codex work, but the VS Code and JetBrains plugins cannot call it directly.
- It reaches only projects you own, and lists at most ten.
- It cannot upload figures or other binary files. Use git sync for those.

## Which one should I use?

Use git sync if your plan does not include the MCP server, or if figures change. Use the MCP server if you work with Claude Code and want edits to arrive as tracked changes. You can use both.

## Next

- [Manuscript](manuscript.md)
- [AI agents](ai-agents.md)

Full reference: [agent docs](../agents/index.md)
