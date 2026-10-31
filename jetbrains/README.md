<!-- header: GitHub only; site/build.py drops it, since the docs rail already shows the brand -->
<p align="center">
  <img src="docs/images/logo-dark.png" alt="Acadus" width="260">
</p>
<p align="center">
  <a href="https://github.com/JetBrains-Research/acadus/actions/workflows/build.yml"><img src="https://github.com/JetBrains-Research/acadus/actions/workflows/build.yml/badge.svg" alt="Build"></a>
  <a href="https://crispy-umbrella-o85wk21.pages.github.io/"><img src="https://img.shields.io/badge/docs-online-ff5a32?labelColor=121211" alt="Documentation"></a>
  <img src="https://img.shields.io/badge/PyCharm-2025.3%20to%202026.2-efece4?labelColor=121211" alt="PyCharm 2025.3 to 2026.2">
  <a href="docs/agents.md"><img src="https://img.shields.io/badge/MCP-tools-efece4?labelColor=121211" alt="MCP tools"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-efece4?labelColor=121211" alt="Apache 2.0 license"></a>
</p>
<!-- /header -->

# Acadus

Acadus is a PyCharm plugin that keeps a research manuscript in step with the
code that produced its results. It knows which script produced each figure
and number in the paper, notices when that script or its inputs change,
reruns it, writes the new value into the manuscript, and proposes a rewrite
of the sentence around it for you to approve. Every element can be traced
back to the code, data, and commit that produced it.

It works on LaTeX manuscripts and Python producers, inside the IDE, and every
action is also available to AI agents through the IDE's MCP server.

![The Acadus tool window next to a manuscript and its PDF](docs/images/overview.png)

## How it works

```
scripts/, data/ ─▶ producer ─▶ artifacts ─────────▶ bindings in the manuscript
                      │         figures, values       \acadusvalue{acc}
                      ▼                               % acadus:figure id=fig_loss
                 fingerprint: inputs, outputs, commit

an input changes ─▶ stale ─▶ regenerate ─▶ propagate ─▶ rewrite to review ─▶ PDF
```

- **Provenance.** Producers, artifacts, and bindings form a graph you can
  navigate in the Acadus tool window, with gutter markers in the manuscript.
- **Staleness.** An edited script or data file marks the artifacts that
  depend on it stale, with the reason.
- **Regeneration and propagation.** One action reruns the producer, updates
  the figure on disk, writes the new value into the generated values file,
  and records the commit. Your own `.tex` files are never modified. Producers
  run through [acadus-exp](https://github.com/JetBrains-Research/acadus-exp),
  here or on a remote target, or through the built-in local runner; see
  [Running producers](docs/running.md).
- **Experiments.** Sweeps of one producer over parameters and seeds run, are compared in a tab, and
  become manuscript values or one result in the knowledge base; see [Experiments](docs/experiments.md).
- **Ideas to code.** With an [acadus-kb](https://github.com/JetBrains-Research/acadus-kb) knowledge base, an idea
  becomes a plan, an agent implements it on its own branch in a worktree, and the idea's trajectory joins the
  literature, plans, experiments, and runs on one timeline; see [Implementation](docs/implementation.md) and
  [Ideas and results](docs/ideation.md). Every model or agent call runs as a job on a chosen engine (Claude Code,
  Codex, or an OpenAI-compatible endpoint).
- **Reviewable rewrites.** When a number changes, an AI backend (the Claude
  Code CLI by default) proposes a new wording for the sentence, shown as a
  diff to approve or reject. The number itself is always updated exactly.
- **Around the manuscript.** Venue templates (ACM, IEEE, NeurIPS, ICML,
  ICLR, AAAI) with migration between them, Overleaf sync, Zotero references,
  citation checking, a PDF preview with SyncTeX, and an optional
  [knowledge base](docs/knowledge-base.md) of the papers behind the project.

[Concepts](docs/concepts.md) covers the model in full.

## Install

Acadus needs PyCharm Professional 2025.3 to 2026.2. It is an internal
JetBrains Research tool, so it is distributed through GitHub releases:

1. Download `Acadus-<version>.zip` from the
   [latest release](https://github.com/JetBrains-Research/acadus/releases/latest)
   (currently [0.2.0](https://github.com/JetBrains-Research/acadus/releases/tag/0.2.0)).
2. In PyCharm: **Settings > Plugins**, the gear icon, **Install Plugin from
   Disk…**, then restart.

For running producers on other machines and for experiments, install
[acadus-exp](https://github.com/JetBrains-Research/acadus-exp); the plugin
offers to install it when it is missing. The Claude Code CLI (`claude`,
logged in) powers prose rewrites, citation
checks, and template migration; a TeX distribution with `latexmk` compiles
the PDF. [Getting started](docs/getting-started.md) lists everything.

## Quick start

1. **Tools > Acadus > Initialize Research Project…** scaffolds `.acadus/`, the
   folders, and a manuscript from a plain or venue template.
2. Right-click a Python script, **Acadus > Register as Producer**, and pick
   the outputs it writes.
3. Bind them in the manuscript:

   ```latex
   % acadus:figure id=fig_loss
   \includegraphics{figures/loss.pdf}

   The model reached an accuracy of \acadusvalue{acc} on the held-out set.
   ```

4. Change the script, then **Regenerate All Stale Artifacts** (the play button
   in the Acadus tool window's header), approve the rewrite, and compile.

[Getting started](docs/getting-started.md) walks through it step by step.

## Use it from an agent

With the IDE's bundled MCP Server plugin enabled, Acadus adds its actions to
the IDE's MCP server as `acadus_*` tools, so an agent such as Claude Code can
inspect provenance, regenerate, review rewrites, compile, sync with
Overleaf, manage references, and change settings. Initializing a project also
gives agents an `acadus` skill and a `CLAUDE.md` section. See
[Agents](docs/agents.md).

## The Acadus ecosystem

| Project | What it does | Documentation |
|---|---|---|
| **Acadus** (this plugin) | Code-to-paper provenance inside PyCharm | [Acadus docs](https://crispy-umbrella-o85wk21.pages.github.io/) |
| **[acadus-exp](https://github.com/JetBrains-Research/acadus-exp)** | Runs and experiments: producers and sweeps on this machine, over SSH, or on Slurm, with a checkable run record | [acadus-exp docs](https://friendly-adventure-nkvjo1w.pages.github.io/) |
| **[acadus-kb](https://github.com/JetBrains-Research/acadus-kb)** | A knowledge graph of the papers you read: concepts, claims, open challenges, each backed by a quote. CLI, web UI, MCP server | [acadus-kb docs](https://didactic-adventure-wn74pkr.pages.github.io/) |

The plugin opens a project's acadus-kb knowledge base in an editor tab and
connects the project's agents to it. With acadus-kb 2.0.0 or later it can also sign in
to an org server, subscribe the project's personal knowledge base to shared
ones, and open a hosted knowledge base in the tab; see
[Knowledge base](docs/knowledge-base.md).

## Documentation

| Page | What it covers |
|---|---|
| [Getting started](docs/getting-started.md) | Requirements, installing, a first project from scratch to a compiled PDF |
| [Concepts](docs/concepts.md) | Producers, artifacts, bindings, fingerprints, staleness, and the tool window |
| [Artifacts](docs/artifacts.md) | Declaring producers and artifacts, selectors, the acadus-exp helper, external runs |
| [Running producers](docs/running.md) | The acadus-exp and built-in runners, targets and remote runs, runs that outlive the IDE, the Runs tab |
| [Experiments](docs/experiments.md) | The Experiments tab: sweeps over parameters and seeds, comparing configurations, promoting a number into the manuscript, the superseded warning, recording a result |
| [Manifest](docs/manifest.md) | Every field of `.acadus/manifest.yaml` |
| [Manuscript](docs/manuscript.md) | Bindings, `acadus.sty`, root documents, the PDF preview, SyncTeX |
| [Templates](docs/templates.md) | The bundled venue templates and migrating between them |
| [Overleaf](docs/overleaf.md) | Git-based sync with an Overleaf project, and conflict review |
| [References](docs/references.md) | Zotero libraries, the tracked `.bib` file, and citation checking |
| [Knowledge base](docs/knowledge-base.md) | A project's acadus-kb knowledge base, shared knowledge bases on an org server, in the IDE and for agents |
| [Ideas and results](docs/ideation.md) | Linking a run to an idea version in acadus-kb: `tests` in the manifest, run exports, recording a result |
| [Implementation](docs/implementation.md) | From an idea to a plan, an agent on its own branch and worktree, the definition of done, feedback to the idea, and review |
| [AI rewrites](docs/ai-rewrites.md) | Rewrite backends and the HOCON configuration layers |
| [Agents](docs/agents.md) | The `acadus_*` MCP tools, reviews as call pairs, and safety |
| [Settings](docs/settings.md) | Every setting, IDE-wide and per project |
| [Troubleshooting](docs/troubleshooting.md) | Diagnosing staleness, logs, common problems, known limitations |

In the IDE, **Help > Acadus Documentation** opens them, and the help button in
the Acadus tool window, or F1, opens the page for what you are looking at. The
same pages are published as [a site](https://crispy-umbrella-o85wk21.pages.github.io/) from the `gh-pages`
branch, readable by members of the JetBrains-Research organization; see
[Development](#development).

## Development

```sh
./gradlew runIde                # PyCharm with the plugin, in a sandbox
./gradlew check                 # all tests and checks
./gradlew buildPlugin           # the distributable ZIP in build/distributions/
./gradlew verifyPlugin          # compatibility across the supported IDE builds
./gradlew agentIntegrationTest  # opt-in: a real Claude Code agent end to end
python3 site/build.py           # the documentation site, into build/site/
```

`site/build.py` needs the `markdown` package. `.github/workflows/docs.yml`
rebuilds the site on every push to `main` that touches `docs/`, `site/`, or
this README, and publishes it to the `gh-pages` branch. `CLAUDE.md` describes
the code's layers and conventions.

## License

Apache 2.0; see [LICENSE](LICENSE). The bundled fonts (Archivo, JetBrains
Mono, Source Serif 4) are under the SIL Open Font License; see
`site/fonts/OFL.txt`.
