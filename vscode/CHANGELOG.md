# Changelog

All notable changes to the extension are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [3.4.0] - 2027-01-01

### Added

- **Slide editor.** **Acadus: Edit Slides** and the link **Edit slides** above each slide open a Beamer deck on a canvas beside its source. You move, resize and type on the slide, and every change is written into the `.tex` file. TeX draws the slides. Elements can appear step by step, tracked values update after a run, and a TikZ picture opens in the diagram editor.
- **Components** in the slide editor: 38 ready-made parts of a talk, such as a timeline, a results table, a marked figure and two sides of a question, chosen from a count of 455 academic talks. They take the colors of the template. Agents insert them with `acadus_slides_edit`.
- **Icons** in the slide editor: the search of the diagram editor over more than 75,000 open icons and logos, online or from offline packs. An icon takes the color of the template and can take the place of a picture. Agents use `insertElement` with an icon and `setIcon` of `acadus_slides_edit`.
- **Acadus: New Presentation** makes a deck from one of ten templates or from your own. Templates of your own are kept in `.acadus/slide-templates` of the project or of your home folder, and the JetBrains plugin shows the same ones.
- **Acadus: Export Slides to PowerPoint**, with text, lists, tables, captions, the line at the bottom and shapes that stay editable, or with a picture of each step. **Acadus: Export Slides to PDF** also makes a handout.
- **Acadus: Present Slides** opens the talk in the browser, with a window for the notes, the next step and a timer.
- Seven tools for agents, `acadus_slides_list`, `acadus_slides_inspect`, `acadus_slides_edit`, `acadus_slides_render`, `acadus_slides_create`, `acadus_slides_templates` and `acadus_slides_export`, and the skill **Slides** in the **Skill Registry**.

### Changed

- A Beamer deck beside the manuscript is a document of its own: it is not taken for the root document, and it compiles by itself.
- An unchanged manifest is read once, so regenerating many producers of a large project takes less time.

## [3.3.0] - 2026-12-27

### Added

- The **Skill Registry** offers five more skills: Figure Options, TikZ Diagrams, Plain Writing, Style Counts and Citation Check. They are the ones of the Claude Code plugin, and adding one copies all its files into `.claude/skills/`.
- **One first question.** The Overview of a folder without a project asks **What do you want to do?** with six jobs: keep numbers current, check references, draw a figure, ask your papers, run experiments, and sync with Overleaf. Each job sets up only itself. **Also available** lists every other feature with what it still needs. In a project the list shows the features you do not use yet.
- **Acadus: Set Up Experiments** offers to install acadus-exp and writes a manifest without a manuscript.
- Initialize finds a manuscript that is already in the folder and keeps its root document. It also adds the Acadus section to `AGENTS.md`.
- **Check Before Submission.** A command that checks the manuscript against the rules of NeurIPS, ICML, ICLR or ACL: page limit, margins, anonymity, required sections, references, leftovers, numbers typed by hand, and values or text rules that do not match the results. One report links to lines and rules, and findings are in the Problems panel. The MCP tool `acadus_submission_check` covers the same for agents. It needs an acadus-kb with `submit-check`.
- **Comment threads on manuscripts.** Select text in a `.tex` file and use **Comment on Selection**, or the `+` in the gutter. Threads show at the text and in the Comments panel, where you reply, edit or delete your own message, resolve and reopen. A comment follows its text, and a thread whose text is gone says so. `@run:`, `@value:`, `@figure:`, `@paper:`, `@commit:`, `@file:` and web addresses are links. The threads are small files under `.acadus/comments/` that Git merges. The MCP tools are `acadus_comments_list`, `acadus_comments_start` and `acadus_comments_reply`. A comment stays with its sentence when you edit it, marked as text changed, with the original text in the thread.
- An **Icons** tab in the diagram editor. It searches open icon sets, with more than 75,000 icons and logos, and inserts an
  icon as TikZ paths with a comment that names its license. Online search is off until you turn it on, and offline packs for
  a field can be downloaded.
- MCP tool `acadus_tikz_search_icons`, and the operation `addIcon` of `acadus_tikz_edit`.
- **Check Text.** A button above `.tex` files and a command that has a model read the paragraphs that use tracked values, about 15 in a call, and propose text rules, with the claims that are already false first. You tick the ones to write. Only paragraphs whose text or values changed are read again. The setting `acadus.rules.findClaims` turns on a check after each save, the MCP tools are `acadus_check_text` and `acadus_apply_rules`, and the new agent role is `text-check`.
- **Text rules.** A comment above a sentence, such as `% acadus:holds mistral_alpha < qwen_alpha`, states what the sentence claims about its values. Acadus tests the rules after every regenerate or propagate and while you edit, without a model call. The editor marks broken rules, the quick fix **Accept Rule** and the command **Acadus: Review Text Rules** record that a person agrees with a rule, and the MCP tools `acadus_check_rules` and `acadus_accept_rules` do the same for agents.
- Eleven blocks in the diagram editor: a data table, a data split, points in classes, a bar chart, a training curve, a search
  grid, a confusion matrix, a distribution, a small neural network, and icons for a language model and a repository. The
  charts are schematic and have no scale.
- **Suggest Wording.** A quick fix on a broken text rule, a button in the notification after a run, and a command. A model proposes a sentence that is true for the new values, together with its rules. Acadus tests the rules on the values before it shows the proposal, and you approve or reject it. The setting `acadus.rules.onBroken` (`flag` by default) can ask for the wording right after a run. MCP tool `acadus_suggest_wording`.
- Job records and `acadus_agent_jobs` count the tokens read from and written to the prompt cache (`cacheReadTokens`, `cacheCreationTokens`).

### Changed

- Compile, Check Citations, Zotero and Overleaf work in a folder that is not an Acadus project.
- **Acadus: Get Started** opens the Overview, and the walkthrough has two steps. The Provenance view appears once a folder has a manifest. The Initialize form asks one question, with the rest under **More options**.
- Approving a rewrite and compiling are optional steps of the checklist.
- A regenerate no longer calls a model for each paragraph that uses a changed value. The text rules find the sentences that became false. `acadus.ai.rewriteOnRegenerate` turns the previous behavior on.
- Calls to the Claude Code CLI for rewrites and text checks leave out your hooks, plugins, skills and `CLAUDE.md` (`--safe-mode`, or `--bare` with an API key), and set an effort and a turn limit. A Claude Code release without these flags is called as before.

### Fixed

- Copying or pasting a `scope` with a `shift` in the diagram editor lost the braces of the shift, and the paper no longer
  compiled.
- Diagram editor and tools: a node whose text or place uses a macro of the paper, such as `\acadusvalue`, is a node again and
  can be edited. It was treated as a loop.
- Diagram editor and tools: a color such as `{rgb,255:red,51;green,136;blue,187}` inside `\tikzset` no longer loses the styles.
- PDF preview: a source line that takes several lines in the PDF is marked on each of them, inside its own column. The
  mark starts at the first word of the source line and ends at its last. It was one band before, which ran into the next
  column or the margin.
- Overleaf sync leaves out `.acadus/` when the manuscript folder is the project folder. It sent the project's records before.
  The next push removes them from the Overleaf project.

## [3.2.0] - 2026-12-23

### Added

- **TikZ diagram editor.** **Acadus: Edit TikZ Diagram** and the **Edit diagram** link above a `tikzpicture` open the figure on a canvas, and **Acadus: New TikZ Diagram** starts one. Draw, connect, move and style elements, insert blocks and starter figures with five color palettes from a side panel that is open from the start, add images, compare with a preview compiled by TeX, and export PDF, SVG, PNG or standalone TeX. Every change is written into the TikZ source as one undo step. The canvas approximates TeX. The engine comes from [TikZ Editor](https://github.com/DominikPeters/tikz-editor) by Dominik Peters (MIT). Settings are under `acadus.tikz.*`. See [Diagrams](https://acadus.io/docs/diagrams.html).
- MCP tools that let agents read and edit TikZ diagrams: `acadus_tikz_list`, `acadus_tikz_inspect` (sizes and positions in cm, and checks for overlaps, small text, figures wider than the column and more), `acadus_tikz_edit` (move, align, connect, restyle and add elements as one change), `acadus_tikz_render` (a PNG of the compiled picture) and `acadus_tikz_import_image`. The server now has 81 tools. The engine stops macros, loops, plots, grids and styles that would expand without end, with a diagnostic. The JetBrains plugin does not have these five.

## [3.1.0] - 2026-12-22

### Changed

- **Acadus: Set Up Literature Knowledge Base** and the other knowledge base commands work in a folder that is not an Acadus project. They used to ask you to initialize one first. The Acadus view links to the set-up in such a folder. The MCP tools `acadus_kb_create` and `acadus_kb_link` no longer need an initialized project either.

## [3.0.0] - 2026-12-21

All Acadus packages now share one version and are released together, starting with 3.0.0. The previous versions were acadus-kb 2.1.0, acadus-exp 0.2.0, the PyCharm plugin 0.2.0 and the VS Code extension 0.1.0.

### Added

- **Acadus: Check Citations** is back, backed by `acadus-kb cite-check` (acadus-kb 3.0.0 or later). It looks up every entry of the manuscript's `.bib` file in Crossref, OpenAlex and arXiv, and a notification says how many are verified, differ from the record found, or were not found. Entries with problems are listed with the fields that differ (or the closest match for an entry that was not found), and choosing one opens the `.bib` file at that entry. The same entries show in the Problems panel on their lines in the `.bib` file until the next check. It runs as a cancellable notification. When the project has a local knowledge base, the check also says which papers are in it. The command is in the Command Palette, in the Acadus menu of the overview, in the Acadus menu of the manuscript folder, and as a link in the Overview. Without acadus-kb, the message gives the install command `uv tool install acadus-kb`.
- The MCP tool `acadus_check_citations` returns acadus-kb's report as JSON. Its optional inputs are `bibPath` (default: the first `.bib` file the root document declares), `offline` and `only` (a list of citation keys). The server now has 76 tools.
- The manifest reads the run kinds `r`, `julia`, `matlab`, `octave` and `stata` like `python`: the block's `script` is the producer's script and so a fingerprint input. For `matlab` and `stata`, a `params_style` of `args` or `both` is reported as a problem, since those get parameters as environment variables only. The built-in runner still runs Python only and refuses these kinds with the existing message that points to acadus-exp.
- `acadus_detect_artifacts` and **Register as Producer** find output files in R, Julia, MATLAB/Octave and Stata scripts (`.R`, `.r`, `.jl`, `.m`, `.do`), one line at a time. Register Producer is offered on those files and writes a `run:` block of the matching kind (and raises the manifest to version 2). `acadus_register_producer` and a new producer made by `acadus_declare_artifact` do the same.
- The setting `acadus.languages.mPreference` (`matlab` or `octave`, default `matlab`) decides the run kind written for a `.m` script.

- The environment identity of a fingerprint is now the one acadus-exp records for a local `bare` run, for producers of kind `r`, `julia`, `matlab`, `octave` and `stata` (`<kind>=<version>` plus `lock=<hash>` of `renv.lock` or `Manifest.toml`) and for `command` producers with a `toolchain` (a `tool<N>` pair for each command). The extension runs the version commands once per session, so upgrading R, Julia, a compiler or a lock file marks the artifacts stale. Python and plain `command` producers keep their identity. Shared test cases generated by acadus-exp check the strings.
- When acadus-exp 0.2.0 or earlier refuses a producer of kind `r`, `julia`, `matlab`, `octave` or `stata`, or a `command` producer with `build` or `toolchain` (the message has `has unknown kind` or `has unknown field`), the error now ends with `This needs acadus-exp 3.0.0 or later. Upgrade with uv tool upgrade acadus-exp.`

### Changed

- The extension moved to the Acadus monorepo (`github.com/RebelOfDeath/acadus`, folder `vscode/`). The publisher is now `acadus`, so the extension id is `acadus.acadus`, and the license is Apache-2.0 with the copyright of the Acadus contributors.
- Help commands and the About dialog open the guide at `https://acadus.io/docs/`.
- acadus-exp and acadus-kb are installed from PyPI (`uv tool install acadus-exp`, `uv tool install acadus-kb`), and a new project's `requirements.txt` gets the plain `acadus-exp` line.
- Releases are cut by pushing a tag `v<version>`, which releases every Acadus package. The workflow attaches the VSIX to the GitHub release and publishes to the VS Code Marketplace and Open VSX through trusted publishing (no token) and to Open VSX when the repository variable `OPENVSX_PUBLISHING` is `true`.
- Runs, Experiments and Zotero start folded, so Overview, Provenance and Issues get more of the sidebar in a new workspace. The Overview shows one row per feature with its links and a short state, and keeps the longer text for the tooltip. The Issues view folds the stale results of a producer into one row. The Runs table fits a narrow sidebar without scrolling sideways.
- Fewer notifications. A notification's message and detail read as two sentences. A regeneration shows one notification per distinct failure (one for acadus-exp missing, however many producers), and leaves out the summary next to a failure when nothing changed. No second PDF out-of-date notification appears while one is open. The acadus-exp missing notification has short buttons that fit: **Install**, **Use built-in runner** and **Settings**.
- A proposed rewrite opens in the review editor, approved or rejected as a whole, and no longer behind a modal dialog that blocked the diff.
- A stale value's problem says which result is out of date, why, and from which producer, with the way to regenerate it (`<id> is out of date: input changed. Its producer is <P>; ...`), as in the JetBrains plugin. The gutter tooltip shows the commit by its short hash and the time it was produced as a local date and time.
- **Open PDF Preview** with no `.tex` editor open opens the folder's root document and its preview.
- The welcome view of a folder without a project has one button (**Initialize Research Project**). The Experiments view says when acadus-exp is missing and offers to install it or use the built-in runner. The `Experiments:` commands that need acadus-exp show in the Command Palette only with the acadus-exp runner. The knowledge base tab leaves Reload and Open in Browser to the editor title bar. The Runner, Execution and LaTeX settings come before the Implementation settings.

### Fixed

- A proposed rewrite of a caption or another command that holds `\acadusvalue{id}` kept a placeholder such as `«P2»` in place of the macro. The masked spans are now put back newest first.
- The status bar item said `Acadus` (up to date) at startup while the Acadus badge counted stale results. It now shows the count of the first staleness pass.
- The MCP server no longer raises an unhandled EPIPE error when it refuses a request body above the size limit while the client is still sending it.
- Overleaf sync no longer loses data in three cases that the 0.1.0 notes warned about.
  - A binary file that changed on both sides is no longer read as text. The conflict is reported without content, the local file stays as it is, the Overleaf bytes are saved next to it as `<name>.overleaf.<ext>`, and the review asks to keep the local file or take the Overleaf one as a whole. While it is undecided nothing is pushed, and a decision writes the exact bytes of the chosen side.
  - A push no longer deletes files that exist on Overleaf and were pulled. When the sync root is wider than the manuscript folder (a values file or figure outside it), Overleaf files outside the manuscript folder are now part of the synced set, and a change of the sync root makes the next sync compare without a base, so nothing is deleted by a root change. A file the user deleted locally after a sync is still removed on Overleaf.
  - Every sync starts by resetting the shadow clone (`.acadus/overleaf-shadow/`): a push interrupted between staging and commit, a stale `index.lock` or an open merge no longer makes pulls and pushes fail. Your own files are not touched.
- A binary file that is unchanged on Overleaf and edited only locally is no longer reported as a conflict (the last synced version was compared as decoded text).

### Removed

- The internal records of the port (audits, spikes, the port plan, the parity checklists and the port notes) are no longer in the tree. The tables that tests and code generation read are in `tools/parity/`.

- The ARS (academic-research-skills) integration, so that Acadus has no component under a noncommercial license: the `citation-check` agent role, the `acadus.citations.*` settings and the `acadus.arsConfigured` context key. Initializing a project no longer writes `.claude/settings.json`. **Acadus: Check Citations** and `acadus_check_citations` now run on acadus-kb (see Added).

## [0.1.0] - 2026-11-27

First release of the VS Code port of the Acadus PyCharm plugin. Every feature of the plugin is ported; Open issues and follow-up work are listed in [Known issues](https://acadus.io/docs/agents/project/known-issues.html). Overleaf sync has known data-loss risks with binary files and Overleaf-only root files (OVL-10, OVL-05, OVL-04): keep a copy of the Overleaf project until they are fixed.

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
