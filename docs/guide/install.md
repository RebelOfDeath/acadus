---
title: Install
order: 2
description: How to install Acadus in Claude Code, VS Code or a JetBrains IDE, plus the Python tools.
section: Start
---

# Install

Pick the editor you use. You can install more than one. They read the same project files.

> **Before the first release.** Nothing is published yet, so the commands below that name a store or a package registry do not work today. Install from a clone of the repository instead:
>
> - Python tools: `uv tool install ./kb` and `uv tool install ./exp`
> - Command line: in `vscode/`, run `npm ci`, `npm run build -w packages/cli` and `npm link -w packages/cli`
> - VS Code: in `vscode/`, run `npm run package`, then install `vscode/artifacts/acadus-<version>.vsix`
> - JetBrains IDEs: in `jetbrains/`, run `./gradlew buildPlugin`, then install the ZIP from `build/distributions/`
> - Claude Code: `/plugin marketplace add ./` from the clone. The `acadus` plugin also needs the command line from the step above, because its server comes from npm after the first release
>
> The [agent docs](../agents/project/build-from-source.md) have the details and the limits.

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
| `acadus` | Provenance tools, and the commands `/acadus:init`, `/acadus:status` and `/acadus:regenerate` |
| `acadus-kb` | Questions about your papers. Needs `acadus-kb` installed (see below) |
| `acadus-exp` | Experiment tools. Needs `acadus-exp` installed |
| `overleaf` | Overleaf's own MCP server, see [Overleaf](overleaf.md) |

Install the others the same way, for example `/plugin install acadus-kb@acadus`.

## VS Code

You need VS Code 1.101 or later.

1. Download `acadus-<version>.vsix` from the [releases page](https://github.com/RebelOfDeath/acadus/releases).
2. Run `code --install-extension acadus-<version>.vsix`, or choose **Install from VSIX** in the Extensions view.

An Acadus icon appears in the Activity Bar. Run **Acadus: Get Started** to open the walkthrough.

## JetBrains IDEs

The plugin installs in IntelliJ-based IDEs from 2025.3 to 2026.3. It is checked against IntelliJ IDEA, PyCharm, CLion and RustRover, and it does not need the Python plugin. Python scripts get extra support when that plugin is present, as in PyCharm.

1. Download `Acadus-<version>.zip` from the [releases page](https://github.com/RebelOfDeath/acadus/releases).
2. Open **Settings > Plugins**, click the gear icon and choose **Install Plugin from Disk**. Pick the ZIP and restart.

The first time you open a project that uses Acadus, a **Welcome to Acadus** wizard sets up the AI backend and the LaTeX engine.

## Command line

```
npm install -g @acadus-io/cli
acadus init
```

`acadus status` lists stale results, `acadus regenerate` reruns them, and `acadus mcp` starts a server that AI agents can use.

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
