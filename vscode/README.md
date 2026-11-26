# Acadus for VS Code

Acadus keeps a LaTeX research manuscript in step with the Python code that produced its results. It knows
which script produced each figure and number in the paper, notices when that script or its inputs change,
reruns it, writes the new value into the manuscript, and proposes a rewrite of the sentence around it for you
to approve. Every element can be traced back to the code, data, and commit that produced it.

It works on LaTeX manuscripts and Python producers, inside VS Code, and every action is also available to AI
agents through an MCP server that the extension runs. This is the VS Code version of the
[Acadus plugin for PyCharm](https://github.com/JetBrains-Research/acadus). Both IDEs read and write the same
`.acadus/` folder and `acadus.conf`, so a project made in one opens in the other; see
[Coming from PyCharm](docs/user/coming-from-pycharm.md).

## How it works

```
scripts/, data/ ─▶ producer ─▶ artifacts ─────────▶ bindings in the manuscript
                      │         figures, values       \acadusvalue{acc}
                      ▼                               % acadus:figure id=fig_loss
                 fingerprint: inputs, outputs, commit

an input changes ─▶ stale ─▶ regenerate ─▶ propagate ─▶ rewrite to review ─▶ PDF
```

- **Provenance.** Producers, artifacts, and bindings form a graph you can navigate in the Acadus views, with
  markers, hover text and CodeLens in the manuscript.
- **Staleness.** An edited script or data file marks the artifacts that depend on it stale, with the reason.
- **Regeneration and propagation.** One command reruns the producer, updates the figure on disk, writes the
  new value into the generated values file, and records the commit. Your own `.tex` files are never modified.
  Producers run through [acadus-exp](https://github.com/JetBrains-Research/acadus-exp), here or on a remote
  target, or through the built-in local runner; see [Running producers](docs/user/running.md).
- **Experiments.** Sweeps of one producer over parameters and seeds run, are compared in a view, and become
  manuscript values or one result in the knowledge base; see [Experiments](docs/user/experiments.md).
- **Ideas to code.** With an [acadus-kb](https://github.com/JetBrains-Research/acadus-kb) knowledge base, an
  idea becomes a plan, an agent implements it on its own branch in a worktree, and the idea's trajectory joins
  the literature, plans, experiments, and runs on one timeline; see
  [Implementation](docs/user/implementation.md) and [Ideas and results](docs/user/ideation.md). Every model or
  agent call runs as a job on a chosen engine (Claude Code, Codex, an OpenAI-compatible endpoint, or the
  language models of VS Code).
- **Reviewable rewrites.** When a number changes, an AI backend (the Claude Code CLI by default) proposes a
  new wording for the sentence, shown as a diff to approve or reject. The number itself is always updated
  exactly.
- **Around the manuscript.** Venue templates (ACM, IEEE, NeurIPS, ICML, ICLR, AAAI) with migration between
  them, Overleaf sync, Zotero references, citation checking, a PDF viewer with SyncTeX, LaTeX errors in the
  Problems panel, and an optional [knowledge base](docs/user/knowledge-base.md) of the papers behind the
  project.

[Concepts](docs/user/concepts.md) covers the model in full.

## Install

Acadus needs VS Code 1.101 or later. It is an internal JetBrains Research tool, so it is not on the
Marketplace. Each release attaches the extension package to its GitHub release:

1. Download `acadus-<version>.vsix` from the
   [releases page](https://github.com/JetBrains-Research/acadus-vscode/releases).
2. In VS Code, open the Extensions view, choose **Install from VSIX…** in the `...` menu, and select the
   file. From a terminal, `code --install-extension acadus-<version>.vsix` does the same.

To build the package yourself, see [CONTRIBUTING.md](CONTRIBUTING.md).

For running producers on other machines and for experiments, install
[acadus-exp](https://github.com/JetBrains-Research/acadus-exp); **Acadus: Install acadus-exp** does it when
`uv` is available. The Claude Code CLI (`claude`, logged in) powers prose rewrites, citation checks, and
template migration; a TeX distribution with `latexmk` compiles the PDF. With remote development (SSH, WSL,
containers) the extension runs on the remote machine, so these programs must be installed there.
[Getting started](docs/user/getting-started.md) lists everything.

## Quick start

1. **Acadus: Initialize Research Project…** in the Command Palette scaffolds `.acadus/`, the folders, and a
   manuscript from a plain or venue template. The Acadus view in the Activity Bar offers the same button in
   a folder without a project.
2. Right-click a Python script in the Explorer, **Register as Producer**, and pick the outputs it writes.
3. Bind them in the manuscript:

   ```latex
   % acadus:figure id=fig_loss
   \includegraphics{figures/loss.pdf}

   The model reached an accuracy of \acadusvalue{acc} on the held-out set.
   ```

4. Change the script, then run **Acadus: Regenerate All Stale Artifacts** (the play button in the Overview
   view's title), approve the rewrite, and run **Acadus: Compile Manuscript**.

**Acadus: Get Started** opens a walkthrough with the same steps, and
[Getting started](docs/user/getting-started.md) goes through them one by one.

## Use it from an agent

Run **Acadus: Connect Agents** and an agent such as Claude Code reaches the extension's MCP server, which
offers the `acadus_*` tools: inspect provenance, regenerate, review rewrites, compile, sync with Overleaf,
manage references, and change settings. VS Code's own agents find the server through the extension's MCP
registration. Initializing a project also gives agents an `acadus` skill and a `CLAUDE.md` section. See
[Agents](docs/user/agents.md).

## Coming from PyCharm

Open the project folder in VS Code. Everything under `.acadus/`, `acadus.conf`, `CLAUDE.md` and `.claude/` is
shared. The IDE settings are not: run **Acadus: Import Settings from PyCharm…** once to carry over the
project settings, and enter tokens and keys again. Artifacts last run in PyCharm can show as changed until
you regenerate them. [Coming from PyCharm](docs/user/coming-from-pycharm.md) lists what carries over and what
differs.

## The Acadus ecosystem

| Project                                                                                             | What it does                                                                                                                 | Documentation                                                          |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **Acadus** (this extension, and the [PyCharm plugin](https://github.com/JetBrains-Research/acadus)) | Code-to-paper provenance inside the IDE                                                                                      | These pages                                                            |
| **[acadus-exp](https://github.com/JetBrains-Research/acadus-exp)**                                  | Runs and experiments: producers and sweeps on this machine, over SSH, or on Slurm, with a checkable run record               | [acadus-exp docs](https://friendly-adventure-nkvjo1w.pages.github.io/) |
| **[acadus-kb](https://github.com/JetBrains-Research/acadus-kb)**                                    | A knowledge graph of the papers you read: concepts, claims, open challenges, each backed by a quote. CLI, web UI, MCP server | [acadus-kb docs](https://didactic-adventure-wn74pkr.pages.github.io/)  |

## Documentation

| Page                                                    | What it covers                                                                                                                                                       |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Getting started](docs/user/getting-started.md)         | Requirements, installing, a first project from scratch to a compiled PDF                                                                                             |
| [Concepts](docs/user/concepts.md)                       | Producers, artifacts, bindings, fingerprints, staleness, and the views                                                                                               |
| [Artifacts](docs/user/artifacts.md)                     | Declaring producers and artifacts, selectors, the acadus-exp helper, external runs                                                                                   |
| [Running producers](docs/user/running.md)               | The acadus-exp and built-in runners, targets and remote runs, runs that outlive the editor, the Runs view                                                            |
| [Experiments](docs/user/experiments.md)                 | The Experiments view: sweeps over parameters and seeds, comparing configurations, promoting a number into the manuscript, the superseded warning, recording a result |
| [Manifest](docs/user/manifest.md)                       | Every field of `.acadus/manifest.yaml`                                                                                                                               |
| [Manuscript](docs/user/manuscript.md)                   | Bindings, `acadus.sty`, root documents, compiling, the PDF viewer, SyncTeX                                                                                           |
| [Templates](docs/user/templates.md)                     | The bundled venue templates and migrating between them                                                                                                               |
| [Overleaf](docs/user/overleaf.md)                       | Git-based sync with an Overleaf project, and conflict review                                                                                                         |
| [References](docs/user/references.md)                   | Zotero libraries, the tracked `.bib` file, and citation checking                                                                                                     |
| [Knowledge base](docs/user/knowledge-base.md)           | A project's acadus-kb knowledge base, shared knowledge bases on an org server, in the editor and for agents                                                          |
| [Ideas and results](docs/user/ideation.md)              | Linking a run to an idea version in acadus-kb: `tests` in the manifest, run exports, recording a result                                                              |
| [Implementation](docs/user/implementation.md)           | From an idea to a plan, an agent on its own branch and worktree, the definition of done, feedback to the idea, and review                                            |
| [AI rewrites](docs/user/ai-rewrites.md)                 | Rewrite backends and the HOCON configuration layers                                                                                                                  |
| [Agents](docs/user/agents.md)                           | The MCP server, the `acadus_*` tools, reviews as call pairs, and safety                                                                                              |
| [Settings](docs/user/settings.md)                       | Every `acadus.*` setting, and how scopes and workspace trust apply                                                                                                   |
| [Troubleshooting](docs/user/troubleshooting.md)         | Diagnosing staleness, logs, common problems, known limitations                                                                                                       |
| [Coming from PyCharm](docs/user/coming-from-pycharm.md) | What carries over from the plugin, what does not, and what differs                                                                                                   |

In VS Code, **Acadus: Open Acadus Documentation** opens the home page, and the help button in the title of
each Acadus view opens the page for that view.

## Development

[CONTRIBUTING.md](CONTRIBUTING.md) describes the repository, the commands, the tests and the conventions.
`PORT_NOTES.md` lists the differences from the Kotlin plugin, and `docs/agent-brief.md` holds the rules for
everyone working on the port.

## License

Apache License 2.0, see [LICENSE](LICENSE).
