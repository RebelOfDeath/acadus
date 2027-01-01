---
title: Install
order: 2
description: How to install Acadus in Claude Code, VS Code or a JetBrains IDE, plus the Python tools.
section: Start
---

# Install

Pick the editor you use. You can install more than one. They read the same project files.

## What you need

- Python 3.12 or later, and git. Python 3.12 is for the Acadus tools. Your own scripts can use any language in [Languages](languages.md).
- A TeX distribution (TeX Live, MacTeX or MiKTeX) with `latexmk`, to compile the paper.
- The Claude Code CLI (`claude`), logged in, if you want reworded sentences. Without it, Acadus only swaps the number.

## Claude Code

In Claude Code, add the marketplace and install the plugin:

```
/plugin marketplace add RebelOfDeath/acadus
/plugin install acadus@acadus
```

The marketplace has four plugins:

| Plugin | What it adds |
|---|---|
| `acadus` | Provenance tools, and the commands `/acadus:setup`, `/acadus:init`, `/acadus:status` and `/acadus:regenerate` |
| `acadus-kb` | Questions about your papers. Needs `acadus-kb` installed (see below) |
| `acadus-exp` | Experiment tools. Needs `acadus-exp` installed |
| `overleaf` | Overleaf's own MCP server, see [Overleaf](overleaf.md) |

Install the others the same way, for example `/plugin install acadus-kb@acadus`.

## VS Code

You need VS Code 1.101 or later.

Search for **Acadus** in the Extensions view and click **Install**, or run:

```
code --install-extension acadus.acadus
```

In VSCodium, Cursor and other editors that use Open VSX, search the Extensions view for **Acadus** and install it from [Open VSX](https://open-vsx.org/extension/acadus/acadus).

An Acadus icon appears in the Activity Bar. Click it. The first view asks what you want to do.

## JetBrains IDEs

The plugin installs in IntelliJ-based IDEs from 2025.3 to 2026.3. It is checked against IntelliJ IDEA, PyCharm, CLion and RustRover, and it does not need the Python plugin. Python scripts get extra support when that plugin is present, as in PyCharm.

Open **Settings > Plugins > Marketplace**, search for **Acadus** and click **Install**, then restart the IDE. The listing is [Acadus on JetBrains Marketplace](https://plugins.jetbrains.com/plugin/37586-acadus).

A new version can appear on the Marketplace later than on the releases page. To install a specific version without the Marketplace, download `Acadus-<version>.zip` from the [releases page](https://github.com/RebelOfDeath/acadus/releases), open **Settings > Plugins**, click the gear icon, choose **Install Plugin from Disk** and pick the ZIP.

Open the **Acadus** tool window on the right. Its first tab asks what you want to do.

## Command line

```
npm install -g @acadus-io/cli
acadus init
```

`acadus status` lists stale results, `acadus regenerate --all-stale` reruns them, and `acadus mcp` starts a server that AI agents can use.

AI agents can also edit TikZ figures when the diagram engine is installed next to the CLI, with `npm install -g @acadus-io/cli @acadus-io/tikz`. The VS Code extension has it built in. The tools for [slides](slides.md) are part of the CLI and need TeX.

`acadus setup` lists what Acadus can do and what each part needs.

## Use one part or all of them

You do not need all of Acadus. The first screen has six jobs, and each one sets up only itself:

- Keep the numbers in my paper current
- Check my references
- Draw a figure
- Ask my papers
- Run experiments
- Sync with Overleaf

The list below them shows what else there is, and what each part still needs. In Claude Code, `/acadus:setup` asks the same question.

## The Python tools

The knowledge base and the experiment runner are Python programs:

```
uv tool install acadus-kb
uv tool install acadus-exp
```

Install only the ones you want. `pip install` works too.

## Next

- [Quickstart](quickstart.md)
- [Settings](settings.md)

Full reference: [agent docs](../agents/index.md)
