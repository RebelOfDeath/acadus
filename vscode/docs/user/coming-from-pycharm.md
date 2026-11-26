# Coming from PyCharm

Acadus exists as a PyCharm plugin and as this VS Code extension. They share the project and differ in
how the IDE is used. A project made with the plugin opens in VS Code and works at once. This page says
what carries over, what does not, and what differs.

## What carries over

Everything Acadus writes into the project is the same in both IDEs, byte for byte, and can be used by
both on the same project:

- `.acadus/manifest.yaml`, `.acadus/graph.json`, `.acadus/latex-state.json`, `.acadus/runs/`, `.acadus/jobs/`,
  `.acadus/experiments/`, `.acadus/plans/`, `.acadus/implementations/`, `.acadus/agent-jobs/` and
  `.acadus/overleaf-shadow/`
- `.acadus/acadus.conf` and `~/.acadus/acadus.conf`
- the generated values file (`acadus-values.tex` by default), `acadus.sty`, and the manuscript
- `CLAUDE.md`, `.claude/skills/` and the project's acadus-kb knowledge base

Run records and fingerprints follow the format that acadus-exp owns. A fingerprint the plugin wrote is
read by the extension and the other way round, with one exception described below.

## What does not carry over

IDE settings stay in the IDE. The extension never reads or writes `.idea/`, except for the one command
below, and it cannot read the PyCharm password safe.

| In PyCharm | In VS Code |
|---|---|
| Application settings (`options/acadus.xml`, `acadus-runner.xml`) | User settings, `acadus.*` |
| Project settings (`.idea/acadus.xml`, `.idea/acadus-runner.xml`) | Workspace-folder settings in `.vscode/settings.json`, and workspace state |
| Last synced Overleaf commit, onboarding progress, dismissed prompts, last target per producer | Workspace state per folder |
| API key, Overleaf tokens, acadus-kb token in the password safe | VS Code secret storage. Enter each one again |

## Import Settings from PyCharm

Run **Acadus: Import Settings from PyCharm…** in a project that has `.idea/acadus.xml` or
`.idea/acadus-runner.xml`. Acadus reads those two files, shows what it would set, and writes VS Code
workspace settings and workspace state after you confirm. The import:

- adds and never overwrites: a value that VS Code already has, or that the workspace sets differently, is
  skipped, so a second run reports that there is nothing to import;
- never writes `.idea`, and never imports a secret;
- flags paths that do not exist on this machine, such as a worktree folder, and imports them anyway;
- leaves out options that have no counterpart: the seeding flag, the compile-after-propagation option and
  the TeXiFy suggestion flag.

When a project has those files and no Acadus setting is set yet, a notification offers the import once,
with the actions **Review and Import**, **Not now** and **Don't Ask Again**. The notification says that
tokens and keys are not imported.

For Overleaf, the import is not needed for the first sync: with no stored last synced commit, Acadus uses
the HEAD of `.acadus/overleaf-shadow/` as the base, which the plugin leaves at the last synced commit.

## What differs

Fingerprints recorded in PyCharm. A version 1 fingerprint contains the PyCharm interpreter's path (and for
the oldest ones a LaTeX engine setting). The extension rebuilds that signature from the interpreter it
finds, which is the Python extension's selected environment or a `.venv` or `venv` folder, so it
usually does not match. Such artifacts show as changed, and Explain Freshness names the reason (a
fingerprint recorded by another environment) and offers to regenerate. New fingerprints are version 2 and
do not depend on the machine.

Settings. User scope and workspace-folder scope replace the plugin's application and project levels. There is
no seeding of project settings from application settings; a user value is the default of every project until
it sets its own. Executable paths are machine-overridable, and in a workspace you have not trusted they are
ignored and Acadus starts no programs.

Where the plugin used a dialog or a tab:

| In PyCharm | In VS Code |
|---|---|
| Tools > Acadus menu | The **Acadus** submenu in the Overview view's `...` menu, and the Command Palette (`Acadus: …`) |
| Acadus tool window with tabs | The Acadus view container in the Activity Bar: Overview, Provenance, Issues, Runs, Experiments, Zotero. The Knowledge Base and the trajectory are editor tabs <!-- verify: E4 --> <!-- verify: E6 --> |
| Initialize, Register Producer, Declare Artifact, Explain Freshness, Skill Registry dialogs | Webview forms |
| The partial accept diff | The review editor, a webview with per-change Accept and Reject. It does not let you type into the current text; edit the file afterwards. Closing the tab discards |
| Rewrite approval dialog | A diff in the review editor to approve or reject as a whole |
| Alt+Enter intentions (Declare as artifact, Regenerate and Propagate, Update to the latest result) | Quick fixes and CodeLens (`Cmd+.` or `Ctrl+.`) <!-- verify: E2 --> |
| Gutter markers, inspections and hover through TeXiFy | Part of Acadus; no other extension is needed <!-- verify: E2 --> |
| The IDE's PDF preview split | Acadus's own PDF viewer with SyncTeX <!-- verify: E3 --> |
| The IDE's MCP server | The extension's own MCP server on `127.0.0.1` with a bearer token, one per window. **Acadus: Connect Agents** registers it for Claude Code <!-- verify: E7 --> |
| F1 opens the page for the current tab | F1 is the Command Palette. Each Acadus view has a help button in its title bar |
| Compile from the banner and notifications only | **Acadus: Compile Manuscript** is also a command, and LaTeX errors with a line go to the Problems panel |
| The Welcome wizard at first run | The **Get Started** walkthrough (**Acadus: Get Started**), and welcome content in the Acadus view when a folder has no project |

The four formatting toggles keep their PyCharm keys, in LaTeX editors only: Ctrl or Cmd+Shift+B bold, Ctrl
or Cmd+I italic, Ctrl or Cmd+U underline, and Ctrl or Cmd+Alt+Shift+R link. In `.tex` files Cmd+Shift+B
therefore toggles bold and no longer runs the build task; Acadus has its own compile command. You can
rebind any of them in the Keyboard Shortcuts editor. <!-- verify: E2 -->

Behaviour that was fixed in the port, so it differs from the plugin:

- A push to Overleaf that finds a file changed on both sides sends nothing and says so, and the last
  synced commit no longer advances past unresolved conflicts, so a later push cannot overwrite the Overleaf edit.
- A `zotero-references.json` with extra fields is read and kept, where the plugin read it as empty and
  overwrote it.
- The last-run lookup of a producer matches the producer's id exactly. The plugin matched file names by
  prefix and could pick another producer's record.
- Initialize reports what it created, not "Regenerated 0 producers".
- A cancelled compile stops `latexmk` and its children, and a time limit is reported as its own result.
- Propagate from Current Outputs asks for the producer when no binding is on the caret line, where the
  plugin did nothing without an editor.

New in VS Code, with no counterpart in the plugin: the **vscode-lm** agent engine for completion jobs on VS
Code language models, the compile command, the Import Settings command, the Problems panel entries for
the manifest, remote development (the extension runs on the remote machine), and workspace trust.

## Using both IDEs on one project

You can. Both read and write the shared files, and both keep their own settings. Two cautions:

- Acadus in each IDE watches the files and rebuilds the graph when they change, so a run started in one
  shows up in the other. Do not start the same producer from both at once.
- The tokens are separate. Sign in to Overleaf and to a knowledge base server once in each IDE.
