# Changelog

All notable changes to the extension are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Acadus: Check Citations** is back, backed by `acadus-kb cite-check` (acadus-kb 2.2.0 or later). It looks up every entry of the manuscript's `.bib` file in Crossref, OpenAlex and arXiv, and a notification says how many are verified, differ from the record found, or were not found. Entries with problems are listed with the fields that differ (or the closest match for an entry that was not found), and choosing one opens the `.bib` file at that entry. The same entries show in the Problems panel on their lines in the `.bib` file until the next check. It runs as a cancellable notification. When the project has a local knowledge base, the check also says which papers are in it. The command is in the Command Palette, in the Acadus menu of the overview, in the Acadus menu of the manuscript folder, and as a link in the Overview. Without acadus-kb, the message gives the install command `uv tool install acadus-kb`.
- The MCP tool `acadus_check_citations` returns acadus-kb's report as JSON. Its optional inputs are `bibPath` (default: the first `.bib` file the root document declares), `offline` and `only` (a list of citation keys). The server now has 76 tools.
- The manifest reads the run kinds `r`, `julia`, `matlab`, `octave` and `stata` like `python`: the block's `script` is the producer's script and so a fingerprint input. For `matlab` and `stata`, a `params_style` of `args` or `both` is reported as a problem, since those get parameters as environment variables only. The built-in runner still runs Python only and refuses these kinds with the existing message that points to acadus-exp.
- `acadus_detect_artifacts` and **Register as Producer** find output files in R, Julia, MATLAB/Octave and Stata scripts (`.R`, `.r`, `.jl`, `.m`, `.do`), one line at a time. Register Producer is offered on those files and writes a `run:` block of the matching kind (and raises the manifest to version 2). `acadus_register_producer` and a new producer made by `acadus_declare_artifact` do the same.
- The setting `acadus.languages.mPreference` (`matlab` or `octave`, default `matlab`) decides the run kind written for a `.m` script.

### Changed

- The extension moved to the Acadus monorepo (`github.com/RebelOfDeath/acadus`, folder `vscode/`). The publisher is now `acadus`, so the extension id is `acadus.acadus`, and the license is Apache-2.0 with the copyright of the Acadus contributors.
- Help commands and the About dialog open the guide at `https://acadus.io/docs/`.
- acadus-exp and acadus-kb are installed from PyPI (`uv tool install acadus-exp`, `uv tool install acadus-kb`), and a new project's `requirements.txt` gets the plain `acadus-exp` line.
- Releases are cut by pushing a tag `vscode-v<version>`. The workflow attaches the VSIX to the GitHub release and publishes to the VS Code Marketplace and Open VSX when `VSCE_PAT` and `OVSX_PAT` are set.

### Fixed

- Overleaf sync no longer loses data in three cases that the 0.1.0 notes warned about.
  - A binary file that changed on both sides is no longer read as text. The conflict is reported without content, the local file stays as it is, the Overleaf bytes are saved next to it as `<name>.overleaf.<ext>`, and the review asks to keep the local file or take the Overleaf one as a whole. While it is undecided nothing is pushed, and a decision writes the exact bytes of the chosen side.
  - A push no longer deletes files that exist on Overleaf and were pulled. When the sync root is wider than the manuscript folder (a values file or figure outside it), Overleaf files outside the manuscript folder are now part of the synced set, and a change of the sync root makes the next sync compare without a base, so nothing is deleted by a root change. A file the user deleted locally after a sync is still removed on Overleaf.
  - Every sync starts by resetting the shadow clone (`.acadus/overleaf-shadow/`): a push interrupted between staging and commit, a stale `index.lock` or an open merge no longer makes pulls and pushes fail. Your own files are not touched.
- A binary file that is unchanged on Overleaf and edited only locally is no longer reported as a conflict (the last synced version was compared as decoded text).

### Removed

- The internal records of the port (audits, spikes, the port plan, the parity checklists and the port notes) are no longer in the tree. The tables that tests and code generation read are in `tools/parity/`.

- The ARS (academic-research-skills) integration, so that Acadus has no component under a noncommercial license: the `citation-check` agent role, the `acadus.citations.*` settings and the `acadus.arsConfigured` context key. Initializing a project no longer writes `.claude/settings.json`. **Acadus: Check Citations** and `acadus_check_citations` now run on acadus-kb (see Added).

## [0.1.0] - 2026-11-27

First release of the VS Code port of the Acadus PyCharm plugin. Every feature of the plugin is ported; Open issues and follow-up work are listed in KNOWN_ISSUES.md. Overleaf sync has known data-loss risks with binary files and Overleaf-only root files (OVL-10, OVL-05, OVL-04): keep a copy of the Overleaf project until they are fixed.

### Added

- Repository scaffold: npm workspaces (`core`, `extension`, `webview-ui`, `test-fixtures`), TypeScript, esbuild, vitest, ESLint, Prettier.
- Extension shell: activation on `.acadus/manifest.yaml`, one workspace per folder with a manifest, lazy services, the `Acadus` log channel, and the VS Code implementations of the platform seams (prompts, settings, state, secrets, documents, resources, file events, git changes).
- All commands of the parity checklist with menus, keybindings for the formatting toggles, the Acadus view container with its welcome content, a Get Started walkthrough, and a status bar item.
- `Acadus: Import Settings from PyCharm`, offered once for projects that have `.idea/acadus.xml` or `.idea/acadus-runner.xml`.
- The Acadus MCP server: 76 `acadus_*` tools for agents (provenance, manifest, regeneration, manuscript, settings, Overleaf, references, project setup, knowledge base, ideation, experiments, agents, implementation, trajectory), served over Streamable HTTP on 127.0.0.1 with a bearer token, registered for VS Code's own agents, and given to agent jobs. `Acadus: Connect Agents` registers it with Claude Code (local scope) and Codex; `Acadus: Rotate MCP Token` replaces the token. The setting `acadus.mcp.braveMode` skips the confirmation of tools that run code or publish.
- A `vscode-lm` agent engine for completion jobs, registered while the editor offers a language model.
- Limited support for untrusted workspaces: programs do not start and the executable settings are ignored.
- Guard tests: `packages/core` never imports `vscode`, only `packages/core/src/agents/claudecli/` builds a `claude` command line, and the activation events stay limited.
- Test helpers in `packages/core`: temporary project from a fixture folder, and a scripted fake CLI.
- CI on pull requests and `main`, and a release workflow that attaches the VSIX to a GitHub release.
- PDF viewer on pdf.js: a preview beside `.tex` editors and a custom editor for `.pdf` files (priority option), with lazy rendering, a 96 MB page cache, zoom, page navigation, find, reload without flicker, a banner when the PDF is out of date, forward SyncTeX that follows the caret, inverse SyncTeX on double-click and Cmd or Ctrl and click, and `Acadus: Compile Manuscript` with its result messages and Problems entries.
