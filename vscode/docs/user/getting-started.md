# Getting started

This page takes you from installing the extension to a regenerated value and a
compiled PDF, in about ten minutes.

## 1. Requirements

| Need | For |
|---|---|
| VS Code 1.101 or later, with a folder on disk (local, or remote over SSH, WSL, or a container) | Everything |
| A Python interpreter for the project; the Python extension (`ms-python.python`) is optional and lets you pick it per folder | Running producers |
| Git | Recording the commit behind each result |
| A TeX distribution (TeX Live 2022 or later, MacTeX, or MiKTeX) with `latexmk` and `synctex` | Compiling, the PDF preview, SyncTeX |
| The Claude Code CLI (`claude`), logged in | Prose rewrites, citation checks, template migration |
| [acadus-exp](https://github.com/JetBrains-Research/acadus-exp) (optional) | Running producers on a remote target, runs that outlive the editor, and experiments; see [Running producers](running.md) |
| [acadus-kb](https://github.com/JetBrains-Research/acadus-kb) 1.1.0 or later, 2.0.0 for servers and subscriptions (optional) | A knowledge base of the project's papers, and shared ones on an org server; see [Knowledge base](knowledge-base.md) |

The optional acadus-exp helper (`acadus_exp.artifact`) needs Python 3.12 or later.

No other extension is required. The editor features work on `.tex` files in a
folder that has `.acadus/manifest.yaml`. The entries in the editor context menu
and the formatting keys apply to files whose language id is `latex`.

Agents use the `acadus_*` tools through an MCP server that the extension runs
itself; see [Agents](agents.md).

Acadus runs in the workspace extension host. With remote development, every
program it starts (Python, `latexmk`, `git`, `claude`, `acadus-exp`) runs on the
remote machine, so install them there. In a workspace you have not trusted,
Acadus reads the project but starts no programs and ignores the settings that
choose which programs to run, until you trust the workspace.

## 2. Install

Acadus is an internal tool and is not on the Marketplace; each release attaches
the extension package to its GitHub release.

1. Download `acadus-<version>.vsix` from the
   [releases page](https://github.com/JetBrains-Research/acadus-vscode/releases).
2. Open the Extensions view, click the `...` menu, choose **Install from
   VSIX…**, and select the file. From a terminal, `code --install-extension
   acadus-<version>.vsix` does the same.

To build it yourself, run `npm install` and `npm run package` in the repository;
the package ends up in `artifacts/acadus-<version>.vsix`.

There is no setup wizard. The **Acadus** icon in the Activity Bar is always
there; in a folder without an Acadus project, its Provenance view offers
**Initialize Research Project**, an import of PyCharm settings, the **Get
Started** walkthrough, and a link to these pages. Run **Acadus: Get Started** to
open the walkthrough, which covers the steps below and has steps for the AI backend and its key, the LaTeX toolchain, the
Overleaf token and a knowledge base. The Overleaf and knowledge base steps are marked done when the connection or the
knowledge base exists. The walkthrough opens only when you ask for it. Choose the AI backend, the
LaTeX engine, and the runner in the Settings editor (search `acadus`, or
`@ext:JetBrains-Research.acadus`); [Settings](settings.md) lists every key. To
store an API key for the HTTP rewrite backend, run **Acadus: Set AI Rewrite API
Key…**; the key goes to the system keychain, never to a settings file.

**Acadus: Validate LaTeX Toolchain** checks that your LaTeX engine is on `PATH` and shows its version; when it
is missing, the notification offers **Install LaTeX…**, which opens the download page for your system.
To check SyncTeX, run `synctex help` in a terminal; if it prints its usage,
forward and inverse sync will work.

Opening a project that you already use in PyCharm works as it is: `.acadus/`,
`acadus.conf`, `CLAUDE.md`, and `.claude/` are shared and unchanged. The IDE
settings are not shared. **Acadus: Import Settings from PyCharm…** reads
`.idea/acadus.xml` and `.idea/acadus-runner.xml` once, shows what it would set,
and writes VS Code workspace settings after you confirm; secrets are never
imported. A notification offers it once when those files exist and the folder has no Acadus settings in VS Code yet. See
[Coming from PyCharm](coming-from-pycharm.md).

## 3. Initialize the project

Run **Acadus: Initialize Research Project…** from the Command Palette (or click
it in the Provenance view of a folder without a project). With several folders
open, it asks which one. A form opens with the manuscript folder, the paper
template, and checkboxes for an example producer, `git init`, the acadus-exp
line in `requirements.txt`, and Overleaf. It creates, where missing:

- `.acadus/manifest.yaml` and `.acadus/acadus.conf`;
- the `data/`, `scripts/`, `results/`, and `figures/` folders;
- the manuscript folder with `acadus.sty` and either a plain `main.tex` or a
  venue template ([Templates](templates.md));
- a `CLAUDE.md` section and `.claude/skills/acadus/SKILL.md`, which teach AI
  agents the binding conventions and the `acadus_*` tools, and
  `.claude/settings.json` registering the ARS citation-check plugin;
- `.gitignore` entries and, if you choose, the acadus-exp line in
  `requirements.txt`, an example producer, and `git init`.

The form previews which files it will create (`+`), which it will extend (`~`),
and which are already there (`=`), and updates the list as you change an option.
Running it again overwrites nothing. When it finishes, a notification says how
many items were created and skipped, `main.tex` opens, and a compile starts.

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

Right-click your Python script in the Explorer and choose **Register as Producer**,
or run **Acadus: Register as Producer** from the Command Palette with
the script active (with no Python file active, a file picker asks for the script). The form lists the output-writing calls it found (`savefig`,
`to_csv`, `json.dump`, and similar). Check the ones to declare and adjust each
id, kind, and path. A value artifact also needs a selector into its output file,
such as `$.accuracy`, or it renders nothing. [Artifacts](artifacts.md) covers the
other ways to declare them.

## 5. Bind a value in the manuscript

In a `.tex` file, replace a number that comes from the script with
`\acadusvalue{<artifact id>}`, for example `\acadusvalue{accuracy}`. Bind a
figure by putting `% acadus:figure id=<artifact id>` on the line before its
`\includegraphics`. See [Manuscript](manuscript.md).

## 6. Regenerate

Run **Acadus: Regenerate All Stale Artifacts** from the Command Palette, or click
the play button in the title of the Overview view.
To regenerate one binding, put the caret on it and run **Acadus: Regenerate and
Propagate**; the command appears in the Command Palette and the editor context
menu while the caret is on a binding, and a stale binding also offers it as a
quick fix.
Acadus reruns the script, writes the new value into `acadus-values.tex`, and
records the run. With nothing stale, it says so. The status bar item on the left
shows `Acadus: N stale` while something is stale and `Acadus: N runs` while a
producer runs; click it to open the Overview.

## 7. Approve the rewrite

Each proposed sentence opens as a diff in the editor, current text against
proposed text, and a modal asks you to **Approve** or **Reject** it. An approved
rewrite is applied as one undoable edit and the file is saved. The number is
updated either way. A summary notification closes the run.

## 8. Compile

After propagation, with **PDF sync** at its default, a notification says the PDF
is out of date. Click **Compile now**, or **Always compile automatically**, which
sets `acadus.latex.pdfSync` to `auto` for this folder. You can also compile at any
time with **Acadus: Compile Manuscript**, which is in the Command Palette and in
the title bar of `.tex` editors. LaTeX errors with a line number appear in the
Problems panel, and the result notification offers **Open PDF** when a PDF
exists. **Acadus: Open PDF Preview** shows the PDF next to the source in Acadus's
own viewer.

## Next

- Let an agent run the same loop: [Agents](agents.md).
- Keep the manuscript in Overleaf: [Overleaf](overleaf.md).
- Manage references from Zotero: [References](references.md).
- Start a knowledge base of the papers behind the project:
  [Knowledge base](knowledge-base.md).

## Differences from PyCharm

- Installation is a VSIX file. There is no Welcome wizard and no New Project
  entry; the **Get Started** walkthrough and the Settings editor replace the
  wizard, and Initialize runs in the folder you have open.
- The **Tools > Acadus** menu is the Command Palette (`Acadus: ...`) plus an
  **Acadus** submenu in the Overview view's `...` menu.
- TeXiFy IDEA is not needed. Gutter markers, hover values, inlay hints, and the
  regenerate quick fix are part of Acadus itself.
- **Acadus: Compile Manuscript** is new; PyCharm compiles from banners and
  notifications only.
- The Python interpreter comes from the Python extension's selection for the
  folder, or `.venv` or `venv` in the project, not from the IDE's SDK.
- IDE settings are not shared with PyCharm; use the import command once.
