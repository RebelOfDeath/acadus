# Acadus for VS Code

Acadus keeps a LaTeX research manuscript in step with the code that produced its results. It records
which script produced each figure and number in the paper, marks them stale when the script or its inputs
change, reruns the script, writes the new value into the manuscript, and shows which
claims in the text no longer hold. It also has a visual editor for TikZ figures, described in
[Diagrams](../docs/guide/diagrams.md), and one for Beamer slides, described in [Slides](../docs/guide/slides.md).

The extension is part of the [Acadus monorepo](https://github.com/RebelOfDeath/acadus). The JetBrains plugin
in the same repository reads and writes the same `.acadus/` folder and `acadus.conf`, so a project made in one
IDE opens in the other.

Documentation: <https://acadus.io/docs/>

## Install

Acadus needs VS Code 1.101 or later.

- Search for **Acadus** in the Extensions view (VS Code Marketplace or Open VSX), or
- download `acadus-<version>.vsix` from the
  [releases page](https://github.com/RebelOfDeath/acadus/releases) and run **Extensions: Install from VSIX...**.
  From a terminal: `code --install-extension acadus-<version>.vsix`.

Prose rewrites use the Claude Code CLI (`claude`, logged in). PDF compilation needs a TeX distribution with
`latexmk`. Runs on other machines and experiments use [acadus-exp](https://acadus.io/docs/experiments.html)
(`uv tool install acadus-exp`); the command **Acadus: Install acadus-exp** does it when `uv` is available.
With remote development (SSH, WSL, containers) the extension runs on the remote machine, so install these
there.

## Quick start

1. Run **Acadus: Initialize Research Project...** in the Command Palette.
2. Right-click a Python script in the Explorer, choose **Register as Producer**, and pick the outputs it writes.
3. Bind an output in the manuscript:

   ```latex
   % acadus:figure id=fig_loss
   \includegraphics{figures/loss.pdf}

   The model reached an accuracy of \acadusvalue{acc} on the held-out set.
   ```

4. Change the script, run **Acadus: Regenerate All Stale Artifacts**, check the claims it reports, and run
   **Acadus: Compile Manuscript**.

The Overview shows what else Acadus can do. Each part works without the others. The
[quick start guide](https://acadus.io/docs/quickstart.html) goes through them one by one.

## Features

- Provenance graph of producers, artifacts and bindings, with markers, hover text and CodeLens in the manuscript.
- Staleness checks with the reason an artifact is out of date.
- Regeneration through acadus-exp or a built-in local runner. Your own `.tex` files are never modified.
- Text rules that keep the claims around your numbers true, and suggested wording for a claim that broke, shown as a diff.
- Experiments: sweeps over parameters and seeds, a comparison view, and promotion of a result into the paper.
- Ideas to code with an [acadus-kb](https://acadus.io/docs/literature.html) knowledge base.
- Venue templates (ACM, IEEE, NeurIPS, ICML, ICLR, AAAI), Overleaf sync, Zotero references, a PDF viewer with
  SyncTeX, and LaTeX errors in the Problems panel.
- An MCP server with `acadus_*` tools for AI agents. See
  [Agents](https://acadus.io/docs/ai-agents.html) for the Claude Code plugin and the `acadus` command line.

## Using the JetBrains plugin before

Open the project folder in VS Code. Everything under `.acadus/`, `acadus.conf`, `CLAUDE.md` and `.claude/` is
shared. Run **Acadus: Import Settings from PyCharm...** once to carry over the project settings, and enter
tokens and keys again. Artifacts last run in PyCharm can show as changed until you regenerate them.

## Development

[DEVELOPMENT.md](DEVELOPMENT.md) describes this package, its commands and its tests.
[Known issues](https://acadus.io/docs/agents/project/known-issues.html) lists open problems.

## License

Apache License 2.0, see [LICENSE](LICENSE).
