---
title: Troubleshooting
order: 12
description: Fixes for the problems people meet most often.
section: Help
---

# Troubleshooting

## Why is this result stale?

Right-click the result in the Acadus view and choose **Explain Freshness**. It names the cause and shows the file that changed. [Concepts](concepts.md) lists the causes.

## Where are the logs?

| What | Where |
|---|---|
| A script run | `.acadus/runs/`. The Runs view opens these files |
| Acadus itself | In VS Code, run **Acadus: Show Log**. In a JetBrains IDE, use **Help > Show Log** |
| LaTeX compile | `main.log` next to your root document |
| Knowledge base runs | `.acadus-kb/runs/` in the knowledge base folder |

## Common problems

**The stale status does not update.** Run **Reindex Provenance Graph** (the tool window's gear menu in a JetBrains IDE, the Command Palette in VS Code). It rebuilds the map from your files.

**The PDF is blank.** Compile first. Check that `latexmk` is installed. The **Validate** button next to the LaTeX engine setting tests it.

**SyncTeX does nothing.** Run `synctex help` in a terminal. If it prints nothing, install a full TeX distribution.

**Sentences are not reworded.** Acadus fell back to swapping the number. With the Claude Code backend, check that `claude` runs in a terminal and that you are logged in. With the HTTP backend, check the endpoint and the key. The notification names the reason.

**A program works in my terminal but Acadus cannot find it.** In VS Code, start the editor from a terminal with `code .`, or restart it after changing your shell profile. On a remote machine, install the program there.

**Acadus starts no programs in VS Code.** The workspace is not trusted. Run **Workspaces: Manage Workspace Trust**.

**`acadus-exp` is not found.** Install it with `uv tool install acadus-exp`. You can also switch the project to the built-in runner in the notification.

**An agent does not see the Acadus tools.** In VS Code, run **Acadus: Connect Agents** and restart the agent. In a JetBrains IDE, turn on the MCP Server plugin. In Claude Code, run `/mcp` to list connected servers.

**A long agent call times out.** Regenerating and compiling can take minutes. Raise the client's tool timeout. Claude Code reads `MCP_TOOL_TIMEOUT` in milliseconds.

**I deleted `.acadus/graph.json`.** Acadus rebuilds it. Every result shows as never produced until you regenerate.

## Questions

**Do I need an API key?** No. The default rewrite backend uses your Claude Code login, and without any backend Acadus swaps the number.

**Can I use a local model?** Yes. Use the HTTP backend with a local endpoint such as Ollama, and any non-empty key.

**Can I use only one editor?** Yes. Both editors, the command line and the Python tools read the same project files.

## Next

- [Settings](settings.md)
- [Install](install.md)

Full reference: [agent docs](../agents/index.md)
