# Acadus Changelog

## [3.4.0] - 2027-01-01

### Added

- **Slide editor.** **Edit Slides**, in the Acadus menu, the popup menus and the gutter of a Beamer file, opens the deck on a canvas beside its source. Every change is written to the `.tex` file as one undo step. Tracked values show with their freshness, and a run that writes new ones updates the slides. A deck can be exported to PowerPoint or PDF, presented in the browser, and its diagrams open in the diagram editor.
- **Components** in the slide editor: 38 ready-made parts of a talk, such as a timeline, a results table, a marked figure and two sides of a question, in the colors of the template.
- **Icons** in the slide editor: the search of the diagram editor over more than 75,000 open icons and logos, online or from offline packs. An icon takes the color of the template and can take the place of a picture.
- **New Presentation** makes a deck from one of ten templates or from your own, which you save from a deck or add from a folder. They are kept in `.acadus/slide-templates` of the project or of your home folder, and the VS Code extension shows the same ones.
- The **Skill Registry** offers the skill **Slides**, with which an agent makes a talk from the paper. Its tools are in the VS Code extension and the `acadus` command line.

### Changed

- A Beamer deck beside the manuscript is a document of its own: it is not taken for the root document, and it compiles by itself.
- `\includegraphics<2->` is recognized when a figure is bound.

### Fixed

- Find Action (Ctrl+Shift+A, or Cmd+Shift+A on a Mac) and other shortcuts of the IDE with Shift work while the canvas of the diagram editor has the focus.
- The page of the diagram editor answers the requests that the browser of PyCharm 2026.3 makes, which the plugin did not implement.

## [3.3.0] - 2026-12-27

### Added

- The **Skill Registry** offers five more skills: Figure Options, TikZ Diagrams, Plain Writing, Style Counts and Citation Check. They are the ones of the Claude Code plugin, and adding one copies all its files into `.claude/skills/`.
- **Suggested wording.** For a sentence whose rule is broken, a model proposes a corrected sentence with the rules that state its new claims, about 15 sentences in one call. Acadus tests each proposal: its rules must hold, and it may add no number, command or citation. You approve each one as a diff, and approving accepts its rules. Use **Suggest Wording** in the warning after a run, the quick fix of a broken rule, or **Suggest Wording for Broken Claims** in the Acadus menu. The setting **When new values break a claim** can ask right after a run, and `acadus_suggest_wording` does the same for agents.
- **Check Before Submission.** An action that checks the manuscript against the rules of NeurIPS, ICML, ICLR or ACL: page limit, margins, anonymity, required sections, references, leftovers, numbers typed by hand, and values or text rules that do not match the results. One report links to lines and rules, and the lines are marked in the editor. The MCP tool `acadus_submission_check` covers the same for agents. It needs an acadus-kb with `submit-check`.
- **Comment threads on manuscripts.** Select text in a `.tex` file and use **Comment on Selection**. The text is highlighted with an icon in the gutter that opens the thread, where you reply, edit or delete your own message, resolve and reopen. The **Comments** tab of the Acadus tool window lists every thread, also those whose text was removed. `@run:`, `@value:`, `@figure:`, `@paper:`, `@commit:`, `@file:` and web addresses are links. The threads are small files under `.acadus/comments/` that Git merges, shared with the VS Code extension. The MCP tools are `acadus_comments_list`, `acadus_comments_start` and `acadus_comments_reply`. A comment stays with its sentence when you edit it, marked as text changed, with the original text in the thread.
- **Check Text.** A model reads the paragraphs that use tracked values and proposes a text rule for each claim it finds. Each rule is tested on the current values, and you tick the ones to write above their sentences. It is in the Acadus menu (the whole manuscript) and in the editor's popup menu of a `.tex` file. A paragraph is read again only when its text or its values changed. The setting **Find claims in the text** can run it after a save. The MCP tools `acadus_check_text` and `acadus_apply_rules` cover the same for agents, the agent role `text-check` picks the engine and model, and `.acadus/text-check.json` is a local cache that git ignores.
- **One first question.** The Overview tab of a project without a manifest asks **What do you want to do?** with six jobs: keep numbers current, check references, draw a figure, ask your papers, run experiments, and sync with Overleaf. Each job sets up only itself. **Also available** lists every other feature with what it still needs. In an Acadus project the list shows the features you do not use yet.
- The actions **Set Up Experiments**, which offers to install acadus-exp and writes a manifest without a manuscript, and **Compile Manuscript**.
- Initialize finds a manuscript that is already in the project and keeps its root document. It also adds the Acadus section to `AGENTS.md`.
- The Overleaf dialog can keep the token for your other Overleaf projects.
- **Text rules.** A comment above a sentence, such as `% acadus:holds mistral_alpha < qwen_alpha`, states a relation the sentence claims between bound values. The rules are tested on the values in the result files, with no model call. The editor marks broken and untestable rules and offers **Accept Rule** on new or changed ones, **Review Text Rules** lists those, and a notification after a run says which claims no longer hold. The MCP tools `acadus_check_rules` and `acadus_accept_rules`, the counts in `acadus_status` and the rule problems in a regeneration report cover the same for agents. Accepted rules are kept in `.acadus/rules.json`.
- An **Icons** tab in the diagram editor. It searches open icon sets, with more than 75,000 icons and logos, and inserts an
  icon as TikZ paths with a comment that names its license. Online search is off until you turn it on, and offline packs can
  be downloaded for a field. The choice and the packs are shared with VS Code and the `acadus` command.
- Eleven blocks in the diagram editor: a data table, a data split, points in classes, a bar chart, a training curve, a search
  grid, a confusion matrix, a distribution, a small neural network, and icons for a language model and a repository. The
  charts are schematic and have no scale.

### Changed

- The Initialize dialog asks one question, with the rest under **More options**.
- Approving a rewrite and compiling are optional steps of the checklist, and Check Citations finds a `.bib` file in a project without settings.
- **The per-paragraph rewrite after a regeneration is off by default.** It called a model once for each paragraph that uses a changed value. Text rules find the claims that need a new wording without a model. **Rewrite paragraphs after every regeneration** in the AI Rewrite settings turns it on again. With the backend **None**, text that repeats an old number is still proposed.
- **Leaner Claude Code calls.** A call without tools leaves your hooks, skills, plugins, MCP servers and CLAUDE.md files out, takes a set number of turns, asks for less thinking and passes its JSON Schema to Claude Code. An older Claude Code without these flags is called without them.
- **Cache tokens** read and written are recorded with each agent job and returned by `acadus_agent_jobs`.

### Removed

- The **Welcome to Acadus** wizard. Its settings are in **Settings > Tools > Acadus**.

### Fixed

- Diagram editor: a node whose text or place uses a macro of the paper, such as `\acadusvalue`, is a node again and can be
  edited. It was treated as a loop.
- Diagram editor: a color such as `{rgb,255:red,51;green,136;blue,187}` inside `\tikzset` no longer loses the styles.
- PDF preview: a source line that takes several lines in the PDF is marked on each of them, inside its own column. The
  mark starts at the first word of the source line and ends at its last. It was one band across the whole page before.
- Overleaf sync leaves out `.acadus/` when the manuscript folder is the project folder. It sent the project's records before. The next push removes them from the Overleaf project.

## [3.2.0] - 2026-12-23

### Added

- **TikZ diagram editor.** A gutter icon at each `tikzpicture` and the actions **Edit TikZ Diagram** and **New TikZ Diagram** open the figure on a canvas next to the source. Draw, connect, move and style elements, insert blocks and starter figures from a side panel that is open from the start, add images, compare with a preview compiled by TeX, and export PDF, SVG, PNG or standalone TeX. Every change is written into the TikZ source and can be undone with the IDE's Undo. The editor needs an IDE with JCEF. The engine comes from [TikZ Editor](https://github.com/DominikPeters/tikz-editor) by Dominik Peters (MIT). The plugin has no MCP tools for diagrams.

## [3.1.0] - 2026-12-22

### Changed

- **Set Up Literature Knowledge Base** works in a project that is not an Acadus project. It used to ask you to initialize one first. The Overview links to the set-up in such a project. The MCP tools `acadus_kb_create` and `acadus_kb_link` no longer need an initialized project either.
- The Overview and the prompt to initialize a research project look for `.acadus/manifest.yaml`. A `.acadus/` folder without a manifest, which linking a knowledge base can create, no longer counts as an initialized project.

## [3.0.0] - 2026-12-21

All Acadus packages now share one version and are released together, starting with 3.0.0. The previous versions were acadus-kb 2.1.0, acadus-exp 0.2.0, the PyCharm plugin 0.2.0 and the VS Code extension 0.1.0.

### Added

- **Check Citations** is back, backed by `acadus-kb cite-check` (acadus-kb 3.0.0 or later). It looks up every entry of the manuscript's `.bib` file in Crossref, OpenAlex and arXiv, and a notification says how many are verified, differ from the record found, or were not found. Entries with problems are listed with the fields that differ (or the closest match for an entry that was not found), and choosing one opens the `.bib` file at that entry. It runs in the background and can be cancelled. When the project has a local knowledge base, the check also says which papers are in it. The action is in the Acadus tool window's gear menu, in the Acadus submenu of the manuscript folder, and as a link in the Overview. Without acadus-kb, the message gives the install command `uv tool install acadus-kb`.
- The MCP tool `acadus_check_citations` returns acadus-kb's report as JSON. Its optional inputs are `bibPath` (default: the first `.bib` file the root document declares), `offline` and `only` (a list of citation keys).
- **Languages.** Register Producer and the MCP tool `acadus_detect_artifacts` find output calls in R (`.R`), Julia (`.jl`), MATLAB or Octave (`.m`) and Stata (`.do`) scripts as well as Python, by reading the script's text, and Register Producer writes the matching `run:` block (`kind: r`, `julia`, `matlab`, `octave` or `stata`) and raises the manifest to version 2. The same applies to `acadus_declare_artifact` and `acadus_register_producer`. The project setting `acadus.languages.mPreference` (**Settings > Tools > Acadus > Languages**, `matlab` by default or `octave`) decides the kind of a `.m` script.
- The manifest parser reads the run kinds `r`, `julia`, `matlab`, `octave` and `stata` like `python`: the block's `script` becomes the producer's script (and an input of its fingerprint), with `interpreter` and `args`. `params_style: args` or `both` on a `matlab` or `stata` producer is reported as a manifest problem, since those take parameters as environment variables only. Fingerprints of existing producers are unchanged.
- The built-in runner refuses these producers with a message that names the language and points to acadus-exp.

- The environment identity of a fingerprint is now the one acadus-exp records for a local `bare` run, for producers of kind `r`, `julia`, `matlab`, `octave` and `stata` (`<kind>=<version>` plus `lock=<hash>` of `renv.lock` or `Manifest.toml`) and for `command` producers with a `toolchain` (a `tool<N>` pair for each command). The plugin runs the version commands once per session, so upgrading R, Julia, a compiler or a lock file marks the artifacts stale. Python and plain `command` producers keep their identity. Shared test cases generated by acadus-exp check the strings.
- When acadus-exp 0.2.0 or earlier refuses a producer of kind `r`, `julia`, `matlab`, `octave` or `stata`, or a `command` producer with `build` or `toolchain` (the message has `has unknown kind` or `has unknown field`), the error now ends with `This needs acadus-exp 3.0.0 or later. Upgrade with uv tool upgrade acadus-exp.`

### Changed

- The plugin's vendor on the JetBrains Marketplace is Acadus (https://acadus.io).
- A UX study led to these changes. The Overview shows one line per feature with its state (`Not connected`, `6 papers`, the template), the longer text as a tooltip, and before initialization only **Initialize Research Project...**. Done checklist steps lose their links.
- The Issues tab folds the stale results of a producer that share a reason into one expandable row (`train: 16 results stale, input changed`).
- The rewrite review dialog says which value changed from what to what and in which file, wraps long lines, counts a series (**Proposed Prose Rewrite 2 of 4**) and offers **Reject Remaining**. The regeneration summary says how many of the proposed rewrites were approved.
- A stale value in the editor says which value, why and from which producer. The gutter tooltip shows the produced date as a date and a short commit.
- Initialize ends with the notification **Acadus is set up in this project** instead of a modal dialog and a "Regenerated 0 producers" summary, and its button reads **Initialize**.
- The **Welcome to Acadus** wizard uses the IDE's font, wraps its text inside the dialog, and shows in the first project that has an Acadus manifest instead of the first project opened after installation.
- Settings name their choices in words (**Claude Code CLI**, **latexmk**, **Say it is out of date**), list Runner, Execution, Languages and LaTeX before AI Rewrite and Agents, and fold Implementation. **Check** tests the LaTeX engine shown in the box, not the saved one.
- With acadus-exp missing, the Experiments tab says so and offers **Install acadus-exp**, **Use the built-in runner** and **Check again**, without the list and its disabled toolbar.
- One **acadus-exp is not installed** notification shows per regeneration (buttons **Install**, **Use built-in runner**, **Settings**), one **Manuscript PDF is out of date** at a time, and no **LaTeX compiled successfully** while the preview is open.
- The inspections are named **Stale or mismatched value or figure** and **Value from a superseded experiment result** in the Acadus group, without a second "Acadus:" prefix.

- The plugin installs in any IntelliJ-based IDE (IntelliJ IDEA, PyCharm, CLion, RustRover, GoLand, WebStorm, DataSpell, RubyMine, PhpStorm), not only PyCharm Professional. The Python plugin is now an optional dependency, and the parts that read Python code (the **Declare as artifact** intention, output detection in Python files, the Python SDK of a module) load from `acadus-python.xml` only when it is installed. Without it, a Python script is still registered and run, and detection in Python scripts reports that it needs the Python plugin.
- A producer's interpreter is the Python SDK of its module or the project (with the Python plugin), else `.venv` or `venv` in the project, else `python3` or `python` on `PATH`. A project SDK that is not a Python SDK (a JDK) is no longer taken for an interpreter.
- `verifyPlugin` checks the plugin against IntelliJ IDEA, PyCharm, CLion and RustRover 2025.3.6, no longer ignores `com.jetbrains.python`, and the CI verify job runs it. `./gradlew testWithoutPython` runs a few tests in IntelliJ IDEA, which has no Python plugin, to check that the plugin loads and works there.
- Acadus is now an open-source project by Roham Koohestani under the Apache License 2.0. The plugin id and Kotlin package are `io.acadus` (were `com.jetbrains.acadus`), the vendor and links point to https://acadus.io and https://github.com/RebelOfDeath/acadus, and the in-IDE help opens the guide at https://acadus.io/docs/. Settings and project files are unchanged; the project settings in `acadus.xml` keep working, but a plugin installed under the old id has to be uninstalled first.
- The install hints for acadus-exp and acadus-kb name the PyPI packages (`uv tool install acadus-exp`), and project setup writes `acadus-exp` to `requirements.txt`.

### Removed

- The ARS (academic-research-skills) integration, so the project can be released under a permissive license: the `citation-check` agent role, the ARS settings, and the ARS entry that project setup wrote to `.claude/settings.json`. Settings saved by earlier versions still load. **Check Citations** and `acadus_check_citations` now run on acadus-kb (see Added).

### Fixed

- After nearly every regeneration a warning said "Failed to parse run record: null" for an older run record. The graph rebuild's read action was cancelled by a write, and the cancellation was reported as a broken record; the rebuild now restarts.
- When the AI rewrite failed (the engine could not start, or its reply was refused), the summary said "AI rewrite checked N passages, no wording change needed". It now says the AI rewrite failed for N passages, as a warning, and the reason is one notification per kind of failure.
- A succeeded agent job no longer reads the API key from the password store to redact its record. On a Linux desktop without a keyring that read logged an IDE error blamed on Acadus.

- A proposed rewrite of a caption or another command that holds `\acadusvalue{id}` kept a placeholder such as `«P2»` in place of the macro. The masked spans are now put back newest first.
- Overleaf sync no longer loses data in three cases.
  - A binary file that changed on both sides is not read as text any more. The conflict dialog asks to keep the local file or take the Overleaf one as a whole, the Overleaf bytes are saved next to the local file as `<name>.overleaf.<ext>` until you decide, and a push sends nothing while the choice is open. The MCP tools report such a conflict as `binary` and resolve it with `keep_local` or `take_overleaf`.
  - A push no longer deletes files that exist on Overleaf and were pulled, when the sync root is wider than the manuscript folder. A change of the sync root makes the next sync compare without a base, so nothing is deleted by a root change.
  - Every sync starts by resetting the shadow clone, so a push interrupted between staging and commit, a stale `index.lock` or an open merge no longer makes pulls and pushes fail.
- A binary file that is unchanged on Overleaf and edited only locally is no longer reported as a conflict.
- A backslash in a generated text value is written as `\textbackslash ` and no longer prints as `\{}` in the PDF.
- The IDE froze for seconds at a time in projects with many files. The tool window computed
  staleness on the UI thread three times per refresh, and each check of a glob input walked the
  whole project again for every artifact. Staleness is now computed once per burst of events in
  the background, a pass walks the project once and keeps file hashes between passes (inputs
  hashes are unchanged under both fingerprint versions), and the Runs and Experiments tabs read
  their files off the UI thread.
- Projects without `.acadus/manifest.yaml` get no background work from Acadus: no graph rebuild,
  staleness pass, compile at startup, or refresh on focus. Focusing the IDE refreshes only the folders of
  declared inputs and artifacts, not the whole project.
- `.tex` files are found once and kept until a file or folder changes, skipping excluded folders,
  `node_modules`, and virtualenvs, so compiles, SyncTeX, and graph rebuilds no longer walk the
  project each time. Writes under `.acadus/` other than the manifest no longer rebuild the graph,
  and a rebuild on a background thread gives way to typing.
- PDFs load off the UI thread, render on one thread per preview, and the page cache is capped at
  192 MB. Forward SyncTeX reads the caret on the UI thread and skips a line it has just synced.

- A compile whose bibliography step failed was reported as successful: latexmk still writes a PDF
  when biber or bibtex fails, so every citation was silently undefined. A biber or bibtex failure
  is now a compile error that quotes the tool's own error line (from latexmk's output or this
  run's `.blg`). `acadus_check_environment` also checks biber and bibtex.
- On macOS with Xcode 27, TeX Live's universal biber cannot start (its self-extraction uses
  `lipo -extract_family`, which that lipo rejects). With the `latexmk` engine, Acadus now makes a
  thin copy of biber with `lipo -thin` once, checks that it runs, caches it under
  `~/Library/Caches/Acadus/biber/`, and compiles with it first on latexmk's PATH, so biblatex
  projects build without a `.latexmkrc`. Other platforms, other engines, a non-universal biber,
  and bibtex projects are unaffected.
- The plugin installs on 2026.3 IDEs again (build 263). `untilBuild` was `262.*`, so PyCharm 2026.3 marked
  Acadus incompatible; it is now `263.*`. On 2026.3 the agent tools that ask before acting (creating
  or syncing a knowledge base, checking a target) ask with Acadus's own prompt, since the MCP Server
  plugin moved its prompt where other plugins cannot call it; brave mode still skips the question.

## [0.2.0] - 2026-10-31

### Added

- Producers run through acadus-exp, with the built-in runner as a fallback the person chooses. **Settings >
  Tools > Acadus > Runner** sets the runner per project (and a default for every project): `acadus-exp`
  (default) or `built-in`, plus the acadus-exp executable (found on `PATH`, in `~/.local/bin`, or in the
  project's `.venv/bin`, and shown on the page). Regenerate hands the producer to `acadus-exp -q run PRODUCER
  --detach` behind a small `ProducerRunner` interface that the built-in runner implements too, polls
  `status`, streams `logs`, cancels with `cancel`, and maps the final record to the same result that propagation,
  fingerprints, and staleness already read. When acadus-exp is selected and missing nothing runs: a notification
  (and the result an agent gets) offers **Install acadus-exp** (`uv tool install`, or the command to copy) and **Use the
  built-in runner**, and the setting never changes without that click. See [Running producers](docs/running.md).
- The agent job layer. Every model or agent call is now a job (`AgentJob`: role, kind, prompts,
  workspace, permission profile, MCP servers, output schema, limits) that the project service
  `AgentService` runs on an engine. Engines register under the extension point
  `com.jetbrains.acadus.agentEngine`; `claude-cli` is the first, and it is the only code that builds a
  Claude Code command line (a test guards that). The service picks engine and model from a role table
  (**Settings > Tools > Acadus > Agents**, or `acadus.agents.*` in `.acadus/acadus.conf`), refuses a
  job the engine cannot satisfy with the reason, applies one timeout and cancellation behaviour,
  checks a structured reply against its JSON Schema (a small subset: `type`, `required`, `properties`,
  `enum`, `items`), and writes `.acadus/agent-jobs/<job id>.json` for each job, without prompts or
  keys. Nothing switches engine on its own: an engine that is missing or cannot start fails the job
  with a message that names it. Rewrites and template migration run as
  `rewrite` and `template-migration` jobs with the same Claude Code flags as before,
  and the settings from before roles existed still decide the `rewrite` role. Prompts that ship with
  the plugin are versioned templates (`prompts/<id>/v<version>.txt`); the rewrite system prompt and the
  template migration prompt moved there unchanged. The Claude CLI **Validate** button and
  `acadus_check_environment` call the engine's `check()`.
- Two more agent engines, enforced permission profiles, and agent tools. The `openai-compatible` engine
  (completion jobs on any OpenAI chat-completions endpoint) replaces the HTTP rewrite backend: HTTP rewrites
  are now `rewrite` jobs, with the same endpoint, model, key and timeout settings, retries on 429 and 5xx,
  JSON Schema replies that step down from `json_schema` to `json_object` to plain text when the endpoint
  refuses a format, and no key or URL path in any message or job record. The `codex-cli` engine runs jobs with
  `codex exec --json` (sandbox from the profile, MCP servers, streamed events, a **Codex CLI path** setting).
  `claude-cli` now enforces profiles with `--disallowedTools`: read only denies `Edit`, `Write`,
  `NotebookEdit` and `Bash`, and edit workspace denies `Bash`, so the template migration can no longer run
  commands. **Settings > Tools > Acadus > Agents** has engine pickers, the program paths and a **Check**
  button for each engine, and the Claude CLI path moved there from AI Rewrite. New tools
  `acadus_agent_jobs` and `acadus_agent_engines` list recent jobs and the engines. `ClaudeCliBackend` is
  now `AgentJobRewriteBackend`, and `OpenAiHttpBackend` is gone.
- The idea trajectory: one timeline for an idea across acadus-kb and the project. It joins what `acadus-kb ideation
  trajectory` returns (versions, accepted literature grounding, sessions, related ideas, results with their experiment
  and runs, status proposals) with the plans in `.acadus/plans/`, the implementation records, the experiments whose
  `tests` name the idea, and the run records that name it. An implementation, an experiment, or a run seen on both sides is
  one event. Open it from **Tools > Acadus > Idea Trajectory**, the Trajectory button of the Knowledge Base tab, a plan
  or implementation record banner, the project view on a plan, record, or experiment file, the Experiments tab, or the
  `acadus_idea_trajectory` tool. Rows filter by kind and version, and open the paper, the file, the experiment, the logs, or the commit range diff.
- **Discuss this result**, offered after a result is recorded (from the Experiments tab and from the
  `acadus_record_result` and `acadus_record_experiment_result` tools), starts an ideation session in the knowledge base
  about it and opens it. acadus-kb cannot seed a session yet, so sending the result as the first turn, which calls a model,
  asks first and shows acadus-kb's estimate. The `acadus_discuss_result` tool does the same with the same confirmations.
- Implementation: from an idea in the knowledge base to code on a branch. **Plan from idea** (menu,
  knowledge base tab button, `acadus_plan_idea`) drafts `.acadus/plans/<id>.md` with a `plan` job and
  the prompt `plan/v1`; **Approve plan** (banner, menu, `acadus_approve_plan`) is the person's
  decision. **Implement plan** (`acadus_implement_plan`) creates the branch `acadus/<plan id>` in a
  worktree outside the project, writes the `acadus-implementation/1` record (acadus-exp owns the
  format; tests validate against a vendored schema), runs an `implement` job (agentic, edit and run,
  `implement/v1` system prompt, time and cost limits, acadus-exp over MCP, and acadus-kb read only for engines that can deny tools by name), and
  checks the definition of done in the worktree: `manifest-valid`, `producer-declares-tests`,
  `smoke-run`. Cancelling marks the record `abandoned`. Proposals drafted from the agent's summary
  (`ideation-edit`, `ideation-suggest`) are filed through the acadus-kb CLI (`ideation suggest`, `ideation propose-edit`) only after you confirm
  each one. Review opens the branch diff against the base commit; a merged branch is offered as
  **Mark plan implemented**. New settings: worktree folder, limits, and MCP servers. New tools:
  `acadus_plans`, `acadus_implementation_feedback`, `acadus_review_implementation`,
  `acadus_mark_plan_implemented`, with the three above.
- Run record version 2, the format acadus-exp specifies in its [Run format](https://github.com/JetBrains-Research/acadus-exp/blob/main/docs/run-format.md) page.
  The built-in runner writes `schema_version: 2` and `runner: built-in`, a `state` and `state_history`
  (`running` from the start of the command, then `finished`, `failed`, or `cancelled`), `fingerprint_version`,
  `environment_identity`, `command`, `cwd`, `host_name`, `started_at` and `ended_at`, the hashes of the exact
  stdout and stderr bytes, and for a dirty run a `patch_hash` over the uncommitted changes of tracked files and
  the files the producer uses that git does not track. The record is replaced atomically. Records from before
  still read, with the documented defaults, and are not rewritten. Unknown keys are kept.
- `acadus-run/2` exports, with the run's runner, state, and environment, the fingerprint's version and patch
  hash, and stable refusal codes (new: `not-finished`, for a run that is still going or lost). `acadus_export_run`
  takes an optional `format`, and `acadus_record_result` exports `/2` and falls back to `/1` when
  acadus-kb answers that it does not know the format. The `/1` export is unchanged.
- Manifest version 2: `run:` (kinds `python` and `command`), `params`, `params_style`, and `target`. The plugin parses and
  keeps them, runs a `python` block on either runner, and runs a `command` producer only through acadus-exp (the
  built-in runner refuses it with a message). The JSON schema and [manifest documentation](docs/manifest.md#version-2)
  cover it, and the plugin's own manifest writes keep every key.
- Agent tools: `acadus_regenerate` and `acadus_regenerate_all_stale` follow the runner setting and take a `target`
  (and `params` for the first); each run in the report says its runner, run id, state, and failure code.
  `acadus_targets` lists the targets and `acadus_check_target` runs a target's checks. `acadus_list_producers` shows the
  run kind, target, and parameter names.
- A target picker. With acadus-exp, Regenerate asks for a target when more than one is configured, preselecting the
  producer's `target:` or the default and remembering the last choice per producer in the workspace file. **Check
  target** shows each `acadus-exp targets check` result. The Provenance tab's context menu has **Regenerate on
  Target…** and **Check Target…**.
- Runs survive an IDE restart. On project open the plugin asks acadus-exp for the runs in progress and follows each in
  a background task with Cancel in the task view; when one ends a notification says how and offers to propagate a
  finished run's outputs.
- The Runs tab shows state (`queued`, `running`, `finished`, `failed`, `cancelled`, `lost`), runner, target, and
  scheduler detail (acadus-exp's `scheduler_state` and `scheduler_detail`, or any key with `slurm` or `pending` in its
  name), and its context menu has **Cancel Run** and **Refresh Status**. A remote host that cannot be reached while
  a run is watched is a connection problem, not a failure: the run is left alone and polling goes on.
- The Experiments tab. With acadus-exp it lists the experiments of `.acadus/experiments/` (state, progress bar,
  idea tested, problems), shows the selected one's planned runs and a comparison of its configurations (mean ± std,
  n, min, max, failed and cancelled counts, sortable), and runs one after a `--dry-run` plan and a target pick,
  cancels, aggregates, opens the experiment file and a run's logs. Running experiments are followed in the
  background and found again on project open from their state files. See [Experiments](docs/experiments.md).
- Promote a number into the manuscript from the comparison (a configuration's mean, std, min, max, or n from
  `aggregate.json`, or one run's value): a value artifact on an `<experiment>_summary` producer plus
  `\acadusvalue{id}` at the caret. The inspection "value from a superseded experiment result" warns when a newer
  finished run of the same configuration exists, with the quick fix "Update to the latest result".
- `acadus_experiments`, `acadus_experiment_status`, `acadus_experiment_compare`, `acadus_run_experiment`,
  `acadus_cancel_experiment`, and `acadus_record_experiment_result` agent tools. The last, and **Record Result** in the
  tab, runs `acadus-exp experiment export` and the printed `acadus-kb ideation result add`, with fallbacks for an
  acadus-kb that reads neither the experiment bundle nor `acadus-run/2`.
- `./gradlew expIntegrationTest` (opt-in, not part of `check`) runs the real acadus-exp on a tiny project and compares
  its record and inputs hash with the plugin's own.
- `RunFormatFixturesTest` runs acadus-exp's shared fixtures (fingerprints, values, canonical JSON, git, records,
  and exports) against the plugin's code, so both implementations are held to the same cases.
- The run-to-idea link for acadus-kb's ideation extension ([Ideas and results](docs/ideation.md)).
  A run record now has a `run_id` (the file's prefix, as before) and the fingerprint as it was after
  that run: `inputs_hash`, `outputs_hash`, the full `produced_at_commit`, `produced_at`,
  `produced_dirty`, and `in_git`. Older records still read. A producer can declare `tests` in the
  manifest (`idea`, `version`, optional `kb`), validated with the manifest's other fields. **Export
  Run for acadus-kb** in the Runs tab, and the agent tool `acadus_export_run`, write
  `.acadus/exports/<run id>.json` in the `acadus-run/1` format. The agent tool
  `acadus_record_result` exports the run and runs `acadus-kb ideation result add` on a knowledge
  base in a local folder, behind a confirmation that names the idea version. The graph's
  seven-character commits are unchanged. A run is dirty when its script or an input is untracked or
  ignored, the commit comes from the repository that holds the script, outputs the run did not write
  have no hash, runs of one producer take turns, and `.acadus/exports/` is ignored by the plugin's
  file watcher and in new projects' `.gitignore`. The manifest may name the project (`project:`) for
  exports, and `python -m acadus.runner emit-manifest` keeps a producer's `tests`.
- Org servers and shared knowledge bases (acadus-kb 2.0.0), for projects that choose them. A
  project's knowledge base can be reached as a **local folder** (as before), through a **command**
  prefix such as `docker exec -i NAME` or `ssh HOST`, or as a **server** connection (address,
  knowledge base slug, access token). In Settings > Tools > Acadus > Literature Knowledge Base,
  sign in to a server with **Test connection** (calls `/api/me`), list the knowledge bases the
  token can read, and subscribe the personal knowledge base to some: the plugin appends
  `[[upstreams]]` tables to its `acadus-kb.toml` (acadus-kb has no command for it) and has
  `acadus-kb upstreams` re-read the file, restoring it if acadus-kb refuses. Access tokens are
  kept in the IDE's password safe like Overleaf tokens (key `acadus.kb.pat:<server address>`) and
  reach acadus-kb only through the environment variable each subscription's `token_env` names,
  never an argument. A server that answers 401 is flagged in the settings, the stored token is
  kept, and the message says to enter a new one.
- A hosted knowledge base opens in the editor tab at `<server>/kb/<slug>/`, with
  `Authorization: Bearer` added for the server's origin only (https, or http to localhost). New
  actions: **Open Subscribed Knowledge Base…** and **Pull Subscribed Knowledge Bases**.
- Agent tools `acadus_kb_pull` and `acadus_kb_contribute`; `acadus_kb_status` reports the
  connection, the subscriptions and their last pull, and the server (never the token);
  `acadus_kb_open` takes a `subscription`. `acadus_kb_contribute` tells the agent when the
  installed acadus-kb has no `contribute` command.
- acadus-kb 1.1.0 stays the minimum for one local knowledge base. A server connection or a
  knowledge base with `[[upstreams]]` needs 2.0.0, and the message says so.
- An optional literature knowledge base per project, built by acadus-kb 1.1.0 or later. Create
  one in `literature/` (configurable as `acadus.knowledge-base.path`) or link an existing one,
  browse it in an editor tab (the acadus-kb web UI, on a server shared by the projects that use
  it and stopped when no tab shows it), and add papers or sync with acadus-kb's cost estimate
  shown first and a per-run budget. Setup gives Claude Code in the project the acadus-kb skill,
  the knowledge base's MCP server at local scope (so another open project never sees it), and a
  `CLAUDE.md` section. Agents on the IDE's MCP server get nine `acadus_kb_*` tools, and
  `acadus_status` reports the knowledge base. See `docs/knowledge-base.md`.
- An Overview tab, first in the Acadus tool window: where the project stands (artifacts,
  producers, bindings, what is stale, the PDF), the Get Started checklist, and every area of
  Acadus in one line each with the action that starts it and a link to its documentation.
- In-IDE documentation: **Help > Acadus Documentation**, a help button in the tool window's
  header that opens the page for the open tab, F1 on every tab, and a docs link at the top of
  Settings > Tools > Acadus.
- Documentation screenshots in the Material Theme UI GitHub Dark theme, and a gallery on the
  docs home page. `./gradlew screenshotIde` starts the themed sandbox (PyCharm 2026.2 with the
  Robot Server plugin) and `src/screenshotUiTest/driver/shoot_docs.py` captures them.
- The iris-classification example now uses every feature: the ICML template, two producers
  (one with the `kind: values` shorthand), citations, agent skills, and a six-paper
  knowledge base in `literature/`.

### Changed

- An implementing agent gets acadus-kb as `serve mcp --read-only` for every engine, with no tool denied. An acadus-kb
  without that mode keeps the earlier rule (`claude-cli` only, write tools denied, a warning for other engines).
- Fingerprint version 2. The inputs hash holds an environment identity (`python=<version>`, plus
  `lock=<hash>` when the project has a `uv.lock`, `poetry.lock`, or similar lockfile) instead of the interpreter's
  path, so the same inputs give the same hash on any machine. Globs use a fixed ignore list and do not enter
  symbolic links to folders, value formats are applied under `Locale.ROOT` (a machine set to a language
  with a decimal comma no longer changes a hash), and the params and seed sections are in place for
  acadus-exp's records. A format whose conversion the run format does not fix (`%e`, `%g`, `%s`) still renders in the
  manuscript but its artifact gets no output hash. `graph.json` fingerprints record `fingerprintVersion`; one
  without it is version 1 and is checked under version 1's rules, so an upgrade marks nothing stale, and each
  producer moves to version 2 the next time it runs. A fingerprint of a version this build does not know is
  stale with the reason `FINGERPRINT_VERSION`.
- The run format fixtures are acadus-exp's corrected ones. A version 1 record's `env_signature` reads as the
  environment identity `lock=<deps_hash>;python=<version>` (it was `deps=`), a value format with the `#` flag in
  any conversion, the `<` flag, an argument index, `%t`, or `%T` is refused for the output hash like `%e` and `%s`
  (the manuscript still shows the value), and the git cases include a staged change and a staged new file.
- The Runs tab says `finished` where it said `succeeded`, to match the run state, and has Target and Detail columns
  in place of Environment.
- Initialize Research Project, the New Project wizard, and `acadus_initialize_project` add
  `acadus-exp @ git+ssh://git@github.com/JetBrains-Research/acadus-exp.git` to `requirements.txt` instead of
  `acadus-provenance`, and leave a `requirements.txt` that already names acadus-exp alone. The example projects moved
  from `python/examples/` to `examples/`.
- A script's stdout and stderr go straight into the run's `.out` and `.err` files, so the logs hold exactly the
  bytes the command wrote.
- A run counts as the producer's last successful run when its record says `finished`. A record that still says
  `running` is not one.
- Every action is under **Tools > Acadus**, in sections, in place of ten loose entries in the
  Tools menu and a group that was attached to no menu at all.
- The tool window uses header tabs (Overview, Provenance, Issues, Runs, Zotero) in place of a
  nested tab strip that wrapped into two rows and reordered them on every click. Issues
  combines stale artifacts, unbound artifacts, undeclared ids, and manifest problems;
  Provenance and Runs have icons, inline staleness, and readable times. Overleaf moved into the
  Overview and the skill registry into its dialog.
- The Zotero tab is one view: the collection tree, the selected collection's items (or a
  search's results) with authors, year, and DOI and a check on those already in the `.bib`
  file, and the `.bib` file's references below with conflicts marked. Header buttons replace the
  rows of buttons, and an unreachable Zotero says so with Retry and the connection settings.
- About Acadus has one Close button and the IDE's font; the integration groups in Settings are
  collapsible; the knowledge base tab's toolbar buttons are labeled.
- The documentation follows the acadus-kb docs: `README.md` is the overview and 13 pages in
  `docs/` replace the 20 earlier ones (installation and quickstart became Getting started; the
  LaTeX guide joined Manuscript; Zotero references became References; the FAQ joined
  Troubleshooting). `site/build.py` renders them into a site in acadus-kb's typography, which
  `.github/workflows/docs.yml` publishes to `gh-pages`, and both sites link to each other.
  In-IDE help topics point at the new pages.

### Fixed

- The inspection for stale or unknown artifacts now fires on `\acadusvalue{id}` in TeXiFy's PSI (it matched one token, and
  the macro is a command element of several).
- acadus-exp's run record of an `experiment aggregate` (it carries `aggregate_of`) is no longer read as a producer, so
  its `aggregate` artifact no longer clashes between experiments.
- A producer whose script was written outside the IDE turned stale right after regenerating,
  since the script was missing from the VFS when its fingerprint was recorded.
- A failed LaTeX compile reported latexmk's uninformative last line; it now shows the TeX error
  with its line number and has a Show log button.
- A fresh clone of a venue-template project looked like a plain one (the template is a per-user
  setting), so template migration started from the wrong template. The template is now read
  from the venue files when the setting says plain.
- The Initialize dialog's preview listed files that already exist as new, and ignored checkbox
  changes. Sections appended to an existing `CLAUDE.md` now get a blank line before them.
- Got It tooltips raised an error at every startup when their tab was not showing.

### Removed

- The `acadus-provenance` Python package (`python/`). It moved to acadus-exp as `acadus_exp.artifact`, and
  `import acadus` keeps working there through a deprecated shim. `ACADUS_PROJECT_ROOT` is still set for every run.

### Added — LaTeX Support (P0)

- LaTeX binding parser: `% acadus:figure id=X` comments, `\includegraphics[acadus=X]` optional-arg keys, `\acadusvalue{id}` macros
- Generated values file: `acadus-values.tex` with `\def\csname acadus@id\endcsname{value}` — propagation rewrites only this file, never the author's `.tex`
- `acadus.sty` companion package: `\acadusvalue`, `\acadusfigure` macros; documents compile with or without the plugin
- Multi-file support: `\input`/`\include` resolution with cycle detection
- Root document detection: `% !TEX root` magic comment and `\documentclass` search
- Vector figure support: PDF, PGF, EPS content hashing and staleness detection alongside PNG
- LaTeX compilation integration: latexmk/pdflatex/xelatex/lualatex via configurable engine
- LaTeX log parser: extracts errors, undefined references/citations, overfull boxes
- Compile-after-propagate option
- LaTeX toolchain in provenance fingerprint
- AI rewrite LaTeX protection: masks math (`$...$`, `\(...\)`, `\[...\]`, environments), commands, citations (`\cite`, `\parencite`, `\textcite`), references (`\ref`, `\cref`), and `\acadusvalue` macros before sending to AI; restores verbatim after
- Math-mode exclusion: never requests rewrite of fully-math sentences
- LaTeX gutter markers and stale artifact inspection (requires TeXiFy IDEA)
- Optional TeXiFy IDEA dependency with split config (`acadus-texify.xml`)
- LaTeX settings: engine selection, root document, generated values path, compile-after-propagate toggle
- Mixed-format support: same provenance graph backs both `.md` and `.tex` manuscripts
- Example LaTeX project (`acadus-demo-latex`)
- LaTeX golden path acceptance test
- 113 total tests (64 new for LaTeX)

## [0.1.0] - 2026-10-03

### Added

- Acadus tools for AI agents on the IDE's built-in MCP server (`acadus_*`, 44 tools in eight
  toolsets, `src/main/kotlin/com/jetbrains/acadus/mcp/`). An agent connected to the IDE can
  inspect provenance, declare artifacts, regenerate, review prose rewrites, compile, sync with
  Overleaf, manage Zotero references, migrate templates and change settings. Review dialogs
  become propose/apply call pairs; running code and pushing to Overleaf ask the user first
  unless MCP brave mode is on; secrets are write-only. Registered through an optional
  dependency on `com.intellij.mcpServer` (`acadus-mcp.xml`). See `docs/agents.md`.

### Changed

- kotlinx-serialization is no longer bundled; the plugin uses the IDE's copy, which the MCP
  Server plugin's API is typed against. It is compiled against 1.8.1, the line PyCharm 2025.3
  ships, with `-Xjvm-default=all`, so generated serializers no longer call the deprecated
  `GeneratedSerializer.DefaultImpls` bridge (92 deprecated-API usages in the Plugin Verifier
  report for 2025.3 down to none).
- The generated values file path is now a per-project setting read in one place
  (`AcadusProjectSettings.generatedValuesPath()`). The IDE-wide copy only seeds new projects.

### Fixed

- Settings > Tools > Acadus saved project fields (manuscript root, Overleaf remote, Zotero
  options and more), the AI API key, and the Test connection / Sync now buttons to whichever
  project happened to be open first, not the one whose settings dialog it was. With several
  projects open, the wrong project was changed. The default project's settings no longer
  receive project fields at all.
- The values file was written to the IDE-wide path but read back from the project path by PDF
  sync and Overleaf sync, and from a hardcoded `acadus-values.tex` by the binding parser, so a
  custom path broke value rendering and stale detection. All of them now use the project
  setting, and nested paths create their missing folders.
- The **LaTeX root document** setting was ignored when choosing what to compile and
  resolve the `.bib` file against (`LaTeXProjectService.findRootDocument`). It now wins over
  detection whenever the file exists.
- A printf-style value format such as `%.4f` rendered with 2 decimals; it now goes straight to
  `String.format`.
- The agent skill scaffolded into projects documented a `csv:<col>:<row>` selector and an
  "omitted selector reads the whole file" mode, neither of which exists. It now shows the real
  `csv:col=<name|index>,row=<index|last>` syntax and that value artifacts need a selector.
- The manifest JSON schema rejected the producer-level `values:` shorthand that the parser
  accepts and the scaffolded skill recommends, and required `artifacts` even on a producer that
  only uses `values:`.
- `\includegraphics[acadus=<id>]{…}`, which the binding parser and the scaffolded skill both
  accept, failed to compile with "keyval Error: acadus undefined". `acadus.sty` (now v0.1.4,
  refreshed in existing projects on the next compile) defines the key.
- User docs brought up to date with the code: the MCP tools, settings labels, scopes, ranges and
  defaults, the AI configuration layering, selector and format syntax, root-document resolution,
  the values file path, Overleaf push behavior and exclusions, the tool window tabs, and editing
  shortcuts. Removed claims of a gutter quick fix, a "Compile to preview" button, an `out/` log
  folder, an "Acadus" action menu, and selector-less values reading the whole file.
- The Overleaf git token no longer goes into the remote URL passed to `git fetch`/`git push`,
  where it was visible in the process list and repeated in the error message that is logged and
  shown when a sync fails. An inline credential helper now reads it from the git process's
  environment (`OverleafSyncAdapter.credentialHelperArgs`).
- Pasting an authenticated `https://git:<token>@git.overleaf.com/<id>` URL into the Overleaf
  connect dialog with the token field left blank now stores that token instead of dropping it.
- The HTTP rewrite backend now uses the endpoint, model, and Claude CLI path from Settings. The
  bundled `reference.conf` always supplied a value, so Settings was never consulted and
  paragraphs went to OpenRouter even with a local endpoint configured. A value set in
  `.acadus/acadus.conf` or `~/.acadus/acadus.conf` still takes precedence. `reference.conf` no
  longer ships a default endpoint, so an unconfigured HTTP backend degrades to substitution
  instead of sending prose and API keys to a provider nobody chose.
- Declare Artifact and Register as Producer no longer replace a manifest they can't parse with
  one holding only the new entry. The write is aborted with an error dialog naming the problem,
  and the manifest is left as it was (`ManifestWriteService.ManifestUnreadableException`).
  Their success dialogs now list id collisions, where they used to fire an unrelated
  "Regenerated 0 producers" balloon, and the copied anchor uses the suffixed id actually written.
- A successful run no longer erases a producer's `interpreter`, `args`, `env`, and `cwd`. Run
  records used to replace the manifest's producer wholesale; the manifest now stays
  authoritative, and a run record only adds artifacts and inputs the manifest doesn't declare.
- An unreadable `.acadus/graph.json` no longer wipes every fingerprint. Entries are read one at
  a time, the file is copied to `.acadus/graph.json.corrupt` before it is overwritten, and the
  loss is reported.
- Manifest and run-record parse errors, unreadable manuscript files, and dependency cycles
  between producers are now shown in a notification (`ProvenanceGraphService.problems`). They
  used to be computed on every rebuild and then discarded, and cycles silently fell back to
  manifest order.
- `manifest.yaml` and `graph.json` writes now replace the existing file on Windows, where
  `File.renameTo` fails when the target exists.
- Producers using the default `interpreter: project` now get their `args`, `env`, and `cwd`.
  They used to run through a script-only path that dropped all three. The script path is now
  resolved against the project root, so it is found when `cwd` points elsewhere.
- Regenerate All Stale stops as soon as a run is cancelled, and no longer runs producers
  downstream of one that failed, timed out, or was cancelled; those are reported as not run.
- A timed-out or cancelled run is reported as such, in its notification, its run record
  (`timed_out`, `cancelled`), and the Runs tab, where it used to look like an ordinary failure
  with a meaningless exit code.
- Switching the LaTeX engine no longer marks every artifact stale, and a producer's declared
  interpreter (or its module's SDK) now counts toward its staleness in place of the project SDK.
  Fingerprints recorded before this change are still accepted until their producer next runs.
- Propagate from Current Outputs now records whether the working tree was dirty.
- Run records and their logs no longer overwrite each other when a producer runs twice in the
  same second. The Python helper now writes its record under the project's `.acadus/runs/` when
  the script runs from a subdirectory, stores the script path relative to the project root, and
  no longer puts colons (invalid on Windows) in record file names.
- The Get Started checklist links (Initialize, Register, Regenerate) now run their actions. They
  passed an empty data context, so every action returned before doing anything. Register now
  asks which Python script to register, since the action needs one selected.
- Explain Freshness can now be opened: right-click an artifact in the Stale Artifacts tab, or a
  producer or artifact in the Provenance Graph tab. The dialog now also lists each artifact's
  staleness reason. Double-clicking a Stale Artifacts row opens the artifact's binding in the
  manuscript, as that tab's tip already promised, and its context menu also offers Propagate
  from Current Outputs.
- User docs no longer describe features that don't exist: a Bind as Value action, regeneration
  from the gutter icon, a Citations tab, an Acadus main menu, a PDF Go to Source menu, and
  `\acadusvalue` completion. They now give the supported IDE range
  (2025.3 through 2026.2), and installation from a GitHub release in place of Marketplace.

## [0.0.1-alpha.4] - 2026-08-27

### Added — LaTeX editor formatting shortcuts

- Keyboard shortcuts for inline text styling in `.tex` files: Ctrl/Cmd+Shift+B for bold
  (`\textbf{}`), Ctrl/Cmd+I for italics (`\textit{}`), Ctrl/Cmd+U for underline
  (`\underline{}`), and Ctrl/Cmd+Alt+Shift+R for links (`\href{url}{}`). Bold and Link
  aren't on the plain letter shortcut because every combination on B and K is already
  claimed by an always-enabled built-in action (Go to Declaration on B; Commit, Push, and
  Bookmarks on every modifier combination of K), which would otherwise silently win over
  the Acadus action every time. Running the same shortcut again anywhere inside an
  already-wrapped span — whether or not anything is still selected — reverts it back to
  plain text instead of nesting another wrap around it, by scanning outward with balanced
  brace matching rather than requiring an exact-boundary reselection
  (`LatexInlineStyleAction`, `LinkToggleAction`). Also available from the editor's
  right-click menu.

## [0.0.1-alpha.3] - 2026-08-10

### Added — Zotero integration (M03.01)

- Connect a project to Zotero's local desktop API — no account or API key needed. The personal
  library plus every group library the account belongs to are discovered automatically
  (`ZoteroAdapter.fetchLibraries()`) and browsable side by side, the way Zotero's own sidebar shows
  them, instead of one library chosen exclusively up front. Configurable from Settings > Tools >
  Acadus > Zotero Library
- New **Zotero** tab in the Acadus tool window (also reachable from Tools > Acadus > Zotero
  Library…), with **Search** (library picker plus query, add to bibliography, open in Zotero) and
  **Browse** (the real collection tree per library — folders and sub-folders, fetched live; select
  one to list its items, **Add Selected** or **Add All in Collection** to bulk-import a whole
  folder) sub-tabs, plus a tracked-references list with removal and conflict review
  (`ZoteroReferencesPanel`)
- Non-destructive `.bib` synchronization: Acadus only ever touches the exact entry it wrote for a
  tracked reference, so hand-written entries and ones from other tools round-trip untouched
  (`BibFileParser`, `BibSyncService`). The `.bib` file resolves relative to the LaTeX root
  document's own directory (falling back to the manuscript root, then the project root), matching
  where a relative `\bibliography{}`/`\addbibresource{}` command and `latexmk`'s own working
  directory actually look for it
- Conflict detection and resolution: each tracked reference is fingerprinted against the exact text
  Acadus last wrote, so a hand edit, an Overleaf pull, or a teammate's commit is surfaced as a
  reviewable conflict instead of being silently overwritten or silently accepted while Acadus's
  record quietly goes stale. **Resolve Conflicts…** reuses the same hunk-level review built for
  Overleaf pull conflicts, at whole-entry granularity
- A status warning when the manuscript never actually declares `\bibliography{}` or
  `\addbibresource{}` for the synced `.bib` file, so a missing declaration doesn't fail silently at
  compile time (`LaTeXBibliographyCheck`)

### Added — Skill Registry

- New Skill Registry: a curated, searchable set of Claude Code skills users can install into a
  project's `.claude/skills/` with one click, so the coding agent picks them up immediately.
  Configurable from the tool window's new "Skill Registry" tab, from Settings > Tools > Acadus >
  Skill Registry, and from Tools > Acadus > Open Skill Registry…
  (`SkillRegistryService`, `SkillRegistryPanel`).
- First bundled skill: **LaTeX Writing Advice**, condensed and adapted with attribution from
  Diomidis Spinellis's [latex-advice](https://github.com/dspinellis/latex-advice) guide
  (CC BY-SA 4.0). Covers source hygiene, build/CI, bibliography management, math/table/figure
  formatting, typography, and scientific writing style.

## [0.0.1-alpha.2] - 2026-07-28

### Fixed — AI rewrite backend silently ignored, settings dialog regressions

- `AiRewriteService.resolvedBackend()` treated the bundled `reference.conf` default
  (`acadus.ai.provider = "http"`) as if it were an explicit HOCON override, so it always won over
  whatever backend was picked in Settings > Tools > Acadus — selecting **Claude CLI** had no effect
  unless a `.acadus/acadus.conf` file happened to also say `provider = "http"`. Added
  `AcadusConfig.aiProviderOverride()`, which only returns non-null when a project/user HOCON file
  explicitly sets `provider`, and pointed `resolvedBackend()` at that instead
- `AcadusConfigurable` (Settings > Tools > Acadus) implemented `Configurable` directly without ever
  calling the underlying Kotlin UI DSL panel's own `apply()`/`reset()`/`isModified()`, so none of
  its bound fields — the AI backend combo box included — actually picked up UI edits before being
  persisted; every setting silently reverted to its last-saved value. Now stores the panel and
  delegates to it, matching the pattern the first-run setup wizard already used correctly
- `AcadusConfigurable.apply()` rebuilt `AcadusSettings.State` from scratch instead of `.copy()`-ing
  the existing state, silently resetting `compileAfterPropagate` and `setupWizardShown` to their
  defaults on every Apply (the latter would have made the first-run wizard reappear every restart)
- The first-run setup wizard's welcome page rendered blank below the title: `wrappingText()`'s
  manual `JTextArea` sizing trick (`setSize` then read `preferredSize`) could compute a zero height
  before the component was ever realized. Replaced with a single HTML `JEditorPane`, the same
  pattern already used and proven in `AboutAcadusDialog`
- The Settings/wizard "Validate" buttons (LaTeX toolchain, Claude CLI) and the HTTP "Test
  connection"/Overleaf "Sync now" warnings used raw `javax.swing.JOptionPane`, which isn't part of
  IntelliJ's modal-dialog stack — the popup was created behind the active Settings/wizard dialog and
  only became visible after closing it. Replaced every call site with
  `com.intellij.openapi.ui.Messages`, already used elsewhere in the codebase for this reason
- The AI rewrite pipeline gave no indication of whether it ran at all: a value change whose prose
  didn't need rewording looked identical to a backend that never ran. `PropagationResult` now
  carries a `rewriteAttempts` count (regardless of whether a change was proposed), surfaced through
  `notifyRunSuccess` as "AI rewrite checked N passage(s), no wording change needed" when nothing was
  proposed but the backend did run; `AiRewriteService` also logs the backend used and outcome on
  every attempt, not just failures

### Removed

- `DEMO_WALKTHROUGH.md`

## [0.0.1-alpha.1] - 2026-07-27

### Added — About Acadus info page and dogfooding polish

- New **About Acadus…** dialog (`AboutAcadusAction`/`AboutAcadusDialog`), reachable from the tool
  window toolbar and Tools > Acadus, explaining that Acadus is an unofficial JetBrains Research
  side project with no dedicated support team, and linking to the `#acadus-plugin-support` Slack
  channel for issues/requests and the `JetBrains-Research/acadus` GitHub repo for contributions.
  The same information is now also in the plugin's marketplace/Settings > Plugins description
- `AcadusProjectGenerator.getLogo()` now returns the Acadus icon instead of `null`, so the "Acadus
  Research Project" entry in the New Project wizard shows a logo like the built-in Flask/Django
  entries do, instead of appearing blank
- Removed `ProducerLineMarkerProvider`, the gutter icon shown on the first line of every Python
  script registered as an Acadus producer. It cluttered producer scripts with an icon most users
  didn't recognize and couldn't act on more usefully than the existing tool window/regenerate
  actions already provide; the equivalent LaTeX manuscript gutter markers are unaffected

### Fixed — Dogfooding-readiness gaps for multiple researchers sharing projects

- `OverleafSyncAdapter.push()` now retries automatically (up to 3 attempts) when the final `git
  push` is rejected as non-fast-forward — i.e. a collaborator pushed to the same Overleaf project
  in the narrow window between this push's own fetch/merge and its push. Each retry re-fetches and
  re-merges the new remote tip, which resolves cleanly unless there's an actual content conflict
  (still surfaced through the normal conflict-review path, unaffected by this change). If retries
  are exhausted the error message now explains what happened and to just try Push again, instead of
  showing a raw `! [rejected] ... (non-fast-forward)` git stderr dump
- Added `ClaudeCliCheck`, a preflight check for the `claude` CLI (mirroring the existing
  `LaTeXToolchainCheck`) wired to a new **Validate** button next to "Claude CLI path" in both the
  first-run setup wizard and Settings > Tools > Acadus. Since AI rewrite
  defaults to the Claude CLI backend, and a missing/unauthenticated CLI previously only
  surfaced as a silently-degraded rewrite the first time a researcher tried the feature, the check
  now does a real headless round trip (not just `--version`) to confirm the CLI is both installed
  and actually able to respond
- `.acadus/migration-shadow/` (the throwaway shadow copy `TemplateMigrationService` builds for
  **Change Paper Template…**) is now added to the scaffolded `.gitignore`, matching
  `.acadus/overleaf-shadow/`; `TemplateMigrationService.prepareMigration` also self-heals this
  entry into `.gitignore` for projects scaffolded before this fix, so a `git add .` right after a
  migration preview can no longer accidentally commit a full duplicate manuscript + venue files

### Added — Bundled paper templates for the setup wizard

- The New Project wizard and **Initialize Research Project…** dialog now offer a template picker
  (`PaperTemplate` enum in `ProjectScaffolder`) alongside the existing plain skeleton: **ACM**
  (`acmart`/`sigconf`), **IEEE** (`IEEEtran`/conference), **NeurIPS**, **ICML**, **ICLR**
  (`iclr2026_conference`), and **AAAI** (`aaai2026`) — each with the venue's real, unmodified
  class/style/bibliography files under `src/main/resources/templates/<id>/`, sourced from the
  official author kits and verified by test-compiling every template end to end
- Each bundled template ships a `SKILL.md` style-adherence checklist (installed to
  `.claude/skills/style-<id>/`) and a `CLAUDE.md` snippet covering that venue's real formatting
  rules — caption placement, forbidden packages/commands, anonymization mechanics, page limits —
  distilled from the official author instructions and corrected against a few cases where the
  instructions' own prose was misleading (e.g. NeurIPS/ICLR/AAAI all auto-anonymize the author
  block via a class option despite prose suggesting it's manual; AAAI is the outlier that puts
  both table and figure captions under the illustration instead of the usual above/below split)
- A `paperTemplate` field on `AcadusProjectSettings` now tracks which template a project uses

### Added — Change Paper Template (resubmit to a different venue)

- New **Change Paper Template…** action (`MigrateTemplateAction`/`TemplateMigrationService`) for
  resubmitting a manuscript to a different venue after a rejection. Never touches the real
  manuscript directly: builds a throwaway shadow copy under `.acadus/migration-shadow/`, swaps the
  venue's class/style files mechanically (disk-driven — scans for *any* other bundled template's
  files actually present rather than trusting a possibly-stale `paperTemplate` setting, so cleanup
  is correct even for projects scaffolded before that setting existed), has Claude Code reconcile
  `main.tex` against the new venue's conventions (`--permission-mode bypassPermissions`, same
  invocation shape validated by `ClaudeAgentIntegrationTest`), and compile-checks the result before
  anything is reviewed
- Requires a clean git working tree before running (with an explicit "proceed anyway" override),
  since an LLM is about to rewrite real manuscript content
- The review step never applies changes wholesale: see "partial-accept diff review" below

### Added — Partial-accept diff review, shared by template migration and Overleaf sync

- New shared UI (`DiffCandidate`, `PartialAcceptDiffPanel`, `PartialAcceptDiffDialog`) for
  reviewing incoming changes file by file: the current content is an *editable* diff side against
  a read-only incoming reference, so IntelliJ's own diff viewer's per-block transfer arrows let you
  pull in exactly the hunks you want rather than accepting a whole file. Pure adds/deletes get a
  plain per-file checkbox since there's no hunk to merge
- Template migration (`TemplateMigrationReviewDialog`) embeds this for content files Claude Code
  touched (`main.tex`); venue infrastructure files apply automatically regardless, since they're a
  deterministic consequence of the template choice, not something to accept per file
- Overleaf pull conflict resolution (`OverleafConflictFlow`) now reviews all conflicts in one
  batched pass through the same panel, replacing the old one-dialog-per-file whole-file
  accept/reject (`OverleafConflictDialog`, removed)

### Added — Always-compiled manuscript PDF

- `LaTeXPdfSyncService` gained `openManuscriptAndCompile()` (opens `main.tex` and compiles
  immediately after scaffolding a new or re-initialized project) and `compileIfPdfMissing()`
  (silently compiles on every project open if a LaTeX root document exists but no PDF does yet —
  e.g. a teammate cloning the repo fresh), wired into `InitializeAcadusProjectAction`,
  `AcadusProjectGenerator`, and `AcadusStartupActivity`

### Fixed — Settings dialog crashed opening credential fields on some platform builds

- `AcadusConfigurable.reset()` read `PasswordSafe` credentials synchronously while running inside
  a `ReadAction` the Settings dialog drives on the EDT, tripping the platform's
  `SlowOperations.assertSlowOperationsAreAllowed` guard (native keychain access is a "slow
  operation"). Moved the API key / Overleaf token lookups to a background thread, populating the
  fields via `invokeLater` once resolved, instead of blocking `reset()`
- `DeclareArtifactIntention` was registered without the `intentionDescriptions/` resource the
  platform requires for every intention, throwing a `PluginException` when the searchable-options
  indexer scanned it; added the missing `description.html`

### Added — End-to-end Claude Code agent integration test

- Added an opt-in `agentIntegrationTest` Gradle task (excluded from `test`/`check` by classname
  pattern, since JUnit4 `@Category` filtering doesn't reliably apply to this codebase's
  JUnit3-style `TestCase` tests): drives a real `claude` CLI session to generate a full
  numpy-MLP research project end to end, then exercises the real provenance/staleness/
  propagation/LaTeX-compile pipeline against it, corrupts the tracked input data, and verifies
  a real AI-generated rewrite is proposed and can be applied
- `ClaudeCli.buildCommand` gained an optional `--permission-mode` argument (e.g.
  `bypassPermissions`) so a full agentic session can run unattended

### Fixed — Rewrite-proposal pipeline was entirely dead code

- `PropagationService.regenerateProducer()` declared `proposedRewrites` but never populated it,
  so a changed bound value never actually produced a rewrite suggestion in practice — the whole
  feature (`AiRewriteService`, `ProposedRewrite`, `RewriteApprovalFlow`/`RewriteApprovalDialog`,
  wired via `RegenerateElementAction`) was fully built but never fed any input
- `RewriteReplyValidator` required the model's reply to literally contain the new value, which
  is impossible for `\acadusvalue{}`-masked sentences — the number lives behind a macro
  placeholder, never as literal text — so every macro-bound rewrite silently degraded to a
  no-op substitution. Now only enforced when the old value was itself literal text in the input
- Broadened the sentinel-preservation check to also cover LaTeX-style `«P0»` placeholders
  (`LaTeXRewriteProtector`), not just the anchor-style `⟦A0⟧` ones
- Widened the rewritten span from a single sentence to a full paragraph
  (`LaTeXBindingParser.paragraphAround`, renamed from `sentenceAround`): a qualitative claim
  often sits in a sentence adjacent to the one holding the macro, within the same paragraph
- Each rewrite call now receives full value context — old→new for every other artifact that
  also changed in the same run, or the current value for ones that didn't, for every
  `\acadusvalue{}` referenced in the same paragraph — so relational claims ("test accuracy
  closely matches validation accuracy") can be judged correctly instead of left unchanged for
  lack of information about the sibling value
- Added `PropagationRewriteTest` and `RewriteReplyValidatorTest` as fast, offline unit coverage
  for this wiring (the agent integration test above exercises the real `claude` CLI path)

### Fixed — CI: `test`/`verifyPlugin` jobs failing, no distribution produced

- `verifyPlugin` had no `until-build` cap, so its default IDE selection reached into untested
  2026.1/2026.2 EAP builds where the bundled Python plugin's classpath doesn't resolve cleanly
  for the verifier; added `pluginConfiguration.ideaVersion { sinceBuild = "253"; untilBuild =
  "253.*" }` to scope verification to the branch this plugin is actually built and tested against
- Even for the correct build, the Plugin Verifier's downloaded PyCharm Professional artifact
  doesn't fully bundle Python's PSI/SDK implementation classes, so `com.jetbrains.python.*`
  reports as unresolved — confirmed harmless (compiles, runs, and is exercised end-to-end by the
  new agent integration test); excluded via `pluginVerification.externalPrefixes`
- Fixed three real override-only API violations: `AnAction.actionPerformed()` was being invoked
  directly instead of through `ActionUtil.performAction()` in `AcadusStartupActivity` (two
  notification actions) and `GetStartedPanel` (checklist action links)
- Removed an internal API usage (`StartupManager.runAfterOpened`) in `AcadusPdfPreviewEditor`
  that was unnecessary: a `FileEditor` is only ever constructed after its project has already
  finished opening

### Added — Failure log shown in the PDF preview when compilation fails

- `PdfPreviewPanel` now shows a scrollable failure log in place of the PDF when a compile fails, instead of leaving the reader on a bare "No PDF yet" placeholder with only a transient notification balloon for detail
- Added `AcadusEvents.compilationFailed(log)`; `LaTeXPdfSyncService` publishes the full error list + stdout/stderr on compile failure, and `AcadusPdfPreviewEditor` renders it
- Fixed a latent bug where `AcadusPdfPreviewEditor` never picked up a manuscript's first-ever successfully compiled PDF: `pdfStateChanged` now re-resolves and loads the PDF when none had loaded yet, instead of only refreshing the stale banner

### Fixed — value bindings silently never propagated (root cause of `acadus-values.sty' not found`)

- `ArtifactManifestParser` never parsed the documented producer-level `values:` shorthand (`values: {path, artifacts: [...]}` — see `docs/manifest-reference.md` and the agent-facing `SKILL.md`); every value artifact declared this way was silently dropped, so `PropagationService` never had anything to write to `acadus-values.tex`, and `\acadusvalue{id}` fell back to its `[acadus:id]` placeholder — which breaks compilation whenever `id` contains an underscore, since raw `_` is illegal in LaTeX text mode. Added `parseValuesBlock` to actually parse this shorthand
- Note: projects that already ran producers before this fix have `.acadus/runs/*.json` records missing the value artifacts (run records only ever captured what `ExecutionService` observed from the then-broken producer parse); since run records override the manifest for a given producer, re-run the affected producers once the plugin is updated so a fresh run record captures the value artifacts

### Fixed — `acadus-values.sty' not found` on older scaffolded manuscripts

- Added `acadus-values.sty`, a one-line back-compat shim (`\RequirePackage{acadus}`) for manuscripts scaffolded by pre-fix `ProjectScaffolder` versions that used `\usepackage{acadus-values}` (the package was renamed to `acadus`); `LaTeXCompilationService` now self-heals both `acadus.sty` and `acadus-values.sty` into the working directory before every compile, so those documents compile without hand-editing the manuscript source

### Fixed — acadus.sty missing from scaffolded projects

- `ProjectScaffolder` now copies `acadus.sty` from plugin resources into the manuscript root alongside `main.tex`, so `\usepackage{acadus}` resolves immediately instead of only after a successful IDE-triggered compile (which still self-heals it via `LaTeXCompilationService.ensureAcadusStyPresent` for projects scaffolded before this fix)

### Fixed — Markdown leftovers from the LaTeX-only pivot

- Removed `ProjectScaffolder.Format`/`MARKDOWN`: the New Project wizard and "Initialize Research Project" convert dialog no longer offer a manuscript-format picker (LaTeX is the only supported format); both always scaffold `main.tex`
- Fixed the scaffolded `main.tex` template to `\usepackage{acadus}` (it previously referenced a nonexistent `acadus-values` package)
- `AcadusVfsListener`'s manuscript-change detection now watches `.tex` instead of the no-longer-parsed `.md`/`.qmd`, so editing manuscript bindings actually triggers a graph rebuild again
- `AcadusStartupActivity`'s "set up Acadus?" heuristic now looks for `.tex` files instead of `.md`

### Added — Agent-facing skill for Acadus-enabled projects

- `ProjectScaffolder` now writes a `.claude/skills/acadus/SKILL.md` for every scaffolded project (new project wizard and the "Initialize Project" convert action alike), documenting `manifest.yaml`'s schema and the `\acadusvalue{id}` / `% acadus:figure id=X` binding syntax so AI coding agents keep provenance tracking coherent instead of breaking it
- `ProjectScaffolder` appends an "Acadus" section to the project's `CLAUDE.md` pointing agents at that skill
- Added `AcadusProjectDetector`, a single source of truth for whether a directory is an "Acadus-enabled" project (presence of `.acadus/`); `AcadusStartupActivity`'s init-prompt notification now uses it instead of its own inline check

### Added — Claude CLI AI backend

- Added `ClaudeCliBackend`, a `RewriteBackend` that shells out to the `claude` CLI (`--output-format json`, `--tools ""`) as an alternative to the OpenAI-compatible HTTP backend for AI rewrite proposals; configurable via `acadus.ai.claude-cli.*` in `.acadus/acadus.conf` or Settings > Tools > Acadus
- Extracted `ClaudeCli` (shared CLI invocation/parsing) and `RewriteReplyValidator` (shared sentinel-preservation/value-inclusion validation) so both AI rewrite backends follow the same contract

### Changed — Docs migration off Writerside

- Replaced the Writerside documentation site with a flat, link-structured `docs/` vault (Obsidian-compatible); removed `Writerside/` (tree, config, topics) and the Writerside-based `docs.yml` CI/publish workflow now that Writerside is sunset
- `AcadusWebHelpProvider` now links in-IDE help to the Markdown pages under `docs/` rendered on GitHub, instead of the previously built GitHub Pages site

### Removed — Markdown deprecation

- Removed Markdown manuscript support entirely: `ManuscriptBindingParser`, Markdown-specific gutter markers, inlay hints, inspection, bind-value/bind-figure actions, anchor completion, Markdown live templates, and the Markdown propagation path in `PropagationService`
- Dropped the hard dependency on the bundled Markdown plugin
- Removed the Markdown example project (`acadus-demo`); LaTeX (`acadus-demo-latex`, `iris-classification`) is now the only supported manuscript format
- Acadus is LaTeX-only going forward; Markdown binding syntax is no longer parsed, propagated, or displayed

## [0.4.0-prototype] - 2026-07-02

### Added — Wave 3: LaTeX PDF Preview, SyncTeX, Docs, Onboarding

- `SyncTeXService` with LRU cache; `-synctex=1 -file-line-error` added to all LaTeX engine command lines
- Per-file root-document resolution (`resolveRootFor`), including `\subfile`/`\import` support
- Split editor for `.tex` files (`LaTeXPreviewFileEditorProvider`, `TextEditorWithPreview`)
- PDF rendering panel (PDFBox 3, background rendering, 12-page LRU cache, stale banner)
- Forward sync (caret/scroll → PDF highlight) and inverse sync (double-click PDF → source, with highlight)
- Standalone `.pdf` file editor (skips registration when the PDF Viewer plugin is installed)
- Get Started checklist panel (6 steps, live checkmarks, dismissible) and "Got It" onboarding tooltips at first stale-list, first failed run, and first LaTeX preview
- Writerside documentation site (14 topics) with CI/CD publish to GitHub Pages, and in-IDE help wired to it from every dialog and the settings page
- Reinspection fixes: producer-aware script execution, include-closure-based compile hash, "Open PDF" opens as binary, module-SDK interpreter resolution, hardened `OpenAiHttpBackend` (5xx retry, code-fence stripping, paragraph context)

### Fixed

- Mid-loop staleness re-checks now recompute instead of racing the cached snapshot
- `statusFor` recomputes on every call by default, with an opt-in snapshot-first fast path for daemon consumers

## [0.3.0-prototype] - 2026-07-02

### Fixed — P0 defects

- Rewrite approval now applies at stored sentence offsets instead of re-searching text, fixing silent no-op approvals
- `RegenerateIntention` and `RegenerateElementAction` wired to a shared rewrite-approval flow
- Run records persisted as JSON with duration and stdout/stderr file paths
- Typed provenance tree nodes so double-click navigation always lands on the correct file/offset
- `ExecutionService` honors a producer's configured interpreter and execution timeout
- Deterministic environment signature (interpreter path + version, cached per rebuild) instead of a subprocess call per staleness check
- Fixed VFS listener path filter so manifest/config edits are no longer dropped as noise
- Central staleness snapshot so gutter markers, inspections, and the tool window can no longer disagree
- Value comparison normalized (whitespace-trimmed, bounded anchor pairing)
- Manuscript root setting honored when scanning for bindings
- Dead JetBrains AI backend setting hidden from Settings UI

### Added — Authoring ergonomics

- `ManifestWriteService`: atomic, non-destructive YAML merge writes with id-collision suffixing and unknown-key preservation
- "Declare artifact" intention (Alt+Enter) on Python producer code
- "Register script as producer" Project View action with static PSI heuristics
- Markdown "Bind as value/figure" editor actions
- Completion for anchor ids and manifest YAML keys
- Manifest JSON Schema (Draft-07) and live templates (`acv`, `acf`)

### Added — AI rewrite overhaul

- Generic OpenAI-compatible HTTP backend (OpenRouter by default), replacing the no-op/JetBrains-AI paths
- Layered HOCON configuration (`reference.conf` → `~/.acadus/acadus.conf` → `.acadus/acadus.conf`); API key excluded from the project-level file
- Prompt hardening and anchor/math masking before any prose is sent to the model

### Added — Pipeline realism

- Producer DAG with topological cascading regeneration; unchanged producers are skipped
- Producer `args`, `env`, `cwd`; glob and directory inputs
- CSV value selectors (`csv:col=X,row=Y`)
- Multi-value declaration shorthand (`kind: values`)
- Dirty-working-tree flag folded into provenance fingerprints

### Added — Staleness reliability & external runs

- Frame-activation listener to catch changes made outside the IDE
- `OUTPUT_DRIFTED` staleness reason plus "Propagate from current outputs" to resync without re-running the script
- Freshness-explainability dialog with per-input hash comparison

### Added — LaTeX PDF sync & scaffolding

- `LaTeXPdfSyncService`: tracks compile-inputs hash, raises PDF-out-of-date notifications (NOTIFY/AUTO modes)
- Project-level settings (`.idea/acadus.xml`)
- Project scaffolder, "Initialize research project" convert action, and New Project wizard entry
- Detection banner for unconverted Python + manuscript projects

### Added — UI polish

- Toolbar with Regenerate All / Reindex
- Runs tab with history and stdout/stderr navigation
- Gutter marker click menu (Regenerate / Go to Script / Explain Freshness)
- Value-binding inlay hints; "Show unbound artifacts" panel
- Opt-in regenerate-on-save

## [0.2.0-prototype] - 2026-06-21

### Added — LaTeX Support (P0)

- LaTeX binding parser: `% acadus:figure id=X` comments, `\includegraphics[acadus=X]` optional-arg keys, `\acadusvalue{id}` macros
- Generated values file: `acadus-values.tex` with `\def\csname acadus@id\endcsname{value}` — propagation rewrites only this file, never the author's `.tex`
- `acadus.sty` companion package: `\acadusvalue`, `\acadusfigure` macros; documents compile with or without the plugin
- Multi-file support: `\input`/`\include` resolution with cycle detection
- Root document detection: `% !TEX root` magic comment and `\documentclass` search
- Vector figure support: PDF, PGF, EPS content hashing and staleness detection alongside PNG
- LaTeX compilation integration: latexmk/pdflatex/xelatex/lualatex via configurable engine
- LaTeX log parser: extracts errors, undefined references/citations, overfull boxes
- Compile-after-propagate option
- LaTeX toolchain in provenance fingerprint
- AI rewrite LaTeX protection: masks math (`$...$`, `\(...\)`, `\[...\]`, environments), commands, citations (`\cite`, `\parencite`, `\textcite`), references (`\ref`, `\cref`), and `\acadusvalue` macros before sending to AI; restores verbatim after
- Math-mode exclusion: never requests rewrite of fully-math sentences
- LaTeX gutter markers and stale artifact inspection (requires TeXiFy IDEA)
- Optional TeXiFy IDEA dependency with split config (`acadus-texify.xml`)
- LaTeX settings: engine selection, root document, generated values path, compile-after-propagate toggle
- Mixed-format support: same provenance graph backs both `.md` and `.tex` manuscripts
- Example LaTeX project (`acadus-demo-latex`)
- LaTeX golden path acceptance test
- 113 total tests (64 new for LaTeX)

## [0.1.0-prototype] - 2026-06-21

### Added

- Provenance graph: links data to scripts to artifacts to manuscript elements
- Artifact manifest (`manifest.yaml`) with YAML-based producer/artifact declarations
- Manuscript binding syntax: `<!-- acadus:figure id=X -->` and `<!--acadus:value id=X-->...<!--/acadus:value-->`
- SHA-256 fingerprinting of producer inputs and artifact outputs
- Staleness detection: INPUT_CHANGED, OUTPUT_MISSING, NEVER_PRODUCED, VALUE_MISMATCH
- Provenance graph cache (`.acadus/graph.json`) surviving IDE restarts
- Tool window with provenance tree, stale artifact list, and runs log
- Gutter markers (green/yellow) on manuscript bindings with provenance tooltips
- Stale artifact inspection with VALUE_MISMATCH quick fix (resync from source)
- Regenerate intention (Alt+Enter on stale bindings)
- VFS listener with 300ms debouncing for live staleness updates
- Script execution via project Python interpreter with captured stdout/stderr
- Git commit tracking for provenance (via Git4Idea)
- Deterministic value propagation: replaces bound numbers in manuscript on regeneration
- AI rewrite service with three pluggable backends (no-op, HTTP, JetBrains AI)
- Rewrite approval dialog: two-column diff with Approve/Reject (prose rewrite never auto-applied)
- Claim grounding: deterministic verification that inline numbers match source artifacts
- Settings configurable under Tools > Acadus
- Python helper package (`acadus-provenance`) for inline artifact declarations
- Example project (`acadus-demo`) for development and pitch demos
- 49 functional tests including golden path integration test

[Unreleased]: https://github.com/RebelOfDeath/acadus/compare/jetbrains-v0.2.0...HEAD
[0.4.0-prototype]: https://github.com/RebelOfDeath/acadus/compare/jetbrains-v0.3.0-prototype...jetbrains-v0.4.0-prototype
[0.3.0-prototype]: https://github.com/RebelOfDeath/acadus/compare/jetbrains-v0.2.0-prototype...jetbrains-v0.3.0-prototype
[0.2.0]: https://github.com/RebelOfDeath/acadus/compare/jetbrains-v0.1.0...jetbrains-v0.2.0
[0.2.0-prototype]: https://github.com/RebelOfDeath/acadus/compare/jetbrains-v0.1.0-prototype...jetbrains-v0.2.0-prototype
[0.1.0]: https://github.com/RebelOfDeath/acadus/compare/jetbrains-v0.0.1-alpha.4...jetbrains-v0.1.0
[0.1.0-prototype]: https://github.com/RebelOfDeath/acadus/commits/jetbrains-v0.1.0-prototype
[0.0.1-alpha.4]: https://github.com/RebelOfDeath/acadus/compare/jetbrains-v0.0.1-alpha.3...jetbrains-v0.0.1-alpha.4
[0.0.1-alpha.3]: https://github.com/RebelOfDeath/acadus/compare/jetbrains-v0.0.1-alpha.2...jetbrains-v0.0.1-alpha.3
[0.0.1-alpha.2]: https://github.com/RebelOfDeath/acadus/compare/jetbrains-v0.0.1-alpha.1...jetbrains-v0.0.1-alpha.2
[0.0.1-alpha.1]: https://github.com/RebelOfDeath/acadus/compare/jetbrains-v0.4.0-prototype...jetbrains-v0.0.1-alpha.1
