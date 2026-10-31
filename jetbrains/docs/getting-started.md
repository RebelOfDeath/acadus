# Getting started

This page takes you from installing the plugin to a regenerated value and a
compiled PDF, in about ten minutes.

## 1. Requirements

| Need | For |
|---|---|
| PyCharm Professional 2025.3 to 2026.2 (builds 253 to 262) | Everything |
| A Python interpreter configured for the project | Running producers |
| Git | Recording the commit behind each result |
| A TeX distribution (TeX Live 2022 or later, MacTeX, or MiKTeX) with `latexmk` and `synctex` | Compiling, the PDF preview, SyncTeX |
| The Claude Code CLI (`claude`), logged in | Prose rewrites, citation checks, template migration |
| [TeXiFy IDEA](https://plugins.jetbrains.com/plugin/9473-texify-idea) (optional) | Gutter markers, inspections, hover values, and the Regenerate intention in `.tex` files |
| The bundled MCP Server plugin, enabled (optional) | The `acadus_*` tools for agents; see [Agents](agents.md) |
| [acadus-exp](https://github.com/JetBrains-Research/acadus-exp) (optional) | Running producers on a remote target, runs that outlive the IDE, and experiments; see [Running producers](running.md) |
| [acadus-kb](https://github.com/JetBrains-Research/acadus-kb) 1.1.0 or later, 2.0.0 for servers and subscriptions (optional) | A knowledge base of the project's papers, and shared ones on an org server; see [Knowledge base](knowledge-base.md) |

The optional acadus-exp helper (`acadus_exp.artifact`) needs Python 3.12 or later.

## 2. Install

Acadus is an internal tool and is not on JetBrains Marketplace; each release
attaches the plugin ZIP to its GitHub release.

1. Download `Acadus-<version>.zip` from the
   [releases page](https://github.com/JetBrains-Research/acadus/releases).
2. Open **Settings > Plugins**, click the gear icon, choose **Install Plugin
   from Disk…**, select the ZIP, and restart PyCharm.

To build it yourself, run `./gradlew buildPlugin` and install
`build/distributions/Acadus-<version>.zip` the same way.

The first time after installing, the **Welcome to Acadus** wizard configures
the AI backend, the LaTeX engine, and an Overleaf token. The **Acadus** tool
window sits on the right of the IDE. To check SyncTeX, run `synctex help` in a
terminal; if it prints its usage, forward and inverse sync will work.

## 3. Initialize the project

Open **Tools > Acadus > Initialize Research Project…** (new projects can also start
from the **New Project** wizard). It creates, where missing:

- `.acadus/manifest.yaml` and `.acadus/acadus.conf`;
- the `data/`, `scripts/`, `results/`, and `figures/` folders;
- the manuscript folder with `acadus.sty` and either a plain `main.tex` or a
  venue template ([Templates](templates.md));
- a `CLAUDE.md` section and `.claude/skills/acadus/SKILL.md`, which teach AI
  agents the binding conventions and the `acadus_*` tools, and
  `.claude/settings.json` registering the ARS citation-check plugin;
- `.gitignore` entries and, if you choose, the acadus-exp line in
  `requirements.txt`, an example producer, and `git init`.

The dialog previews which files it will create, which it will extend, and which
are already there.

![Initialize Research Project](images/initialize.png)

The result looks like this:

```
your-project/
├── .acadus/
│   ├── manifest.yaml           producers and artifacts
│   ├── acadus.conf             project configuration (HOCON)
│   ├── graph.json              provenance cache, rebuildable
│   └── runs/                   one record per producer run
├── .claude/                    agent skills and settings
├── CLAUDE.md                   agent instructions
├── acadus-values.tex           generated values
├── data/  scripts/  results/  figures/
└── paper/
    ├── acadus.sty              the companion LaTeX package
    └── main.tex
```

## 4. Register a producer

Right-click your Python script and choose **Acadus > Register as Producer**.
The dialog lists the output-writing calls it found (`savefig`, `to_csv`,
`json.dump`, and similar). Check the ones to declare and adjust each id, kind,
and path. A value artifact also needs a selector into its output file, such as
`$.accuracy`, or it renders nothing. [Artifacts](artifacts.md) covers the
other ways to declare them.

## 5. Bind a value in the manuscript

In a `.tex` file, replace a number that comes from the script with
`\acadusvalue{<artifact id>}`, for example `\acadusvalue{accuracy}`. Bind a
figure by putting `% acadus:figure id=<artifact id>` on the line before its
`\includegraphics`. See [Manuscript](manuscript.md).

## 6. Regenerate

Click **Regenerate All Stale Artifacts**, the play button in the Acadus tool
window's header, or use **Tools > Acadus**.
With TeXiFy, you can also press Alt+Enter on a stale binding and choose
**Regenerate and Propagate**. Acadus reruns the script, writes the new value
into `acadus-values.tex`, and records the run.

## 7. Approve the rewrite

A dialog shows the old and the proposed sentence as a diff. Approve or reject
it; the number is updated either way.

## 8. Compile

After propagation, a notification says the PDF is out of date. Click
**Compile now**, or **Always compile automatically**, which sets **PDF sync**
to AUTO in **Settings > Tools > Acadus**. The `.tex` editor shows the PDF next
to the source.

## Next

- Let an agent run the same loop: [Agents](agents.md).
- Keep the manuscript in Overleaf: [Overleaf](overleaf.md).
- Manage references from Zotero: [References](references.md).
- Start a knowledge base of the papers behind the project:
  [Knowledge base](knowledge-base.md).
