# Parity checklist: project setup

Area prefix `SUP`. Covers Initialize Research Project, the scaffolder and everything it writes, the bundled venue templates, template migration, the skill registry, and the bundled resources. The Get Started panel, the setup wizard, the New Project generator and the help buttons are in `cross-cutting.md`; the manifest itself is in `provenance.md`.

Kotlin paths are relative to `acadus-plugin/src/main/kotlin/com/jetbrains/acadus/` unless they start with `src/`. Command ids follow the rule in `actions.md` (drop `Acadus.`, lower the first letter of each dot segment).

### SUP-01 Initialize Research Project command and options form
- **Feature:** Tools > Acadus > "Initialize Research Project…" opens a dialog titled "Acadus: Initialize Research Project" with these fields: Manuscript root (text, default `paper`), Paper template (combo over the seven `PaperTemplate` entries, default Plain), and checkboxes "Create example producer script" (off), "Initialize git if absent" (off), "Add acadus-exp to requirements.txt" (on), "Gitignore results/ and figures/ (not recommended, see help)" (off), "Connect to Overleaf" (off). A scrollable preview lists what will happen (see SUP-02). OK scaffolds the project in the project's base directory (`guessProjectDir`); Cancel does nothing. The dialog's help id opens the Initialize documentation page.
- **Actions:** Acadus.InitializeProject
- **Kotlin:** `actions/InitializeAcadusProjectAction.kt`, `ui/InitializeProjectDialog.kt`, `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest` (scaffold only; the dialog has no test)
- **Strings:** inline literals in `ui/InitializeProjectDialog.kt` (dialog title, field labels, the comments "Bundled venue templates come with their own style-adherence skill and CLAUDE.md guidance." and "Committing produced artifacts preserves the provenance commit hash.")
- **VS Code:** Command `acadus.initializeProject` ("Acadus: Initialize Research Project…"), runs in the first workspace folder (or a folder picked when several are open), with a webview form (E5) holding the same fields and the same live preview. Also offered as a button in the Overview view when the folder has no `.acadus/`.
- **Acceptance:** In an empty folder run the command, leave the defaults, press OK: `.acadus/manifest.yaml`, `.acadus/acadus.conf`, `data/`, `scripts/`, `results/`, `figures/`, `paper/main.tex`, `paper/acadus.sty`, `CLAUDE.md`, `.claude/skills/acadus/SKILL.md`, `.claude/settings.json`, `.gitignore` and `requirements.txt` exist. Run it again: nothing is overwritten and the preview lists them as "Already there".
- **Owner:** E5
- **Plan status:** Same

### SUP-02 Initialize preview classification
- **Feature:** The preview text runs the scaffolder against an empty temp directory and sorts each resulting path by what the real folder already has: paths that do not exist go under "Will create:" with `+`, an `(appended)` path whose file exists goes under "Will add a section to:" with `~`, other existing paths go under "Already there, left as it is:" with `=`. It updates on every template change and every checkbox change except the manuscript-root text field and "Connect to Overleaf". If the dry run throws, it shows "Preview unavailable".
- **Kotlin:** `ui/InitializeProjectDialog.kt`
- **Tests:** none (CHANGELOG notes a fix: the preview used to list existing files as new and ignore checkbox changes)
- **Strings:** literals "Will create:", "Will add a section to:", "Already there, left as it is:", "Preview unavailable"
- **VS Code:** The form shows the same three groups, computed by a `dryRun` function of the core scaffolder that takes the real folder as input (the Kotlin dry run uses a temp dir and compares afterwards; the result must be identical).
- **Acceptance:** In a folder that already has `CLAUDE.md` (without the Acadus section) and `scripts/`, the preview shows `CLAUDE.md` under "Will add a section to:", `scripts/` under "Already there", and `.acadus/manifest.yaml` under "Will create:". Switching the template to ACM adds `paper/acmart.cls` to "Will create:" immediately.
- **Owner:** E5
- **Plan status:** Same

### SUP-03 Scaffold folders
- **Feature:** `data`, `scripts`, `results`, `figures` and the manuscript root are created when missing, each with an empty `.gitkeep`; an existing folder is reported as skipped (`name/`). The manuscript root has its trailing `/` trimmed. Paths are created and reported relative to the project root.
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest.testScaffoldIsIdempotent`
- **Strings:** n/a
- **VS Code:** Core function `scaffold(baseDir, manuscriptRoot, options) -> {created[], skipped[]}`, same order of operations and same result strings (`<rel>/`, `<rel>`, `<rel> (appended)`, `<rel> (merged ARS plugin config)`, `.git/ (initialized)`, `.git/ (init failed)`).
- **Acceptance:** After scaffolding, `ls -a data scripts results figures paper` shows only `.gitkeep` in the first four. The result's `created` list has `data/` first.
- **Owner:** C7
- **Plan status:** Same

### SUP-04 Manifest skeleton
- **Feature:** `.acadus/manifest.yaml` is created (never overwritten) with `version: 1`, `producers:` and a commented example producer (`train`, `scripts/train.py`, inputs, args, env, a `fig_loss` figure and an `acc` value with selector `$.accuracy` and format `".2%"`).
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest`
- **Strings:** the skeleton text in `engine/ProjectScaffolder.kt` (copy byte for byte; it ends without a trailing newline because of `trimIndent`)
- **VS Code:** Same text from a shared resource.
- **Acceptance:** In a new project, the file content equals the Kotlin skeleton exactly and parses as a manifest with zero producers and zero problems.
- **Owner:** C7
- **Plan status:** Same

### SUP-05 Project config template `.acadus/acadus.conf`
- **Feature:** Created when missing with a comment "Acadus project config — commit this file; never put api-key here." and an `acadus { ai { # provider = "http" http { # base-url, # model } } }` block with every setting commented out. The comment contains an em dash character; it is data and must be copied unchanged.
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** none
- **Strings:** template text in `engine/ProjectScaffolder.kt`
- **VS Code:** Same text. The file is HOCON shared with PyCharm (see `rewrites.md` for the layering and `on-disk.md`).
- **Acceptance:** A new project's `.acadus/acadus.conf` is byte-identical to one scaffolded by the plugin; loading it through the config layer yields the defaults of `reference.conf`.
- **Owner:** C7
- **Plan status:** Same

### SUP-06 ARS plugin registration in `.claude/settings.json`
- **Feature:** Merges, without overwriting other content, an `extraKnownMarketplaces.academic-research-skills` entry (`{"source": {"source": "github", "repo": "Imbad0202/academic-research-skills"}}`) and `enabledPlugins["academic-research-skills@academic-research-skills"] = true` into `.claude/settings.json`. If the file exists and already has the marketplace key it is skipped untouched. If the file exists but is not parseable JSON it is treated as absent and overwritten (the temp file `.json.tmp` is renamed over it). Written pretty-printed (kotlinx `prettyPrint`, 4-space indent). The result string is `.claude/settings.json` when new and `.claude/settings.json (merged ARS plugin config)` when merged.
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Same merge in core. Byte compatibility with PyCharm output matters only for the new-file case (key order marketplaces then plugins, 4-space indent).
- **Acceptance:** With an existing `.claude/settings.json` holding `{"permissions": {"allow": ["Bash(ls)"]}}`, initialization keeps `permissions` and adds the two ARS keys. With a file that already has `extraKnownMarketplaces.academic-research-skills`, the file is byte-unchanged.
- **Owner:** C7
- **Plan status:** Same

### SUP-07 The `acadus` agent skill
- **Feature:** `.claude/skills/acadus/SKILL.md` is created when missing (not updated when present) from a fixed text (`ACADUS_SKILL_MD`) that teaches agents the model, the files never to hand-edit (`acadus-values.tex`, `.acadus/graph.json`, `latex-state.json`, `runs`, `exports`, `agent-jobs`), manifest syntax, selectors, `\acadusvalue{id}`, `% acadus:figure id=` and `acadus=` bindings, the MCP tool names, staleness reasons and "LaTeX only".
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** none for the base skill (`ProjectScaffolderTest` asserts only the venue skills)
- **Strings:** `ACADUS_SKILL_MD` constant (copy unchanged, per brief rule 7)
- **VS Code:** Same file from the same text. The text names `acadus_status`, `acadus_register_producer`, `acadus_regenerate_all_stale`, `acadus_apply_rewrite`, `acadus_compile_manuscript` and `acadus_update_setting`; the VS Code tool set must contain all of them.
- **Acceptance:** The created file starts with the front matter `name: acadus` and its SHA-256 equals the one produced by the plugin for the same version.
- **Owner:** C7
- **Plan status:** Same

### SUP-08 `CLAUDE.md` Acadus section
- **Feature:** The section "## Acadus" (a paragraph pointing at `.claude/skills/acadus/SKILL.md`) is appended to `CLAUDE.md`, creating the file when missing. Append rule (`appendFile`): if the file exists and already contains the trimmed snippet text anywhere, it is skipped; otherwise the snippet is appended after a gap (nothing if the file is empty or ends with a blank line, one `\n` if it ends with a newline, `\n\n` otherwise) and ends with exactly one newline. Result string `CLAUDE.md (appended)`.
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest.testEachBundledTemplateScaffoldsManuscriptFilesAndSkill` (checks the venue snippet)
- **Strings:** `ACADUS_CLAUDE_MD_SNIPPET` constant
- **VS Code:** Same logic, tested with CRLF files (Kotlin does not special-case them; port as is and note any difference).
- **Acceptance:** On a `CLAUDE.md` containing "# Notes\n" the result is "# Notes\n\n## Acadus\n..."; running twice leaves it unchanged.
- **Owner:** C7
- **Plan status:** Same

### SUP-09 Plain manuscript skeleton
- **Feature:** With the Plain template, `<root>/main.tex` is created when missing with `\documentclass{article}`, `\usepackage{acadus}`, `\begin{document}`, `\title{My Paper}`, `\maketitle`, `\end{document}`.
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest.testPlainTemplateCreatesMinimalManuscript`
- **Strings:** n/a
- **VS Code:** Same text. No `style-plain` skill is created.
- **Acceptance:** `paper/main.tex` equals the six-line skeleton and `.claude/skills/style-plain` does not exist.
- **Owner:** C7
- **Plan status:** Same

### SUP-10 Venue template files, style skill and CLAUDE.md snippet
- **Feature:** For a venue template, each file of `PaperTemplate.manuscriptFiles` is copied byte for byte from `templates/<id>/` into the manuscript root (skipped when present). The template's `claude-md-snippet.md` is appended to `CLAUDE.md` with the rule of SUP-08, and its `SKILL.md` is created at `.claude/skills/style-<id>/SKILL.md` when missing. `guidelines.md`, `NOTICE.md` and `source/` are never copied. Each venue `main.tex` loads `\usepackage{acadus}`.
- **Kotlin:** `engine/ProjectScaffolder.kt` (`PaperTemplate`, `templateResource`)
- **Tests:** `ProjectScaffolderTest.testEachBundledTemplateScaffoldsManuscriptFilesAndSkill`
- **Strings:** n/a
- **VS Code:** Same resources, bundled unmodified. Copy only the files tracked in git: the plugin's working tree has untracked build leftovers in `src/main/resources/templates/acm/` (`main.aux`, `main.pdf`, `main.log`, `main.out`, `main.fls`, `main.fdb_latexmk`, `main.synctex.gz`, `comment.cut`, `acadus.sty`, `acadus-values.sty`) that must not be bundled.
- **Acceptance:** For each of ACM, IEEE, NeurIPS, ICML, ICLR, AAAI: scaffold, then every file in the table of SUP-20 exists under `paper/` with the same SHA-256 as the bundled resource, `.claude/skills/style-<id>/SKILL.md` exists and contains `style-<id>`, `CLAUDE.md` contains the venue's display name, and `paper/guidelines.md`, `paper/NOTICE.md`, `paper/source` do not exist.
- **Owner:** C7
- **Plan status:** Same

### SUP-11 `acadus.sty` in the manuscript root
- **Feature:** `acadus.sty` (from `src/main/resources/latex/acadus.sty`) is created in the manuscript root when missing, so `\usepackage{acadus}` resolves before the first compile (the compile step also self-heals it, see `manuscript.md`).
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest` (existence)
- **Strings:** n/a
- **VS Code:** Same file, bundled unchanged.
- **Acceptance:** `paper/acadus.sty` exists after initialization and equals the bundled `latex/acadus.sty` byte for byte.
- **Owner:** C7
- **Plan status:** Same

### SUP-12 Example producer script
- **Feature:** With "Create example producer script", `scripts/example_producer.py` is created when missing: it makes `results/` and `figures/`, writes `{"accuracy": 0.924}` to `results/metrics.json` and prints "Done.".
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** none
- **Strings:** script text in the same file
- **VS Code:** Same text, same checkbox.
- **Acceptance:** With the box on, running `python scripts/example_producer.py` creates `results/metrics.json` containing `{"accuracy": 0.924}`.
- **Owner:** C7
- **Plan status:** Same

### SUP-13 `.gitignore` entries
- **Feature:** Appended (append rule of SUP-08, creating the file when missing) block: comment `# Acadus plugin caches`, then `.acadus/runs/`, `.acadus/exports/`, `.acadus/agent-jobs/`, `.acadus/graph.json`, `.acadus/latex-state.json`, `.acadus/migration-shadow/`. With "Gitignore results/ and figures/" also appends `results/` and `figures/` as a second block. Other entries the plugin adds later: `.acadus/migration-shadow/` self-heal (SUP-27) and the Overleaf shadow (see `overleaf.md`).
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Same text. Note that `.acadus/jobs/` and `.acadus/experiments/` state files are not in the list.
- **Acceptance:** A fresh project's `.gitignore` ends with the block above; `git status` after a run shows no `.acadus/runs/` files.
- **Owner:** C7
- **Plan status:** Same

### SUP-14 `requirements.txt` line
- **Feature:** With "Add acadus-exp to requirements.txt" (default on), the line `acadus-exp @ git+ssh://git@github.com/JetBrains-Research/acadus-exp.git` is appended to `requirements.txt`. If any line already names the package `acadus-exp` (name read as the leading letters, digits, `-`, `_`, `.`, lower-cased, `_` mapped to `-`; comment and option lines ignored), the file is left alone and reported skipped. With the option off no file is created.
- **Kotlin:** `engine/ProjectScaffolder.kt` (`requirementName`, `ACADUS_EXP_REQUIREMENT`)
- **Tests:** `ProjectScaffolderTest.testRequirementsGetTheAcadusExpLine`, `testTheRequirementLineIsAddedOnceAndAfterExistingLines`, `testARequirementThatAlreadyNamesAcadusExpIsLeftAlone`, `testNoRequirementsFileWhenTheOptionIsOff`, `testRequirementNameReadsThePackageOfALine`
- **Strings:** n/a
- **VS Code:** Same function and tests.
- **Acceptance:** With `requirements.txt` containing `numpy\nAcadus_Exp>=0.2`, nothing is added. With `numpy` only, the line is added after it.
- **Owner:** C7
- **Plan status:** Same

### SUP-15 Optional `git init`
- **Feature:** With "Initialize git if absent" and no `.git` entry in the folder, runs `git init` in it and reports `.git/ (initialized)`; if starting the process throws, reports `.git/ (init failed)` as skipped. The exit code of `git init` is not checked.
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Same. Use the Git extension API if present, else the `git` CLI through the process seam.
- **Acceptance:** In a folder without `.git` with the box on, `.git/` exists afterwards; with `git` missing from PATH the summary says one item was skipped and no error dialog appears.
- **Owner:** C7
- **Plan status:** Same

### SUP-16 Idempotent, never-overwrite contract
- **Feature:** Every created file is skipped when it exists; appended files are skipped when their content is already present; running `scaffold` twice yields the same tree and a `skipped` list holding all the existing paths.
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest.testScaffoldIsIdempotent`
- **Strings:** n/a
- **VS Code:** Same contract, tested in vitest on a temp dir.
- **Acceptance:** Scaffold twice; the second result has `created` empty and `skipped` containing `paper/main.tex`.
- **Owner:** C7
- **Plan status:** Same

### SUP-17 What happens after the scaffold
- **Feature:** After scaffolding the action, in order: (1) records `manuscriptRoot = "<root>/"` and `paperTemplate = <id>` in the project settings (after seeding them from the app settings); (2) with "Connect to Overleaf" ticked, opens the Overleaf connect dialog and, if a URL is entered, stores the URL in the project settings and the token in the password safe and adds the shadow directory to `.gitignore`; (3) rebuilds the provenance graph; (4) opens the manuscript and starts a compile (`openManuscriptAndCompile`); (5) fires the run-success notification with `producerCount=0` and the created count as `artifactCount`, so the balloon reads "Regenerated 0 producers, N artifacts updated" (a quirk, see Unclear behaviour); (6) shows an info dialog "Acadus: Project Initialized" with "Created N item(s). Skipped M existing item(s)." or "Nothing to create.". The scaffold itself runs on the calling thread (UI thread for the action).
- **Actions:** Acadus.InitializeProject
- **Kotlin:** `actions/InitializeAcadusProjectAction.kt`, `ui/AcadusNotifications.kt`
- **Tests:** none
- **Strings:** literals "Created N item(s). ", "Skipped N existing item(s). ", "Nothing to create.", "Acadus: Project Initialized"
- **VS Code:** Same sequence with the scaffold off the UI thread, progress shown as a notification, the manuscript opened with `vscode.open`, and the summary as an information message. Settings are written to the workspace folder's `.vscode/settings.json` (D1), never `.idea/`.
- **Acceptance:** After initializing with the Overleaf box ticked and a URL entered, the Overleaf URL appears in the workspace settings, the token is in SecretStorage, `.gitignore` lists the Overleaf shadow folder, and `paper/main.tex` is open. The Provenance view shows an empty tree.
- **Owner:** E1
- **Plan status:** Same

### SUP-18 Initialize needs no precondition
- **Feature:** The action has no `update()` override, so it is enabled whenever a project with a base directory is open, including projects that already have `.acadus/`. Run on an existing Acadus project it adds only what is missing.
- **Actions:** Acadus.InitializeProject
- **Kotlin:** `actions/InitializeAcadusProjectAction.kt`
- **Tests:** none
- **Strings:** n/a
- **VS Code:** The command is always listed in the palette when a folder is open (no `when` clause beyond `workspaceFolderCount > 0`). Activation is by `onCommand`, since the folder has no manifest yet.
- **Acceptance:** In a folder without `.acadus/manifest.yaml` the extension is not active until the command runs; the command appears in the palette and runs.
- **Owner:** E1
- **Plan status:** Same

### SUP-19 Initialize with several workspace folders or none
- **Feature:** PyCharm has one project directory. VS Code can have none or several workspace folders; the Kotlin code has no behaviour for that.
- **Kotlin:** n/a
- **Tests:** none
- **Strings:** n/a
- **VS Code:** Proposed: with no folder open the command shows "Open a folder first" with an Open Folder action; with several folders it asks which one with a quick pick. All other commands act on the folder of the active editor, falling back to the first folder holding `.acadus/manifest.yaml`.
- **Acceptance:** With a multi-root workspace containing two folders, the command asks for a folder; with no folder it shows the message and does nothing else.
- **Owner:** E1
- **Plan status:** Changed

### SUP-20 The six venue templates and the Plain template
- **Feature:** Seven `PaperTemplate` entries, with display names and manuscript files: Plain ("Plain (no venue template)", none); ACM ("ACM (acmart, sigconf)": `main.tex`, `acmart.cls`, `ACM-Reference-Format.bst`, `references.bib`); IEEE ("IEEE (IEEEtran, conference)": `main.tex`, `IEEEtran.cls`, `IEEEtran.bst`, `references.bib`); NeurIPS ("NeurIPS": `main.tex`, `neurips_2026.sty`, `checklist.tex`, `references.bib`); ICML ("ICML": `main.tex`, `icml2026.sty`, `icml2026.bst`, `algorithm.sty`, `algorithmic.sty`, `fancyhdr.sty`, `references.bib`); ICLR ("ICLR (iclr2026_conference)": `main.tex`, `iclr2026_conference.sty`, `iclr2026_conference.bst`, `fancyhdr.sty`, `natbib.sty`, `references.bib`); AAAI ("AAAI (aaai2026)": `main.tex`, `aaai2026.sty`, `aaai2026.bst`, `references.bib`). `fromId` returns Plain for an unknown id. The second entry of the list (the class or style file) is the marker `detect` looks for. Each template folder also holds `SKILL.md`, `claude-md-snippet.md`, `guidelines.md`, `NOTICE.md` (ACM also `source/acmart.dtx` and `source/acmart.ins`).
- **Kotlin:** `engine/ProjectScaffolder.kt`
- **Tests:** `ProjectScaffolderTest`
- **Strings:** display names above (literals in the enum)
- **VS Code:** Same enum and resources in core; the form's combo shows the display names.
- **Acceptance:** The list shown in the form has exactly these seven names in this order; the bundled resource tree (tracked files only) hashes the same as the plugin's.
- **Owner:** C7
- **Plan status:** Same

### SUP-21 Template detection for a fresh clone
- **Feature:** The project's venue template is the recorded setting, or, when that is Plain, the first template (in enum order, excluding Plain) whose marker file exists in the manuscript folder; otherwise Plain. This makes a clone of a venue-template project start migration from the right template. The folder is the manuscript root setting or `paper/` when blank.
- **Kotlin:** `engine/ProjectScaffolder.kt` (`PaperTemplate.detect`), `settings/AcadusProjectSettings.kt` (`paperTemplate()`)
- **Tests:** `TemplateMigrationServiceTest.testMigrationCleansUpEvenWhenFromTemplateIsStale`
- **Strings:** n/a
- **VS Code:** Same rule. The recorded template lives in the VS Code workspace settings (D1); a project opened first in VS Code has none recorded and relies on detection.
- **Acceptance:** Clone a project scaffolded with ICML into a new folder, open it in VS Code with no recorded template: Change Paper Template shows "Current template: ICML".
- **Owner:** C7
- **Plan status:** Same

### SUP-22 Change Paper Template: start, dirty-tree check, target picker
- **Feature:** Tools > Acadus > "Change Paper Template…": reads the manuscript root (blank means `paper/`, trailing `/` trimmed) and the current template; checks `git status --porcelain` in the project directory (no `.git` entry or a failure to run git counts as a clean, non-repo project). With uncommitted changes it shows a warning dialog "Acadus: Uncommitted Changes" ("You have N uncommitted change(s). Template migration lets Claude Code edit a throwaway copy of the manuscript, but applying the result overwrites the real files — commit your work first so it stays easy to review/revert. Proceed without committing?") with buttons "Proceed Anyway" and "Cancel". Then a dialog "Acadus: Change Paper Template" shows "Current template", a "Migrate to" combo of every template except the current one (default the first other template in enum order, Plain included), a comment that nothing changes until the diff is approved, and the OK button "Preview Migration…".
- **Actions:** Acadus.MigrateTemplate
- **Kotlin:** `actions/MigrateTemplateAction.kt`, `ui/TemplateMigrationDialog.kt`, `engine/TemplateMigrationService.kt` (`checkGitStatus`)
- **Tests:** `TemplateMigrationServiceTest.testGitStatusNoRepoIsTreatedAsClean`, `testGitStatusDetectsUncommittedChanges`, `testGitStatusCleanAfterCommit`
- **Strings:** literals in the three files (dialog titles and texts above)
- **VS Code:** Command `acadus.migrateTemplate` ("Acadus: Change Paper Template…"): a modal warning message with "Proceed Anyway" for the dirty tree, then a quick pick of target templates (E5 form is not needed here). Not in the explorer menu.
- **Acceptance:** With one modified tracked file, the command shows the warning with the count 1 and cancelling ends the command. In a clean repo it goes straight to the template pick, which lists six templates when the current one is ICML.
- **Owner:** E5
- **Plan status:** Same

### SUP-23 Template migration: prepare the shadow copy
- **Feature:** `prepareMigration` ensures `.acadus/migration-shadow/` is in `.gitignore` (SUP-27), deletes any previous `.acadus/migration-shadow/`, copies the whole manuscript folder to `.acadus/migration-shadow/manuscript/`, swaps the infrastructure files (SUP-24), runs the reconcile job (SUP-25) unless the target is Plain, takes a hash snapshot of the real and the shadow folder (excluding `.git`) before compiling, compiles `main.tex` in the shadow directory, and returns the change list (Added, Removed, Modified, sorted by path), whether the compile succeeded, the first compile error message, and the agent's summary text. Progress text: "Copying manuscript...", "Swapping <from> files for <to>...", "Asking Claude Code to reconcile main.tex for <to>...", "Compiling migrated manuscript...". It runs as a cancellable background task titled "Preparing template migration…". A thrown error becomes an error dialog "Acadus: Template Migration Failed". The compile is of `main.tex` regardless of the project's root document setting.
- **Kotlin:** `engine/TemplateMigrationService.kt`, `engine/DirDiffUtil.kt`, `actions/MigrateTemplateAction.kt`
- **Tests:** `TemplateMigrationServiceTest.testPrepareMigrationSwapsInfraFilesAndNeverTouchesRealManuscript`
- **Strings:** literals above
- **VS Code:** Same steps with `vscode.window.withProgress` (cancellable). Hashes are SHA-256 hex of file bytes, paths relative with `/`.
- **Acceptance:** After preparing, the real manuscript folder is byte-identical to before (compare a hash of the tree), `.acadus/migration-shadow/manuscript/` exists and holds the new venue's class or style file, and the old venue's class file is absent from the shadow copy.
- **Owner:** C7
- **Plan status:** Same

### SUP-24 Template migration: infrastructure file swap
- **Feature:** Infrastructure files are the union of every template's `manuscriptFiles` minus `main.tex` and `references.bib`. In the shadow copy, every infrastructure file of every template other than the target is deleted if present (the "from" template is not trusted), then the target's infrastructure files are written from the bundled resources. Content files (`main.tex`, `references.bib`, and any other `.tex` file such as a section) are never swapped mechanically.
- **Kotlin:** `engine/TemplateMigrationService.kt` (`infraFiles`, `swapInfraFiles`)
- **Tests:** `TemplateMigrationServiceTest.testPrepareMigrationSwapsInfraFilesAndNeverTouchesRealManuscript`, `testSectionFileChangeIsReviewedNotAutoApplied`
- **Strings:** n/a
- **VS Code:** Same rule in core.
- **Acceptance:** Migrating from ICML to NeurIPS removes `icml2026.sty`, `icml2026.bst`, `algorithm.sty`, `algorithmic.sty` and `fancyhdr.sty` from the shadow copy and adds `neurips_2026.sty` and `checklist.tex`. `references.bib` is not replaced.
- **Owner:** C7
- **Plan status:** Same

### SUP-25 Template migration: reconcile agent job
- **Feature:** For a non-Plain target, submits an `AgentJob` of role `template-migration`, kind agentic, prompt rendered from the `template-migration.reconcile` template with `template` (display name), `skill` (the target's `SKILL.md` text) and `referenceMainTex` (the target's `main.tex`), workspace the shadow folder, permission profile EDIT_WORKSPACE, timeout 300000 ms. The summary shown in the review is the agent's text on success (or "Claude Code finished with no summary text."), "Claude Code timed out after 300000ms — main.tex may be partially reconciled. Review the diff carefully." on timeout, "Claude Code was cancelled — main.tex may be partially reconciled. Review the diff carefully." on cancel, "Claude Code did not finish: <error>" otherwise. For a Plain target the summary is "Target is the plain template (no venue conventions) — nothing for Claude Code to reconcile." and no job runs.
- **Kotlin:** `engine/TemplateMigrationService.kt`, `agents/AgentService.kt`, `agents/PromptTemplates.kt`
- **Tests:** `TemplateMigrationServiceTest` (with the fake engine), `agents/PromptTemplatesTest`, `agents/MigratedCallersTest`
- **Strings:** the summary literals above; prompt in `src/main/resources/prompts/template-migration.reconcile/`
- **VS Code:** Same job on the C4 agent layer; prompt resource copied unchanged. The role's engine and model come from the agent roles settings (see `agents.md`).
- **Acceptance:** With the fake agent engine returning "ok", the preview's summary is "ok" and the job record under `.acadus/agent-jobs/` has role `template-migration` and workspace the shadow folder. With the engine timing out, the summary starts with "Claude Code timed out after 300000ms".
- **Owner:** C7
- **Plan status:** Same

### SUP-26 Template migration: review and apply or discard
- **Feature:** The review dialog "Acadus: Review Template Migration" (OK "Apply Selected Changes", Cancel "Discard") shows the compile status line ("✓ Migrated manuscript compiles successfully. " or "⚠ Migrated manuscript did NOT compile cleanly — review before applying. " plus the first error), a line "Also applying automatically (venue class/style files): +/-/~ path, ..." or "No venue infrastructure files changed.", the partial-accept diff (hunk semantics in `rewrites.md`) for each changed content file (current content editable, reconciled content read only), and the agent summary. Apply (`applyPartial`): writes infrastructure changes (copy from shadow, or delete for Removed), writes each reviewed content result (null deletes the file, content equal to disk is not rewritten, otherwise written with parents created), swaps the style skill and CLAUDE.md snippet (SUP-28), records the new template in the project settings, deletes the shadow copy, refreshes, starts a compile, and shows "Migrated to <name>. Recompiling now." under "Acadus: Template Migration Applied". Discard (Cancel) deletes the shadow copy and changes nothing else: the infrastructure files are applied only on Apply, although the class comment says "regardless of this dialog's outcome" (see Unclear behaviour).
- **Kotlin:** `ui/TemplateMigrationReviewDialog.kt`, `ui/PartialAcceptDiffPanel.kt`, `engine/TemplateMigrationService.kt` (`applyPartial`, `discardMigration`, `infraChanges`, `contentCandidates`), `actions/MigrateTemplateAction.kt`
- **Tests:** `TemplateMigrationServiceTest.testApplyPartialAppliesInfraChangesAutomaticallyAndPersistsTemplate`, `testApplyPartialWritesExactlyTheProvidedContentResult`, `testSectionFileChangeIsReviewedNotAutoApplied`
- **Strings:** literals above
- **VS Code:** The review opens in the review editor (E5, shared with Overleaf conflicts and rewrites); the core `applyPartial` and `discardMigration` are C7. Apply and Discard are buttons in the review editor's title bar.
- **Acceptance:** In the review, accept only `main.tex`'s first hunk, apply: `main.tex` contains that hunk only, the venue files are in place, `.acadus/migration-shadow/` is gone, and the workspace setting `paperTemplate` equals the target id. Discard instead: the manuscript folder hash equals the pre-migration hash and the shadow folder is gone.
- **Owner:** E5
- **Plan status:** Same

### SUP-27 Template migration: core apply and discard
- **Feature:** The non-UI half of SUP-26: `applyPartial(baseDir, preview, contentResults, toTemplate)` and `discardMigration(preview)` behave as described there, including: infrastructure Removed changes delete the real file, other infrastructure changes copy the shadow file over the real one, and `ensureShadowIgnored` appends `.acadus/migration-shadow/` to `.gitignore` when the entry is missing (a blank file gets only the entry; otherwise a blank line is not guaranteed: the entry is appended as `existing + "\n" + entry + "\n"`).
- **Kotlin:** `engine/TemplateMigrationService.kt`
- **Tests:** `TemplateMigrationServiceTest`
- **Strings:** n/a
- **VS Code:** Core functions with the same signatures.
- **Acceptance:** Unit test: after `applyPartial` with `{ "main.tex": null }` the real `main.tex` is deleted; with an unchanged result the file's mtime does not change.
- **Owner:** C7
- **Plan status:** Same

### SUP-28 Template migration: style skill and CLAUDE.md snippet swap
- **Feature:** On apply, every `.claude/skills/style-*` directory other than `style-<target>` is deleted (disk-driven, not trusting the recorded template); for a non-Plain target the target's `SKILL.md` is written to `.claude/skills/style-<target>/SKILL.md` (overwriting). In `CLAUDE.md`, for every other non-Plain template whose snippet (trimmed) appears byte for byte, `"\n" + snippet` is removed, else the snippet alone; a hand-edited snippet is left in place. The target's snippet is appended after a blank line if not already present. If `CLAUDE.md` is missing and the target is Plain, nothing is written; otherwise the file is written (created if needed).
- **Kotlin:** `engine/TemplateMigrationService.kt` (`swapStyleSkillAndClaudeSnippet`)
- **Tests:** `TemplateMigrationServiceTest.testApplyPartialSwapsStyleSkillAndClaudeMdSnippet`, `testMigrationCleansUpEvenWhenFromTemplateIsStale`
- **Strings:** n/a
- **VS Code:** Same rules in core.
- **Acceptance:** Migrate ICML to AAAI in a project whose recorded template is wrongly Plain: `.claude/skills/style-icml` is gone, `style-aaai` exists, `CLAUDE.md` no longer has the ICML paragraph and has the AAAI one.
- **Owner:** C7
- **Plan status:** Same

### SUP-29 Skill registry service
- **Feature:** One bundled skill exists: `latex-advice` ("LaTeX Writing Advice", summary "Checklist covering LaTeX source hygiene, build/CI, bibliography management, math/table/figure formatting, typography, and scientific writing style.", source "Diomidis Spinellis -- latex-advice", `https://github.com/dspinellis/latex-advice`, licence CC BY-SA 4.0). A skill counts as installed when `.claude/skills/<id>/SKILL.md` exists in the project (no separate flag). Install copies the bundled `SKILL.md` (overwriting) and returns false if the project has no base path or the resource is missing; uninstall deletes the whole skill directory and returns whether it existed. `listSkills` returns every registry entry with its installed flag.
- **Kotlin:** `engine/SkillRegistry.kt`, `engine/SkillRegistryService.kt`, `src/main/resources/skills/latex-advice/`
- **Tests:** `SkillRegistryServiceTest.testSkillStartsUninstalled`, `testInstallCopiesBundledSkillMdIntoClaudeSkillsDir`, `testUninstallRemovesTheSkillDirectory`, `testUninstallOfNeverInstalledSkillReturnsFalse`
- **Strings:** the display name, summary, source and licence above
- **VS Code:** Same service in core; `latex-advice/NOTICE.md` ships with the resource but is not installed into the project.
- **Acceptance:** Install: `.claude/skills/latex-advice/SKILL.md` equals the bundled file. Uninstall: the directory is gone and a second uninstall reports "nothing to remove".
- **Owner:** C7
- **Plan status:** Same

### SUP-30 Skill registry UI (three entry points)
- **Feature:** The same panel is shown in a modal-free dialog "Acadus: Skill Registry" (action "Open Skill Registry…", button "Close"), in Settings > Tools > Acadus > Skill Registry (no Apply or Reset; installs act at once; with no open project it shows "Open a project to browse the Skill Registry."), and as the Overview's "AI agents" link "Skill registry…". The panel has a search field (case-insensitive substring over name and summary), a list (installed entries in bold with "  ✓ installed"), and a detail pane with the summary, an attribution line ("Adapted with attribution from <name>, licensed under <licence>." or "Authored by the Acadus team."), a status line ("Installed at .claude/skills/<id>/SKILL.md." or "Not installed in this project yet."), and buttons "Add to Project" or "Remove from Project" and "View Source" (opens the source URL, disabled without one). The first entry is selected on open and the previous selection is kept across reloads.
- **Actions:** Acadus.OpenSkillRegistry
- **Kotlin:** `ui/SkillRegistryPanel.kt`, `ui/SkillRegistryDialog.kt`, `settings/AcadusSkillRegistryConfigurable.kt`, `actions/OpenSkillRegistryAction.kt`
- **Tests:** none for the UI
- **Strings:** `action.openSkillRegistry` ("Open Skill Registry…"), `toolWindow.skillRegistry` ("Skill Registry"), `settings.skillRegistry.displayName`, `settings.skillRegistry.noProject`
- **VS Code:** Command `acadus.openSkillRegistry` opening a webview (E5, plan: "Skill registry (dialog and settings page): Webview"); the same webview is linked from the Overview view and from the Acadus settings page via a link. Install state is re-read from disk on focus.
- **Acceptance:** Open the registry: one entry "LaTeX Writing Advice" with "Add to Project". Click it: the entry shows "✓ installed" and the file exists. Delete the file by hand and refocus the webview: the entry shows not installed. Searching "zzz" shows an empty list and disables both buttons.
- **Owner:** E5
- **Plan status:** Same

### SUP-31 Bundled resource inventory
- **Feature:** Resources the plugin ships and the port must copy unchanged: `templates/<id>/*` (six venues, tracked files only), `skills/latex-advice/{SKILL.md,NOTICE.md}`, `latex/acadus.sty`, `latex/acadus-values.sty`, `prompts/index.properties` and `prompts/{rewrite.system,template-migration.reconcile,plan,implement}/v<n>.txt`, `reference.conf`, `schemas/acadus-manifest.schema.json`, `intentionDescriptions/DeclareArtifactIntention/description.html`, `icons/` (tool window, gutter fresh and stale, each with a `_dark` variant), and the test data copied from acadus-exp, acadus-kb and the fake acadus-exp script. The SVG icons need VS Code equivalents (an icon contribution, not byte copies).
- **Kotlin:** `src/main/resources/` (whole tree)
- **Tests:** `agents/PromptTemplatesTest`, `ProjectScaffolderTest`
- **Strings:** n/a
- **VS Code:** `packages/core/resources/` holds the copies; a test compares each file's SHA-256 with a manifest generated from the Kotlin tree at the base commit.
- **Acceptance:** `npm test` includes a resource-hash test that fails when any bundled file differs from the manifest of hashes.
- **Owner:** C7
- **Plan status:** Same

### SUP-32 Venue template check: every template compiles
- **Feature:** Each bundled template was compiled end to end in anonymous and camera-ready mode before bundling (per `docs/templates.md`). A scaffolded project's `main.tex` must compile with `latexmk` after scaffolding plus the generated values file.
- **Kotlin:** `src/main/resources/templates/*/main.tex`
- **Tests:** `ProjectScaffolderTest` (existence only), `LaTeXCompilationTest`
- **Strings:** n/a
- **VS Code:** An opt-in `*.integration.test.ts` scaffolds each template into a temp dir and runs `latexmk`; skipped when `latexmk` is missing.
- **Acceptance:** With a TeX distribution installed, the integration test passes for all six venues.
- **Owner:** C7
- **Plan status:** Same

### SUP-33 Walkthrough, Get Started, New Project, learning course
- **Feature:** The setup wizard, the Get Started checklist panel, the New Project generator entry and the IFT learning course are described in `cross-cutting.md`. The plan changes them as follows: no New Project wizard (Initialize runs in the open folder), the wizard and Get Started become a walkthrough plus a section of the Overview view, the learning course becomes walkthrough steps.
- **Kotlin:** `newproject/AcadusProjectGenerator.kt`, `ui/AcadusSetupWizardDialog.kt`, `ui/GetStartedPanel.kt`, `ift/AcadusLearningCourse.kt`
- **Tests:** `GetStartedPanelTest`
- **Strings:** see `cross-cutting.md`
- **VS Code:** `contributes.walkthroughs` entry "Get started with Acadus" whose steps call `acadus.initializeProject`, `acadus.registerProducer`, `acadus.regenerateAllStale`, `acadus.compile` (see `actions.md`), each with a completion event.
- **Acceptance:** The walkthrough appears in Welcome > Get Started; each step runs its command; completed steps are ticked after the command succeeds.
- **Owner:** E1
- **Plan status:** Changed

## Unclear behaviour

- `actions/InitializeAcadusProjectAction.kt` reports completion through `AcadusNotifications.notifyRunSuccess(project, 0, created, 0)`, so the balloon says "Regenerated 0 producers, N artifacts updated" after initialization, which describes a regeneration. Port as is (PORT_NOTES) or replace with a neutral text.
- `ui/TemplateMigrationReviewDialog.kt` says infrastructure files "are applied automatically regardless of this dialog's outcome", but `MigrateTemplateAction` calls `applyPartial` only after OK, so Discard applies nothing. The port follows the action's behaviour (nothing applied on Discard); confirm with the plugin team which is intended.
- `engine/ProjectScaffolder.kt` `mergeArsClaudeSettings` treats an unparseable existing `.claude/settings.json` as absent and overwrites it. Whether that data loss is intended is not stated.
- `engine/ProjectScaffolder.kt`: the `(appended)` result for `CLAUDE.md` is also reported for `.gitignore` and `requirements.txt`, and the preview's "Will add a section to" label then applies to them too. The text "section" is accurate only for `CLAUDE.md`.
- The Initialize dialog's "Connect to Overleaf" flag opens `OverleafConnectDialog` after the scaffold; the form fields for URL and token are specified in `overleaf.md`.
