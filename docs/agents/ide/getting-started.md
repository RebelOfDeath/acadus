---
title: Getting started with the IDE plugins
order: 210
description: Requirements, installation, project initialization, the first regeneration and compile, onboarding and the Acadus views in PyCharm and VS Code.
section: IDE plugins
---

Acadus ships as a plugin for JetBrains IDEs (Kotlin, IntelliJ Platform) and as a VS Code extension (TypeScript). This reference calls the plugin "PyCharm" where the page compares the two IDEs, but it installs in any IntelliJ-based IDE. Both read and write the same project files, so a project can be opened in either IDE. This page takes a project from installation to a regenerated value and a compiled PDF. Where the two IDEs differ, the page names both. The differences in general are collected in [PyCharm and VS Code](pycharm-and-vscode.md).

## Requirements

| Need | PyCharm | VS Code | Used for |
|---|---|---|---|
| IDE | An IntelliJ-based IDE, 2025.3 to 2026.3 (builds 253 to 263.*): IntelliJ IDEA, PyCharm, CLion, RustRover, GoLand, WebStorm, DataSpell, RubyMine or PhpStorm. The plugin is checked against IntelliJ IDEA, PyCharm, CLion and RustRover | VS Code 1.101 or later, with a folder on disk (local, or remote over SSH, WSL or a container) | Everything |
| Python interpreter | The Python project interpreter of the IDE (with the Python plugin), else `.venv` or `venv` in the project, else `python3` or `python` on `PATH` | The Python extension's (`ms-python.python`) selection for the folder, else `.venv` or `venv` in the project. The extension is optional | Running producers |
| Git | Required (the plugin depends on the bundled Git plugin) | Required | The commit recorded for each result, Overleaf sync |
| TeX distribution | TeX Live 2022 or later, MacTeX or MiKTeX, with `latexmk` and `synctex` | Same | Compiling, PDF preview, SyncTeX |
| Claude Code CLI (`claude`), logged in | Optional | Optional | Prose rewrites, template migration (the `claude-cli` agent engine) |
| TeXiFy IDEA | Optional. Adds gutter markers, hover values, inlay hints, the stale-binding inspection and the Regenerate intention in `.tex` files | Not needed. The same editor features are part of the extension | `.tex` editor features |
| IDE MCP server | The bundled **MCP Server** plugin, enabled, for the `acadus_*` tools | The extension runs its own MCP server | Agent access, see [MCP tools](mcp-tools.md) |
| acadus-exp | Optional. `uv tool install acadus-exp` (Python 3.12 or later) | Same | Remote targets, runs that outlive the IDE, experiments, the `acadus_exp.artifact` helper. See [Running producers](../manuscript/running-producers.md) |
| acadus-kb 1.1.0 or later (2.0.0 for servers and subscriptions) | Optional. `uv tool install acadus-kb` | Same | A knowledge base of the project's papers. See [Knowledge base](knowledge-base.md) |

The VS Code extension runs in the workspace extension host. With remote development every program it starts (Python, `latexmk`, `git`, `claude`, `acadus-exp`, `acadus-kb`) runs on the remote machine, so install them there. Virtual workspaces are not supported.

In a VS Code workspace that is not trusted, the extension reads the project and starts no programs. It also ignores the settings that choose which programs to run (see [Workspace trust](settings.md#workspace-trust)). Run **Workspaces: Manage Workspace Trust** to lift this. PyCharm has no equivalent.

## Install

The VS Code extension is on the VS Code Marketplace as `acadus.acadus`. The JetBrains plugin is on JetBrains Marketplace as `io.acadus` (plugin 37586, https://plugins.jetbrains.com/plugin/37586-acadus). Editors that use Open VSX (VSCodium, Cursor and others) install the extension from Open VSX as `acadus.acadus`. Each release also attaches the plugin ZIP and the extension VSIX to its GitHub release at `https://github.com/RebelOfDeath/acadus/releases`, for installing a specific version.

### PyCharm

1. Open **Settings > Plugins > Marketplace**, search for "Acadus", click **Install** and restart the IDE.
2. For a specific version, download `Acadus-<version>.zip` from the release instead, open **Settings > Plugins**, click the gear icon, choose **Install Plugin from Disk...**, select the ZIP and restart the IDE.

To build it yourself, run `./gradlew buildPlugin` in `jetbrains/` and install `build/distributions/Acadus-<version>.zip` the same way. The plugin id is `io.acadus`.

The Python plugin is optional. Without it (IntelliJ IDEA Community or Ultimate without the Python plugin, CLion, RustRover) everything works except what reads Python code: the **Declare as artifact** intention in Python files, detection of outputs in Python scripts (Register Producer and `acadus_detect_artifacts`) and the module-level Python SDK. Register Producer reads scripts in R (`.R`), Julia (`.jl`), MATLAB or Octave (`.m`) and Stata (`.do`) from their text, in every IDE, and writes the matching `run:` block. The project setting `acadus.languages.mPreference` (**Settings > Tools > Acadus > Languages**, `matlab` by default or `octave`) decides which kind a `.m` file gets. The built-in runner runs Python only, so these producers run through acadus-exp.

The first time a project with an Acadus manifest opens after installation, the **Welcome to Acadus** wizard (once per IDE installation, a **Skip Setup** button cancels it; a project without a manifest never shows it) sets the defaults every new project starts from: the AI rewrite backend (Claude Code CLI, HTTP endpoint or none, with the Claude CLI path and model, or the endpoint, model and API key), the LaTeX engine with **Check** and **Get LaTeX...**, and an optional account-level Overleaf git token. Each default can be overridden per project later in **Settings > Tools > Acadus** (see [Settings](settings.md)).

The **Acadus** tool window sits on the right of the IDE.

### VS Code

1. Download `acadus-<version>.vsix`.
2. In the Extensions view open the `...` menu, choose **Install from VSIX...** and select the file. From a terminal, `code --install-extension acadus-<version>.vsix` does the same.

To build it yourself, run `npm install` and `npm run package` in `vscode/`; the package ends up in `artifacts/acadus-<version>.vsix`. The extension id is `acadus.acadus`.

There is no setup wizard. The **Acadus** icon in the Activity Bar is always present. In a folder without an Acadus project, its **Provenance** view offers **Initialize Research Project**, **Import Settings from PyCharm** (see [PyCharm and VS Code](pycharm-and-vscode.md#importing-settings-from-pycharm)), the **Get Started** walkthrough and a link to the documentation.

**Acadus: Get Started** opens the walkthrough. It has ten steps: initialize the project, review settings, choose the AI backend and its key, check the LaTeX toolchain, register a producer, bind a value, regenerate and review, compile the PDF, connect Overleaf (optional) and start a literature knowledge base (optional). The Overleaf and knowledge base steps are marked done when the connection or the knowledge base exists.

Other first-run commands in VS Code:

| Command | Effect |
|---|---|
| `Acadus: Open Acadus Settings...` | Opens the Settings editor filtered to `@ext:acadus.acadus` |
| `Acadus: Set AI Rewrite API Key...` | Stores the HTTP endpoint key in VS Code secret storage (system keychain) |
| `Acadus: Test AI Rewrite Connection` | Sends one token to the configured endpoint |
| `Acadus: Validate LaTeX Toolchain` | Runs `<engine> --version`. When the engine is missing the notification offers **Install LaTeX...**, which opens the download page for the system (MacTeX, MiKTeX or TeX Live) |

### Checking SyncTeX

In a terminal run `synctex help`. If it prints its usage, forward and inverse SyncTeX work. Acadus compiles with `-synctex=1`.

## Initialize the project

| | PyCharm | VS Code |
|---|---|---|
| Start | **Tools > Acadus > Initialize Research Project...** (new projects can also start from the **New Project** wizard) | **Acadus: Initialize Research Project...** in the Command Palette, or the button in the empty Provenance view. With several folders open it asks which one |
| Dialog | A dialog titled **Acadus: Initialize Research Project** | A webview form |

The dialog has these fields:

| Field | Default | Effect |
|---|---|---|
| Manuscript root | `paper` | Folder of the manuscript, stored as the manuscript root setting |
| Paper template | Plain | One of the bundled venue templates, see [LaTeX and templates](../manuscript/latex-and-templates.md#bundled-templates) |
| Create example producer script | off | Writes `scripts/example_producer.py` |
| Initialize git if absent | off | Runs `git init` |
| Add acadus-exp to requirements.txt | on | Appends an `acadus-exp` requirement to `requirements.txt`, unless a line already names it |
| Gitignore results/ and figures/ | off | Adds `results/` and `figures/` to `.gitignore`. Not recommended, because committed artifacts preserve the provenance commit hash |
| Connect to Overleaf | off | Starts the Overleaf connection after initialization (see [Overleaf git sync](../manuscript/overleaf-git-sync.md)) |

A preview lists what will be created (`+`), what will be extended with a section (`~`) and what is already there and left as it is (`=`), and updates when an option changes. Running Initialize again overwrites nothing.

Initialize creates, where missing:

- `.acadus/manifest.yaml` (an empty skeleton) and `.acadus/acadus.conf` (a commented project config, see [Settings](settings.md#the-acadusconf-files)).
- The folders `data/`, `scripts/`, `results/`, `figures/` (each with a `.gitkeep`) and the manuscript folder.
- The manuscript: a plain `main.tex` (`article` class with `\usepackage{acadus}`) or the files of the chosen venue template, plus `acadus.sty` in the manuscript folder.
- `.claude/skills/acadus/SKILL.md` and a section in `CLAUDE.md` that teach agents the binding conventions and the `acadus_*` tools. A venue template adds `.claude/skills/style-<id>/SKILL.md` and its own `CLAUDE.md` section.
- `.gitignore` entries for `.acadus/runs/`, `.acadus/exports/`, `.acadus/agent-jobs/`, `.acadus/graph.json`, `.acadus/latex-state.json`, `.acadus/text-check.json` and `.acadus/migration-shadow/`.
- Optionally the example producer, the `requirements.txt` line and `git init`.

When it finishes, VS Code reports how many items were created ("Initialized the Acadus project: N items created."), opens `main.tex`, opens the PDF preview beside it and starts a compile. PyCharm opens the manuscript and starts a compile as well, and shows the notification **Acadus is set up in this project** with "Created N files and folders." (and "left M existing files unchanged" when some were kept, or "Nothing needed to be created."). The dialog's button is **Initialize**. The Connect to Overleaf option opens the Overleaf connection dialog or step at the end.

The resulting layout:

```
your-project/
├── .acadus/
│   ├── manifest.yaml           producers and artifacts
│   ├── acadus.conf             project configuration (HOCON)
│   ├── graph.json              provenance cache, rebuildable
│   ├── latex-state.json        compile state, rebuildable
│   └── runs/                   one record per producer run
├── .claude/                    agent skills and settings
├── CLAUDE.md                   agent instructions
├── acadus-values.tex           generated values (written by propagation)
├── data/  scripts/  results/  figures/
└── paper/
    ├── acadus.sty              the companion LaTeX package
    └── main.tex
```

The file formats are described in [Manifest](../manuscript/manifest.md) and [Artifacts and bindings](../manuscript/artifacts-and-bindings.md).

## Register a producer

| | PyCharm | VS Code |
|---|---|---|
| Start | Right-click a Python file, **Acadus > Register as Producer** | Right-click a `.py`, `.R`, `.r`, `.jl`, `.m` or `.do` file in the Explorer or editor, **Register as Producer**, or **Acadus: Register as Producer** with the script active (with no such file active a file picker asks for the script) |

The form lists the output-writing calls it found (`savefig`, `to_csv`, `json.dump` and similar for Python; `ggsave`, `write.csv`, `saveas`, `graph export` and the other calls of [Detection in other languages](../manuscript/artifacts-and-bindings.md#detection-in-other-languages) for R, Julia, MATLAB/Octave and Stata). A script in one of those languages is written to the manifest as a `run:` block. Check the ones to declare and adjust each id, kind and path. A value artifact also needs a selector into its output file, such as `$.accuracy`, or it renders nothing. [Artifacts and bindings](../manuscript/artifacts-and-bindings.md) covers the other ways to declare artifacts.

## Bind a value in the manuscript

In a `.tex` file, replace a number that comes from the script with `\acadusvalue{<artifact id>}`, for example `\acadusvalue{accuracy}`. Bind a figure by putting `% acadus:figure id=<artifact id>` on the line before its `\includegraphics`. See [Artifacts and bindings](../manuscript/artifacts-and-bindings.md).

## Regenerate

| | PyCharm | VS Code |
|---|---|---|
| All stale artifacts | **Regenerate All Stale Artifacts**: the play button in the tool window header, **Tools > Acadus**, or the **Overview** tab | **Acadus: Regenerate All Stale Artifacts**, or the play button in the title of the Overview view |
| One binding | Alt+Enter on the stale binding, **Regenerate and Propagate** (needs TeXiFy) | Caret on the binding, **Acadus: Regenerate and Propagate** (Command Palette, editor context menu, or the quick fix on a stale binding) |
| Status indicator | Tab names in the tool window (**Issues (N)**) | Status bar item on the left: `Acadus: N stale` while something is stale, `Acadus: N runs` while a producer runs, `Acadus` when current |

Acadus reruns the script, writes the new value into `acadus-values.tex`, and records the run in `.acadus/runs/`. With nothing stale it says so. The mechanics are described in [Regeneration and propagation](../manuscript/regeneration-and-propagation.md) and [Running producers](../manuscript/running-producers.md).

## Approve the rewrite

When the prose around a changed value may no longer fit, Acadus asks the AI backend for a new wording and shows it for approval. The value itself is updated either way. See [Rewrites](../manuscript/rewrites.md).

| | PyCharm | VS Code |
|---|---|---|
| Review | A dialog with the old and the proposed text as a diff, with partial accept | Each proposal opens as a diff in the editor and a modal asks to **Approve** or **Reject** it. An approved rewrite is applied as one undoable edit and the file is saved |

## Compile

After propagation, the **PDF sync** setting decides what happens (see [LaTeX and templates](../manuscript/latex-and-templates.md#keeping-the-pdf-current)). With the default `NOTIFY` a notification says the PDF is out of date and offers **Compile now**, or **Always compile automatically**, which sets PDF sync to `AUTO` for the project.

| | PyCharm | VS Code |
|---|---|---|
| Compile on demand | From the banner or notification | **Acadus: Compile Manuscript** (Command Palette, editor title bar of `.tex` files, Acadus menu) |
| Errors | In the compile notification and log | The Problems panel, source `Acadus LaTeX`, and the notification with **Open PDF** and **Show log** |
| PDF next to the source | A split editor: source left, PDF right | **Acadus: Open PDF Preview** opens the PDF in Acadus's own viewer beside the source |

## The views

Both IDEs show the same areas. PyCharm has the **Acadus** tool window (right side) with header tabs. VS Code has the **Acadus** view container in the Activity Bar with views.

| Area | PyCharm tab | VS Code view | Shows |
|---|---|---|---|
| Overview | Overview | Overview (needs a manifest) | Counts, the next steps, links to Overleaf, references, knowledge base, templates, agents and settings |
| Provenance | Provenance | Provenance | The graph: producers, inputs, artifacts and the bindings that use them |
| Issues | Issues (N) | Issues | Stale and problem items; clicking one opens the first place that uses the artifact |
| Runs | Runs | Runs | Producer run records; opens the logs |
| Experiments | Experiments | Experiments | See [Experiments](experiments.md) |
| Zotero | Zotero | Zotero | See [References and Zotero](../manuscript/references-and-zotero.md) |

![The Overview tab in PyCharm](../../images/jetbrains/overview.png)

![The Overview view in VS Code](../../images/vscode/views/overview-light.png)

The knowledge base and the idea trajectory open as editor tabs in both IDEs (see [Knowledge base](knowledge-base.md) and [Ideation](ideation.md)). Plan and implementation banners appear in editors (see [Implementation plans](implementation-plans.md)).

PyCharm's tool window header has the regenerate button and a documentation button for the selected tab (also F1); the gear menu has **Reindex Provenance Graph**, **Open Acadus Settings...**, the documentation and **About Acadus...**. In VS Code each view has a documentation button in its title bar (`Open Documentation for This View`), and the Overview view's `...` menu has the **Acadus** submenu with every command.

## Where commands live

PyCharm groups every action under **Tools > Acadus**, by area (Project, Results, Manuscript, Literature, Overleaf, Agents). VS Code lists them in the Command Palette as `Acadus: ...`. The full command list is in [PyCharm and VS Code](pycharm-and-vscode.md#command-names).

## Next

- Let an agent run the same loop: [MCP tools](mcp-tools.md) and [Agents](agents.md).
- Keep the manuscript in Overleaf: [Overleaf git sync](../manuscript/overleaf-git-sync.md).
- Manage references from Zotero: [References and Zotero](../manuscript/references-and-zotero.md).
- Start a knowledge base of the papers behind the project: [Knowledge base](knowledge-base.md).
- Every setting: [Settings](settings.md).
- Something does not work: [Troubleshooting](../manuscript/troubleshooting.md).
