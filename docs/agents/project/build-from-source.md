---
title: Install from source
order: 650
description: How to install every part of Acadus from a clone of the repository before the first release, with the exact commands, the output files and what does not work until the packages are published.
section: Project
---

Nothing is published yet. There is no listing on PyPI, npm, the VS Code Marketplace, Open VSX or the JetBrains Marketplace, and no GitHub release. The commands in the [install guide](https://acadus.io/docs/install.html) (`uv tool install acadus-kb`, `npm install -g @acadus/cli`, `code --install-extension acadus.acadus`) work after the first release. Until then every part installs from a clone. This page lists the commands, the files they produce and the limits.

```sh
git clone https://github.com/RebelOfDeath/acadus.git
cd acadus
```

Run every command from the clone's root unless the line says otherwise.

## Python tools

Needs [uv](https://docs.astral.sh/uv/) and Python 3.12 or later. Install each program as a uv tool from its folder:

```sh
uv tool install ./kb          # acadus-kb
uv tool install ./exp         # acadus-exp
uv tool install './exp[mcp]'  # acadus-exp with the MCP server, needed by the acadus-exp plugin
```

The programs land in uv's tool directory (`uv tool dir --bin`, usually `~/.local/bin`). Run `uv tool update-shell` if that folder is not on your `PATH`. The IDEs also look in `~/.local/bin`. Check with `acadus-kb --version` and `acadus-exp --version`. The citation check needs `acadus-kb` 2.1.0 or later, which is the version in `kb/`.

To change the location, set `UV_TOOL_DIR` and `UV_TOOL_BIN_DIR` before the command. To update after a `git pull`, run the same `uv tool install` again with `--force`. For development, `uv sync --all-packages --all-extras` creates one environment for both packages ([CONTRIBUTING.md](https://github.com/RebelOfDeath/acadus/blob/main/CONTRIBUTING.md)).

## The `acadus` command line

Needs Node 22 or later to build (the built program runs on Node 20).

```sh
cd vscode
npm ci
npm run build -w packages/cli       # writes packages/cli/dist/acadus.cjs
npm link -w packages/cli            # puts an `acadus` command on your PATH
acadus --version
```

Without the link, run `node vscode/packages/cli/dist/acadus.cjs <command>`. `npm link` writes into your global npm folder. Set `NPM_CONFIG_PREFIX` to a folder of your own to keep it out of the system. Details are in [Headless CLI](../integrations/headless-cli.md#build-from-source).

## VS Code extension

Needs Node 22 or later and VS Code 1.101 or later.

```sh
cd vscode
npm ci
npm run package                     # writes artifacts/acadus-<version>.vsix
code --install-extension artifacts/acadus-0.1.0.vsix
```

The file is `vscode/artifacts/acadus-<version>.vsix`, where the version is the one in `vscode/packages/extension/package.json`. Instead of the command, choose **Install from VSIX** in the Extensions view. For development, press F5 with `vscode/` open to start an Extension Development Host.

## PyCharm plugin

Needs JDK 21. A build needs about 3 GB of memory, so run one Gradle build at a time.

```sh
cd jetbrains
./gradlew buildPlugin               # writes build/distributions/Acadus-<version>.zip
```

The file is `jetbrains/build/distributions/Acadus-<version>.zip` (the name is the Gradle project name and the version in `jetbrains/gradle.properties`). In PyCharm Professional, open **Settings > Plugins**, click the gear icon, choose **Install Plugin from Disk** and pick the ZIP. `./gradlew runIde` starts a sandboxed PyCharm with the plugin instead.

## Claude Code plugins

Add the clone itself as the marketplace, from inside Claude Code:

```
/plugin marketplace add ./
/plugin install acadus-kb@acadus
/plugin install acadus-exp@acadus
```

`./` is the clone's root, the folder that holds `.claude-plugin/marketplace.json`. Use the absolute path of the clone when Claude Code runs in another folder. `acadus-kb` and `acadus-exp` start the programs installed above, so install those first.

The `acadus` plugin starts its server with `npx -y @acadus/cli mcp`, and that package is not on npm yet, so the server does not start from the marketplace entry. Its skills and commands load, but its tools are missing. Register the built command line yourself instead:

```sh
claude mcp add acadus -- node /path/to/acadus/vscode/packages/cli/dist/acadus.cjs mcp
```

With the `acadus` command linked as above, `claude mcp add acadus -- acadus mcp` works too. After the first npm release, install the `acadus` plugin and drop this manual entry, because the tools would otherwise appear twice ([Claude Code plugin](../integrations/claude-code-plugin.md)). The `overleaf` plugin needs no local build.

## What works from source

| Part | Works | Limits |
|---|---|---|
| acadus-kb, acadus-exp | Fully. | `pipx` and `pip install acadus-kb` do not work until PyPI has the package. |
| `acadus` command line | Fully. | `npx @acadus/cli` does not work until npm has the package. |
| VS Code extension | Fully. | No updates through the Marketplace. Build and install again. |
| PyCharm plugin | Fully. | No updates through the Marketplace. Build and install again. |
| Claude Code plugins | `acadus-kb`, `acadus-exp`, `overleaf`. | The `acadus` plugin server needs the manual `claude mcp add` above. |

Tests and the other build commands of each package are in [CONTRIBUTING.md](https://github.com/RebelOfDeath/acadus/blob/main/CONTRIBUTING.md).
